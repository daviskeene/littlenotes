import { useCallback, useState } from 'react';
import { putLetter } from '../core/drafts';
import type { TemplateId } from '../core/model';
import { navigate, writePath } from '../core/route';
import { letterFromTemplate } from '../home/notes';
import { rememberLetter } from '../home/session';
import type { ChooseTemplate } from '../home/Templates';

/**
 * Creates a note from a template and opens it in the editor. The templates
 * on home's first screen and in the Write tray both start notes this way. `creating`
 * is true from the choice until the editor takes over, so a second press
 * starts nothing.
 */
export function useStartNote(): { choose: ChooseTemplate; creating: boolean } {
  const [creating, setCreating] = useState(false);
  const choose: ChooseTemplate = useCallback(async (template: TemplateId, preview: HTMLElement | null) => {
    setCreating(true);
    const letter = letterFromTemplate(template);
    try {
      await putLetter(letter);
    } catch {
      // The editor saves the note again on its first change, and reports there if storage is still failing.
    }
    rememberLetter(letter.id);
    // The preview the writer pressed is the shape the editor grows from (see home/transition.ts).
    if (preview) preview.dataset.noteThumb = letter.id;
    navigate(writePath(letter.id));
  }, []);
  return { choose, creating };
}
