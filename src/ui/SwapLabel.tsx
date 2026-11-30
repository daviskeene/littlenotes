/**
 * Two labels stacked in one grid cell, so a button keeps the width of its
 * longer label while switching between them, such as "Send letter" and
 * "Sending…". The hidden one stays out of the accessibility tree.
 */
export function SwapLabel({ show, a, b }: { show: 'a' | 'b'; a: string; b: string }) {
  return (
    <span className="swap">
      <span className={show === 'a' ? 'swap__on' : 'swap__off'} aria-hidden={show !== 'a'}>
        {a}
      </span>
      <span className={show === 'b' ? 'swap__on' : 'swap__off'} aria-hidden={show !== 'b'}>
        {b}
      </span>
    </span>
  );
}
