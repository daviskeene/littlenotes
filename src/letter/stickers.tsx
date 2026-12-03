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
const SUN_RAYS = smoothLoop(
  wobble(
    50,
    50,
    35,
    Array.from({ length: 24 }, (_, i) => (i % 2 === 0 ? 7.5 : -3)),
  ),
);
const SMILEY_RING = smoothLoop(wobble(50, 50, 40, [1.5, -1, 1, -1.5, 1.5, -0.5, 1, -1, 1.5, -1.5, 0.5, -1]));
const CLOVER_LEAF = 'M50 46C44 36 33 26 36 16C38.5 9 47 9 50 17C53 9 61.5 9 64 16C67 26 56 36 50 46Z';
const CRESCENT = 'M63.2 19.4A36 36 0 1 0 78.5 71.1A29 29 0 0 1 63.2 19.4Z';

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
    id: 'sun',
    kind: 'object',
    box: [100, 100],
    width: 0.11,
    rotate: 5,
    draw: () => (
      <>
        <path
          d={SUN_RAYS}
          fill="#EDAE28"
          stroke="#FFFFFF"
          strokeWidth="8"
          strokeLinejoin="round"
          paintOrder="stroke"
        />
        {/* Deep amber rim so the sun stays crisp on yellow or buttercream notes. */}
        <path d={SUN_RAYS} fill="none" stroke="#9C5D0E" strokeWidth="2.4" strokeLinejoin="round" />
        <circle cx="50" cy="50" r="22" fill="#FFD65A" stroke="#C97F12" strokeWidth="1.6" />
        <path d="M38 41C41 36 46 33.5 52 33.5" {...PEN} stroke="#FFFFFF" strokeOpacity="0.55" strokeWidth="3.2" />
      </>
    ),
  },
  {
    id: 'moon',
    kind: 'object',
    box: [100, 100],
    width: 0.11,
    rotate: -7,
    draw: () => (
      <>
        <path
          d={CRESCENT}
          fill="#F7DF8D"
          stroke="#FFFFFF"
          strokeWidth="8.5"
          strokeLinejoin="round"
          paintOrder="stroke"
        />
        <path d={CRESCENT} fill="none" stroke="#2C365E" strokeWidth="2.4" strokeLinejoin="round" />
        <path d="M24 44C23 55 27 66 36 73" {...PEN} stroke="#FFFFFF" strokeOpacity="0.5" strokeWidth="3.2" />
        <path
          d="M74 25C74.8 31 76.2 33 83 34C76.2 35 74.8 37 74 43C73.2 37 71.8 35 65 34C71.8 33 73.2 31 74 25Z"
          fill="#F0B232"
          stroke="#FFFFFF"
          strokeWidth="5"
          strokeLinejoin="round"
          paintOrder="stroke"
        />
        <path
          d="M74 25C74.8 31 76.2 33 83 34C76.2 35 74.8 37 74 43C73.2 37 71.8 35 65 34C71.8 33 73.2 31 74 25Z"
          fill="none"
          stroke="#2C365E"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M86 43C86.5 46.8 87.4 48 91.5 48.5C87.4 49 86.5 50.2 86 54C85.5 50.2 84.6 49 80.5 48.5C84.6 48 85.5 46.8 86 43Z"
          fill="#F0B232"
          stroke="#FFFFFF"
          strokeWidth="4.5"
          strokeLinejoin="round"
          paintOrder="stroke"
        />
        <path
          d="M86 43C86.5 46.8 87.4 48 91.5 48.5C87.4 49 86.5 50.2 86 54C85.5 50.2 84.6 49 80.5 48.5C84.6 48 85.5 46.8 86 43Z"
          fill="none"
          stroke="#2C365E"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      </>
    ),
  },
  {
    id: 'cake',
    kind: 'object',
    box: [104, 112],
    width: 0.13,
    rotate: -4,
    draw: () => (
      <>
        {/* Unified white die-cut silhouette behind the slice and lit candle. */}
        <g fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="10" strokeLinejoin="round" strokeLinecap="round">
          <path d="M16 58L76 38C83 43 87 50 87 58V95C87 98 84 100 80 100H22C18 100 16 98 16 95Z" />
          <rect x="49" y="22" width="10" height="25" rx="2" />
          <path d="M54 6C59 12 60 17 54 20C48 17 49 12 54 6Z" />
        </g>
        {/* Sponge body and jam/cream layers. */}
        <path
          d="M16 58H87V95C87 98 84 100 80 100H22C18 100 16 98 16 95Z"
          fill="#F5D48E"
        />
        <rect x="16" y="72" width="71" height="5.5" fill="#FFF8EC" />
        <rect x="16" y="77.5" width="71" height="6.5" fill="#D94B5A" />
        {/* Strawberry frosting top and front drip. */}
        <path d="M16 58L76 38C83 43 87 50 87 58Z" fill="#F6B8C6" />
        <path
          d="M16 58H87V63C82 67 76 66 72 61C67 67 60 68 55 62C49 69 41 68 37 61C31 68 22 67 16 62Z"
          fill="#F6B8C6"
        />
        {/* Sprinkles. */}
        <g strokeLinecap="round" strokeWidth="2.6">
          <line x1="36" y1="53" x2="41" y2="51" stroke="#2D63B8" />
          <line x1="65" y1="47" x2="70" y2="49" stroke="#3A9A6C" />
          <line x1="72" y1="53" x2="77" y2="52" stroke="#E89B2D" />
          <line x1="46" y1="54" x2="50" y2="55" stroke="#D94B5A" />
        </g>
        {/* Crisp ink outline on the cake. */}
        <path
          d="M16 58L76 38C83 43 87 50 87 58V95C87 98 84 100 80 100H22C18 100 16 98 16 95Z"
          fill="none"
          stroke="#5C3522"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path
          d="M16 62C22 67 31 68 37 61C41 68 49 69 55 62C60 68 67 67 72 61C76 66 82 67 87 63"
          fill="none"
          stroke="#5C3522"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Striped candle and flame. */}
        <rect x="49" y="22" width="10" height="24" rx="2" fill="#FFFDF8" stroke="#5C3522" strokeWidth="2" />
        <path d="M50 30L58 26M50 38L58 34M51 45L58 41.5" stroke="#D94B5A" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M54 22V19" stroke="#5C3522" strokeWidth="1.8" strokeLinecap="round" />
        <path
          d="M54 6C59 12 60 17 54 20C48 17 49 12 54 6Z"
          fill="#F5A623"
          stroke="#B86B0A"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path d="M54 11C56.2 14 56.5 16.8 54 18.2C51.5 16.8 51.8 14 54 11Z" fill="#FFF3B0" />
      </>
    ),
  },
  {
    id: 'ribbon',
    kind: 'object',
    box: [116, 94],
    width: 0.14,
    rotate: 5,
    draw: () => (
      <>
        {/* Unified white die-cut border behind loops, tails and knot. */}
        <g fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="9" strokeLinejoin="round">
          <path d="M52 46C44 60 36 73 24 84L36 78L42 87C49 74 54 60 56 48Z" />
          <path d="M64 46C72 60 80 73 92 84L80 78L74 87C67 74 62 60 60 48Z" />
          <path d="M54 38C40 16 14 14 14 36C14 54 38 56 54 45Z" />
          <path d="M62 38C76 16 102 14 102 36C102 54 78 56 62 45Z" />
          <rect x="49" y="32" width="18" height="20" rx="8" />
        </g>
        {/* Trailing ribbon tails. */}
        <path
          d="M52 46C44 60 36 73 24 84L36 78L42 87C49 74 54 60 56 48Z"
          fill="#C93B47"
          stroke="#871E2A"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path
          d="M64 46C72 60 80 73 92 84L80 78L74 87C67 74 62 60 60 48Z"
          fill="#C93B47"
          stroke="#871E2A"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        {/* Plush bow loops. */}
        <path
          d="M54 38C40 16 14 14 14 36C14 54 38 56 54 45Z"
          fill="#DE4D59"
          stroke="#871E2A"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path
          d="M62 38C76 16 102 14 102 36C102 54 78 56 62 45Z"
          fill="#DE4D59"
          stroke="#871E2A"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        {/* Interior loop creases and satin gleam. */}
        <path d="M47 41C38 35 28 34 24 38C28 43 38 45 47 43Z" fill="#9E2531" />
        <path d="M69 41C78 35 88 34 92 38C88 43 78 45 69 43Z" fill="#9E2531" />
        <path d="M23 28C28 23 36 23 44 29" {...PEN} stroke="#FFFFFF" strokeOpacity="0.38" strokeWidth="2.8" />
        <path d="M93 28C88 23 80 23 72 29" {...PEN} stroke="#FFFFFF" strokeOpacity="0.38" strokeWidth="2.8" />
        {/* Center knot. */}
        <rect x="49" y="32" width="18" height="20" rx="8" fill="#E35662" stroke="#871E2A" strokeWidth="2.2" />
      </>
    ),
  },
  {
    id: 'clover',
    kind: 'object',
    box: [100, 108],
    width: 0.11,
    rotate: -6,
    draw: () => (
      <>
        {/* Unified white die-cut backing behind stem and four leaves. */}
        <g fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="9" strokeLinejoin="round" strokeLinecap="round">
          <path d="M50 48C50 67 54 84 65 98" fill="none" strokeWidth="14" />
          {[0, 90, 180, 270].map((deg) => (
            <path key={deg} d={CLOVER_LEAF} transform={`rotate(${deg} 50 46)`} />
          ))}
        </g>
        {/* Curved stem. */}
        <path d="M50 48C50 67 54 84 65 98" {...PEN} stroke="#2E6E3E" strokeWidth="5.4" />
        <path d="M50 48C50 67 54 84 65 98" {...PEN} stroke="#4C9C5E" strokeWidth="2.2" />
        {/* Four heart-shaped leaves with pale midribs. */}
        {[0, 90, 180, 270].map((deg, i) => (
          <g key={deg} transform={`rotate(${deg} 50 46)`}>
            <path
              d={CLOVER_LEAF}
              fill={i % 2 === 0 ? '#4B9B5B' : '#59AD68'}
              stroke="#255C32"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path d="M50 42V22" {...PEN} stroke="#B6E6BE" strokeOpacity="0.7" strokeWidth="1.8" />
          </g>
        ))}
        <circle cx="50" cy="46" r="3.4" fill="#3B834A" />
      </>
    ),
  },
  {
    id: 'coffee',
    kind: 'object',
    box: [106, 112],
    width: 0.12,
    rotate: 4,
    draw: (uid) => (
      <>
        <defs>
          <clipPath id={`${uid}-mug`}>
            <path d="M18 42H74V82C74 94 64 102 46 102C28 102 18 94 18 82Z" />
          </clipPath>
        </defs>
        {/* Unified white die-cut backing behind mug, handle and rising steam. */}
        <g fill="#FFFFFF" stroke="#FFFFFF" strokeLinejoin="round" strokeLinecap="round">
          <path d="M73 53C91 53 93 78 73 80" fill="none" strokeWidth="17" />
          <path d="M18 42H74V82C74 94 64 102 46 102C28 102 18 94 18 82Z" strokeWidth="9" />
          <ellipse cx="46" cy="42" rx="28" ry="8.5" strokeWidth="9" />
          <path d="M36 28C32 21 40 17 36 10M56 26C52 19 60 15 56 8" fill="none" strokeWidth="9" />
        </g>
        {/* Steam wisps. */}
        <path
          d="M36 28C32 21 40 17 36 10M56 26C52 19 60 15 56 8"
          {...PEN}
          stroke="#9E8572"
          strokeWidth="2.8"
        />
        {/* Ceramic handle. */}
        <path d="M73 53C91 53 93 78 73 80" {...PEN} stroke="#3D2317" strokeWidth="9" />
        <path d="M73 53C91 53 93 78 73 80" {...PEN} stroke="#FAF3E4" strokeWidth="4.6" />
        {/* Mug body and terracotta band. */}
        <path d="M18 42H74V82C74 94 64 102 46 102C28 102 18 94 18 82Z" fill="#FAF3E4" />
        <g clipPath={`url(#${uid}-mug)`}>
          <rect x="16" y="60" width="60" height="22" fill="#D6653E" />
          <path
            d="M46 77C40.5 72.5 38 69.3 38.4 66.2C38.8 63.4 41.6 62 44 63.2C45.1 63.8 45.7 64.8 46 65.8C46.3 64.8 46.9 63.8 48 63.2C50.4 62 53.2 63.4 53.6 66.2C54 69.3 51.5 72.5 46 77Z"
            fill="#FAF3E4"
          />
        </g>
        <path
          d="M18 42H74V82C74 94 64 102 46 102C28 102 18 94 18 82Z"
          fill="none"
          stroke="#3D2317"
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        {/* Rim and dark coffee surface. */}
        <ellipse cx="46" cy="42" rx="28" ry="8.5" fill="#FAF3E4" stroke="#3D2317" strokeWidth="2.4" />
        <ellipse cx="46" cy="42.5" rx="22.5" ry="5.5" fill="#4E2E1E" />
        <path d="M33 42.5C39 40 48 40 54 42" {...PEN} stroke="#C99A6B" strokeOpacity="0.7" strokeWidth="2" />
      </>
    ),
  },
  {
    id: 'cassette',
    kind: 'object',
    box: [128, 86],
    width: 0.21,
    rotate: -5,
    draw: (uid) => (
      <>
        <defs>
          <clipPath id={`${uid}-label`}>
            <rect x="15" y="14" width="98" height="44" rx="4" />
          </clipPath>
        </defs>
        {/* Shell with white die-cut edge. */}
        <rect
          x="8"
          y="8"
          width="112"
          height="70"
          rx="8"
          fill="#272C3B"
          stroke="#FFFFFF"
          strokeWidth="8"
          strokeLinejoin="round"
          paintOrder="stroke"
        />
        <rect x="8" y="8" width="112" height="70" rx="8" fill="none" stroke="#151822" strokeWidth="1.6" />
        {/* Retro cream label with stripes. */}
        <g clipPath={`url(#${uid}-label)`}>
          <rect x="15" y="14" width="98" height="44" fill="#FBF4E2" />
          <rect x="15" y="25" width="98" height="5" fill="#DF583E" />
          <rect x="15" y="30" width="98" height="4" fill="#3D7CC4" />
          <path d="M24 20.5H62M76 20.5H104" stroke="#C8BC9F" strokeWidth="1.8" strokeLinecap="round" />
        </g>
        {/* Recessed tape window and spool reels. */}
        <rect x="30" y="36" width="68" height="19" rx="9.5" fill="#171B26" />
        <rect x="49" y="40" width="30" height="11" rx="2" fill="#4F372A" />
        <circle cx="44" cy="45.5" r="7" fill="#FBF4E2" />
        <circle cx="44" cy="45.5" r="3" fill="#272C3B" />
        <circle cx="84" cy="45.5" r="7" fill="#FBF4E2" />
        <circle cx="84" cy="45.5" r="3" fill="#272C3B" />
        {/* Bottom bridge and corner screws. */}
        <path d="M32 78L37 64H91L96 78Z" fill="#1B1F2B" stroke="#3B4257" strokeWidth="1.2" strokeLinejoin="round" />
        <circle cx="44" cy="71.5" r="2.2" fill="#9AA3B8" />
        <circle cx="84" cy="71.5" r="2.2" fill="#9AA3B8" />
        <circle cx="56" cy="72.5" r="1.6" fill="#6D768C" />
        <circle cx="72" cy="72.5" r="1.6" fill="#6D768C" />
        <circle cx="14" cy="14" r="1.6" fill="#7D869C" />
        <circle cx="114" cy="14" r="1.6" fill="#7D869C" />
        <circle cx="14" cy="72" r="1.6" fill="#7D869C" />
        <circle cx="114" cy="72" r="1.6" fill="#7D869C" />
      </>
    ),
  },
  {
    id: 'envelope',
    kind: 'object',
    box: [120, 88],
    width: 0.15,
    rotate: 5,
    draw: () => (
      <>
        <rect
          x="8"
          y="10"
          width="104"
          height="68"
          rx="5"
          fill="#FBF6EA"
          stroke="#FFFFFF"
          strokeWidth="8"
          strokeLinejoin="round"
          paintOrder="stroke"
        />
        {/* Bottom fold seams. */}
        <path d="M10 76L50 44M110 76L70 44" stroke="#D2C3A8" strokeWidth="1.8" strokeLinecap="round" />
        {/* Top flap. */}
        <path
          d="M10 12L60 50L110 12Z"
          fill="#F2E7D3"
          stroke="#B8A68B"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        {/* Crisp outer paper edge. */}
        <rect x="8" y="10" width="104" height="68" rx="5" fill="none" stroke="#B8A68B" strokeWidth="2" />
        {/* Crimson heart seal. */}
        <path
          d="M60 61C50.5 53.5 46 47.8 46.6 42C47.2 36.8 52 34.4 56 36.4C58 37.4 59.4 39.2 60 41.2C60.6 39.2 62 37.4 64 36.4C68 34.4 72.8 36.8 73.4 42C74 47.8 69.5 53.5 60 61Z"
          fill="#D64045"
          stroke="#9E2328"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path d="M51 42C51.6 39.8 53.2 38.8 55 39" {...PEN} stroke="#FFFFFF" strokeOpacity="0.45" strokeWidth="2" />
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
  {
    id: 'sparkles',
    kind: 'mark',
    tone: 'accent',
    box: [100, 100],
    width: 0.12,
    rotate: -4,
    draw: () => (
      <g {...PEN} strokeWidth="3.4">
        <path d="M44 18C45.5 39 48 48.5 72 54C48 59.5 45.5 69 44 88C42.5 69 40 59.5 16 54C40 48.5 42.5 39 44 18Z" />
        <path d="M76 11C77 20 78.5 24 89 26C78.5 28 77 32 76 41C75 32 73.5 28 63 26C73.5 24 75 20 76 11Z" />
        <path d="M78 68V84M70 76H86" strokeWidth="3" />
      </g>
    ),
  },
  {
    id: 'squiggle',
    kind: 'mark',
    tone: 'accent',
    box: [130, 28],
    width: 0.32,
    rotate: -1,
    draw: () => (
      <path
        {...PEN}
        strokeWidth="4.2"
        d="M6 16C15 6 24 6 33 15C42 24 51 24 60 14C69 5 78 5 87 15C96 24 105 24 114 14C118 10 121 9 124 11"
      />
    ),
  },
  {
    id: 'hearts',
    kind: 'mark',
    tone: 'accent',
    box: [100, 96],
    width: 0.12,
    rotate: 4,
    draw: () => (
      <g {...PEN} strokeWidth="3.4">
        <path
          d="M36 84C20 73 12 63 13 53C14 44 22 40 29 43C33 45 35 48 36 51C37.5 47 40.5 43.5 46 43C54 42.5 60 49 58 58C56 68 47 76 36 84Z"
          transform="rotate(-8 36 64)"
        />
        <path
          d="M73 56C63 49 58 43 59 36C60 30 65 27.5 70 29.5C72.5 30.5 74 32.8 74.5 35C75.5 32.5 77.5 30 81 29.5C86.5 29 90.5 33.5 89 39.5C87.5 46 81 51 73 56Z"
          transform="rotate(10 74 42)"
        />
        <path
          d="M41 31C35.5 27 32.5 23.5 33 19.5C33.5 16 36.5 14.5 39 15.8C40.5 16.5 41.2 17.8 41.5 19C42 17.5 43.2 16.2 45.2 16C48.5 15.8 50.8 18.2 50 21.8C49 25.5 45.5 28.5 41 31Z"
          strokeWidth="3"
          transform="rotate(-12 41 23)"
        />
      </g>
    ),
  },
  {
    id: 'smiley',
    kind: 'mark',
    tone: 'title',
    box: [100, 100],
    width: 0.11,
    rotate: -5,
    draw: () => (
      <>
        <path d={SMILEY_RING} {...PEN} strokeWidth="3.8" />
        <circle cx="36" cy="40" r="3.6" fill="currentColor" />
        <circle cx="64" cy="39" r="3.6" fill="currentColor" />
        <path d="M31 58C38 71 62 71 70 57" {...PEN} strokeWidth="3.8" />
      </>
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
