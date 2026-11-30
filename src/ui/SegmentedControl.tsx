import { useRef, type CSSProperties, type ReactNode } from 'react';
import { rovingIndex } from './roving';
import './ui.css';

export interface SegmentedOption<T extends string> {
  value: T;
  /** The visible label, which is also the option's name. */
  label: string;
  /** An optional icon before the label, with `aria-hidden`. */
  icon?: ReactNode;
}

export interface SegmentedControlProps<T extends string> {
  /** Accessible name for the choice as a whole. */
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** `sm` is 30px tall for bars; `md` 36px for forms and dialogs. */
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * A choice of two to five equal-width options in one track, such as who can
 * open a note. The chosen option sits on a raised thumb that slides between
 * options on a spring and retargets if the choice changes mid-slide. It is a
 * radio group: one Tab stop, and the arrow keys, Home and End move the choice.
 */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  size = 'md',
  className,
}: SegmentedControlProps<T>) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const style = { '--count': options.length, '--index': index } as CSSProperties;

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`ui-segmented ui-segmented--${size}${className ? ` ${className}` : ''}`}
      style={style}
    >
      <span className="ui-segmented__thumb" aria-hidden="true" />
      {options.map((option, i) => {
        const checked = i === index;
        return (
          <button
            key={option.value}
            ref={(el) => {
              buttons.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className="ui-segmented__option"
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              const next = rovingIndex(event, i, options.length);
              if (next === null) return;
              event.preventDefault();
              onChange(options[next].value);
              buttons.current[next]?.focus();
            }}
          >
            {option.icon}
            <span className="ui-segmented__label" data-label={option.label}>
              {option.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
