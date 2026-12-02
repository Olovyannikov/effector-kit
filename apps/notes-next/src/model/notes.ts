import { model } from '@olovyannikov/effector-models';

export interface Note {
  title: string;
  text: string;
  /** `false` while the note exists only in the browser. */
  saved: boolean;
}

export const Notes = model({
  name: 'notes',
  defaults: { title: '', text: '', saved: false } as Note,
  events: {
    titleChanged: (note, title: string) => ({ ...note, title }),
    textChanged: (note, text: string) => ({ ...note, text }),
  },
});
