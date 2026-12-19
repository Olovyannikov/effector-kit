import { model, spawn, type Context } from '@effector-tools/models';
import { createEvent, createStore } from 'effector';
import { delayFx } from '../api';

export const Toasts = model(
  ({ created }: Context<string>) => {
    const dismissed = createEvent();
    const $text = createStore('').on(created, (_, text) => text);
    return { text: $text, dismissed };
  },
  { serialize: 'ignore' },
);

const VISIBLE_FOR = 4000;

// Finishing the instance aborts the timer when dismissal wins the race.
export const notifyFx = spawn(Toasts, async ({ instance }, _text: string) => {
  await Promise.race([
    instance.call(() => delayFx({ ms: VISIBLE_FOR, signal: instance.signal })),
    instance.once('dismissed'),
  ]);
});
