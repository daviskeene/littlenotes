import { useEffect, useState } from 'react';

/**
 * Keeps an element mounted for `exitMs` after `open` turns false, so it can
 * play its exit. Entering needs no help: the element mounts with its open
 * styles and CSS `@starting-style` animates it in. While the element stays
 * mounted, flipping `open` back and forth only changes its `data-open`
 * attribute, so CSS transitions retarget from wherever they are instead of
 * restarting.
 */
export function usePresence(open: boolean, exitMs: number): boolean {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [open, exitMs]);
  return open || mounted;
}

/** True while the reader has asked for reduced motion; read once per call, for choosing exit timings. */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
