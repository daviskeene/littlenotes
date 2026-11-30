import { useEffect, useId, useRef, type FormEvent } from 'react';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { ICON_SIZE } from '../ui/icons';
import { copy } from '../copy';
import type { SealAttempt } from './readerState';

export interface PasscodeFieldProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  attempt: SealAttempt;
  /** Keeps the field from taking focus or input, for the send sheet's thumbnail. */
  still?: boolean;
}

/**
 * The way into a passcode note: one field for a passcode of any length, with
 * its open button inside it at the trailing end, and a line beneath it only
 * when something went wrong. A wrong passcode gives the field a
 * short shake, and the text is selected so the next attempt replaces it.
 */
export function PasscodeField({ value, onChange, onSubmit, attempt, still = false }: PasscodeFieldProps) {
  const ids = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);

  const checking = attempt.kind === 'checking';
  const locked = attempt.kind === 'lockedOut';
  const message =
    attempt.kind === 'wrong'
      ? copy.reader.wrongPasscode
      : attempt.kind === 'lockedOut'
        ? copy.reader.lockedOut(attempt.minutes)
        : attempt.kind === 'failed'
          ? copy.reader.loadFailed
          : null;

  useEffect(() => {
    if (attempt.kind !== 'wrong') return;
    inputRef.current?.focus();
    inputRef.current?.select();
    const field = fieldRef.current;
    if (!field || typeof field.animate !== 'function') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    field.animate(
      [
        { transform: 'translateX(0)' },
        { transform: 'translateX(-7px)' },
        { transform: 'translateX(6px)' },
        { transform: 'translateX(-4px)' },
        { transform: 'translateX(2px)' },
        { transform: 'translateX(0)' },
      ],
      { duration: 360, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
    );
  }, [attempt]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (still || checking || locked) return;
    if (value === '') {
      inputRef.current?.focus();
      return;
    }
    onSubmit();
  };

  const errorId = `${ids}-error`;
  return (
    <form className="rd-lock" onSubmit={submit} noValidate>
      <div ref={fieldRef} className="rd-lock__field" data-invalid={attempt.kind === 'wrong' || undefined}>
        <label className="sr-only" htmlFor={`${ids}-input`}>
          {copy.reader.passcodeLabel}
        </label>
        <input
          ref={inputRef}
          id={`${ids}-input`}
          className="rd-lock__input"
          type="text"
          value={value}
          placeholder={copy.reader.passcodeLabel}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          aria-describedby={message ? errorId : undefined}
          aria-invalid={attempt.kind === 'wrong' || undefined}
          readOnly={checking || locked || still}
          tabIndex={still ? -1 : undefined}
        />
        <button
          type="submit"
          className="rd-lock__go"
          aria-label={copy.reader.open}
          disabled={locked}
          aria-busy={checking || undefined}
          tabIndex={still ? -1 : undefined}
        >
          <ArrowRightIcon size={ICON_SIZE.md} aria-hidden="true" />
        </button>
      </div>
      {/*
        What went wrong appears beneath the field and is announced. The line
        stays in the document so the alert is heard, and its row eases open,
        so the card grows smoothly rather than jumping as it recentres.
      */}
      <div className="rd-lock__error" data-shown={message !== null || undefined}>
        <div className="rd-lock__error-inner">
          <p id={errorId} className="rd-lock__note rd-lock__note--error" role={still ? undefined : 'alert'}>
            {message}
          </p>
        </div>
      </div>
    </form>
  );
}
