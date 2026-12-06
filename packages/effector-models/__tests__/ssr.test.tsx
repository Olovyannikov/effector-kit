/** @vitest-environment jsdom */
import { act } from '@testing-library/react';
import {
  allSettled,
  createEffect,
  createEvent,
  createStore,
  fork,
  sample,
  serialize,
} from 'effector';
import { Provider, useUnit } from 'effector-react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { collection, model } from '../lib';
import { useInstanceIds, useCollection } from '../lib/react';

// Сервер: свой scope на каждый запрос, рендер в строку, снимок состояния.
// Клиент: scope из снимка, гидрация той же разметки, дальше приложение живёт.

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function hydrate(html: string, app: React.ReactNode) {
  const container = document.createElement('div');
  const errors: unknown[] = [];

  container.innerHTML = html;
  document.body.append(container);
  vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args));

  act(() => {
    hydrateRoot(container, app, {
      onRecoverableError: error => errors.push(error),
    });
  });

  return { container, errors };
}

describe('SSR: коллекция данных', () => {
  const Todos = collection({
    name: 'ssr-todos',
    defaults: { title: '', done: false },
    events: { toggled: todo => ({ ...todo, done: !todo.done }) },
  });

  function Row({ id }: { id: string }) {
    const { state, events } = useCollection(Todos, id);

    return (
      <li>
        <button type="button" onClick={() => events.toggled()}>
          {state?.title}:{state?.done ? 'done' : 'open'}
        </button>
      </li>
    );
  }
  function List() {
    return (
      <ul>
        {useInstanceIds(Todos).map(id => (
          <Row key={id} id={id} />
        ))}
      </ul>
    );
  }

  test('рендер на сервере, гидрация на клиенте, дальше события работают', async () => {
    const server = fork();

    await allSettled(Todos.create, {
      scope: server,
      params: [
        { id: 'a', data: { title: 'A' } },
        { id: 'b', data: { title: 'B', done: true } },
      ],
    });

    const html = renderToString(
      <Provider value={server}>
        <List />
      </Provider>,
    );
    const data = JSON.parse(JSON.stringify(serialize(server)));
    const client = fork({ values: data });
    const { container, errors } = hydrate(
      html,
      <Provider value={client}>
        <List />
      </Provider>,
    );

    expect(errors).toEqual([]);
    expect(container.textContent).toBe('A:openB:done');

    await act(async () => {
      container.querySelector('button')!.click();
    });
    expect(container.textContent).toBe('A:doneB:done');
  });
});

describe('SSR: модель с интерфейсом', () => {
  const loadFx = createEffect<string, string>();
  const appStarted = createEvent();

  const Files = model(
    ({ id, deleted, $active }) => {
      const loaded = createEvent<string>();
      const renamed = createEvent<string>();
      const $title = createStore('', { sid: 'title' })
        .on(loaded, (_, title) => title)
        .on(renamed, (_, title) => title);
      const fetchFx = createEffect(() => loadFx(id ?? ''));

      sample({ clock: fetchFx.doneData, target: loaded });
      // Подписка на событие снаружи — только для экземпляров этого scope.
      sample({ clock: appStarted, filter: $active, target: fetchFx });
      $title.reset(deleted);

      return { title: $title, renamed };
    },
    { name: 'ssr-files' },
  );

  function Row({ id }: { id: string }) {
    const file = Files.instance(id);
    const { title, onRename } = useUnit({
      title: file.title,
      onRename: file.renamed,
    });

    return (
      <li>
        <button type="button" onClick={() => onRename(`${title}!`)}>
          {title}
        </button>
      </li>
    );
  }
  function List() {
    const ids = useUnit(Files.$ids);

    return (
      <ul>
        {ids.map(id => (
          <Row key={id} id={id} />
        ))}
      </ul>
    );
  }

  // Один «запрос»: свой scope, свои экземпляры, загрузка, рендер, снимок.
  async function request(ids: string[]) {
    const fetched: string[] = [];
    const scope = fork({
      handlers: [
        [
          loadFx,
          async (id: string) => {
            fetched.push(id);
            await new Promise(resolve => setTimeout(resolve, 1));

            return `Title of ${id}`;
          },
        ],
      ],
    });

    await allSettled(Files.create, { scope, params: ids });
    await allSettled(appStarted, { scope });

    const html = renderToString(
      <Provider value={scope}>
        <List />
      </Provider>,
    );

    return {
      html,
      data: JSON.parse(JSON.stringify(serialize(scope))),
      fetched,
    };
  }

  test('параллельные запросы не видят экземпляров друг друга', async () => {
    const [first, second] = await Promise.all([
      request(['a', 'b']),
      request(['b', 'c']),
    ]);

    expect(first.fetched.sort()).toEqual(['a', 'b']);
    expect(second.fetched.sort()).toEqual(['b', 'c']);
    expect(first.html).toBe(
      '<ul><li><button type="button">Title of a</button></li><li><button type="button">Title of b</button></li></ul>',
    );
    expect(first.data['effector-models:ssr-files:ids']).toEqual(['a', 'b']);
    expect(second.data['effector-models:ssr-files:ids']).toEqual(['b', 'c']);
    expect(first.data['effector-models:ssr-files:c|title']).toBeUndefined();
  });

  test('гидрация на клиенте: та же разметка, дальше события работают', async () => {
    const { html, data } = await request(['a', 'b']);
    const client = fork({ values: data });
    const { container, errors } = hydrate(
      html,
      <Provider value={client}>
        <List />
      </Provider>,
    );

    expect(errors).toEqual([]);
    expect(container.textContent).toBe('Title of aTitle of b');

    await act(async () => {
      container.querySelector('button')!.click();
    });
    expect(container.textContent).toBe('Title of a!Title of b');
    expect(client.getState(Files.$instances)).toEqual({
      a: { title: 'Title of a!' },
      b: { title: 'Title of b' },
    });
  });
});
