import { model, type Context } from '@effector-tools/models';
import { createEvent, createStore, perform } from 'effector';
import { Notes } from './note';

// The dialog id is the id of the note the user was asked about.
export const Confirmations = model(
  ({ created }: Context<string>) => {
    const answer = createEvent<boolean>();
    const $question = createStore('').on(created, (_, text) => text);

    // Only an open dialog can deliver an answer.
    return { question: $question, answer, answered: answer.map(yes => yes) };
  },
  { serialize: 'ignore' },
);

perform({
  clock: Confirmations.outputs.answered,
  target: {
    close: Confirmations.instances.delete,
    remove: Notes.instances.delete,
  },
  action: (target, { id, payload: confirmed }) => {
    target.close(id);
    if (confirmed) target.remove(id);
  },
});
