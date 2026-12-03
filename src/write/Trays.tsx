import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { Editor } from '@tiptap/core';
import { ImagesIcon } from '@phosphor-icons/react/dist/csr/Images';
import { ICON_SIZE } from '../ui/icons';
import { copy } from '../copy';
import { STICKER_IDS, type StickerId } from '../core/model';
import { useFreeLayout } from '../letter/freeLayout';
import { STICKERS, StickerArt } from '../letter/stickers';
import { THEMES, type ThemeId } from '../theme/themes';
import { ThemeSwatch } from '../theme/ThemeSwatch';
import { Button } from '../ui/Button';
import { rovingIndex } from '../ui/roving';
import { activeTextStyle, applyTextStyle, blockContext, TEXT_STYLES, type TextStyle } from './textStyles';

/**
 * The contents of the editor's trays. Each acts on the note without taking
 * the keyboard or the text selection from it: buttons act on the editor's
 * state directly, and the editor keeps marking the selection while focus is
 * in a tray.
 */

/** Radio-like rows: one Tab stop, arrows and Home/End move between the options. */
function useRoving(count: number, onMove?: (next: number) => void) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = rovingIndex(event, index, count);
    if (next === null) return;
    event.preventDefault();
    onMove?.(next);
    const el = refs.current[next];
    el?.focus();
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  const ref = (index: number) => (el: HTMLButtonElement | null) => {
    refs.current[index] = el;
  };
  return { ref, refs, onKeyDown };
}

export function ThemeTray({ value, onChange }: { value: ThemeId; onChange: (theme: ThemeId) => void }) {
  const roving = useRoving(THEMES.length);
  const selectedIndex = THEMES.findIndex((theme) => theme.id === value);

  useEffect(() => {
    if (selectedIndex >= 0) {
      roving.refs.current[selectedIndex]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    // Only bring the chosen theme into view when the tray first mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="tray-themes" role="radiogroup" aria-label={copy.dock.trays.themeLabel}>
      {THEMES.map((theme, index) => {
        const checked = theme.id === value;
        return (
          <button
            key={theme.id}
            ref={roving.ref(index)}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className="tray-theme"
            onClick={() => onChange(theme.id)}
            onKeyDown={roving.onKeyDown(index)}
          >
            <ThemeSwatch theme={theme.id} />
            <span className="tray-theme__name">{copy.themes[theme.id]}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Reads the cursor's block style, and keeps it current as the editor changes. */
function useActiveStyle(editor: Editor | null): TextStyle {
  const [style, setStyle] = useState<TextStyle>('body');
  useEffect(() => {
    if (!editor) return;
    const read = () => {
      if (!editor.isDestroyed) setStyle(activeTextStyle(blockContext(editor)));
    };
    read();
    editor.on('transaction', read);
    return () => {
      editor.off('transaction', read);
    };
  }, [editor]);
  return style;
}

/**
 * Block styles, each label set in the style it applies, in the note's own
 * typefaces, so the choice previews itself. The style of the block holding
 * the cursor is the checked one.
 */
export function TextTray({ editor }: { editor: Editor | null }) {
  const active = useActiveStyle(editor);
  const roving = useRoving(TEXT_STYLES.length);
  return (
    <div className="tray-text" role="radiogroup" aria-label={copy.dock.trays.textLabel}>
      {TEXT_STYLES.map((style, index) => {
        const checked = style === active;
        return (
          <button
            key={style}
            ref={roving.ref(index)}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className="tray-text__option"
            data-style={style}
            // The selection lives in the editor; pressing an option must not move it.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => editor && applyTextStyle(editor, style)}
            onKeyDown={roving.onKeyDown(index)}
          >
            <span className="tray-text__sample">{copy.text[style]}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Opens the device's picker for photos; what is picked goes through the same
 * checks as a drop or paste. The hint about dragging photos shows only at
 * widths where photos can be placed freely, since on a phone they sit in the
 * text and cannot be dragged anywhere.
 */
export function PhotoTray({ onFiles }: { onFiles: (files: File[]) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const freeLayout = useFreeLayout();
  return (
    <div className="tray-photo">
      <Button
        variant="primary"
        icon={<ImagesIcon size={ICON_SIZE.sm} aria-hidden="true" />}
        aria-describedby={freeLayout ? hintId : undefined}
        onClick={() => inputRef.current?.click()}
      >
        {copy.dock.trays.addPhotos}
      </Button>
      {freeLayout && (
        <p id={hintId} className="tray-photo__hint">
          {copy.dock.trays.photoHint}
        </p>
      )}
      <input
        ref={inputRef}
        className="sr-only"
        type="file"
        accept="image/*"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </div>
  );
}

/** The sticker set; pressing one places it on the note. */
export function StickerTray({ onPick }: { onPick: (id: StickerId) => void }) {
  const [active, setActive] = useState(0);
  const roving = useRoving(STICKER_IDS.length, setActive);
  const uid = useId().replace(/:/g, '');
  return (
    <div className="tray-stickers" role="group" aria-label={copy.dock.trays.stickerLabel}>
      {STICKERS.map((def, index) => (
        <button
          key={def.id}
          ref={roving.ref(index)}
          type="button"
          className="tray-sticker"
          tabIndex={index === active ? 0 : -1}
          aria-label={copy.stickers.names[def.id]}
          title={copy.stickers.names[def.id]}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setActive(index);
            onPick(def.id);
          }}
          onKeyDown={roving.onKeyDown(index)}
        >
          <StickerArt id={def.id} uid={`${uid}-${def.id}`} className="tray-sticker__art" />
        </button>
      ))}
    </div>
  );
}
