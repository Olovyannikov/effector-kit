import { model, spawn, type Context } from '@effector-tools/models';
import {
  attach,
  createEffect,
  createEvent,
  createStore,
  sample,
} from 'effector';
import { delayFx } from '../api';

const VISIBLE_FOR = 4000;

export const Toasts = model(
  ({ created, $signal }: Context<string>) => {
    const dismissed = createEvent();
    const $text = createStore('').on(created, (_, text) => text);
    const dismissal = new Promise<void>(resolve => {
      const dismissFx = createEffect<void, void>(resolve);
      sample({ clock: dismissed, target: dismissFx });
    });
    // Finishing the instance aborts the timer when dismissal wins the race.
    const showFx = attach({
      source: $signal,
      effect: (signal, _text: string) =>
        Promise.race([delayFx({ ms: VISIBLE_FOR, signal }), dismissal]),
    });
    return { text: $text, dismissed, showFx };
  },
  { serialize: 'ignore' },
);

export const notifyFx = spawn(Toasts.showFx);
