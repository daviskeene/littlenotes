import { useEffect, useId, useRef, useState } from 'react';
import { ArchiveIcon } from '@phosphor-icons/react/dist/csr/Archive';
import { ArrowLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowLeft';
import { ArrowLineDownIcon } from '@phosphor-icons/react/dist/csr/ArrowLineDown';
import { ArrowLineUpIcon } from '@phosphor-icons/react/dist/csr/ArrowLineUp';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowUpRight';
import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { DownloadSimpleIcon } from '@phosphor-icons/react/dist/csr/DownloadSimple';
import { ImageIcon } from '@phosphor-icons/react/dist/csr/Image';
import { ImagesIcon } from '@phosphor-icons/react/dist/csr/Images';
import { InfoIcon } from '@phosphor-icons/react/dist/csr/Info';
import { LinkBreakIcon } from '@phosphor-icons/react/dist/csr/LinkBreak';
import { LinkSimpleIcon } from '@phosphor-icons/react/dist/csr/LinkSimple';
import { MusicNotesIcon } from '@phosphor-icons/react/dist/csr/MusicNotes';
import { PaletteIcon } from '@phosphor-icons/react/dist/csr/Palette';
import { PaperPlaneTiltIcon } from '@phosphor-icons/react/dist/csr/PaperPlaneTilt';
import { PauseIcon } from '@phosphor-icons/react/dist/csr/Pause';
import { PencilSimpleLineIcon } from '@phosphor-icons/react/dist/csr/PencilSimpleLine';
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { SelectionBackgroundIcon } from '@phosphor-icons/react/dist/csr/SelectionBackground';
import { SelectionForegroundIcon } from '@phosphor-icons/react/dist/csr/SelectionForeground';
import { NotesIcon } from '../ui/NotesIcon';
import { StickerIcon } from '@phosphor-icons/react/dist/csr/Sticker';
import { TextAaIcon } from '@phosphor-icons/react/dist/csr/TextAa';
import { TextBIcon } from '@phosphor-icons/react/dist/csr/TextB';
import { TextItalicIcon } from '@phosphor-icons/react/dist/csr/TextItalic';
import { TextStrikethroughIcon } from '@phosphor-icons/react/dist/csr/TextStrikethrough';
import { TextUnderlineIcon } from '@phosphor-icons/react/dist/csr/TextUnderline';
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash';
import { UploadSimpleIcon } from '@phosphor-icons/react/dist/csr/UploadSimple';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import type { Icon } from '@phosphor-icons/react/dist/lib/types';
import { copy } from '../copy';
import { navigate } from '../core/route';
import { LetterBody } from '../letter/LetterBody';
import { Soundtrack } from '../sound/Soundtrack';
import { getTheme, resolveThemeId, THEMES, type ThemeId } from '../theme/themes';
import { ThemeScope } from '../theme/ThemeScope';
import { ThemeSwatch } from '../theme/ThemeSwatch';
import { Button } from '../ui/Button';
import { FloatingBar } from '../ui/FloatingBar';
import { IconButton } from '../ui/IconButton';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';
import { ICON_SIZE, ICON_WEIGHT } from '../ui/icons';
import { ToolDock, type ToolDockEntry, type ToolDockItem } from '../ui/ToolDock';
import { Tray } from '../ui/Tray';
import { resolveSampleAsset, sampleAssets, sampleNote } from './sample';
import './styleguide.css';

/*
 * The design system on one page, for reviewing it and for learning it. This
 * route exists only in development builds, so its words are written here
 * rather than in `src/copy.ts`.
 *
 *   /styleguide                     every theme side by side, then the chrome over a light and a dark theme
 *   /styleguide?theme=<id>          one theme full size, with the editor's chrome over it
 *   /styleguide?chrome=<id>         every chrome primitive and its states over theme <id>
 */

const DOCK_ITEMS: ToolDockItem[] = [
  { id: 'theme', label: 'Theme', icon: PaletteIcon, controls: 'sg-tray' },
  { id: 'text', label: 'Text', icon: TextAaIcon, controls: 'sg-tray' },
  { id: 'photo', label: 'Photo', icon: ImageIcon, controls: 'sg-tray' },
  { id: 'sticker', label: 'Sticker', icon: StickerIcon, controls: 'sg-tray' },
  { id: 'song', label: 'Song', icon: MusicNotesIcon, controls: 'sg-tray' },
];

/** The dock on home and About, in the state named by `state`. */
function deskDock(state: { filter: string | null; tray: string | null; badge: boolean; about: boolean; empty: boolean }): ToolDockEntry[] {
  return [
    { id: 'write', kind: 'primary', label: 'Write', icon: PlusIcon, controls: 'sg-desk-tray' },
    { kind: 'separator', id: 's1' },
    {
      kind: 'choice',
      id: 'filter',
      label: 'Filter notes',
      value: state.filter,
      disabled: state.empty,
      options: [
        { id: 'all', label: 'All', icon: NotesIcon },
        { id: 'drafts', label: 'Drafts', icon: PencilSimpleLineIcon },
        { id: 'sent', label: 'Sent', icon: PaperPlaneTiltIcon },
      ],
    },
    { kind: 'separator', id: 's2' },
    {
      id: 'backup',
      label: 'Backup',
      icon: ArchiveIcon,
      controls: 'sg-desk-tray',
      badge: state.badge ? 'Some notes aren’t in your latest backup.' : undefined,
    },
    { kind: 'link', id: 'about', label: 'About', icon: InfoIcon, href: '/about', current: state.about },
  ];
}

/** Every icon the interface uses, by the name of what it does. */
const ICONS: readonly [string, Icon][] = [
  ['Write', PlusIcon],
  ['All', NotesIcon],
  ['Drafts', PencilSimpleLineIcon],
  ['Sent', PaperPlaneTiltIcon],
  ['Backup', ArchiveIcon],
  ['About', InfoIcon],
  ['Theme', PaletteIcon],
  ['Text', TextAaIcon],
  ['Photo', ImageIcon],
  ['Sticker', StickerIcon],
  ['Song', MusicNotesIcon],
  ['Back', CaretLeftIcon],
  ['Close', XIcon],
  ['Delete', TrashIcon],
  ['Save backup', DownloadSimpleIcon],
  ['Load backup', UploadSimpleIcon],
  ['Add photos', ImagesIcon],
  ['Bold', TextBIcon],
  ['Italic', TextItalicIcon],
  ['Underline', TextUnderlineIcon],
  ['Strikethrough', TextStrikethroughIcon],
  ['Link', LinkSimpleIcon],
  ['Remove link', LinkBreakIcon],
  ['Open link', ArrowUpRightIcon],
  ['Bring forward', SelectionForegroundIcon],
  ['Send backward', SelectionBackgroundIcon],
  ['Place freely', ArrowLineUpIcon],
  ['Put back in text', ArrowLineDownIcon],
  ['Play', PlayIcon],
  ['Pause', PauseIcon],
  ['Preview back', ArrowLeftIcon],
  ['Open note', ArrowRightIcon],
];

/** The icon set at the interface weight, at each size on the scale, and filled where a selected item fills it. */
function IconSet() {
  return (
    <section className="sg-icons" aria-label="Icons">
      <h2>Icons</h2>
      <p className="sg-icons__note">
        Phosphor, {ICON_WEIGHT} weight, at {ICON_SIZE.sm}, {ICON_SIZE.md} and {ICON_SIZE.lg}px. Fill marks the selected dock item only.
      </p>
      <ul className="sg-icons__grid">
        {ICONS.map(([name, Glyph]) => (
          <li key={name} className="sg-icons__cell">
            <span className="sg-icons__row">
              <Glyph size={ICON_SIZE.sm} />
              <Glyph size={ICON_SIZE.md} />
              <Glyph size={ICON_SIZE.lg} />
              <Glyph size={ICON_SIZE.lg} weight="fill" />
            </span>
            <span className="sg-icons__name">{name}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The desk's dock in each of its states, over the canvas. */
function DeskDocks() {
  const [filter, setFilter] = useState('all');
  const states = [
    { name: 'Home, all notes, backup behind', filter, tray: null, badge: true, about: false, empty: false },
    { name: 'Home, Write tray open, backed up', filter: 'drafts', tray: 'write', badge: false, about: false, empty: false },
    { name: 'Backup tray open', filter: 'sent', tray: 'backup', badge: true, about: false, empty: false },
    { name: 'About', filter: null, tray: null, badge: true, about: true, empty: false },
    { name: 'First run, nothing to filter', filter: 'all', tray: null, badge: false, about: false, empty: true },
  ];
  return (
    <section className="sg-desk" aria-label="Desk dock">
      <h2>Desk dock</h2>
      {states.map((state) => (
        <figure key={state.name} className="sg-desk__state">
          <ToolDock
            placement="inline"
            label={`Dock: ${state.name}`}
            items={deskDock(state)}
            activeId={state.tray}
            onSelect={(id) => {
              if (['all', 'drafts', 'sent'].includes(id)) setFilter(id);
            }}
          />
          <figcaption>{state.name}</figcaption>
        </figure>
      ))}
    </section>
  );
}

function useQuery(): URLSearchParams {
  const [search, setSearch] = useState(window.location.search);
  useEffect(() => {
    const sync = () => setSearch(window.location.search);
    window.addEventListener('popstate', sync);
    window.addEventListener('notes:navigate', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('notes:navigate', sync);
    };
  }, []);
  return new URLSearchParams(search);
}

/** The sample note on its sheet, with its song above it, as the reader sees it. */
function SampleNote() {
  return (
    <main className="page">
      <Soundtrack soundtrack={sampleNote.soundtrack} opened autoStart={false} />
      <article className="sheet">
        <LetterBody
          title={sampleNote.title}
          from={sampleNote.from}
          body={sampleNote.body}
          assets={sampleAssets}
          resolveAsset={resolveSampleAsset}
        />
      </article>
    </main>
  );
}

function themeCaption(id: ThemeId): string {
  const theme = getTheme(id);
  const faces =
    theme.fonts.display.family === theme.fonts.body.family
      ? theme.fonts.display.family
      : `${theme.fonts.display.family} and ${theme.fonts.body.family}`;
  return `${theme.mood}, ${faces}, ${theme.surface.kind} surface`;
}

/** A row of theme swatches that switches the page's theme: the tray content the editor will grow from. */
function ThemePicker({ value, onChange }: { value: ThemeId; onChange: (id: ThemeId) => void }) {
  return (
    <div className="sg-picker" role="radiogroup" aria-label="Theme">
      {THEMES.map((theme) => (
        <button
          key={theme.id}
          type="button"
          role="radio"
          aria-checked={theme.id === value}
          className="sg-picker__option"
          onClick={() => onChange(theme.id)}
        >
          <ThemeSwatch theme={theme.id} />
          <span className="sg-picker__name">{copy.themes[theme.id]}</span>
        </button>
      ))}
    </div>
  );
}

/** One theme at full size with the editor's chrome over it: back, preview and send, and the tool dock. */
function ThemePage({ id }: { id: ThemeId }) {
  const [tool, setTool] = useState<string | null>(null);
  const returnRef = useRef<HTMLElement | null>(null);
  return (
    <ThemeScope theme={id} className="sg-theme-page">
      <FloatingBar placement="top-start">
        <IconButton
          label="Back to the styleguide"
          icon={<CaretLeftIcon />}
          onClick={() => navigate('/styleguide')}
        />
      </FloatingBar>
      <FloatingBar placement="top-end" label="Note actions">
        <Button variant="quiet" size="sm">
          Preview
        </Button>
        <Button variant="primary" size="sm">
          Send
        </Button>
      </FloatingBar>
      <SampleNote />
      <ToolDock
        label="Tools"
        items={DOCK_ITEMS}
        activeId={tool}
        onSelect={(next) => {
          returnRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          setTool((current) => (current === next ? null : next));
        }}
      />
      <Tray
        id="sg-tray"
        open={tool !== null}
        onClose={() => setTool(null)}
        label={DOCK_ITEMS.find((item) => item.id === tool)?.label ?? 'Tools'}
        closeLabel="Close"
        returnFocusRef={returnRef}
      >
        {tool === 'theme' ? (
          <ThemePicker value={id} onChange={(next) => navigate(`/styleguide?theme=${next}`, { replace: true })} />
        ) : (
          <p className="sg-tray-empty">This tray is built by the editor.</p>
        )}
      </Tray>
    </ThemeScope>
  );
}

/** Every chrome primitive in its states, laid out over theme `id`. */
function ChromeBoard({ id, layout }: { id: ThemeId; layout: 'page' | 'frame' }) {
  const [visibility, setVisibility] = useState<'link' | 'passcode'>('passcode');
  const [view, setView] = useState<'all' | 'drafts' | 'sent'>('all');
  const [tool, setTool] = useState<string | null>('theme');
  const [modal, setModal] = useState(false);
  const [pressed, setPressed] = useState(true);
  const [theme, setTheme] = useState<ThemeId>(id);
  const ids = useId();
  const tone = getTheme(id).chrome;
  return (
    <ThemeScope theme={id} layout={layout} className="sg-board">
      <div className="sg-board__inner">
        <div className="sg-row">
          <FloatingBar>
            <IconButton label="Back" icon={<CaretLeftIcon />} />
          </FloatingBar>
          <FloatingBar label="Note actions">
            <Button variant="quiet" size="sm">
              Preview
            </Button>
            <Button variant="primary" size="sm">
              Send
            </Button>
          </FloatingBar>
          <IconButton variant="material" size="lg" label="Add" icon={<PlusIcon />} />
          <IconButton variant="material" label="Song" icon={<MusicNotesIcon />} />
        </div>

        <div className="sg-panel ui-material">
          <div className="sg-states">
            <IconButton label="Plain" icon={<LinkSimpleIcon />} />
            <IconButton label="Hover" className="sg-hover" icon={<LinkSimpleIcon />} />
            <IconButton label="Focus" className="sg-focus" icon={<LinkSimpleIcon />} />
            <IconButton
              label="Pressed toggle"
              pressed={pressed}
              onClick={() => setPressed(!pressed)}
              icon={<TextAaIcon />}
            />
            <IconButton label="Disabled" disabled icon={<LinkSimpleIcon />} />
            <IconButton variant="filled" label="Filled" icon={<XIcon />} />
            <IconButton variant="filled" size="sm" label="Filled small" icon={<XIcon />} />
          </div>
          <div className="sg-states">
            <Button variant="primary">Send note</Button>
            <Button variant="primary" className="sg-hover">
              Hover
            </Button>
            <Button variant="secondary">Copy link</Button>
            <Button variant="secondary" className="sg-focus">
              Focus
            </Button>
            <Button variant="quiet">Cancel</Button>
            <Button variant="quiet" danger icon={<TrashIcon size={ICON_SIZE.sm} />}>
              Take down
            </Button>
            <Button variant="primary" disabled>
              Disabled
            </Button>
          </div>
          <div className="sg-states">
            <SegmentedControl
              label="Who can open it"
              options={[
                { value: 'link', label: 'Anyone with the link' },
                { value: 'passcode', label: 'Passcode' },
              ]}
              value={visibility}
              onChange={setVisibility}
            />
            <SegmentedControl
              size="sm"
              label="Show"
              options={[
                { value: 'all', label: 'All' },
                { value: 'drafts', label: 'Drafts' },
                { value: 'sent', label: 'Sent' },
              ]}
              value={view}
              onChange={setView}
            />
          </div>
          <div className="sg-states sg-states--fields">
            <label className="sr-only" htmlFor={`${ids}-a`}>
              Link
            </label>
            <input id={`${ids}-a`} className="input" defaultValue="notes.to/n/k7Qp2xVb" readOnly />
            <label className="sr-only" htmlFor={`${ids}-b`}>
              Passcode
            </label>
            <input id={`${ids}-b`} className="input" placeholder="Choose a passcode" />
            <Button variant="secondary" onClick={() => setModal(true)}>
              Open a modal
            </Button>
          </div>
          <p className="hint">Use at least 4 characters.</p>
          <p className="error-line">That passcode didn’t match, so check it and try again.</p>
        </div>

        <div className="sg-dock-demo">
          <Tray
            id="sg-tray-inline"
            placement="inline"
            open={tool !== null}
            onClose={() => setTool(null)}
            label="Theme"
            closeLabel="Close"
          >
            <ThemePicker value={theme} onChange={setTheme} />
          </Tray>
          <ToolDock
            placement="inline"
            label="Tools"
            items={DOCK_ITEMS.map((item) => ({ ...item, controls: 'sg-tray-inline' }))}
            activeId={tool}
            onSelect={(next) => setTool((current) => (current === next ? null : next))}
          />
        </div>
      </div>
      {modal && (
        <Modal labelledBy={`${ids}-modal`} onClose={() => setModal(false)} tone={tone}>
          <h2 id={`${ids}-modal`} className="modal__title">
            Send this note
          </h2>
          <p className="modal__lede">Anyone with the link can open it, or ask for a passcode first.</p>
          <div className="sg-modal-actions">
            <Button variant="quiet" onClick={() => setModal(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => setModal(false)}>
              Send note
            </Button>
          </div>
        </Modal>
      )}
    </ThemeScope>
  );
}

/** Every theme with the sample note, side by side, followed by the chrome over a light and a dark theme. */
function Overview() {
  return (
    <div className="sg">
      <header className="sg-header">
        <h1>Little Notes design system</h1>
        <nav className="sg-nav" aria-label="Styleguide pages">
          {THEMES.map((theme) => (
            <a key={theme.id} href={`/styleguide?theme=${theme.id}`}>
              {copy.themes[theme.id]}
            </a>
          ))}
          <a href="/styleguide?chrome=plain">Chrome, light</a>
          <a href="/styleguide?chrome=afterhours">Chrome, dark</a>
        </nav>
      </header>

      <section className="sg-themes" aria-label="Themes">
        {THEMES.map((theme) => (
          <figure key={theme.id} className="sg-theme">
            <a className="sg-theme__frame" href={`/styleguide?theme=${theme.id}`} aria-label={copy.themes[theme.id]}>
              <ThemeScope theme={theme.id} layout="frame" className="sg-theme__scope">
                <SampleNote />
              </ThemeScope>
            </a>
            <figcaption>
              <strong>{copy.themes[theme.id]}</strong> <span>{themeCaption(theme.id)}</span>
            </figcaption>
          </figure>
        ))}
      </section>

      <DeskDocks />
      <IconSet />

      <section className="sg-chrome" aria-label="Chrome">
        <ChromeBoard id="plain" layout="frame" />
        <ChromeBoard id="riso" layout="frame" />
        <ChromeBoard id="afterhours" layout="frame" />
      </section>
    </div>
  );
}

export default function Styleguide() {
  const query = useQuery();
  const theme = query.get('theme');
  const chrome = query.get('chrome');

  useEffect(() => {
    document.title = 'Styleguide — Little Notes';
  }, []);

  const themeId = resolveThemeId(theme);
  const chromeId = resolveThemeId(chrome);
  if (themeId) return <ThemePage key={themeId} id={themeId} />;
  if (chromeId) return <ChromeBoard key={chromeId} id={chromeId} layout="page" />;
  return <Overview />;
}
