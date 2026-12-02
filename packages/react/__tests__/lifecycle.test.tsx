/** @vitest-environment jsdom */

import { StrictMode, Suspense, use, useState } from 'react';
import { allSettled, createEvent, fork, sample } from 'effector';
import { Provider } from 'effector-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';
import {
  contract,
  define,
  model,
  ref,
  union,
  type TNumber,
  type TString,
} from '@effector-kit/models';
import { useModel, type ReactModelEntity } from '../lib';

afterEach(cleanup);

function createCounterModel() {
  return model({
    contract: contract({
      count: define.store(define.schema<TNumber>(), 0),
    })(),
    fn: ({ count }) => {
      const increment = createEvent<void>();
      const setCount = createEvent<number>();

      sample({
        clock: increment,
        source: count,
        fn: value => value + 1,
        target: count,
      });
      sample({ clock: setCount, target: count });

      return { count, increment, setCount };
    },
  });
}

function createTextModel() {
  return model({
    contract: contract({
      text: define.store(define.schema<TString>(), ''),
    })(),
    fn: ({ text }) => {
      const changed = createEvent<string>();

      sample({ clock: changed, target: text });

      return { text, changed };
    },
  });
}

describe('useModel lifecycle', () => {
  test('applies updates synchronously, so a controlled input keeps its caret', () => {
    const textModel = createTextModel();
    const scope = fork();

    function Harness() {
      const entity = useModel(textModel, { data: { text: 'abcd' } });

      return (
        <input
          aria-label="text"
          value={entity.text}
          onChange={event => entity.onChanged(event.target.value)}
        />
      );
    }

    render(
      <Provider value={scope}>
        <Harness />
      </Provider>,
    );

    const input = screen.getByLabelText('text') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'abXcd' } });

    // No waiting: the value is committed in the same task as the event.
    expect(input.value).toBe('abXcd');
  });

  test('two hooks with the same id share one instance until the last one unmounts', () => {
    const counterModel = createCounterModel();
    const scope = fork();

    function Counter({ label }: { label: string }) {
      const counter = useModel(counterModel, { id: 'shared' });

      return (
        <button onClick={() => counter.onIncrement()} type="button">
          {label}:{counter.count}
        </button>
      );
    }

    function Harness() {
      const [both, setBoth] = useState(true);

      return (
        <>
          <Counter label="first" />
          {both && <Counter label="second" />}
          <button onClick={() => setBoth(false)} type="button">
            hide second
          </button>
        </>
      );
    }

    const view = render(
      <Provider value={scope}>
        <Harness />
      </Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'first:0' }));
    expect(screen.getByRole('button', { name: 'second:1' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'hide second' }));
    expect(screen.getByRole('button', { name: 'first:1' })).toBeTruthy();
    expect(scope.getState(counterModel.$instances)).toMatchObject({
      shared: { count: 1 },
    });

    view.unmount();
    expect(scope.getState(counterModel.$instances)).toEqual({});
  });

  test('does not reset or delete an instance it did not create', async () => {
    const counterModel = createCounterModel();
    const scope = fork();

    await allSettled(counterModel.create, {
      scope,
      params: { id: 'app', data: { count: 5 } },
    });

    function Harness() {
      const counter = useModel(counterModel, { id: 'app' });

      return <div data-testid="count">{counter.count}</div>;
    }

    const view = render(
      <StrictMode>
        <Provider value={scope}>
          <Harness />
        </Provider>
      </StrictMode>,
    );

    expect(screen.getByTestId('count').textContent).toBe('5');

    view.unmount();
    expect(scope.getState(counterModel.$instances)).toMatchObject({
      app: { count: 5 },
    });
  });

  test('keeps the instance while a Suspense boundary hides the subtree', async () => {
    const counterModel = createCounterModel();
    const scope = fork();
    const never = new Promise<void>(() => {});

    function Sibling({ suspended }: { suspended: boolean }) {
      if (suspended) {
        use(never);
      }

      return null;
    }

    function Counter() {
      const counter = useModel(counterModel);

      return (
        <button onClick={() => counter.onIncrement()} type="button">
          count:{counter.count}
        </button>
      );
    }

    function Harness() {
      const [suspended, setSuspended] = useState(false);

      return (
        <>
          <button onClick={() => setSuspended(value => !value)} type="button">
            toggle
          </button>
          <Suspense fallback={<div>loading</div>}>
            <Counter />
            <Sibling suspended={suspended} />
          </Suspense>
        </>
      );
    }

    render(
      <Provider value={scope}>
        <Harness />
      </Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'count:0' }));
    fireEvent.click(screen.getByRole('button', { name: 'count:1' }));

    // The boundary hides the already mounted counter…
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(screen.getByText('loading')).toBeTruthy();
    expect(Object.values(scope.getState(counterModel.$instances))).toEqual([
      { count: 2 },
    ]);

    // …and shows it again with the same state.
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(await screen.findByRole('button', { name: 'count:2' })).toBeTruthy();
  });

  test('switching between a managed instance and a lens keeps the hook order', async () => {
    const counterModel = createCounterModel();
    const scope = fork();

    await allSettled(counterModel.create, {
      scope,
      params: { id: 'a', data: { count: 7 } },
    });

    function Harness({ byLens }: { byLens: boolean }) {
      const counter = byLens
        ? useModel(counterModel, counterModel.lens.ids('a').single())
        : useModel(counterModel, { data: { count: 1 } });

      return <div data-testid="count">{counter?.count}</div>;
    }

    const view = render(
      <Provider value={scope}>
        <Harness byLens={false} />
      </Provider>,
    );

    expect(screen.getByTestId('count').textContent).toBe('1');

    view.rerender(
      <Provider value={scope}>
        <Harness byLens />
      </Provider>,
    );

    expect(screen.getByTestId('count').textContent).toBe('7');
  });

  test('a lens sees instances created by children during the same commit', () => {
    const counterModel = createCounterModel();
    const scope = fork();

    function Child() {
      useModel(counterModel, { data: { count: 3 } });

      return null;
    }

    function Parent() {
      const counters = useModel(counterModel, counterModel.lens);

      return (
        <>
          <div data-testid="total">{counters.length}</div>
          <Child />
        </>
      );
    }

    render(
      <Provider value={scope}>
        <Parent />
      </Provider>,
    );

    expect(screen.getByTestId('total').textContent).toBe('1');
  });

  test('switches to another model when the model argument changes', () => {
    const first = createCounterModel();
    const second = createCounterModel();
    const scope = fork();

    function Harness({ useSecond }: { useSecond: boolean }) {
      const counter = useModel(useSecond ? second : first, {
        data: { count: useSecond ? 20 : 10 },
      });

      return <div data-testid="count">{counter.count}</div>;
    }

    const view = render(
      <Provider value={scope}>
        <Harness useSecond={false} />
      </Provider>,
    );

    expect(screen.getByTestId('count').textContent).toBe('10');

    view.rerender(
      <Provider value={scope}>
        <Harness useSecond />
      </Provider>,
    );

    expect(screen.getByTestId('count').textContent).toBe('20');
    expect(Object.keys(scope.getState(first.$instances))).toEqual([]);
    expect(Object.keys(scope.getState(second.$instances))).toHaveLength(1);
  });

  test('a managed instance rerenders when its union ref changes', () => {
    const counterModel = createCounterModel();
    const textModel = createTextModel();
    const boardModel = model({
      contract: contract({
        title: define.store(define.schema<TString>(), ''),
      })(),
      fn: ({ title }) => {
        const items = ref(union({ counter: counterModel, text: textModel }));
        const counterAdded = createEvent<string>();

        sample({
          clock: counterAdded,
          fn: id => ({ id, data: { count: 1 } }),
          target: counterModel.create,
        });
        sample({ clock: counterAdded, target: items.add.counter });

        return { title, items, counterAdded };
      },
    });
    const scope = fork();

    function Harness() {
      const board = useModel(boardModel);

      return (
        <button onClick={() => board.onCounterAdded('c1')} type="button">
          items:{board.items.length}
        </button>
      );
    }

    render(
      <Provider value={scope}>
        <Harness />
      </Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'items:0' }));
    expect(screen.getByRole('button', { name: 'items:1' })).toBeTruthy();
  });

  test('keeps handler identity between renders', () => {
    const counterModel = createCounterModel();
    const scope = fork();
    const handlers = new Set<unknown>();

    function Harness() {
      const counter = useModel(counterModel);

      handlers.add(counter.onIncrement);

      return (
        <button onClick={() => counter.onIncrement()} type="button">
          count:{counter.count}
        </button>
      );
    }

    render(
      <Provider value={scope}>
        <Harness />
      </Provider>,
    );

    handlers.clear();
    fireEvent.click(screen.getByRole('button', { name: 'count:0' }));
    fireEvent.click(screen.getByRole('button', { name: 'count:1' }));

    expect(screen.getByRole('button', { name: 'count:2' })).toBeTruthy();
    expect(handlers.size).toBe(1);
  });

  test('reads a derived store even when its key matches a contract field', () => {
    const doubledModel = model({
      contract: contract({
        count: define.store(define.schema<TNumber>(), 0),
      })(),
      fn: ({ count }) => ({ count: count.map(value => value * 2), raw: count }),
    });
    const scope = fork();

    function Harness() {
      const entity = useModel(doubledModel, { data: { count: 3 } });

      return (
        <div data-testid="values">
          {entity.count}:{entity.raw}
        </div>
      );
    }

    render(
      <Provider value={scope}>
        <Harness />
      </Provider>,
    );

    expect(screen.getByTestId('values').textContent).toBe('6:3');
  });

  test('generates the same automatic id for every server render', () => {
    const counterModel = createCounterModel();

    function Harness() {
      const counter = useModel(counterModel);

      return <div>{counter.id}</div>;
    }

    const renderOnce = () =>
      renderToString(
        <Provider value={fork()}>
          <Harness />
        </Provider>,
      );

    expect(renderOnce()).toBe(renderOnce());
  });
});

test('an event with an `any` payload resolves to a handler that accepts an argument', () => {
  const anyModel = model({
    contract: contract({
      count: define.store(define.schema<TNumber>(), 0),
    })(),
    fn: ({ count }) => {
      const received = createEvent<any>();
      const reset = createEvent<void>();

      return { count, received, reset };
    },
  });

  type Entity = ReactModelEntity<typeof anyModel>;

  expectTypeOf<Entity['onReceived']>().toEqualTypeOf<(payload?: any) => void>();
  expectTypeOf<Entity['onReset']>().toEqualTypeOf<() => void>();
});
