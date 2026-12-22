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
  ({ created, deleted }: Context<string>) => {
    const dismissed = createEvent();
    const $text = createStore('').on(created, (_, text) => text);

    const timer = new AbortController();
    const stopTimerFx = createEffect(() => timer.abort());
    const showFx = attach({
      effect: delayFx,
      mapParams: (_text: string) => ({ ms: VISIBLE_FOR, signal: timer.signal }),
    });

    sample({ clock: [dismissed, deleted], target: stopTimerFx });

    return { text: $text, dismissed, showFx };
  },
  { serialize: 'ignore' },
);

export const notifyFx = spawn(Toasts.showFx);
