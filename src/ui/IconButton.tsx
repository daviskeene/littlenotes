import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import './ui.css';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> {
  /** Accessible name, required because the button shows only an icon. */
  label: string;
  /** The icon, a Phosphor icon from `@phosphor-icons/react/dist/csr`; sized by the button. */
  icon: ReactNode;
  /**
   * `plain` has no fill until hovered, for buttons inside a bar or tray.
   * `material` floats on its own over the note, in the translucent material.
   * `filled` sits on a surface with a quiet fill.
   */
  variant?: 'plain' | 'material' | 'filled';
  /** `sm` is 30px, `md` 36px, `lg` 44px; all grow to at least 40px under a finger. */
  size?: 'sm' | 'md' | 'lg';
  /** For a toggle: sets `aria-pressed` and draws the pressed state. Omit for a plain action. */
  pressed?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * A round button showing only an icon. It responds on press with a slight
 * scale, gets a fill on hover where there is a hover, and shows the focus ring
 * for the keyboard. Its name comes from `label`, so it is never unnamed.
 */
export function IconButton({
  label,
  icon,
  variant = 'plain',
  size = 'md',
  pressed,
  className,
  type = 'button',
  ref,
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      aria-label={label}
      aria-pressed={pressed}
      className={`ui-icon-button ui-icon-button--${variant} ui-icon-button--${size}${className ? ` ${className}` : ''}`}
    >
      {icon}
    </button>
  );
}
