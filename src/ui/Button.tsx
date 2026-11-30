import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import './ui.css';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary` is the one main action on a surface; `secondary` a filled lesser one; `quiet` has no fill until hovered. */
  variant?: 'primary' | 'secondary' | 'quiet';
  /** `sm` for dense bars; `md` everywhere else. */
  size?: 'sm' | 'md';
  /** Draws a destructive action in the danger colour. */
  danger?: boolean;
  /** An icon before the label. */
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * A pill-shaped text button, the component form of the `.btn` classes in
 * `styles/controls.css`. Use `aria-busy` while its action runs and
 * `SwapLabel` to change its words without changing its width.
 */
export function Button({
  variant = 'secondary',
  size = 'md',
  danger = false,
  icon,
  className,
  type = 'button',
  children,
  ref,
  ...rest
}: ButtonProps) {
  const classes = ['btn', `btn-${variant}`, size === 'sm' && 'btn-sm', danger && 'btn-danger', className]
    .filter(Boolean)
    .join(' ');
  return (
    <button {...rest} ref={ref} type={type} className={classes}>
      {icon}
      {children}
    </button>
  );
}
