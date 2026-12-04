import { allSettled, createEffect, fork, type Scope } from 'effector';
import { Provider } from 'effector-solid';
import {
  type Accessor,
  createComponent,
  createEffect as createReaction,
  createRoot,
  createSignal,
} from 'solid-js';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';

import { child, computed, model, modelState, ref, task, union } from '../lib';
import {
  childrenOf,
  useChildIds,
  useChildren,
  useComputed,
  useInstance,
  useInstanceEvents,
  useInstanceIds,
  useModel,
  useReferrerIds,
  useResolvedId,
  useTaskPending,
  useUnionInstance,
} from '../lib/solid';

interface Subtask {
  todoId: string;
  done: boolean;
}

const Todos = model({
  name: 'solid-todos',
  defaults: { title: '', completed: false },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    renamed: (todo, title: string) => ({ ...todo, title }),
  },
});
const Subtasks = model({
  name: 'solid-subtasks',
  defaults: { todoId: '', done: false } as Subtask,
  events: {
    toggled: subtask => ({ ...subtask, done: !subtask.done }),
  },
});
const subtasks = child({ parent: Todos, model: Subtasks, key: 'todoId' });
const titleLength = computed(Todos, todo => todo.title.length);

const Adults = model({
  name: 'solid-adults',
  defaults: { name: '', passport: '' },
  events: { cleared: adult => ({ ...adult, passport: '' }) },
});
const Kids = model({
  name: 'solid-kids',
  defaults: { name: '', age: 0 },
  events: { grown: (kid, years: number) => ({ ...kid, age: kid.age + years }) },
});
const passengers = union({ adult: Adults, kid: Kids });

const countDone = (items: Subtask[]) => items.filter(item => item.done).length;

const seed = (): Scope =>
  fork({
    values: [
      [
        Todos.$state,
        modelState(
          {
            a: { title: 'A', completed: false },
            b: { title: 'Bee', completed: false },
          },
          { first: 'a' },
        ),
      ],
      [
        Subtasks.$state,
        modelState({
          a1: { todoId: 'a', done: true },
          a2: { todoId: 'a', done: false },
          b1: { todoId: 'b', done: false },
        }),
      ],
      [
        Adults.$state,
        modelState({ p1: { name: 'Ann', passport: '42' } }, { lead: 'p1' }),
      ],
      [Kids.$state, modelState({ p1: { name: 'Kit', age: 5 } })],
    ],
  });

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
});

// Хуки вызываются как в компоненте: внутри Provider со своим scope.
function mount<Result>(scope: Scope, setup: () => Result): Result {
  let result!: Result;

  dispose = createRoot(stop => {
    const rendered = createComponent(Provider, {
      value: scope,
      get children() {
        result = setup();

        return null;
      },
    }) as unknown;

    if (typeof rendered === 'function') {
      rendered();
    }

    return stop;
  });

  return result;
}

// Сколько раз значение сообщило о себе подписчику.
function track(scope: Scope, value: Accessor<unknown>): () => number {
  let runs = 0;

  mountMore(scope, () => {
    createReaction(() => {
      value();
      runs += 1;
    });
  });

  return () => runs;
}

const extra: (() => void)[] = [];

function mountMore(scope: Scope, setup: () => void): void {
  const previous = dispose;

  mount(scope, setup);
  extra.push(dispose!);
  dispose = () => {
    previous?.();
    extra.splice(0).forEach(stop => stop());
  };
}

describe('привязки к Solid', () => {
  test('useInstance: по id и по алиасу; чужая запись не будит', async () => {
    const scope = seed();
    const { byId, byAlias, title } = mount(scope, () => ({
      byId: useInstance(Todos, 'a'),
      byAlias: useInstance(Todos, 'first'),
      title: useInstance(Todos, 'a', todo => todo?.title),
    }));
    const runs = track(scope, byId);
    const titleRuns = track(scope, title);

    expect(byId()).toEqual({ title: 'A', completed: false });
    expect(byAlias()).toBe(byId());
    expect(title()).toBe('A');
    expect(runs()).toBe(1);

    await allSettled(Todos.events.toggled, { scope, params: { id: 'b' } });
    expect(runs()).toBe(1);

    await allSettled(Todos.events.toggled, { scope, params: { id: 'a' } });
    expect(byId()?.completed).toBe(true);
    expect(runs()).toBe(2);
    // Выбранное значение не изменилось.
    expect(titleRuns()).toBe(1);

    expectTypeOf(byId).toEqualTypeOf<
      Accessor<{ title: string; completed: boolean } | undefined>
    >();
    expectTypeOf(title).toEqualTypeOf<Accessor<string | undefined>>();
  });

  test('id-функция: значение следует за ней', () => {
    const scope = seed();
    const [id, setId] = createSignal<string | null>('a');
    const { todo, resolved } = mount(scope, () => ({
      todo: useInstance(Todos, id),
      resolved: useResolvedId(Todos, id),
    }));

    expect(todo()?.title).toBe('A');

    setId('b');
    expect(todo()?.title).toBe('Bee');

    setId('first');
    expect(resolved()).toBe('a');

    setId(null);
    expect(todo()).toBeUndefined();
    expect(resolved()).toBeNull();
  });

  test('useInstanceIds: меняется только вместе с набором', async () => {
    const scope = seed();
    const ids = mount(scope, () => useInstanceIds(Todos));
    const runs = track(scope, ids);

    expect(ids()).toEqual(['a', 'b']);

    await allSettled(Todos.events.toggled, { scope, params: { id: 'a' } });
    expect(runs()).toBe(1);

    await allSettled(Todos.create, { scope, params: { id: 'c' } });
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(runs()).toBe(2);
  });

  test('useInstanceEvents: событие уходит текущему id', async () => {
    const scope = seed();
    const [id, setId] = createSignal('a');
    const events = mount(scope, () => useInstanceEvents(Todos, id));

    events.renamed('One');
    setId('b');
    events.renamed('Two');
    events.toggled();
    await allSettled(scope);

    expect(scope.getState(Todos.$instances)).toEqual({
      a: { title: 'One', completed: false },
      b: { title: 'Two', completed: true },
    });
  });

  test('useChildIds и useChildren: id, дети и агрегат', async () => {
    const scope = seed();
    const { ids, items, done } = mount(scope, () => ({
      ids: useChildIds(subtasks, 'first'),
      items: useChildren(subtasks, 'a'),
      done: useChildren(subtasks, 'a', countDone),
    }));
    const idRuns = track(scope, ids);
    const itemRuns = track(scope, items);
    const doneRuns = track(scope, done);

    expect(ids()).toEqual(['a1', 'a2']);
    expect(items()).toHaveLength(2);
    expect(done()).toBe(1);

    // Чужой ребёнок никого не будит.
    await allSettled(Subtasks.events.toggled, { scope, params: { id: 'b1' } });
    expect([idRuns(), itemRuns(), doneRuns()]).toEqual([1, 1, 1]);

    await allSettled(Subtasks.events.toggled, { scope, params: { id: 'a2' } });
    expect(done()).toBe(2);
    expect([idRuns(), itemRuns(), doneRuns()]).toEqual([1, 2, 2]);

    await allSettled(Subtasks.create, {
      scope,
      params: { id: 'a3', data: { todoId: 'a' } },
    });
    expect(ids()).toEqual(['a1', 'a2', 'a3']);
    expect(done()).toBe(2);
    expect(doneRuns()).toBe(2);
  });

  test('useComputed: значение своего экземпляра', async () => {
    const scope = seed();
    const length = mount(scope, () => useComputed(titleLength, 'first'));
    const runs = track(scope, length);

    expect(length()).toBe(1);

    await allSettled(Todos.events.renamed, {
      scope,
      params: { id: 'b', payload: 'Other' },
    });
    expect(runs()).toBe(1);

    await allSettled(Todos.events.renamed, {
      scope,
      params: { id: 'a', payload: 'Long' },
    });
    expect(length()).toBe(4);
  });

  test('useTaskPending: пока идёт работа над экземпляром', async () => {
    let finish!: () => void;
    const saveFx = createEffect(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        }),
    );
    const saving = task(Todos, { effect: saveFx });
    const scope = seed();
    const { own, other } = mount(scope, () => ({
      own: useTaskPending(saving, 'first'),
      other: useTaskPending(saving, 'b'),
    }));

    expect(own()).toBe(false);

    const settled = allSettled(saving.start, { scope, params: { id: 'a' } });

    await new Promise(resolve => setTimeout(resolve));
    expect(own()).toBe(true);
    expect(other()).toBe(false);

    finish();
    await settled;
    expect(own()).toBe(false);
  });

  test('useReferrerIds: кто ссылается на цель', async () => {
    const Boards = model({
      name: 'solid-boards',
      defaults: { selected: [] as string[] },
    });
    const selected = ref({ from: Boards, field: 'selected', to: Todos });
    const scope = seed();

    await allSettled(Boards.create, {
      scope,
      params: [
        { id: 'x', data: { selected: ['a'] } },
        { id: 'y', data: { selected: ['a', 'b'] } },
      ],
    });

    const { toA, toB } = mount(scope, () => ({
      toA: useReferrerIds(selected, 'first'),
      toB: useReferrerIds(selected, 'b'),
    }));

    expect(toA()).toEqual(['x', 'y']);
    expect(toB()).toEqual(['y']);

    await allSettled(Boards.delete, { scope, params: 'y' });
    expect(toA()).toEqual(['x']);
    expect(toB()).toEqual([]);
  });

  test('useModel: состояние, события, запись и удаление', async () => {
    const scope = seed();
    const todo = mount(scope, () => useModel(Todos, 'first'));

    expect(todo.id).toBe('a');
    expect(todo.exists).toBe(true);
    expect(todo.state).toEqual({ title: 'A', completed: false });

    todo.events.toggled();
    todo.events.renamed('Renamed');
    await allSettled(scope);
    expect(todo.state).toEqual({ title: 'Renamed', completed: true });

    todo.update({ title: 'Updated' });
    await allSettled(scope);
    expect(todo.state?.title).toBe('Updated');

    todo.remove();
    await allSettled(scope);
    expect(todo.exists).toBe(false);
    expect(todo.state).toBeUndefined();
    expect(Object.keys(scope.getState(Subtasks.$instances))).toEqual(['b1']);

    expectTypeOf(todo.events.renamed).toEqualTypeOf<
      (payload: string) => void
    >();
  });

  test('useModel: связи читаются как свойства, каждое отслеживается отдельно', async () => {
    const scope = seed();
    const todo = mount(scope, () =>
      useModel(Todos, 'a', {
        subtaskIds: subtasks,
        items: childrenOf(subtasks),
        done: childrenOf(subtasks, countDone),
        length: titleLength,
      }),
    );
    const stateRuns = track(scope, () => todo.state);
    const doneRuns = track(scope, () => todo.done);

    expect(todo.subtaskIds).toEqual(['a1', 'a2']);
    expect(todo.items).toHaveLength(2);
    expect(todo.done).toBe(1);
    expect(todo.length).toBe(1);

    await allSettled(Subtasks.events.toggled, { scope, params: { id: 'a2' } });
    expect(todo.done).toBe(2);
    expect(doneRuns()).toBe(2);
    // Состояние самого экземпляра не менялось.
    expect(stateRuns()).toBe(1);

    expectTypeOf(todo.subtaskIds).toEqualTypeOf<string[]>();
    expectTypeOf(todo.done).toEqualTypeOf<number>();
    expectTypeOf(todo.length).toEqualTypeOf<number | undefined>();
  });

  test('useModel: id-функция переключает экземпляр, действия идут текущему', async () => {
    const scope = seed();
    const [id, setId] = createSignal<string | null>('a');
    const todo = mount(scope, () => useModel(Todos, id));

    setId('b');
    expect(todo.state?.title).toBe('Bee');

    todo.events.toggled();
    await allSettled(scope);
    expect(scope.getState(Todos.$instances)['b']?.completed).toBe(true);
    expect(scope.getState(Todos.$instances)['a']?.completed).toBe(false);

    // Без экземпляра действия ничего не делают.
    setId(null);
    todo.events.toggled();
    todo.remove();
    await allSettled(scope);
    expect(Object.keys(scope.getState(Todos.$instances))).toEqual(['a', 'b']);
  });

  test('объединение: экземпляр по ссылке, события своей модели', async () => {
    const scope = seed();
    const { adult, kid, instance, missing } = mount(scope, () => ({
      adult: useModel(passengers, { kind: 'adult', id: 'lead' }),
      kid: useModel(passengers, () => ({ kind: 'kid' as const, id: 'p1' })),
      instance: useUnionInstance(passengers, { kind: 'adult', id: 'p1' }),
      missing: useModel(passengers, { kind: 'kid', id: 'nobody' }),
    }));

    expect(missing()).toBeUndefined();
    expect(instance()).toEqual({
      kind: 'adult',
      id: 'p1',
      state: { name: 'Ann', passport: '42' },
    });

    const lead = adult();

    expect(lead?.id).toBe('p1');

    if (lead?.kind === 'adult') {
      expectTypeOf(lead.state.passport).toEqualTypeOf<string>();
      lead.events.cleared();
    }

    const child = kid();

    if (child?.kind === 'kid') {
      child.events.grown(2);
      child.update({ name: 'Kat' });
    }

    await allSettled(scope);
    expect(adult()?.state).toEqual({ name: 'Ann', passport: '' });
    expect(kid()?.state).toEqual({ name: 'Kat', age: 7 });
    // События привязаны к виду и id: изменение состояния их не пересоздаёт.
    expect(kid()?.events).toBe(child?.events);

    adult()?.remove();
    await allSettled(scope);
    expect(adult()).toBeUndefined();
    expect(kid()?.state.name).toBe('Kat');
  });
});
