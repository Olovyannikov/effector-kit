/** @vitest-environment jsdom */

import { act, cleanup, render, renderHook } from '@testing-library/react';
import { allSettled, fork, type Scope } from 'effector';
import { Provider } from 'effector-react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, test } from 'vitest';

import { collection } from '../../compat';
import { useInstance, useInstanceIds, useCollection } from '../../compat/react';

interface Slide {
  title: string;
  focused: string | null;
}

const Slides = collection({
  name: 'react-slides',
  defaults: { title: '', focused: null } as Slide,
  events: {
    focused: (slide, elementId: string) => ({ ...slide, focused: elementId }),
    blurred: slide => ({ ...slide, focused: null }),
  },
});

const wrapperFor =
  (scope: Scope) =>
  ({ children }: PropsWithChildren) => (
    <Provider value={scope}>{children}</Provider>
  );

const seeded = async () => {
  const scope = fork();
  await allSettled(Slides.create, {
    scope,
    params: [
      { id: 'a', data: { title: 'A' } },
      { id: 'b', data: { title: 'B' } },
    ],
  });

  return scope;
};

afterEach(() => {
  cleanup();
});

describe('useInstance', () => {
  test('отдаёт свой экземпляр, для отсутствующего — undefined', async () => {
    const scope = await seeded();

    const { result } = renderHook(
      () => [useInstance(Slides, 'a'), useInstance(Slides, 'ghost')],
      {
        wrapper: wrapperFor(scope),
      },
    );

    expect(result.current[0]).toEqual({ title: 'A', focused: null });
    expect(result.current[1]).toBeUndefined();
  });

  test('запись в другой экземпляр не перерисовывает и не меняет ссылку', async () => {
    const scope = await seeded();
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useInstance(Slides, 'a');
      },
      { wrapper: wrapperFor(scope) },
    );
    const before = result.current;
    const rendersBefore = renders;

    await act(async () => {
      await allSettled(Slides.events.focused, {
        scope,
        params: { id: 'b', payload: 'el' },
      });
      await allSettled(Slides.create, { scope, params: { id: 'c' } });
    });

    expect(renders).toBe(rendersBefore);
    expect(result.current).toBe(before);
  });

  test('запись в свой экземпляр перерисовывает', async () => {
    const scope = await seeded();
    const { result } = renderHook(() => useInstance(Slides, 'a'), {
      wrapper: wrapperFor(scope),
    });

    await act(async () => {
      await allSettled(Slides.events.focused, {
        scope,
        params: { id: 'a', payload: 'el' },
      });
    });

    expect(result.current?.focused).toBe('el');
  });

  test('селектор: перерисовка только при смене выбранного значения', async () => {
    const scope = await seeded();
    let renders = 0;
    const selectTitle = (slide: Slide | undefined) => slide?.title;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useInstance(Slides, 'a', selectTitle);
      },
      { wrapper: wrapperFor(scope) },
    );
    const rendersBefore = renders;

    await act(async () => {
      await allSettled(Slides.events.focused, {
        scope,
        params: { id: 'a', payload: 'el' },
      });
    });

    expect(result.current).toBe('A');
    expect(renders).toBe(rendersBefore);
  });
});

describe('useInstanceIds', () => {
  test('перерисовывает только при смене набора id', async () => {
    const scope = await seeded();
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useInstanceIds(Slides);
      },
      { wrapper: wrapperFor(scope) },
    );
    const rendersBefore = renders;

    await act(async () => {
      await allSettled(Slides.events.focused, {
        scope,
        params: { id: 'a', payload: 'el' },
      });
    });

    expect(renders).toBe(rendersBefore);

    await act(async () => {
      await allSettled(Slides.delete, { scope, params: 'a' });
    });

    expect(result.current).toEqual(['b']);
  });
});

describe('useCollection: события', () => {
  test('события привязаны к id и к scope из Provider', async () => {
    const scope = await seeded();
    const Focus = () => {
      const { focused } = useCollection(Slides, 'a').events;

      return (
        <button type="button" onClick={() => focused('el')}>
          focus
        </button>
      );
    };
    const view = render(<Focus />, { wrapper: wrapperFor(scope) });

    await act(async () => {
      view.getByRole('button').click();
    });

    expect(scope.getState(Slides.$instances).a?.focused).toBe('el');
    expect(scope.getState(Slides.$instances).b?.focused).toBeNull();
  });
});
