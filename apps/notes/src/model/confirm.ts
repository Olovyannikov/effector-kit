import { model, spawn, type Context } from '@effector-tools/models';
import { createEvent, createStore } from 'effector';

export const Confirmations = model(
  ({ created }: Context<string>) => {
    const answered = createEvent<boolean>();
    const $question = createStore('').on(created, (_, question) => question);
    return { question: $question, answered };
  },
  { serialize: 'ignore' },
);

// The dialog lives until the user answers or the caller cancels it.
export const confirmFx = spawn(Confirmations, (dialog, _question: string) =>
  dialog.instance.once('answered'),
);
