# Allo

The app's typeface, [Allo](https://allo.joshpuckett.me) by Josh Puckett, cut
down from the `allo-font` package (1.1.1) to what the app draws. Nothing here
is edited by hand: `subset.py` writes every file in this folder except this
note, `OFL.txt` and `og.py`, which writes the faces for link-preview images
(see below).

```sh
python3 -m venv /tmp/fonttools && /tmp/fonttools/bin/pip install fonttools brotli
/tmp/fonttools/bin/python src/fonts/allo/subset.py
```

What it keeps:

- **The variable font with all three axes**: optical size (9 to 32) and
  roundness (`ROND`, 0 to 100) over their full ranges, weight from 400 to
  700, the range the interface and the Plain theme use (see `--ui-weight-*`
  in `src/styles/tokens.css` and Plain in `src/theme/themes.ts`).
- **The obliques at 400, 500, 600 and 700**, the ones italic text at those
  weights resolves to.
- **The OpenType features the stylesheets rely on**: `kern`, `mark`, `mkmk`,
  `ccmp`, `calt`, `case`, `liga`, `clig` and `tnum`.

Each face is split in two. The `-latin` file holds Basic Latin, Latin-1,
Latin Extended-A, accents, general punctuation, currency, arrows and the
symbols the interface uses; the `-rest` file holds every other character
Allo draws (Vietnamese, superscripts, fractions, maths and the rest).
`allo.css` declares both under the family "Allo" with `unicode-range`, so a
page downloads the second only when its text needs it, and a note written
in a language Allo supports still sets entirely in Allo. `vite.config.ts`
preloads `AlloVariable-latin.woff2`, which every page draws with.

## Link-preview faces

The preview images in `server/og/` are drawn by satori, which reads TrueType
but not WOFF2 and cannot choose a point on a variable font's axes. `og.py`
cuts static faces from the package's `AlloVariable.woff2` for it:

| File | Settings | Characters | Size |
|---|---|---|---|
| `server/og/fonts/Allo-Bold.ttf` | weight 700, optical size 32, roundness 50 | everything Allo draws | 98 KB |
| `server/og/fonts/Allo-BoldRound.ttf` | weight 700, optical size 32, roundness 100 | the wordmark's letters | 3 KB |

It also writes `server/og/coverage.ts`, the list of characters
`Allo-Bold.ttf` draws, which the server checks a sender's name against
before drawing it. Hinting and every layout feature but kerning are left
out, since the renderer uses neither.

```sh
/tmp/fonttools/bin/python src/fonts/allo/og.py
```

`vercel.json` bundles the two `.ttf` files into the `api/og` function with
`includeFiles`. `npm run og:static` redraws `public/og.png` and
`public/apple-touch-icon.png` after a change to the design or the favicon.

## Licence

Allo is licensed under the SIL Open Font License 1.1, in `OFL.txt`, which
permits modified versions such as these subsets. The licence names no
Reserved Font Name, so the files keep the family name "Allo".
