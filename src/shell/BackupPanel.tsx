import type { MouseEvent } from 'react';
import { DownloadSimpleIcon } from '@phosphor-icons/react/dist/csr/DownloadSimple';
import { UploadSimpleIcon } from '@phosphor-icons/react/dist/csr/UploadSimple';
import type { BackupStatus } from '../core/backupStatus';
import { navigate } from '../core/route';
import { copy } from '../copy';
import { Button } from '../ui/Button';
import { ICON_SIZE } from '../ui/icons';

const text = copy.backup;

/**
 * A short date such as "27 Nov", with the year once it is not this year, in
 * the reader's locale, held together with no-break spaces so a status line
 * never wraps inside it.
 */
export function backupDate(time: number, now: number = Date.now()): string {
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
    .format(time)
    .replace(/ /g, '\u00a0');
}

/** The status line for `status`, or null when there is nothing to report. */
export function statusLine(status: BackupStatus): string | null {
  switch (status.kind) {
    case 'empty':
      return null;
    case 'never':
      return text.never;
    case 'current':
      return text.current(backupDate(status.savedAt));
    case 'behind':
      return text.behind(status.changed, backupDate(status.savedAt));
  }
}

interface BackupFactsProps {
  count: number;
  status: BackupStatus;
  /** The element the count is set in: a heading in the tray, plain text inside About's section. */
  as?: 'h2' | 'p';
  headingId?: string;
}

/**
 * How many notes this browser holds and whether the latest backup covers
 * them, with a dot that is amber while it does not. Both lines are facts,
 * so they are set in the typeface's sharp form.
 */
export function BackupFacts({ count, status, as: Heading = 'p', headingId }: BackupFactsProps) {
  const line = statusLine(status);
  const behind = status.kind === 'never' || status.kind === 'behind';
  return (
    <div className="backup-facts">
      <Heading id={headingId} className="backup-facts__count">
        {count > 0 ? text.notesHere(count) : text.noNotesHere}
      </Heading>
      {line && (
        <p className="backup-facts__status">
          <span className="backup-facts__dot" data-tone={behind ? 'attention' : 'ok'} aria-hidden="true" />
          {line}
        </p>
      )}
    </div>
  );
}

interface BackupActionsProps {
  /** With no notes there is nothing to save, so only loading is offered. */
  canSave: boolean;
  onSave: () => void;
  onLoad: () => void;
  size?: 'sm' | 'md';
}

/** Save backup and Load backup, the first the primary action whenever there is something to save. */
export function BackupActions({ canSave, onSave, onLoad, size = 'md' }: BackupActionsProps) {
  return (
    <div className="backup-actions">
      {canSave && (
        <Button variant="primary" size={size} icon={<DownloadSimpleIcon size={ICON_SIZE.sm} />} onClick={onSave}>
          {copy.library.saveBackup}
        </Button>
      )}
      <Button variant={canSave ? 'secondary' : 'primary'} size={size} icon={<UploadSimpleIcon size={ICON_SIZE.sm} />} onClick={onLoad}>
        {copy.library.loadBackup}
      </Button>
    </div>
  );
}

interface BackupPanelProps {
  count: number;
  status: BackupStatus;
  headingId: string;
  onSave: () => void;
  onLoad: () => void;
  /** Called before following the link to About, so the tray can close. */
  onLeave: () => void;
}

/** The Backup tray's contents: the facts, what a backup is, the two actions, and a way to read more. */
export function BackupPanel({ count, status, headingId, onSave, onLoad, onLeave }: BackupPanelProps) {
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onLeave();
    navigate('/about#where');
  };
  return (
    <div className="backup-panel">
      <BackupFacts as="h2" headingId={headingId} count={count} status={status} />
      <p className="backup-panel__explain">
        {count > 0 ? text.explain : text.explainEmpty} {text.learnMoreBefore}
        <a className="backup-panel__more" href="/about#where" onClick={follow}>
          {text.learnMore}
        </a>
        {text.learnMoreAfter}
      </p>
      <BackupActions canSave={count > 0} onSave={onSave} onLoad={onLoad} />
    </div>
  );
}
