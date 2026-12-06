import {
  allSettled,
  createEvent,
  createStore,
  fork,
  type Scope,
} from 'effector';
import { EffectorScopePlugin } from 'effector-vue/composition';
import {
  type ComputedRef,
  createApp,
  effectScope,
  ref as signal,
  watchSyncEffect,
} from 'vue';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';

import {
  child,
  collection,
  collectionState,
  computed,
  model,
  ref,
  union,
} from '../lib';
import {
  childrenOf,
  useChildIds,
  useChildren,
  useComputed,
  useInstance,
  useInstanceIds,
  useCollection,
  useModel,
  useReferrerIds,
  useResolvedId,
  useUnionInstance,
} from '../lib/vue';

interface Subtask {
  todoId: string;
  done: boolean;
}

const Todos = collection({
  name: 'solid-todos',
  defaults: { title: '', completed: false },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    renamed: (todo, title: string) => ({ ...todo, title }),
  },
});
const Subtasks = collection({
  name: 'solid-subtasks',
  defaults: { todoId: '', done: false } as Subtask,
  events: {
    toggled: subtask => ({ ...subtask, done: !subtask.done }),
  },
});
const subtasks = child({ parent: Todos, children: Subtasks, key: 'todoId' });
const titleLength = computed(Todos, todo => todo.title.length);

const Adults = collection({
  name: 'solid-adults',
  defaults: { name: '', passport: '' },
  events: { cleared: adult => ({ ...adult, passport: '' }) },
});
const Kids = collection({
  name: 'solid-kids',
  defaults: { name: '', age: 0 },
  events: { grown: (kid, years: number) => ({ ...kid, age: kid.age + years }) },
});
const passengers = union({ adult: Adults, kid: Kids });

const Notes = model(
  () => {
    const renamed = createEvent<string>();
    const $title = createStore('').on(renamed, (_, title) => title);

    return { title: $title, renamed };
  },
  { name: 'vue-use-model' },
);

const countDone = (items: Subtask[]) => items.filter(item => item.done).length;

const seed = (): Scope =>
  fork({
    values: [
      [
        Todos.$state,
        collectionState(
          {
            a: { title: 'A', completed: false },
            b: { title: 'Bee', completed: false },
          },
          { first: 'a' },
        ),
      ],
      [
        Subtasks.$state,
        collectionState({
          a1: { todoId: 'a', done: true },
          a2: { todoId: 'a', done: false },
          b1: { todoId: 'b', done: false },
        }),
      ],
      [
        Adults.$state,
        collectionState(
          { p1: { name: 'Ann', passport: '42' } },
          { lead: 'p1' },
        ),
      ],
      [Kids.$state, collectionState({ p1: { name: 'Kit', age: 5 } })],
    ],
  });

const disposers: (() => void)[] = [];

afterEach(() => {
  disposers.splice(0).forEach(stop => stop());
});

// Хуки вызываются как в `setup`: в приложении, которому передан scope.
function mount<Result>(scope: Scope, setup: () => Result): Result {
  const app = createApp({ render: () => null });
  const effects = effectScope();

  app.use(EffectorScopePlugin({ scope }));
  disposers.push(() => effects.stop());

  return app.runWithContext(() => effects.run(setup)!);
}

// Сколько раз значение сообщило о себе подписчику.
function track(read: () => unknown): () => number {
  const effects = effectScope();
  let runs = 0;

  effects.run(() => {
    watchSyncEffect(() => {
      read();
      runs += 1;
    });
  });
  disposers.push(() => effects.stop());

  return () => runs;
}

describe('привязки к Vue', () => {
  test('useInstance: по id и по алиасу; чужая запись не будит', async () => {
    const scope = seed();
    const { byId, byAlias, title } = mount(scope, () => ({
      byId: useInstance(Todos, 'a'),
      byAlias: useInstance(Todos, 'first'),
      title: useInstance(Todos, 'a', todo => todo?.title),
    }));
    const runs = track(() => byId.value);
    const titleRuns = track(() => title.value);

    expect(byId.value).toEqual({ title: 'A', completed: false });
    expect(byAlias.value).toBe(byId.value);
    expect(title.value).toBe('A');
    expect(runs()).toBe(1);

    await allSettled(Todos.events.toggled, { scope, params: { id: 'b' } });
    expect(runs()).toBe(1);

    await allSettled(Todos.events.toggled, { scope, params: { id: 'a' } });
    expect(byId.value?.completed).toBe(true);
    expect(runs()).toBe(2);
    // Выбранное значение не изменилось.
    expect(titleRuns()).toBe(1);

    expectTypeOf(byId).toEqualTypeOf<
      ComputedRef<{ title: string; completed: boolean } | undefined>
    >();
    expectTypeOf(title).toEqualTypeOf<ComputedRef<string | undefined>>();
  });

  test('id-функция: значение следует за ней', () => {
    const scope = seed();
    const id = signal<string | null>('a');
    const { todo, resolved } = mount(scope, () => ({
      todo: useInstance(Todos, id),
      resolved: useResolvedId(Todos, id),
    }));

    expect(todo.value?.title).toBe('A');

    id.value = 'b';
    expect(todo.value?.title).toBe('Bee');

    id.value = 'first';
    expect(resolved.value).toBe('a');

    id.value = null;
    expect(todo.value).toBeUndefined();
    expect(resolved.value).toBeNull();
  });

  test('useInstanceIds: меняется только вместе с набором', async () => {
    const scope = seed();
    const ids = mount(scope, () => useInstanceIds(Todos));
    const runs = track(() => ids.value);

    expect(ids.value).toEqual(['a', 'b']);

    await allSettled(Todos.events.toggled, { scope, params: { id: 'a' } });
    expect(runs()).toBe(1);

    await allSettled(Todos.create, { scope, params: { id: 'c' } });
    expect(ids.value).toEqual(['a', 'b', 'c']);
    expect(runs()).toBe(2);
  });

  test('useCollection: событие уходит текущему id', async () => {
    const scope = seed();
    const id = signal('a');
    const events = mount(scope, () => useCollection(Todos, id).events);

    events.renamed('One');
    id.value = 'b';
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
    const idRuns = track(() => ids.value);
    const itemRuns = track(() => items.value);
    const doneRuns = track(() => done.value);

    expect(ids.value).toEqual(['a1', 'a2']);
    expect(items.value).toHaveLength(2);
    expect(done.value).toBe(1);

    // Чужой ребёнок никого не будит.
    await allSettled(Subtasks.events.toggled, { scope, params: { id: 'b1' } });
    expect([idRuns(), itemRuns(), doneRuns()]).toEqual([1, 1, 1]);

    await allSettled(Subtasks.events.toggled, { scope, params: { id: 'a2' } });
    expect(done.value).toBe(2);
    expect([idRuns(), itemRuns(), doneRuns()]).toEqual([1, 2, 2]);

    await allSettled(Subtasks.create, {
      scope,
      params: { id: 'a3', data: { todoId: 'a' } },
    });
    expect(ids.value).toEqual(['a1', 'a2', 'a3']);
    expect(done.value).toBe(2);
    expect(doneRuns()).toBe(2);
  });

  test('useComputed: значение своего экземпляра', async () => {
    const scope = seed();
    const length = mount(scope, () => useComputed(titleLength, 'first'));
    const runs = track(() => length.value);

    expect(length.value).toBe(1);

    await allSettled(Todos.events.renamed, {
      scope,
      params: { id: 'b', payload: 'Other' },
    });
    expect(runs()).toBe(1);

    await allSettled(Todos.events.renamed, {
      scope,
      params: { id: 'a', payload: 'Long' },
    });
    expect(length.value).toBe(4);
  });

  test('useReferrerIds: кто ссылается на цель', async () => {
    const Boards = collection({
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

    expect(toA.value).toEqual(['x', 'y']);
    expect(toB.value).toEqual(['y']);

    await allSettled(Boards.delete, { scope, params: 'y' });
    expect(toA.value).toEqual(['x']);
    expect(toB.value).toEqual([]);
  });

  test('useCollection: состояние, события, запись и удаление', async () => {
    const scope = seed();
    const todo = mount(scope, () => useCollection(Todos, 'first'));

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

  test('useCollection: связи читаются как свойства, каждое отслеживается отдельно', async () => {
    const scope = seed();
    const todo = mount(scope, () =>
      useCollection(Todos, 'a', {
        subtaskIds: subtasks,
        items: childrenOf(subtasks),
        done: childrenOf(subtasks, countDone),
        length: titleLength,
      }),
    );
    const stateRuns = track(() => todo.state);
    const doneRuns = track(() => todo.done);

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

  test('useCollection: id-функция переключает экземпляр, действия идут текущему', async () => {
    const scope = seed();
    const id = signal<string | null>('a');
    const todo = mount(scope, () => useCollection(Todos, id));

    id.value = 'b';
    expect(todo.state?.title).toBe('Bee');

    todo.events.toggled();
    await allSettled(scope);
    expect(scope.getState(Todos.$instances)['b']?.completed).toBe(true);
    expect(scope.getState(Todos.$instances)['a']?.completed).toBe(false);

    // Без экземпляра действия ничего не делают.
    id.value = null;
    todo.events.toggled();
    todo.remove();
    await allSettled(scope);
    expect(Object.keys(scope.getState(Todos.$instances))).toEqual(['a', 'b']);
  });

  test('объединение: экземпляр по ссылке, события своей модели', async () => {
    const scope = seed();
    const { adult, kid, instance, missing } = mount(scope, () => ({
      adult: useCollection(passengers, { kind: 'adult', id: 'lead' }),
      kid: useCollection(passengers, () => ({
        kind: 'kid' as const,
        id: 'p1',
      })),
      instance: useUnionInstance(passengers, { kind: 'adult', id: 'p1' }),
      missing: useCollection(passengers, { kind: 'kid', id: 'nobody' }),
    }));

    expect(missing.value).toBeUndefined();
    expect(instance.value).toEqual({
      kind: 'adult',
      id: 'p1',
      state: { name: 'Ann', passport: '42' },
    });

    const lead = adult.value;

    expect(lead?.id).toBe('p1');

    if (lead?.kind === 'adult') {
      expectTypeOf(lead.state.passport).toEqualTypeOf<string>();
      lead.events.cleared();
    }

    const child = kid.value;

    if (child?.kind === 'kid') {
      child.events.grown(2);
      child.update({ name: 'Kat' });
    }

    await allSettled(scope);
    expect(adult.value?.state).toEqual({ name: 'Ann', passport: '' });
    expect(kid.value?.state).toEqual({ name: 'Kat', age: 7 });
    // События привязаны к виду и id: изменение состояния их не пересоздаёт.
    expect(kid.value?.events).toBe(child?.events);

    adult.value?.remove();
    await allSettled(scope);
    expect(adult.value).toBeUndefined();
    expect(kid.value?.state.name).toBe('Kat');
  });
});

describe('useModel во Vue', () => {
  test('состояние и события экземпляра; null для id не из модели; реактивный id', async () => {
    const scope = fork();

    await allSettled(Notes.create, { scope, params: ['a', 'b'] });

    const id = signal<string | null>('a');
    const view = mount(scope, () => useModel(Notes, id));

    expect(view.value).toMatchObject({ title: '' });

    view.value!.renamed('Groceries');
    expect(view.value?.title).toBe('Groceries');
    expect(scope.getState(Notes.$instances).b?.title).toBe('');

    id.value = 'b';
    expect(view.value?.title).toBe('');
    id.value = 'missing';
    expect(view.value).toBeNull();
    id.value = null;
    expect(view.value).toBeNull();

    await allSettled(Notes.delete, { scope, params: 'a' });
    id.value = 'a';
    expect(view.value).toBeNull();

    type View = NonNullable<(typeof view)['value']>;

    expectTypeOf<View['title']>().toEqualTypeOf<string>();
    expectTypeOf<View['renamed']>().toEqualTypeOf<(payload: string) => void>();
  });
});
