import type { IconWeight } from '@phosphor-icons/react/dist/lib/types';

/**
 * The one weight every interface icon is drawn at, and `fill`, which only the
 * selected dock item uses. These are the only weights the production build
 * keeps in each Phosphor icon (see `phosphorWeights` in vite.config.ts), so
 * an icon drawn at any other weight renders empty there.
 */
export const ICON_WEIGHT: IconWeight = 'bold';
export const ICON_WEIGHTS_USED: readonly IconWeight[] = [ICON_WEIGHT, 'fill'];
