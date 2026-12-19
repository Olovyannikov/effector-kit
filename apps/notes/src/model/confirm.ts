import { model, spawn, type Context } from '@effector-tools/models';
import {
  createEffect,
  createEvent,
  createStore,
  createWatch,
  merge,
} from 'effector';

export const Confirmations = model(
  ({ created, deleted }: Context<string>) => {
    const answered = createEvent<boolean>();
    const $question = createStore('').on(created, (_, question) => question);
    // Deletion also settles the local wait so the scope can finish.
    const answer = new Promise<boolean>(resolve => {
      createWatch({
        unit: merge([answered, deleted.map(() => false)]),
        fn: resolve,
      });
    });
    const askFx = createEffect((_question: string) => answer);
    return { question: $question, answered, askFx };
  },
  { serialize: 'ignore' },
);

export const confirmFx = spawn(Confirmations.askFx);
