/**
 * Chrome primitives: the quiet, system-typeface controls the editor, home and
 * reader are assembled from. Every primitive takes its accessible names from
 * the caller (normally from `src/copy.ts`) and styles itself from the
 * `--ui-*` tokens in `styles/tokens.css`, so it reads over any note theme.
 */
export { Button, type ButtonProps } from './Button';
export { FloatingBar, type FloatingBarProps } from './FloatingBar';
export { IconButton, type IconButtonProps } from './IconButton';
export { Modal } from './Modal';
export { SegmentedControl, type SegmentedControlProps, type SegmentedOption } from './SegmentedControl';
export { SwapLabel } from './SwapLabel';
export { ToolDock, type ToolDockItem, type ToolDockProps } from './ToolDock';
export { Tray, type TrayProps } from './Tray';
export { usePresence, prefersReducedMotion } from './usePresence';
export { useModal } from './useModal';
