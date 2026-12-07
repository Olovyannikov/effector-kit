import { model } from '@effector-tools/models';
import { createEvent, createStore } from 'effector';

// A question to the user. It has no logic of its own: it exists while
// somebody waits for the answer.
const Confirmation = model(() => {
  const asked = createEvent<string>();
  const answered = createEvent<boolean>();
  const $question = createStore('').on(asked, (_, question) => question);

  return { question: $question, asked, answered };
});

// An open question is not worth sending to the client: it is not serialized.
export const Confirmations = Confirmation.keyed('confirmations', {
  serialize: 'ignore',
});

// An effect that owns its instance: a question appears when the effect
// starts, the effect waits for the answer, and the question is gone when the
// effect ends. The screen shows what is in `Confirmations` and answers through it.
export const confirmFx = Confirmations.effect(async (run, question: string) => {
  run.api.asked(question);

  return run.once('answered');
});
