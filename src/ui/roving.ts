import type { KeyboardEvent } from 'react';

/**
 * The index the arrow keys, Home and End move to within a row of `count`
 * items, wrapping at the ends, or null for any other key. Rows read left to
 * right, so in a right-to-left page the caller should swap the arrows.
 */
export function rovingIndex(event: KeyboardEvent, current: number, count: number): number | null {
  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (current + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
