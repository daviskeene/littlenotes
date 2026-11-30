import type { MouseEvent } from 'react';
import type { TemplateId } from '../core/model';
import { copy } from '../copy';
import { TEMPLATES } from './notes';
import { TemplateThumb } from './Thumbs';

/** Called with the chosen template and its preview, which the new note's editor grows from. */
export type ChooseTemplate = (template: TemplateId, preview: HTMLElement | null) => void;

interface TemplateGridProps {
  onChoose: ChooseTemplate;
  /** `page` lays the templates on home's canvas before there are any notes; `tray` sets them in the Write tray. */
  variant: 'page' | 'tray';
  /** Set while a choice is being saved, so a second press starts nothing. */
  busy?: boolean;
}

/** One card per template, each a button named for it. */
export function TemplateGrid({ onChoose, variant, busy = false }: TemplateGridProps) {
  const choose = (template: TemplateId) => (event: MouseEvent<HTMLButtonElement>) => {
    if (busy) return;
    onChoose(template, event.currentTarget.querySelector<HTMLElement>('[data-template-thumb]'));
  };
  return (
    <ul className={`templates templates--${variant}`}>
      {TEMPLATES.map((template) => (
        <li key={template}>
          <button type="button" className="template" onClick={choose(template)} aria-disabled={busy || undefined}>
            <span className="template__frame">
              <TemplateThumb template={template} />
            </span>
            <span className="template__name">{copy.templates[template].name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
