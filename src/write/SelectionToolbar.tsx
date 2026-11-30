import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowUpRight';
import { LinkBreakIcon } from '@phosphor-icons/react/dist/csr/LinkBreak';
import { LinkSimpleIcon } from '@phosphor-icons/react/dist/csr/LinkSimple';
import { TextBIcon } from '@phosphor-icons/react/dist/csr/TextB';
import { TextItalicIcon } from '@phosphor-icons/react/dist/csr/TextItalic';
import { TextStrikethroughIcon } from '@phosphor-icons/react/dist/csr/TextStrikethrough';
import { TextUnderlineIcon } from '@phosphor-icons/react/dist/csr/TextUnderline';
import { ICON_SIZE } from '../ui/icons';
import { Extension, getMarkRange, type ChainedCommands, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { copy } from '../copy';

/** Gap between the bar and the text it belongs to. */
const BAR_OFFSET_PX = 8;
/** Closest the bar may come to the edges of the column and the window. */
const BAR_EDGE_PX = 8;

const linkTargetKey = new PluginKey<DecorationSet>('linkTarget');

/**
 * Keeps the text being linked visibly marked while the keyboard is in the
 * address field, where the browser no longer draws the editor's selection.
 */
export const LinkTarget = Extension.create({
  name: 'linkTarget',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: linkTargetKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            const range = tr.getMeta(linkTargetKey) as { from: number; to: number } | null | undefined;
            if (range === undefined) return set.map(tr.mapping, tr.doc);
            if (range === null) return DecorationSet.empty;
            return DecorationSet.create(tr.doc, [Decoration.inline(range.from, range.to, { class: 'ws-link-target' })]);
          },
        },
        props: { decorations: (state) => linkTargetKey.getState(state) },
      }),
    ];
  },
});

export interface SelectionToolbarHandle {
  /** Opens the address field for the selected text. False when nothing is selected to link. */
  editSelectionLink: () => boolean;
  /** Shows the link at a document position so it can be changed, opened or removed. */
  showLinkAt: (pos: number) => void;
  /** Moves the keyboard into the open bar. False when the bar is closed. */
  focusBar: () => boolean;
}

interface SelectionToolbarProps {
  editor: Editor;
  /** The positioned column the bar is laid out in. */
  columnRef: RefObject<HTMLDivElement | null>;
  ref?: Ref<SelectionToolbarHandle>;
}

const FORMAT_KEYS = ['bold', 'italic', 'underline', 'strike', 'link'] as const;
type Formats = Record<(typeof FORMAT_KEYS)[number], boolean>;

interface BarState {
  open: boolean;
  mode: 'format' | 'link';
  from: number;
  to: number;
  formats: Formats;
  /** Address of the link under the target, empty when there is none yet. */
  href: string;
  /** Where the target sits in the column: its horizontal centre and vertical extent. */
  x: number;
  top: number;
  bottom: number;
}

const NO_FORMATS = Object.fromEntries(FORMAT_KEYS.map((key) => [key, false])) as Formats;

const CLOSED: BarState = { open: false, mode: 'format', from: 0, to: 0, formats: NO_FORMATS, href: '', x: 0, top: 0, bottom: 0 };

function sameBar(a: BarState, b: BarState): boolean {
  return (
    a.open === b.open &&
    a.mode === b.mode &&
    a.from === b.from &&
    a.to === b.to &&
    a.href === b.href &&
    a.x === b.x &&
    a.top === b.top &&
    a.bottom === b.bottom &&
    FORMAT_KEYS.every((key) => a.formats[key] === b.formats[key])
  );
}

function readFormats(editor: Editor): Formats {
  return {
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    underline: editor.isActive('underline'),
    strike: editor.isActive('strike'),
    link: editor.isActive('link'),
  };
}

/** The whole link that covers a position, however many styled runs it spans. */
function linkAt(state: EditorState, pos: number): { from: number; to: number; href: string } | null {
  const type = state.schema.marks.link;
  if (!type || pos < 0 || pos > state.doc.content.size) return null;
  const range = getMarkRange(state.doc.resolve(pos), type);
  if (!range) return null;
  const mark = state.doc.resolve(range.from).nodeAfter?.marks.find((m) => m.type === type);
  return { from: range.from, to: range.to, href: typeof mark?.attrs.href === 'string' ? mark.attrs.href : '' };
}

/** The first link a selection touches, widened to that link's full extent. */
function linkWithin(state: EditorState, from: number, to: number): ReturnType<typeof linkAt> {
  const type = state.schema.marks.link;
  if (!type) return null;
  let found: ReturnType<typeof linkAt> = null;
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (found) return false;
    if (node.isText && type.isInSet(node.marks)) found = linkAt(state, Math.max(pos, from));
    return true;
  });
  return found;
}

const ALLOWED_SCHEMES = /^(https?|mailto|tel):/i;

/**
 * Turns what the writer typed into an address a link can carry. An empty
 * string means "no link"; null means the address cannot be used.
 */
function normalizeUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return '';
  if (/\s/.test(value)) return null;
  // "example.com:8080" has the shape of a scheme but is a host with a port.
  const hostWithPort = /^(localhost|[^/:]+\.[^/:]+):\d+(\/|$)/i.test(value);
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !hostWithPort) {
    return ALLOWED_SCHEMES.test(value) ? value : null;
  }
  if (/^[^@/]+@[^@/]+\.[^@/]+$/.test(value)) return `mailto:${value}`;
  return `https://${value}`;
}

/** Touch screens draw their own selection menu above the text, so the bar sits below it there. */
function prefersBelow(): boolean {
  return window.matchMedia('(pointer: coarse)').matches;
}

interface BarButtonProps {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}

function BarButton({ label, active, onClick, children }: BarButtonProps) {
  return (
    <button
      type="button"
      className={`ws-bubble__btn${active ? ' is-active' : ''}`}
      aria-label={label}
      aria-pressed={active}
      title={label}
      // The selection lives in the editor; a pressed button must not take focus from it.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/**
 * The bar that floats over a selected span of the letter. It sets inline
 * formatting (bold, italic, underline, strikethrough), while block styles
 * live in the Text tray, and it turns into an address field to add or change a link.
 * Alt+F10 moves the keyboard into it, arrow keys move between its buttons and
 * Escape returns to the letter.
 */
export function SelectionToolbar({ editor, columnRef, ref }: SelectionToolbarProps) {
  const [bar, setBar] = useState<BarState>(CLOSED);
  const [draftUrl, setDraftUrl] = useState('');
  const [invalid, setInvalid] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pointerDownRef = useRef(false);
  const focusInputRef = useRef(false);

  const measure = useCallback(
    (from: number, to: number): Pick<BarState, 'x' | 'top' | 'bottom'> | null => {
      const column = columnRef.current;
      if (!column || editor.isDestroyed) return null;
      const maxPos = editor.view.state.doc.content.size;
      if (from < 0 || to < 0 || from > maxPos || to > maxPos) return null;
      try {
        const origin = column.getBoundingClientRect();
        const start = editor.view.coordsAtPos(from);
        const end = editor.view.coordsAtPos(to, -1);
        const page = editor.view.dom.getBoundingClientRect();
        // A selection that wraps is as wide as the column, so the bar centres on the page.
        const oneLine = Math.abs(start.top - end.top) < 2;
        const left = oneLine ? Math.min(start.left, end.left) : page.left;
        const right = oneLine ? Math.max(start.right, end.right) : page.right;
        return {
          x: Math.round((left + right) / 2 - origin.left),
          top: Math.round(Math.min(start.top, end.top) - origin.top),
          bottom: Math.round(Math.max(start.bottom, end.bottom) - origin.top),
        };
      } catch {
        return null;
      }
    },
    [editor, columnRef],
  );

  const sync = useCallback(
    (docChanged = false) => {
      if (editor.isDestroyed) return;
      const focusInBar = barRef.current?.contains(document.activeElement) ?? false;

      setBar((prev) => {
        if (editor.isDestroyed) return prev.open ? { ...prev, open: false } : prev;
        if (prev.open && focusInBar) return prev;

        // Live editor state, since a deferred updater may run after a later transaction.
        const { state } = editor;
        const { selection } = state;

        // A link the writer clicked stays on show until they type or move off it.
        if (prev.open && prev.mode === 'link' && !docChanged && editor.isFocused && selection.empty) {
          const link = linkAt(state, selection.from);
          if (link) {
            const box = measure(link.from, link.to);
            if (!box) return { ...prev, open: false };
            const next: BarState = { ...prev, ...link, ...box };
            return sameBar(prev, next) ? prev : next;
          }
        }

        const show =
          editor.isFocused &&
          !pointerDownRef.current &&
          selection instanceof TextSelection &&
          !selection.empty &&
          state.doc.textBetween(selection.from, selection.to).length > 0;
        if (!show) return prev.open ? { ...prev, open: false } : prev;

        const box = measure(selection.from, selection.to);
        if (!box) return prev.open ? { ...prev, open: false } : prev;

        const next: BarState = {
          open: true,
          mode: 'format',
          from: selection.from,
          to: selection.to,
          formats: readFormats(editor),
          href: linkWithin(state, selection.from, selection.to)?.href ?? '',
          ...box,
        };
        return sameBar(prev, next) ? prev : next;
      });
    },
    [editor, measure],
  );

  useEffect(() => {
    let timer = 0;
    // Focus is still in flight while a blur or a pointer release is being handled.
    const syncSoon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => sync(), 0);
    };
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.getMeta('blur') || transaction.getMeta(linkTargetKey) !== undefined) return;
      sync(transaction.docChanged);
    };
    // The bar waits for a drag selection to end instead of chasing the pointer.
    const onPointerDown = () => {
      pointerDownRef.current = true;
    };
    const onPointerUp = () => {
      if (!pointerDownRef.current) return;
      pointerDownRef.current = false;
      syncSoon();
    };

    const dom = editor.view.dom;
    editor.on('transaction', onTransaction);
    editor.on('blur', syncSoon);
    dom.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('resize', syncSoon);
    return () => {
      window.clearTimeout(timer);
      editor.off('transaction', onTransaction);
      editor.off('blur', syncSoon);
      dom.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('resize', syncSoon);
    };
  }, [editor, sync]);

  const openLinkField = useCallback(
    (link: { from: number; to: number; href: string }, takeFocus: boolean) => {
      const box = measure(link.from, link.to);
      if (!box) return;
      focusInputRef.current = takeFocus;
      setDraftUrl(link.href);
      setInvalid(false);
      setBar({ open: true, mode: 'link', ...link, formats: readFormats(editor), ...box });
    },
    [editor, measure],
  );

  const editSelectionLink = useCallback(() => {
    const { state } = editor;
    const { selection } = state;
    if (!(selection instanceof TextSelection) || selection.empty) return false;
    const existing = linkWithin(state, selection.from, selection.to);
    openLinkField(
      {
        from: Math.min(selection.from, existing?.from ?? selection.from),
        to: Math.max(selection.to, existing?.to ?? selection.to),
        href: existing?.href ?? '',
      },
      true,
    );
    return true;
  }, [editor, openLinkField]);

  const showLinkAt = useCallback(
    (pos: number) => {
      const link = linkAt(editor.state, pos);
      if (link) openLinkField(link, false);
    },
    [editor, openLinkField],
  );

  const focusBar = useCallback(() => {
    if (!bar.open) return false;
    const first = barRef.current?.querySelector<HTMLElement>('button, input, a');
    first?.focus();
    return Boolean(first);
  }, [bar.open]);

  useImperativeHandle(ref, () => ({ editSelectionLink, showLinkAt, focusBar }), [editSelectionLink, showLinkAt, focusBar]);

  useEffect(() => {
    if (!focusInputRef.current || !bar.open || bar.mode !== 'link') return;
    focusInputRef.current = false;
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, [bar.open, bar.mode]);

  // Sits above the text, or below it when the window's top edge is too close or on touch screens.
  useLayoutEffect(() => {
    const el = barRef.current;
    const column = columnRef.current;
    if (!el || !column || !bar.open) return;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const left = Math.max(BAR_EDGE_PX, Math.min(column.clientWidth - width - BAR_EDGE_PX, bar.x - width / 2));
    const above = bar.top - height - BAR_OFFSET_PX;
    const fitsAbove = !prefersBelow() && column.getBoundingClientRect().top + above >= BAR_EDGE_PX;
    el.style.left = `${Math.round(Math.max(0, left))}px`;
    el.style.top = `${Math.round(fitsAbove ? above : bar.bottom + BAR_OFFSET_PX)}px`;
    el.dataset.placement = fitsAbove ? 'above' : 'below';
  });

  const setLinkTarget = useCallback(
    (range: { from: number; to: number } | null) => {
      if (editor.isDestroyed) return;
      const maxPos = editor.state.doc.content.size;
      const safeRange = range && range.from >= 0 && range.to <= maxPos && range.from <= range.to ? range : null;
      editor.view.dispatch(editor.state.tr.setMeta(linkTargetKey, safeRange).setMeta('addToHistory', false));
    },
    [editor],
  );

  const backToLetter = useCallback(() => {
    setBar((prev) => ({ ...prev, open: false }));
    editor.view.focus();
  }, [editor]);

  const commitLink = useCallback(
    (href: string) => {
      const maxPos = editor.state.doc.content.size;
      const targetFrom = Math.max(0, Math.min(maxPos, bar.from));
      const targetTo = Math.max(targetFrom, Math.min(maxPos, bar.to));
      const { from, to } = editor.state.selection;
      // The command runs on the link's own range, then the writer's selection is put back.
      const chain = editor.chain().setTextSelection({ from: targetFrom, to: targetTo });
      (href ? chain.setLink({ href }) : chain.unsetLink()).setTextSelection({ from, to }).run();
      backToLetter();
    },
    [editor, bar.from, bar.to, backToLetter],
  );

  const applyDraft = () => {
    const href = normalizeUrl(draftUrl);
    if (href === null) {
      setInvalid(true);
      return;
    }
    commitLink(href);
  };

  const onFieldKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      applyDraft();
    }
  };

  const onBarKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Escape' || (mod && e.key.toLowerCase() === 'k')) {
      e.preventDefault();
      e.stopPropagation();
      backToLetter();
      return;
    }
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && e.target instanceof HTMLButtonElement) {
      const items = Array.from(barRef.current?.querySelectorAll<HTMLElement>('button, a') ?? []);
      const index = items.indexOf(e.target);
      if (index < 0 || items.length === 0) return;
      e.preventDefault();
      const step = e.key === 'ArrowRight' ? 1 : -1;
      items[(index + step + items.length) % items.length].focus();
    }
  };

  const toggle = (run: (chain: ChainedCommands) => ChainedCommands) => () =>
    run(editor.chain().focus(null, { scrollIntoView: false })).run();

  const { formats } = bar;
  const t = copy.editor.toolbar;

  return (
    <div
      ref={barRef}
      className={`ws-bubble${bar.open ? ' is-open' : ''}`}
      role="toolbar"
      aria-label={bar.mode === 'link' ? t.link : t.label}
      inert={!bar.open}
      onKeyDown={onBarKeyDown}
      onFocus={() => bar.mode === 'link' && setLinkTarget({ from: bar.from, to: bar.to })}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setLinkTarget(null);
        window.setTimeout(() => sync(), 0);
      }}
    >
      {bar.mode === 'format' ? (
        <>
          <span className="ws-bubble__group">
            <BarButton label={t.bold} active={formats.bold} onClick={toggle((c) => c.toggleBold())}>
              <TextBIcon size={ICON_SIZE.sm} />
            </BarButton>
            <BarButton label={t.italic} active={formats.italic} onClick={toggle((c) => c.toggleItalic())}>
              <TextItalicIcon size={ICON_SIZE.sm} />
            </BarButton>
            <BarButton label={t.underline} active={formats.underline} onClick={toggle((c) => c.toggleUnderline())}>
              <TextUnderlineIcon size={ICON_SIZE.sm} />
            </BarButton>
            <BarButton label={t.strikethrough} active={formats.strike} onClick={toggle((c) => c.toggleStrike())}>
              <TextStrikethroughIcon size={ICON_SIZE.sm} />
            </BarButton>
          </span>
          <span className="ws-bubble__group">
            <BarButton label={t.link} active={formats.link} onClick={editSelectionLink}>
              <LinkSimpleIcon size={ICON_SIZE.sm} />
            </BarButton>
          </span>
        </>
      ) : (
        <>
          <input
            ref={inputRef}
            className={`ws-bubble__field${invalid ? ' is-invalid' : ''}`}
            type="text"
            inputMode="url"
            value={draftUrl}
            onChange={(e) => {
              setDraftUrl(e.target.value);
              setInvalid(false);
            }}
            onKeyDown={onFieldKeyDown}
            placeholder={t.linkUrlPlaceholder}
            aria-label={t.linkUrlLabel}
            aria-invalid={invalid}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          {bar.href && (
            <span className="ws-bubble__group">
              <a
                className="ws-bubble__btn"
                href={bar.href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={copy.editor.toolbar.openLink}
                title={copy.editor.toolbar.openLink}
                onMouseDown={(e) => e.preventDefault()}
              >
                <ArrowUpRightIcon size={ICON_SIZE.sm} />
              </a>
              <BarButton label={t.removeLink} onClick={() => commitLink('')}>
                <LinkBreakIcon size={ICON_SIZE.sm} />
              </BarButton>
            </span>
          )}
        </>
      )}
    </div>
  );
}
