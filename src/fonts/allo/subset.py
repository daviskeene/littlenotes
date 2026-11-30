"""
Builds the Allo files the app serves from the `allo-font` package.

Run from the repository root, with fontTools and brotli installed somewhere
outside the repository (a throwaway virtualenv will do):

    python3 -m venv /tmp/fonttools && /tmp/fonttools/bin/pip install fonttools brotli
    /tmp/fonttools/bin/python src/fonts/allo/subset.py

It writes, next to this script, every face in two files: `-latin` with the
characters the interface and most notes use, and `-rest` with every other
character the font draws, and `allo.css`, which declares both under the
family "Allo" with `unicode-range`, so a browser downloads the second file
only for text that needs it.
"""

import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = os.path.join(HERE, '..', '..', '..', 'node_modules', 'allo-font', 'fonts', 'webfonts')

# Basic Latin, Latin-1 Supplement, Latin Extended-A, the Romanian and Livonian
# letters of Extended-B, spacing and combining accents, general punctuation,
# currency, numero and trade mark, arrows, minus and division slash.
LATIN = (
    'U+0000-00FF, U+0100-017F, U+0192, U+0218-021B, U+0237, U+02BB-02BC, U+02C6-02C7, '
    'U+02D8-02DD, U+0300-036F, U+2000-206F, U+20A0-20CF, U+2116, U+2122, U+2190-21FF, '
    'U+2212, U+2215, U+FEFF, U+FFFD'
)

# The OpenType features the stylesheets rely on: kerning and mark placement,
# contextual and case-sensitive forms, the standard ligatures, `clig` (which
# tokens.css turns off, so it is kept to stay switchable) and tabular figures.
FEATURES = ['kern', 'mark', 'mkmk', 'ccmp', 'calt', 'case', 'liga', 'clig', 'tnum']

# The interface and the Plain theme draw Allo at weights from 400 (text) to
# 700 (titles and bold), so the variable file keeps its weight axis over that
# range only; optical size and roundness keep their full ranges.
WEIGHTS = (400, 700)

# The obliques are static, one file per weight; these are the ones a weight
# from 400 to 700 resolves to.
OBLIQUES = {
    'Allo-Oblique': 400,
    'Allo-MediumOblique': 500,
    'Allo-SemiBoldOblique': 600,
    'Allo-BoldOblique': 700,
}


def codepoints(spec):
    return set(subset.parse_unicodes(spec.replace(',', ' ')))


def ranges(points):
    """`unicode-range` text for a set of code points, runs collapsed."""
    out = []
    run = []
    for cp in sorted(points):
        if run and cp == run[-1] + 1:
            run.append(cp)
            continue
        if run:
            out.append(run)
        run = [cp]
    if run:
        out.append(run)
    return ', '.join('U+%04X' % r[0] if len(r) == 1 else 'U+%04X-%04X' % (r[0], r[-1]) for r in out)


def cut(font, unicodes):
    options = subset.Options()
    options.layout_features = FEATURES
    options.flavor = 'woff2'
    options.name_IDs = ['*']
    options.name_languages = ['*']
    options.notdef_outline = True
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=unicodes)
    subsetter.subset(font)


def build(name, limit_weight):
    source = os.path.join(SOURCE, name + '.woff2')
    all_points = set(TTFont(source).getBestCmap())
    latin = all_points & codepoints(LATIN)
    rest = all_points - latin
    for part, points in (('latin', latin), ('rest', rest)):
        font = TTFont(source)
        cut(font, points)
        if limit_weight:
            font = instancer.instantiateVariableFont(font, {'wght': WEIGHTS})
        font.flavor = 'woff2'
        font.save(os.path.join(HERE, '%s-%s.woff2' % (name, part)))
    return latin, rest


def face(file, weight, style, points):
    return (
        '@font-face {\n'
        '  font-family: "Allo";\n'
        '  src: url("./%s") format("woff2");\n'
        '  font-weight: %s;\n'
        '  font-style: %s;\n'
        '  font-display: swap;\n'
        '  unicode-range: %s;\n'
        '}\n' % (file, weight, style, ranges(points))
    )


def main():
    if not os.path.isdir(SOURCE):
        sys.exit('Install the dependencies first: %s is missing.' % SOURCE)
    css = [
        '/*\n'
        ' * Allo, subset from the allo-font package by subset.py in this folder (see\n'
        ' * README.md). Generated; edit subset.py and run it again rather than this file.\n'
        ' * SIL Open Font License 1.1, in OFL.txt.\n'
        ' */\n'
    ]
    latin, rest = build('AlloVariable', True)
    css.append(face('AlloVariable-latin.woff2', '%d %d' % WEIGHTS, 'normal', latin))
    css.append(face('AlloVariable-rest.woff2', '%d %d' % WEIGHTS, 'normal', rest))
    for name, weight in OBLIQUES.items():
        latin, rest = build(name, False)
        css.append(face('%s-latin.woff2' % name, weight, 'italic', latin))
        css.append(face('%s-rest.woff2' % name, weight, 'italic', rest))
    with open(os.path.join(HERE, 'allo.css'), 'w') as out:
        out.write('\n'.join(css))


if __name__ == '__main__':
    main()
