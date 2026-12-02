import { createEvent, sample } from 'effector';
import {
  child,
  contract,
  define,
  model,
  type TBoolean,
  type TString,
} from '@effector-kit/models';
import { createId } from './id';

const subtaskModel = model({
  contract: contract({
    title: define.store(define.schema<TString>(), ''),
    completed: define.store(define.schema<TBoolean>(), false),
  })(),
  fn: ({ title, completed }) => {
    const toggled = createEvent();

    sample({
      clock: toggled,
      source: completed,
      fn: value => !value,
      target: completed,
    });

    return { title, completed, toggled };
  },
});

export const todoModel = model({
  contract: contract({
    title: define.store(define.schema<TString>(), ''),
    completed: define.store(define.schema<TBoolean>(), false),
  })(),
  fn: ({ title, completed }) => {
    // Every todo instance owns an isolated collection of subtasks.
    const subtasks = child(subtaskModel);

    const toggled = createEvent();
    const renamed = createEvent<string>();
    const subtaskAdded = createEvent<string>();
    const subtaskRemoved = createEvent<string>();

    sample({
      clock: toggled,
      source: completed,
      fn: value => !value,
      target: completed,
    });

    sample({
      clock: renamed,
      filter: isFilled,
      fn: normalizeTitle,
      target: title,
    });

    sample({
      clock: subtaskAdded,
      filter: isFilled,
      fn: value => ({
        id: createId('subtask'),
        data: { title: normalizeTitle(value), completed: false },
      }),
      target: subtasks.create,
    });

    sample({
      clock: subtaskRemoved,
      target: subtasks.delete,
    });

    return {
      title,
      completed,
      subtasks,
      toggled,
      renamed,
      subtaskAdded,
      subtaskRemoved,
    };
  },
});

export function isFilled(value: string): boolean {
  return value.trim().length > 0;
}

export function normalizeTitle(value: string): string {
  return value.trim();
}
