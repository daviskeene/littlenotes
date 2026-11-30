import type { HTMLAttributes, ReactNode, Ref } from 'react';
import './ui.css';

export interface FloatingBarProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /**
   * Where the bar floats. `top-start`, `top`, `top-end` and `bottom` fix it
   * to that edge of the viewport (or of the nearest preview frame), clear of
   * the safe areas; `inline` leaves it in the flow for the caller to place.
   */
  placement?: 'top-start' | 'top' | 'top-end' | 'bottom' | 'inline';
  /** Accessible name for the group of controls, when the bar needs one. */
  label?: string;
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
}

/**
 * A pill of translucent material floating over the note, holding a few
 * buttons such as Back, or Preview and Send. It adds no keyboard behaviour of
 * its own: its buttons are reached with Tab in order. Put `IconButton`s
 * (`plain`) and small `.btn`s in it; it keeps their radii concentric.
 */
export function FloatingBar({ placement = 'inline', label, className, children, ref, ...rest }: FloatingBarProps) {
  return (
    <div
      {...rest}
      ref={ref}
      role={label ? 'group' : undefined}
      aria-label={label}
      className={`ui-material ui-floating-bar ui-floating-bar--${placement}${className ? ` ${className}` : ''}`}
    >
      {children}
    </div>
  );
}
