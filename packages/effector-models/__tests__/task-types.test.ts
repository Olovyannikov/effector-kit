import { createEffect, type UnitValue } from 'effector';
import { expectTypeOf, test } from 'vitest';

import { model, task } from '../lib';

test('типы task выводятся: состояние — из модели, параметры — из второго аргумента map', () => {
  const Notes = model({ name: 'task-types', defaults: { title: '', n: 0 } });
  const fx = createEffect<
    { id: string; title: string; tags: string[]; signal: AbortSignal },
    number
  >(() => 1);

  const withParams = task(Notes, {
    effect: fx,
    map: ({ id, state, signal }, tags: string[]) => {
      expectTypeOf(state).toEqualTypeOf<{ title: string; n: number }>();

      return { id, title: state.title, tags, signal };
    },
    optimistic: (note, tags) => {
      expectTypeOf(tags).toEqualTypeOf<string[]>();

      return { ...note, n: tags.length };
    },
  });

  expectTypeOf<UnitValue<typeof withParams.start>>().toEqualTypeOf<
    | {
        id: string;
        params: string[];
      }
    | readonly {
        id: string;
        params: string[];
      }[]
  >();
  expectTypeOf<UnitValue<typeof withParams.done>>().toEqualTypeOf<{
    id: string;
    params: string[];
    result: number;
  }>();

  const noParams = task(Notes, {
    effect: fx,
    map: ({ id, state, signal }) => ({
      id,
      title: state.title,
      tags: [],
      signal,
    }),
  });

  expectTypeOf<UnitValue<typeof noParams.start>>().toEqualTypeOf<
    | {
        id: string;
        params?: undefined;
      }
    | readonly {
        id: string;
        params?: undefined;
      }[]
  >();

  const plain = task(Notes, {
    effect: createEffect<number, string>(() => 'x'),
  });

  expectTypeOf<UnitValue<typeof plain.start>>().toEqualTypeOf<
    | {
        id: string;
        params: number;
      }
    | readonly {
        id: string;
        params: number;
      }[]
  >();
});
