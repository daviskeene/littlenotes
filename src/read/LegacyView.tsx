import { useEffect, useMemo } from 'react';
import { copy } from '../copy';
import type { AssetResolver } from '../core/model';
import { LetterBody } from '../letter/LetterBody';
import { ThemeScope } from '../theme/ThemeScope';
import { markdownToDoc } from './markdown';
import './ReadView.css';

export interface LegacyViewProps {
  /** The plain-text note carried in an old `/?text=` share link. */
  text: string;
}

/** Old notes carried only text, so there is never an image to resolve. */
const noAssets: AssetResolver = async () => {
  throw new Error('Notes from older links have no images.');
};

/**
 * A note from an old `/?text=` link, drawn open in the plain theme like any
 * other note, under one line of chrome saying where it comes from.
 */
export default function LegacyView({ text }: LegacyViewProps) {
  const body = useMemo(() => markdownToDoc(text), [text]);

  useEffect(() => {
    document.title = copy.meta.letterTitle;
  }, []);

  return (
    <ThemeScope theme="plain" className="rd">
      <main className="rd-note page">
        <p className="rd-banner">{copy.legacy.banner}</p>
        <article className="sheet rd-sheet">
          <LetterBody title="" from="" body={body} resolveAsset={noAssets} />
        </article>
      </main>
    </ThemeScope>
  );
}
