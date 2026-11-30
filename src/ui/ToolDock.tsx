import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type Ref } from 'react';
import type { Icon } from '@phosphor-icons/react/dist/lib/types';
import { rovingIndex } from './roving';
import './ui.css';

interface DockButton {
  /** Stable id, passed back to `onSelect`. */
  id: string;
  /** The visible label under the icon, which is also the item's name. */
  label: string;
  /** A Phosphor icon component. The dock draws it at the interface weight, filled while the item is selected. */
  icon: Icon;
}

/** A button: a tool, or with `controls` the opener of a Tray. */
export interface ToolDockItem extends DockButton {
  /** `primary` is the one main action, drawn in the tint with a round label. */
  kind?: 'tool' | 'primary';
  /**
   * Id of the Tray this item opens. When set, the button reports
   * `aria-haspopup`, `aria-expanded` and `aria-controls`; without it, it is
   * a toggle and reports `aria-pressed`.
   */
  controls?: string;
  /** When set, a small dot marks the item, and this text is read as its description. */
  badge?: string;
}

/** A link to another page, which the dock follows through `onSelect` on an ordinary click. */
export interface ToolDockLink extends DockButton {
  kind: 'link';
  href: string;
  /** True on the page the link leads to. */
  current?: boolean;
}

/** A single choice among a few options, such as which notes to show; announced as a radio group. */
export interface ToolDockChoice {
  kind: 'choice';
  id: string;
  /** Accessible name for the group. */
  label: string;
  options: readonly DockButton[];
  /** The chosen option's id, or null when none applies on this page. */
  value: string | null;
  /** Shown but not choosable, when there is nothing to choose between. */
  disabled?: boolean;
}

/** A hairline between groups of items. */
export interface ToolDockSeparator {
  kind: 'separator';
  id: string;
}

export type ToolDockEntry = ToolDockItem | ToolDockLink | ToolDockChoice | ToolDockSeparator;

export interface ToolDockProps {
  /** Accessible name for the dock as a whole. */
  label: string;
  items: readonly ToolDockEntry[];
  /** The item whose tray is open, or null. */
  activeId: string | null;
  /**
   * Called with the id of the item, link or choice option pressed. The caller
   * decides whether that opens or closes a tray, changes the choice or
   * follows the link.
   */
  onSelect: (id: string) => void;
  /** `fixed` (the default) floats the dock above the bottom edge; `inline` leaves it in the flow. */
  placement?: 'fixed' | 'inline';
  className?: string;
  ref?: Ref<HTMLDivElement>;
}

/** One focusable thing in the dock, in reading order. */
interface Stop {
  id: string;
  /** True for the item with an open tray, the chosen option and the current page. */
  selected: boolean;
}

function stopsOf(items: readonly ToolDockEntry[], activeId: string | null): Stop[] {
  const stops: Stop[] = [];
  for (const item of items) {
    if (item.kind === 'separator') continue;
    if (item.kind === 'choice') {
      for (const option of item.options) stops.push({ id: option.id, selected: option.id === item.value });
    } else if (item.kind === 'link') {
      stops.push({ id: item.id, selected: Boolean(item.current) });
    } else {
      stops.push({ id: item.id, selected: item.id === activeId });
    }
  }
  return stops;
}

/** An ordinary click: not one a modifier key or another button turns into "open in a new tab". */
function plainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/**
 * The row of items floating in the translucent material at the bottom of the
 * screen, each an icon over a short label: the editor's tools, and on home
 * and About the Write action, the choice of which notes to show, Backup and
 * About. On phones it spans the width.
 *
 * It is a toolbar, one stop in the Tab order: the arrow keys, Home and End
 * move between every item (the choice's options included) and Enter or
 * Space presses one. The choice is a radio group inside it, so its options
 * are announced as one of three, checked or not; trays' openers report
 * whether their tray is open. A selected item keeps a quiet fill and draws
 * its icon filled.
 */
export function ToolDock({ label, items, activeId, onSelect, placement = 'fixed', className, ref }: ToolDockProps) {
  const stops = stopsOf(items, activeId);
  const elements = useRef(new Map<string, HTMLElement>());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const badgeId = useId();

  const tabStop =
    stops.find((stop) => stop.id === activeId)?.id ??
    stops.find((stop) => stop.id === focusedId)?.id ??
    stops[0]?.id;

  const common = (id: string) => ({
    ref: (el: HTMLElement | null) => {
      if (el) elements.current.set(id, el);
      else elements.current.delete(id);
    },
    'data-dock-id': id,
    tabIndex: id === tabStop ? 0 : -1,
    onFocus: () => setFocusedId(id),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const index = stops.findIndex((stop) => stop.id === id);
      const next = rovingIndex(event, index, stops.length);
      if (next === null) return;
      event.preventDefault();
      elements.current.get(stops[next].id)?.focus();
    },
  });

  const body = (icon: Icon, text: string, selected: boolean) => {
    const Glyph = icon;
    return (
      <>
        <span className="ui-dock__icon">
          <Glyph weight={selected ? 'fill' : undefined} />
        </span>
        <span className="ui-dock__label" data-label={text}>
          {text}
        </span>
      </>
    );
  };

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={label}
      aria-orientation="horizontal"
      className={`ui-material ui-dock ui-dock--${placement}${className ? ` ${className}` : ''}`}
    >
      {items.map((item) => {
        if (item.kind === 'separator') return <span key={item.id} className="ui-dock__sep" aria-hidden="true" />;

        if (item.kind === 'choice') {
          return (
            <div
              key={item.id}
              role="radiogroup"
              aria-label={item.label}
              className="ui-dock__group"
              style={{ '--ui-dock-group-count': item.options.length } as CSSProperties}
            >
              {item.options.map((option) => {
                const checked = option.id === item.value;
                return (
                  <button
                    key={option.id}
                    {...common(option.id)}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    aria-disabled={item.disabled || undefined}
                    className="ui-dock__item"
                    data-active={checked || undefined}
                    onClick={() => {
                      if (!item.disabled) onSelect(option.id);
                    }}
                  >
                    {body(option.icon, option.label, checked)}
                  </button>
                );
              })}
            </div>
          );
        }

        if (item.kind === 'link') {
          return (
            <a
              key={item.id}
              {...common(item.id)}
              href={item.href}
              aria-current={item.current ? 'page' : undefined}
              className="ui-dock__item"
              data-active={item.current || undefined}
              onClick={(event) => {
                if (!plainClick(event)) return;
                event.preventDefault();
                onSelect(item.id);
              }}
            >
              {body(item.icon, item.label, Boolean(item.current))}
            </a>
          );
        }

        const active = item.id === activeId;
        const primary = item.kind === 'primary';
        return (
          <button
            key={item.id}
            {...common(item.id)}
            type="button"
            className={`ui-dock__item${primary ? ' ui-dock__item--primary' : ''}`}
            data-active={(active && !primary) || undefined}
            aria-pressed={item.controls ? undefined : active}
            aria-haspopup={item.controls ? 'dialog' : undefined}
            aria-expanded={item.controls ? active : undefined}
            aria-controls={item.controls && active ? item.controls : undefined}
            aria-describedby={item.badge ? `${badgeId}-${item.id}` : undefined}
            onClick={() => onSelect(item.id)}
          >
            {body(item.icon, item.label, active && !primary)}
            {item.badge && (
              <>
                <span className="ui-dock__badge" aria-hidden="true" />
                <span id={`${badgeId}-${item.id}`} hidden>
                  {item.badge}
                </span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
