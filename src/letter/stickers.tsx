import type { ReactNode } from 'react';
import type { StickerId } from '../core/model';

/**
 * The built-in stickers, drawn as inline SVG.
 *
 * There are two kinds. Objects are things stuck onto the paper (a stamp,
 * tape, a wax seal): each keeps its own fixed colours and, where it is opaque,
 * a white die-cut edge, and the stylesheet gives them a soft shadow, so they
 * separate from any backdrop. Marks are drawn onto the paper (an underline,
 * an arrow, a postmark): they have no fill of their own and take the note's
 * title ink or accent through `currentColor`, so they always read in the
 * note's own colours, light or dark.
 *
 * Each drawing receives an id prefix unique to one placed sticker, for the
 * masks and patterns it defines, since several copies can share a page.
 */

export type StickerKind = 'object' | 'mark';

/** For marks: the theme colour they are drawn in. */
export type StickerTone = 'title' | 'accent';

export interface StickerDef {
  id: StickerId;
  kind: StickerKind;
  tone?: StickerTone;
  /** The drawing's `viewBox` width and height. */
  box: readonly [number, number];
  /** Width a new sticker is placed at, as a fraction of the column. */
  width: number;
  /** Rotation a new sticker is placed at, in degrees, so it looks set down by hand. */
  rotate: number;
  draw: (uid: string) => ReactNode;
}

/** A closed curve through `points`, smoothed with a Catmull-Rom spline, for shapes that should look hand-made. */
function smoothLoop(points: readonly (readonly [number, number])[]): string {
  const n = points.length;
  const at = (i: number) => points[((i % n) + n) % n];
  let d = `M${at(0)[0].toFixed(1)} ${at(0)[1].toFixed(1)}`;
  for (let i = 0; i < n; i += 1) {
    const [x0, y0] = at(i - 1);
    const [x1, y1] = at(i);
    const [x2, y2] = at(i + 1);
    const [x3, y3] = at(i + 2);
    const c1 = [x1 + (x2 - x0) / 6, y1 + (y2 - y0) / 6];
    const c2 = [x2 - (x3 - x1) / 6, y2 - (y3 - y1) / 6];
    d += ` C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }
  return `${d}Z`;
}

/** Points around a circle at radii that wobble by a fixed pattern, so every seal is the same uneven blob. */
function wobble(cx: number, cy: number, r: number, offsets: readonly number[]): [number, number][] {
  return offsets.map((offset, i) => {
    const angle = (i / offsets.length) * Math.PI * 2;
    return [cx + Math.cos(angle) * (r + offset), cy + Math.sin(angle) * (r + offset)];
  });
}

function starPoints(cx: number, cy: number, outer: number, inner: number, points = 5): string {
  const out: string[] = [];
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / points;
    out.push(`${(cx + Math.cos(angle) * r).toFixed(1)},${(cy + Math.sin(angle) * r).toFixed(1)}`);
  }
  return out.join(' ');
}

/** A strip of washi tape with torn ends. */
const TAPE =
  'M3 0H117L120 4L116.5 8.5L120 13L116 17L120 21.5L116.5 26L120 30L117 34H3L0 30L3.5 25.5L0 21L4 17L0 12.5L3.5 8L0 4Z';

const SEAL_EDGE = smoothLoop(wobble(50, 50, 44, [2, -1, 3, 0, -2, 2, 1, -2, 3, -1, 1, 3, -2, 0, 2, -1, 3, 0]));
const STAR = starPoints(50, 53, 45, 19);
const STAR_INNER = starPoints(50, 53, 33, 14);

/** Perforation holes along a stamp's edges, 10 units apart. */
function perforations(width: number, height: number): ReactNode[] {
  const holes: ReactNode[] = [];
  for (let x = 5; x < width; x += 10) {
    holes.push(<circle key={`t${x}`} cx={x} cy={0} r={3.6} />, <circle key={`b${x}`} cx={x} cy={height} r={3.6} />);
  }
  for (let y = 5; y < height; y += 10) {
    holes.push(<circle key={`l${y}`} cx={0} cy={y} r={3.6} />, <circle key={`r${y}`} cx={width} cy={y} r={3.6} />);
  }
  return holes;
}

/** Stroke settings shared by every hand-drawn mark. */
const PEN = {
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

export const STICKERS: readonly StickerDef[] = [
  {
    id: 'stamp',
    kind: 'object',
    box: [100, 120],
    width: 0.13,
    rotate: 4,
    draw: (uid) => (
      <>
        <defs>
          <mask id={`${uid}-perf`}>
            <rect width="100" height="120" fill="#fff" />
            <g fill="#000">{perforations(100, 120)}</g>
          </mask>
          <clipPath id={`${uid}-art`}>
            <rect x="11" y="11" width="78" height="98" />
          </clipPath>
        </defs>
        <rect width="100" height="120" fill="#FBF7EE" mask={`url(#${uid}-perf)`} />
        <g clipPath={`url(#${uid}-art)`}>
          <rect x="11" y="11" width="78" height="98" fill="#F2E3C6" />
          <circle cx="50" cy="66" r="21" fill="#D6563A" />
          <rect x="11" y="70" width="78" height="40" fill="#284777" />
          <path d="M22 80h22M52 80h24M30 89h30M18 98h20M48 98h28" stroke="#F2E3C6" strokeWidth="2" strokeLinecap="round" />
        </g>
        <rect x="11" y="11" width="78" height="98" fill="none" stroke="#284777" strokeWidth="1.2" />
      </>
    ),
  },
  {
    id: 'airmail',
    kind: 'object',
    box: [120, 70],
    width: 0.22,
    rotate: -5,
    draw: (uid) => (
      <>
        <defs>
          <pattern id={`${uid}-stripes`} width="32" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="8" height="16" fill="#C9353A" />
            <rect x="8" width="8" height="16" fill="#FFFFFF" />
            <rect x="16" width="8" height="16" fill="#2C4B98" />
            <rect x="24" width="8" height="16" fill="#FFFFFF" />
          </pattern>
        </defs>
        <rect width="120" height="70" rx="3" fill={`url(#${uid}-stripes)`} />
        <rect x="8" y="8" width="104" height="54" rx="1.5" fill="#FFFDF7" />
        <text
          x="60"
          y="35"
          textAnchor="middle"
          fontFamily="'Helvetica Neue', Helvetica, Arial, sans-serif"
          fontSize="14"
          fontWeight="700"
          letterSpacing="2.2"
          fill="#2C4B98"
        >
          PAR AVION
        </text>
        <text
          x="60"
          y="50"
          textAnchor="middle"
          fontFamily="'Helvetica Neue', Helvetica, Arial, sans-serif"
          fontSize="8.5"
          fontWeight="600"
          letterSpacing="2.4"
          fill="#C9353A"
        >
          BY AIR MAIL
        </text>
      </>
    ),
  },
  {
    id: 'tape',
    kind: 'object',
    box: [120, 34],
    width: 0.24,
    rotate: -7,
    draw: (uid) => (
      <>
        <defs>
          <pattern id={`${uid}-pin`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
            <rect width="1.4" height="6" fill="#FFFFFF" fillOpacity="0.4" />
          </pattern>
          <clipPath id={`${uid}-strip`}>
            <path d={TAPE} />
          </clipPath>
        </defs>
        <path d={TAPE} fill="#9DB7CC" fillOpacity="0.9" />
        <rect width="120" height="34" fill={`url(#${uid}-pin)`} clipPath={`url(#${uid}-strip)`} />
      </>
    ),
  },
  {
    id: 'seal',
    kind: 'object',
    box: [100, 100],
    width: 0.11,
    rotate: 0,
    draw: () => (
      <>
        <path d={SEAL_EDGE} fill="#9C1F2C" />
        <circle cx="50" cy="50" r="29" fill="#B12B3A" stroke="#7C1420" strokeWidth="3" />
        <g {...PEN} stroke="#7C1420" strokeWidth="3.4">
          <path d="M50 34V66M34 50H66M39 39L61 61M61 39L39 61" />
        </g>
        <circle cx="50" cy="50" r="5" fill="#B12B3A" />
        <path d="M24 34C28 26 35 21 43 19" {...PEN} stroke="#FFFFFF" strokeOpacity="0.28" strokeWidth="4" />
      </>
    ),
  },
  {
    id: 'goldStar',
    kind: 'object',
    box: [100, 100],
    width: 0.1,
    rotate: -6,
    draw: () => (
      <>
        <polygon points={STAR} fill="#D9951A" stroke="#FFFFFF" strokeWidth="8" strokeLinejoin="round" paintOrder="stroke" />
        <polygon points={STAR_INNER} fill="#EBB338" />
        {/* A deep bronze rim, so the star keeps its shape on a gold or yellow ground where its fill blends in. */}
        <polygon points={STAR} fill="none" stroke="#8A5A0B" strokeWidth="3" strokeLinejoin="round" />
      </>
    ),
  },
  {
    id: 'heart',
    kind: 'object',
    box: [100, 92],
    width: 0.1,
    rotate: 6,
    draw: () => (
      <>
        <path
          d="M50 85C21 64 7 47 8.5 29C10 13 25 4.5 38 8C45 10 49 16 50.5 22C52.5 14 58.5 7 69 6C83 5 94 16.5 92 33C90 52 72 69 50 85Z"
          fill="#DE5039"
          stroke="#FFFFFF"
          strokeWidth="7"
          strokeLinejoin="round"
          paintOrder="stroke"
        />
        <path d="M22 26C24 19 29 16 34 16" {...PEN} stroke="#FFFFFF" strokeOpacity="0.35" strokeWidth="4" />
      </>
    ),
  },
  {
    id: 'daisy',
    kind: 'object',
    box: [100, 100],
    width: 0.11,
    rotate: 0,
    draw: () => (
      <>
        <g fill="#FFFFFF" stroke="#E2D7C3" strokeWidth="1.5">
          {Array.from({ length: 10 }, (_, i) => (
            <ellipse key={i} cx="50" cy="27" rx="10.5" ry="23" transform={`rotate(${i * 36} 50 50)`} />
          ))}
        </g>
        <circle cx="50" cy="50" r="13" fill="#E6A632" stroke="#CC8A1E" strokeWidth="1.5" />
      </>
    ),
  },
  {
    id: 'postmark',
    kind: 'mark',
    tone: 'title',
    box: [130, 64],
    width: 0.26,
    rotate: -6,
    draw: () => (
      <g {...PEN} strokeOpacity="0.85">
        <circle cx="32" cy="32" r="27" strokeWidth="2.6" />
        <circle cx="32" cy="32" r="19.5" strokeWidth="1.3" />
        <path d="M22 26H42M19 32H45M24 38H40" strokeWidth="2.2" />
        <path
          d="M66 16C72 11 78 21 84 16S96 11 102 16S114 21 124 15M66 28C72 23 78 33 84 28S96 23 102 28S114 33 124 27M66 40C72 35 78 45 84 40S96 35 102 40S114 45 124 39M66 52C72 47 78 57 84 52S96 47 102 52S114 57 124 51"
          strokeWidth="2.4"
        />
      </g>
    ),
  },
  {
    id: 'underline',
    kind: 'mark',
    tone: 'accent',
    box: [120, 24],
    width: 0.34,
    rotate: -2,
    draw: () => (
      <g {...PEN} strokeWidth="3.6">
        <path d="M4 9C32 5.5 72 4.5 116 7.5" />
        <path d="M16 18C44 14.5 78 14 106 16.5" />
      </g>
    ),
  },
  {
    id: 'arrow',
    kind: 'mark',
    tone: 'title',
    box: [100, 72],
    width: 0.16,
    rotate: 0,
    draw: () => (
      <g {...PEN} strokeWidth="3.4">
        <path d="M8 62C14 34 38 16 66 15C74 14.7 81 16 88 19" />
        <path d="M74 7.5L89 19L75 31" />
      </g>
    ),
  },
  {
    id: 'circle',
    kind: 'mark',
    tone: 'accent',
    box: [120, 72],
    width: 0.3,
    rotate: -3,
    draw: () => (
      <path
        {...PEN}
        strokeWidth="3"
        d="M72 9C36 5 7 19 8 38C9 58 48 67 84 61C111 56 119 35 103 20C89 8 58 6 38 13"
      />
    ),
  },
  {
    id: 'burst',
    kind: 'mark',
    tone: 'accent',
    box: [100, 100],
    width: 0.13,
    rotate: 0,
    draw: () => (
      <g {...PEN} strokeWidth="4.2">
        {Array.from({ length: 10 }, (_, i) => {
          const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
          const inner = 20;
          const outer = i % 2 === 0 ? 45 : 36;
          return (
            <line
              key={i}
              x1={(50 + Math.cos(angle) * inner).toFixed(1)}
              y1={(50 + Math.sin(angle) * inner).toFixed(1)}
              x2={(50 + Math.cos(angle) * outer).toFixed(1)}
              y2={(50 + Math.sin(angle) * outer).toFixed(1)}
            />
          );
        })}
      </g>
    ),
  },
  {
    id: 'exclaim',
    kind: 'mark',
    tone: 'title',
    box: [64, 100],
    width: 0.07,
    rotate: 6,
    draw: () => (
      <g fill="currentColor" transform="skewX(-8) translate(10 0)">
        <path d="M12 6H27L22.5 68H16.5Z" />
        <circle cx="19.5" cy="84" r="7" />
        <path d="M36 6H51L46.5 68H40.5Z" />
        <circle cx="43.5" cy="84" r="7" />
      </g>
    ),
  },
  {
    id: 'xo',
    kind: 'mark',
    tone: 'accent',
    box: [120, 64],
    width: 0.16,
    rotate: -4,
    draw: () => (
      <g {...PEN} strokeWidth="6">
        <path d="M12 14L42 51M42 14L13 52" />
        <ellipse cx="82" cy="33" rx="22" ry="19.5" transform="rotate(-12 82 33)" />
      </g>
    ),
  },
];

const BY_ID = new Map<StickerId, StickerDef>(STICKERS.map((def) => [def.id, def]));

export function stickerDef(id: StickerId): StickerDef {
  const def = BY_ID.get(id);
  if (!def) throw new Error(`Unknown sticker ${id}`);
  return def;
}

/** Height over width of a sticker's drawing. */
export function stickerAspect(id: StickerId): number {
  const [w, h] = stickerDef(id).box;
  return h / w;
}

/** A sticker's drawing as an `<svg>` filling its box, hidden from assistive technology (its holder names it). */
export function StickerArt({ id, uid, className }: { id: StickerId; uid: string; className?: string }) {
  const def = stickerDef(id);
  const [w, h] = def.box;
  return (
    <svg
      className={className}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
      focusable="false"
      data-kind={def.kind}
      data-tone={def.tone}
    >
      {def.draw(uid)}
    </svg>
  );
}
