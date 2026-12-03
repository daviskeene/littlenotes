import { useEffect, useId, type ReactNode } from 'react';
import { copy } from '../copy';
import { BackupActions, BackupFacts } from './BackupPanel';
import { useShell } from './ShellContext';

const text = copy.about;

function Section({ id, heading, children }: { id?: string; heading: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section id={id} className="about__section" aria-labelledby={headingId}>
      <h2 id={headingId} className="about__h2" tabIndex={-1}>
        {heading}
      </h2>
      {children}
    </section>
  );
}

function Paragraphs({ items }: { items: readonly string[] }) {
  return items.map((item) => <p key={item}>{item}</p>);
}

/**
 * What Little Notes is and what happens to a note, as one sheet on the canvas:
 * where drafts are kept, what sending stores and for how long, how a
 * passcode works, who sees a song play, how to take a note down, and who made
 * it. The backup status and actions sit with the explanation of where notes
 * live, since that is when a reader wants them; the Backup tray links straight
 * to that section. Short sections read top to bottom without a table of
 * contents.
 */
export default function AboutView() {
  const { letters, backupStatus, saveBackup, chooseBackup } = useShell();
  const count = letters?.length ?? 0;

  useEffect(() => {
    document.title = text.title;
    return () => {
      document.title = copy.meta.appTitle;
    };
  }, []);

  return (
    <div className="about-canvas desk-canvas">
      <article className="about">
        <h1 className="about__h1" tabIndex={-1}>
          {text.heading}
        </h1>
        <p className="about__intro">{text.intro}</p>

        <Section id="where" heading={text.whereHeading}>
          <Paragraphs items={text.where} />
          <div className="about__backup">
            {backupStatus && <BackupFacts count={count} status={backupStatus} />}
            <BackupActions canSave={count > 0} onSave={saveBackup} onLoad={chooseBackup} size="sm" />
          </div>
        </Section>

        <Section id="sending" heading={text.sendingHeading}>
          <Paragraphs items={text.sending} />
        </Section>

        <Section id="passcodes" heading={text.passcodeHeading}>
          <Paragraphs items={text.passcode} />
        </Section>

        <Section id="retention" heading={text.keptHeading}>
          <Paragraphs items={text.kept} />
        </Section>

        <Section id="songs" heading={text.songsHeading}>
          <Paragraphs items={text.songs} />
        </Section>

        <Section id="take-down" heading={text.takeDownHeading}>
          <Paragraphs items={text.takeDown} />
        </Section>

        <Section id="contributors" heading={text.contributorsHeading}>
          <p>
            {text.contributorsBefore}
            <a className="about__link" href={text.creatorUrl} target="_blank" rel="noopener noreferrer">
              {text.creatorName}
            </a>
            {text.contributorsMiddle}
            <a className="about__link" href={text.repoUrl} target="_blank" rel="noopener noreferrer">
              {text.repoLinkText}
            </a>
            {text.contributorsAfter}
          </p>
          <p className="about__copyright">{text.copyright}</p>
        </Section>
      </article>
    </div>
  );
}
