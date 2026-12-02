import { describe, expect, it } from 'vitest';
import { getTheme, THEMES } from '../../src/theme/themes.js';
import { contrast } from '../../src/theme/color.js';
import {
  NAME_MAX_GRAPHEMES,
  displayName,
  fitHeadline,
  headline,
  imageName,
  notePreview,
  pageTitle,
  previewInk,
  previewVersion,
} from './preview.js';

describe('displayName', () => {
  it('trims and collapses white space', () => {
    expect(displayName('  Maya \n\t Lin  ')).toBe('Maya Lin');
  });

  it('removes control and direction-override characters', () => {
    expect(displayName('Ma\u0000ya‮')).toBe('Ma ya');
    expect(displayName('⁦Maya⁩')).toBe('Maya');
  });

  it('keeps a name of up to the limit whole and cuts a longer one with an ellipsis', () => {
    const exact = 'a'.repeat(NAME_MAX_GRAPHEMES);
    expect(displayName(exact)).toBe(exact);
    const cut = displayName('b'.repeat(NAME_MAX_GRAPHEMES + 40));
    expect(Array.from(cut)).toHaveLength(NAME_MAX_GRAPHEMES);
    expect(cut.endsWith('…')).toBe(true);
  });

  it('counts an emoji sequence as one character and never splits it', () => {
    const family = '👨‍👩‍👧';
    const name = displayName(family.repeat(NAME_MAX_GRAPHEMES + 5));
    expect(name.endsWith(`${family}…`)).toBe(true);
  });
});

describe('headline and title', () => {
  it('use the closed note heading and the reader’s page title', () => {
    expect(headline('Maya')).toBe('Maya sent you a note');
    expect(headline('')).toBe('Someone sent you a note');
    expect(pageTitle('Maya')).toBe('A note from Maya · Little Notes');
    expect(pageTitle('')).toBe('A note · Little Notes');
  });
});

describe('imageName', () => {
  it('keeps a name Allo can draw, accents included', () => {
    expect(imageName('Maya')).toBe('Maya');
    expect(imageName('Nguyễn Thị Ánh')).toBe('Nguyễn Thị Ánh');
    expect(imageName('Zoë O’Brien-Łukasz')).toBe('Zoë O’Brien-Łukasz');
  });

  it('drops emoji and keeps the rest', () => {
    expect(imageName('Maya 🌸✨')).toBe('Maya');
    expect(imageName('🏳️‍🌈 Sam')).toBe('Sam');
    expect(imageName('Jo 👍🏽')).toBe('Jo');
  });

  it('gives up on the name when nothing drawable is left or a script is missing', () => {
    expect(imageName('🌸🌸')).toBe('');
    expect(imageName('山田花子')).toBe('');
    expect(imageName('Маша')).toBe('');
    expect(imageName('Maya 山田')).toBe('');
  });

  it('never draws a right-to-left name', () => {
    expect(imageName('שרה')).toBe('');
    expect(imageName('سارة')).toBe('');
  });
});

describe('fitHeadline', () => {
  it('sets short headlines largest and steps down as they grow', () => {
    const lengths = [2, 12, 30, 60].map((n) => headline('x'.repeat(n)));
    const sizes = lengths.map((text) => fitHeadline(text).size);
    expect(sizes[0]).toBe(128);
    for (let i = 1; i < sizes.length; i += 1) expect(sizes[i]).toBeLessThanOrEqual(sizes[i - 1]);
    expect(sizes[3]).toBeGreaterThanOrEqual(64);
  });

  it('leaves room under the lockup for every headline at its size', () => {
    // Space between the margins once the 72px lockup and a 40px gap are taken.
    const room = 630 - 2 * 72 - 72 - 40;
    for (let n = 0; n <= NAME_MAX_GRAPHEMES; n += 1) {
      const text = headline('W'.repeat(n));
      const { size, leading } = fitHeadline(text);
      // Allo Bold sets about 0.6em per character on average, at most.
      const perLine = Math.floor(1040 / (0.6 * size));
      const lines = Math.ceil(text.length / perLine);
      expect(lines * size * leading).toBeLessThanOrEqual(room);
    }
  });
});

describe('previewInk', () => {
  it('reads at 4.5:1 or better on every theme’s ground', () => {
    for (const theme of THEMES) {
      expect(contrast(previewInk(theme), theme.ground.color)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('uses the title colour on a bare theme and light ink on Riso’s ultramarine', () => {
    expect(previewInk(getTheme('plain'))).toBe(getTheme('plain').colors.title);
    expect(previewInk(getTheme('riso'))).toBe('#FFFFFF');
  });
});

describe('previewVersion', () => {
  it('changes with the name and with the theme, and not otherwise', () => {
    const base = previewVersion(notePreview('Maya', 'plain'));
    expect(previewVersion(notePreview(' Maya ', 'plain'))).toBe(base);
    expect(previewVersion(notePreview('Maia', 'plain'))).not.toBe(base);
    expect(previewVersion(notePreview('Maya', 'riso'))).not.toBe(base);
    expect(base).toMatch(/^[A-Za-z0-9_-]{12}$/);
  });

  it('follows retired theme ids to the theme a reader sees', () => {
    expect(previewVersion(notePreview('Maya', 'night'))).toBe(previewVersion(notePreview('Maya', 'afterhours')));
    expect(notePreview('Maya', 'no-such-theme').theme.id).toBe('plain');
  });
});
