/** @vitest-environment jsdom */

import { allSettled, createEvent, fork, sample } from 'effector';
import { Provider } from 'effector-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import {
  contract,
  define,
  model,
  ref,
  union,
  type TNumber,
  type TString,
} from '@effector-kit/models';
import { useModel } from '../lib';

afterEach(cleanup);

test('useModel resolves union refs to entities with a variant and on-prefixed handlers', async () => {
  const counterModel = model({
    contract: contract({
      count: define.store(define.schema<TNumber>(), 0),
    })(),
    fn: ({ count }) => {
      const setCount = createEvent<number>();

      sample({ clock: setCount, target: count });

      return { count, setCount };
    },
  });
  const noteModel = model({
    contract: contract({
      text: define.store(define.schema<TString>(), ''),
    })(),
    fn: ({ text }) => ({ text }),
  });
  const boardModel = model({
    contract: contract({
      title: define.store(define.schema<TString>(), ''),
    })(),
    fn: ({ title }) => {
      const items = ref(union({ counter: counterModel, note: noteModel }));
      const addCounter = createEvent<string>();
      const addNote = createEvent<string>();

      sample({ clock: addCounter, target: items.add.counter });
      sample({ clock: addNote, target: items.add.note });

      return { title, items, addCounter, addNote };
    },
  });
  const board = boardModel.lens.ids('board').single();
  const scope = fork();

  await allSettled(counterModel.create, {
    scope,
    params: { id: 'c1', data: { count: 1 } },
  });
  await allSettled(noteModel.create, {
    scope,
    params: { id: 'n1', data: { text: 'hello' } },
  });
  await allSettled(boardModel.create, {
    scope,
    params: { id: 'board', data: { title: 'Board' } },
  });
  await allSettled(boardModel.lens.ids('board').addCounter.target(), {
    scope,
    params: 'c1',
  });
  await allSettled(boardModel.lens.ids('board').addNote.target(), {
    scope,
    params: 'n1',
  });

  function Harness() {
    const entity = useModel(boardModel, board);

    return (
      <ul>
        {entity?.items.map(item =>
          item.variant === 'counter' ? (
            <li key={item.id}>
              <button onClick={() => item.onSetCount(item.count + 1)}>
                count:{item.count}
              </button>
            </li>
          ) : (
            <li key={item.id}>note:{item.text}</li>
          ),
        )}
      </ul>
    );
  }

  render(
    <Provider value={scope}>
      <Harness />
    </Provider>,
  );

  expect(screen.getByText('note:hello')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'count:1' }));

  expect(await screen.findByRole('button', { name: 'count:2' })).toBeTruthy();
});
