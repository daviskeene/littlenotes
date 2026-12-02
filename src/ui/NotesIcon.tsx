import { forwardRef, type ReactElement } from 'react';
import IconBase from '@phosphor-icons/react/dist/lib/IconBase';
import type { Icon, IconWeight } from '@phosphor-icons/react/dist/lib/types';

/*
 * The app's own mark as an interface icon: two sheets, one set forward of the
 * other, standing for every note. It is drawn on Phosphor's 256 grid at the
 * bold weight's 24-unit stroke, with the same round ends and a filled form
 * for the selected state, so it sits in a row of Phosphor icons as one of
 * them. Only the two weights the interface uses are drawn (see iconWeight.ts).
 */
const weights = new Map<IconWeight, ReactElement>([
  [
    'bold',
    <g fill="none" stroke="currentColor" strokeWidth="24" strokeLinecap="round" strokeLinejoin="round">
      <path d="M156 66A30 30 0 0 0 126 36H66A30 30 0 0 0 36 66V142A30 30 0 0 0 66 172H68" />
      <rect x="100" y="96" width="120" height="124" rx="30" />
    </g>,
  ],
  [
    'fill',
    <>
      <path d="M54 24H138A30 30 0 0 1 168 54V66A8 8 0 0 1 160 74H106A28 28 0 0 0 78 102V176A8 8 0 0 1 70 184H54A30 30 0 0 1 24 154V54A30 30 0 0 1 54 24Z" />
      <rect x="88" y="84" width="144" height="148" rx="42" />
    </>,
  ],
]);

/** Two sheets of the Little Notes mark, for "all notes". Takes the same props as a Phosphor icon. */
export const NotesIcon: Icon = forwardRef((props, ref) => <IconBase ref={ref} {...props} weights={weights} />);
NotesIcon.displayName = 'NotesIcon';
