import { model, spawn, type Context } from '@effector-tools/models';
import { createEffect, createEvent, createStore, sample } from 'effector';

export const Confirmations = model(
  ({ created, deleted }: Context<string>) => {
    const answered = createEvent<boolean>();
    const $question = createStore('').on(created, (_, question) => question);
    const answer = new Promise<boolean>(resolve => {
      const resolveAnswerFx = createEffect<boolean, void>(resolve);
      // Deletion also settles the local wait so the scope can finish.
      sample({
        clock: [answered, deleted.map(() => false)],
        target: resolveAnswerFx,
      });
    });
    const askFx = createEffect((_question: string) => answer);
    return { question: $question, answered, askFx };
  },
  { serialize: 'ignore' },
);

export const confirmFx = spawn(Confirmations.askFx);
