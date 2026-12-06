import { createQuery as createFarfetchedQuery } from '@farfetched/core';
import {
  allSettled,
  createEffect,
  createEvent,
  createWatch,
  fork,
  sample,
} from 'effector';
import { createMutation, createQuery, invalidate } from 'effector-refetch';
import { persist } from 'effector-storage';
import { describe, expect, test } from 'vitest';

import { collection, collectionState, ref } from '../lib';

// Тесты рецептов из документации (docs/guide/recipes.md): код в них тот же, что на странице.

let counter = 0;
const uniq = (name: string) => `recipes-${name}-${counter++}`;

interface TodoDto {
  id: string;
  title: string;
  completed: boolean;
}

const todos = () =>
  collection({
    name: uniq('todos'),
    defaults: { title: '', completed: false },
    events: {
      toggled: todo => ({ ...todo, completed: !todo.completed }),
    },
  });

const toItems = (list: TodoDto[]) =>
  list.map(({ id, ...data }) => ({ id, data }));

describe('загрузка списка', () => {
  test('эффект → set: повторная загрузка не трогает ссылки и неизменённые экземпляры', async () => {
    const Todos = todos();
    const Boards = collection({
      name: uniq('boards'),
      defaults: { pinned: null as string | null },
    });
    ref({ from: Boards, field: 'pinned', to: Todos });
    const loadTodosFx = createEffect<void, TodoDto[]>();
    sample({ clock: loadTodosFx.doneData, fn: toItems, target: Todos.set });

    let response: TodoDto[] = [
      { id: 'a', title: 'A', completed: false },
      { id: 'b', title: 'B', completed: false },
    ];
    const scope = fork({
      values: [[Boards.$state, collectionState({ main: { pinned: 'a' } })]],
      handlers: [[loadTodosFx, () => response]],
    });

    await allSettled(loadTodosFx, { scope });
    const first = scope.getState(Todos.$instances);

    response = [
      { id: 'a', title: 'A', completed: false },
      { id: 'c', title: 'C', completed: true },
    ];
    await allSettled(loadTodosFx, { scope });

    expect(scope.getState(Todos.$ids)).toEqual(['a', 'c']);
    expect(scope.getState(Todos.$instances).a).toBe(first.a);
    expect(scope.getState(Boards.$instances).main?.pinned).toBe('a');
  });

  test('Farfetched: finished.success → set', async () => {
    const Todos = todos();
    const todosQuery = createFarfetchedQuery({
      handler: async (): Promise<TodoDto[]> => [
        { id: 'a', title: 'A', completed: false },
      ],
    });
    sample({
      clock: todosQuery.finished.success,
      fn: ({ result }) => toItems(result),
      target: Todos.set,
    });
    const scope = fork();

    await allSettled(todosQuery.refresh, { scope });

    expect(scope.getState(Todos.$instances)).toEqual({
      a: { title: 'A', completed: false },
    });
  });

  test('effector-refetch: finished.done → set; мутация обновляет список через invalidate', async () => {
    const Todos = todos();
    const server: TodoDto[] = [{ id: 'a', title: 'A', completed: false }];
    const fetchTodosFx = createEffect(async (): Promise<TodoDto[]> => [
      ...server,
    ]);
    const addTodoFx = createEffect(async (title: string) => {
      server.push({ id: `id-${server.length}`, title, completed: false });
    });
    const todosQuery = createQuery({ effect: fetchTodosFx });
    const addTodo = createMutation({ effect: addTodoFx });

    sample({
      clock: todosQuery.finished.done,
      fn: ({ result }) => toItems(result),
      target: Todos.set,
    });
    invalidate({ on: addTodo, refetch: todosQuery });

    const scope = fork();
    const created: string[][] = [];
    createWatch({ unit: Todos.created, scope, fn: ids => created.push(ids) });

    await allSettled(todosQuery.start, { scope });
    const first = scope.getState(Todos.$instances).a;
    await allSettled(addTodo.mutate, { scope, params: 'B' });

    expect(scope.getState(Todos.$ids)).toEqual(['a', 'id-1']);
    expect(scope.getState(Todos.$instances).a).toBe(first);
    expect(created).toEqual([['a'], ['id-1']]);
  });
});

describe('реакция на создание', () => {
  test('created запускает загрузку для новых экземпляров', async () => {
    const Chats = collection({ name: uniq('chats'), defaults: { title: '' } });
    const loaded: string[][] = [];
    const loadMessagesFx = createEffect((chatIds: string[]) => {
      loaded.push(chatIds);
    });
    sample({ clock: Chats.created, target: loadMessagesFx });
    const scope = fork();

    await allSettled(Chats.set, { scope, params: [{ id: 'a' }, { id: 'b' }] });
    await allSettled(Chats.set, { scope, params: [{ id: 'b' }, { id: 'c' }] });

    expect(loaded).toEqual([['a', 'b'], ['c']]);
  });
});

describe('оптимистичное изменение с откатом', () => {
  test('applied несёт prev: при ошибке сохранения экземпляры возвращаются', async () => {
    const Todos = todos();
    type Change = { id: string; prev: TodoDto | object; next: object };
    const saveTodosFx = createEffect<Change[], void>();

    sample({
      clock: Todos.applied,
      filter: ({ action }) => action === 'toggled',
      fn: ({ changes }) => changes,
      target: saveTodosFx,
    });
    sample({
      clock: saveTodosFx.fail,
      fn: ({ params }) => params.map(({ id, prev }) => ({ id, data: prev })),
      target: Todos.upsert,
    });

    let fails = true;
    const scope = fork({
      values: [
        [
          Todos.$state,
          collectionState({ a: { title: 'A', completed: false } }),
        ],
      ],
      handlers: [
        [
          saveTodosFx,
          () => {
            if (fails) throw new Error('offline');
          },
        ],
      ],
    });

    await allSettled(Todos.events.toggled, { scope, params: { id: 'a' } });
    expect(scope.getState(Todos.$instances).a?.completed).toBe(false);

    fails = false;
    await allSettled(Todos.events.toggled, { scope, params: { id: 'a' } });
    expect(scope.getState(Todos.$instances).a?.completed).toBe(true);
  });
});

describe('сохранение между сессиями', () => {
  test('effector-storage: $state сохраняется и поднимается целиком', async () => {
    const Todos = todos();
    const storage = new Map<string, unknown>();
    const pickup = createEvent();
    persist({
      store: Todos.$state,
      key: 'todos',
      pickup,
      adapter: <State>(key: string) => ({
        get: () => storage.get(key) as State,
        set: (value: State) => {
          storage.set(key, value);
        },
      }),
    });

    const first = fork();
    await allSettled(Todos.create, {
      scope: first,
      params: [{ id: 'a', data: { title: 'A' } }, { id: 'b' }],
    });
    await allSettled(Todos.alias, {
      scope: first,
      params: { alias: 'draft', id: 'a' },
    });
    await allSettled(Todos.move, { scope: first, params: { id: 'b', to: 0 } });

    const second = fork();
    await allSettled(pickup, { scope: second });

    expect(second.getState(Todos.$state)).toEqual({
      ids: ['b', 'a'],
      instances: {
        a: { title: 'A', completed: false },
        b: { title: '', completed: false },
      },
      aliases: { draft: 'a' },
    });

    await allSettled(Todos.events.toggled, {
      scope: second,
      params: { id: 'draft' },
    });
    expect(second.getState(Todos.$instances).a?.completed).toBe(true);
  });
});

// Рецепт «Создать до ответа сервера» (docs/guide/recipes.md): код тот же, что на странице.
describe('создание до ответа сервера', () => {
  const setup = (name: string) => {
    const Notes = collection({
      name,
      defaults: { title: '', text: '' },
    });
    const draftRequested = createEvent<string>();
    const saveNoteFx = createEffect<
      { draftId: string },
      { draftId: string; id: string }
    >();

    // The note appears at once, under a temporary id.
    sample({
      clock: draftRequested,
      fn: id => ({ id, data: { title: 'New note' } }),
      target: Notes.create,
    });
    sample({
      clock: draftRequested,
      fn: draftId => ({ draftId }),
      target: saveNoteFx,
    });

    // The server answered: the instance moves to its id in one step, with
    // everything typed meanwhile.
    sample({
      clock: saveNoteFx.doneData,
      fn: ({ draftId, id }) => ({ from: draftId, to: id }),
      target: Notes.rename,
    });

    // The old id keeps working: whatever still holds it reads the same note.
    sample({
      clock: Notes.renamed,
      fn: ({ from, to }) => ({ alias: from, id: to }),
      target: Notes.alias,
    });

    let answer!: (result: { draftId: string; id: string }) => void;
    const scope = fork({
      handlers: [
        [
          saveNoteFx,
          () =>
            new Promise<{ draftId: string; id: string }>(resolve => {
              answer = resolve;
            }),
        ],
      ],
    });

    return { Notes, draftRequested, scope, answer: () => answer };
  };

  test('экземпляр переезжает на id с сервера, временный id остаётся алиасом', async () => {
    const { Notes, draftRequested, scope, answer } = setup('recipe-draft');
    const settled = allSettled(draftRequested, { scope, params: 'draft-1' });

    await new Promise(resolve => setTimeout(resolve, 0));
    // `allSettled` дождался бы и запроса, который ещё идёт.
    void allSettled(Notes.update, {
      scope,
      params: { id: 'draft-1', data: { text: 'Typed while saving' } },
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    answer()({ draftId: 'draft-1', id: 'note-a' });
    await settled;

    expect(scope.getState(Notes.$instances)).toEqual({
      'note-a': { title: 'New note', text: 'Typed while saving' },
    });
    expect(scope.getState(Notes.$aliases)).toEqual({ 'draft-1': 'note-a' });
  });

  test('черновик, удалённый до ответа, не возвращается', async () => {
    const { Notes, draftRequested, scope, answer } = setup('recipe-draft-gone');
    const settled = allSettled(draftRequested, { scope, params: 'draft-1' });

    await new Promise(resolve => setTimeout(resolve, 0));
    void allSettled(Notes.delete, { scope, params: 'draft-1' });
    await new Promise(resolve => setTimeout(resolve, 0));
    answer()({ draftId: 'draft-1', id: 'note-a' });
    await settled;

    expect(scope.getState(Notes.$instances)).toEqual({});
    expect(scope.getState(Notes.$aliases)).toEqual({});
  });
});
