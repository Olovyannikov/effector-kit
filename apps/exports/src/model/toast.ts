import { model } from '@effector-tools/models';
import { createEvent, createStore } from 'effector';
import { delayFx } from '../api';

// A notification keeps a text and can be dismissed. How long it lives is
// not its business: that is decided by whoever shows it.
export const Toasts = model(
  () => {
    const shown = createEvent<string>();
    const dismissed = createEvent();
    const $text = createStore('').on(shown, (_, text) => text);

    return { text: $text, shown, dismissed };
  },
  { serialize: 'ignore' },
);

const VISIBLE_FOR = 4000;

// An effect that owns an instance: the notification is on the screen while
// the effect runs — until the time is out or the user dismisses it.
export const notifyFx = Toasts.effect(async (run, text: string) => {
  run.api.shown(text);

  await Promise.race([delayFx(VISIBLE_FOR), run.once('dismissed')]);
});
