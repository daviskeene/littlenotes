import { useId, useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash';
import type { Letter } from '../core/model';
import { navigate, writePath } from '../core/route';
import { copy } from '../copy';
import { IconButton } from '../ui/IconButton';
import { prefersReducedMotion } from '../ui/usePresence';
import type { DeskGrid } from './deskGrid';
import { rememberLetter, setLastOpened } from './session';
import { NoteThumb } from './Thumbs';
import { formatWhen } from './when';

interface CardProps {
  letter: Letter;
  now: number;
  opens?: number;
  /** Whether this card is the grid's one Tab stop. */
  current: boolean;
  linkRef: (el: HTMLAnchorElement | null) => void;
  onFocus: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLAnchorElement>) => void;
  onDelete: (letter: Letter) => void;
}

function stateLine(letter: Letter, now: number, opens?: number): string {
  return letter.sent
    ? copy.home.sentState(formatWhen(letter.sent.sentAt, now), opens)
    : copy.home.draftState(formatWhen(letter.updatedAt, now));
}

function NoteCard({ letter, now, opens, current, linkRef, onFocus, onKeyDown, onDelete }: CardProps) {
  const titleId = useId();
  const title = letter.title.trim() || copy.library.untitled;

  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    // Modified clicks keep their usual meaning, such as opening the note in a new tab.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    rememberLetter(letter.id);
    setLastOpened(letter.id);
    navigate(writePath(letter.id));
  };

  return (
    <li className="card" data-id={letter.id}>
      <a
        ref={linkRef}
        href={writePath(letter.id)}
        className="card__link"
        tabIndex={current ? 0 : -1}
        onClick={open}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        aria-keyshortcuts="Delete"
      >
        <span className="card__frame">
          <NoteThumb letter={letter} />
        </span>
        {/* The card already shows the title in the note's own type, so here it only names the link for assistive technology. */}
        <span id={titleId} className="sr-only">
          {title}
        </span>
        <span className="card__state">{stateLine(letter, now, opens)}</span>
      </a>
      <IconButton
        className="card__delete"
        label={copy.library.deleteLabel}
        aria-describedby={titleId}
        icon={<TrashIcon />}
        size="sm"
        tabIndex={current ? 0 : -1}
        onClick={() => onDelete(letter)}
      />
    </li>
  );
}

interface GalleryProps {
  letters: readonly Letter[];
  now: number;
  /** Envelope open counts keyed by remoteId, or null when tracking is unavailable. */
  opens?: Record<string, number> | null;
  /** Index of the card that holds the grid's Tab stop. */
  current: number;
  onCurrentChange: (index: number) => void;
  onDelete: (letter: Letter) => void;
  /** Filled with each card's link, by index, so focus can be moved to one. */
  links: RefObject<(HTMLAnchorElement | null)[]>;
  /** Columns, card size and gaps, from `deskGrid`. */
  grid: DeskGrid;
  /**
   * Whether a change in which notes are shown, or in their size, animates.
   * Off until home's list has settled, so arriving at home never moves cards.
   */
  animate: boolean;
}

interface Place {
  x: number;
  y: number;
  width: number;
}

/** The spring every move on the canvas uses, from tokens.css, with a strong ease-out where `linear()` is unsupported. */
function springEasing(): string {
  const spring = getComputedStyle(document.documentElement).getPropertyValue('--ui-spring').trim();
  return spring && CSS.supports('transition-timing-function', spring) ? spring : 'cubic-bezier(0.23, 1, 0.32, 1)';
}

/**
 * Animates the cards from where they were to where they are after a change
 * in which notes are shown or how large they are: a filter, a delete, a
 * loaded backup, or the step down to the small size at the fifth note. Each
 * card moves from its old place on the spring, so it is clear where
 * everything went, and its thumbnail scales from its old size; the title and
 * date under it only move, riding the thumbnail's bottom edge, since text
 * drawn larger for a moment reads as a glitch. A card that was not shown
 * before fades in where it lands. Places are page coordinates, so scrolling
 * in between changes nothing.
 */
function useCardMoves(list: RefObject<HTMLUListElement | null>, key: string, animate: boolean): void {
  const places = useRef(new Map<string, Place>());
  const shownKey = useRef(key);

  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const next = new Map<string, Place>();
    const cards = Array.from(el.children) as HTMLElement[];
    for (const card of cards) {
      const id = card.dataset.id;
      if (!id) continue;
      const box = card.getBoundingClientRect();
      next.set(id, { x: box.left + window.scrollX, y: box.top + window.scrollY, width: box.width });
    }
    const before = places.current;
    const changed = shownKey.current !== key;
    places.current = next;
    shownKey.current = key;
    if (!changed || !animate || before.size === 0 || prefersReducedMotion()) return;

    const easing = springEasing();
    for (const card of cards) {
      const now = next.get(card.dataset.id ?? '');
      if (!now) continue;
      const was = before.get(card.dataset.id ?? '');
      if (!was) {
        card.animate([{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], {
          duration: 260,
          easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
        });
        continue;
      }
      const dx = was.x - now.x;
      const dy = was.y - now.y;
      const scale = was.width / now.width;
      const resized = Math.abs(scale - 1) >= 0.01;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && !resized) continue;
      const timing = { duration: 475, easing };
      card.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], timing);
      if (!resized) continue;
      const frame = card.querySelector<HTMLElement>('.card__frame');
      if (!frame) continue;
      frame.animate(
        [
          { transformOrigin: '0 0', transform: `scale(${scale})` },
          { transformOrigin: '0 0', transform: 'none' },
        ],
        timing,
      );
      // The thumbnail is 3:4, so its bottom edge was this much lower (or higher) at the old size.
      const drop = frame.offsetHeight * (scale - 1);
      for (const caption of card.querySelectorAll<HTMLElement>('.card__state, .card__delete')) {
        caption.animate([{ transform: `translateY(${drop}px)` }, { transform: 'none' }], timing);
      }
    }
  });
}

/** How many cards sit in each row, read from the layout so it follows the grid's breakpoints. */
function columnsOf(links: (HTMLAnchorElement | null)[]): number {
  const tops = links.flatMap((link) => (link ? [link.getBoundingClientRect().top] : []));
  if (tops.length === 0) return 1;
  const first = tops[0];
  const count = tops.findIndex((top) => Math.abs(top - first) > 4);
  return count === -1 ? tops.length : count;
}

/**
 * The writer's notes as a grid of cards, newest first. The grid is one Tab
 * stop: the arrow keys move between cards by row and column, Home and End
 * jump to the ends, Enter opens a note and Delete starts deleting it. Each
 * card's delete button follows its card in the Tab order.
 */
export function Gallery({ letters, now, opens, current, onCurrentChange, onDelete, links, grid, animate }: GalleryProps) {
  const count = letters.length;
  const listRef = useRef<HTMLUListElement>(null);
  useCardMoves(listRef, `${grid.size}|${letters.map((letter) => letter.id).join(',')}`, animate);
  const style = {
    '--cols': grid.columns,
    '--card': `${grid.card}px`,
    '--gap': `${grid.gap}px`,
  } as CSSProperties;
  const active = Math.min(current, count - 1);

  const keyDown = (index: number) => (event: KeyboardEvent<HTMLAnchorElement>) => {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onDelete(letters[index]);
      return;
    }
    const columns = columnsOf(links.current.slice(0, count));
    let next: number | null = null;
    switch (event.key) {
      case 'ArrowRight':
        next = Math.min(count - 1, index + 1);
        break;
      case 'ArrowLeft':
        next = Math.max(0, index - 1);
        break;
      case 'ArrowDown':
        next = index + columns < count ? index + columns : index;
        break;
      case 'ArrowUp':
        next = index - columns >= 0 ? index - columns : index;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = count - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    onCurrentChange(next);
    links.current[next]?.focus();
  };

  return (
    <ul ref={listRef} className="gallery" data-size={grid.size} style={style} aria-label={copy.library.label}>
      {letters.map((letter, index) => (
        <NoteCard
          key={letter.id}
          letter={letter}
          now={now}
          opens={letter.sent && opens ? opens[letter.sent.remoteId] : undefined}
          current={index === active}
          linkRef={(el) => {
            links.current[index] = el;
          }}
          onFocus={() => onCurrentChange(index)}
          onKeyDown={keyDown(index)}
          onDelete={onDelete}
        />
      ))}
    </ul>
  );
}
