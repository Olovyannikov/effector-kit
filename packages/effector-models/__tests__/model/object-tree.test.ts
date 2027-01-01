import { allSettled, createStore, fork } from 'effector';
import { expect, expectTypeOf, test } from 'vitest';
import { model, child, normalize, computed } from '../../lib';

interface NodeDto {
  name: string;
  children?: NodeDto[];
}

test('recursive set and upsert use one writer across interfaces and keep the original document intact', async () => {
  const Base = model({ parent: null as string | null, title: '' });
  const Nodes = Base.api({
    renamed: (node, title: string) => ({ ...node, title }),
  });
  const tree = child({ parent: Base, children: Nodes, field: 'parent' });
  const outline = normalize(Base, {
    id: (item: NodeDto, { parentId }) =>
      parentId === null ? item.name : parentId + '/' + item.name,
    data: item => ({ title: item.name }),
    nested: { children: { relation: tree, recursive: true } },
  });
  const scope = fork();
  const doc = [
    { name: 'a', children: [{ name: 'b', children: [{ name: 'c' }] }] },
    { name: 'z' },
  ];
  const $created = createStore<string[]>([], { serialize: 'ignore' }).on(
    Nodes.instances.created,
    (log, e) => [...log, e.id],
  );
  await allSettled(outline.set, { scope, params: doc });
  expect(scope.getState($created)).toEqual(['a', 'a/b', 'a/b/c', 'z']);
  const before = scope.getState(Nodes.instances.$state);
  expect(before['a/b/c']).toEqual({ title: 'c', parent: 'a/b' });
  expect(doc[0]!.children![0]).toEqual({
    name: 'b',
    children: [{ name: 'c' }],
  });
  await allSettled(outline.upsert, {
    scope,
    params: { name: 'a', children: [{ name: 'new' }] },
  });
  expect(scope.getState(tree.$idsByParent).a).toEqual(['a/b', 'a/new']);
  await allSettled(outline.set, {
    scope,
    params: [{ name: 'z' }, { name: 'a' }],
  });
  expect(scope.getState(Nodes.instances.$ids)).toEqual(['z', 'a']);
  expect(scope.getState(Nodes.instances.$state).z).toBe(before.z);
  expect(scope.getState(tree.$idsByParent)).toEqual({});
});

test('direct nested relations use string ids and omit document metadata from state', async () => {
  const Lists = model({ title: '' });
  const Tasks = model({ title: '', owner: '' });
  const tasks = child({ parent: Lists, children: Tasks, field: 'owner' });
  const lists = normalize(Lists, { nested: { tasks } });
  const scope = fork();
  await allSettled(lists.set, {
    scope,
    params: [{ id: 'p', title: 'work', tasks: [{ id: 't', title: 'read' }] }],
  });
  expect(scope.getState(Lists.instances.$state)).toEqual({
    p: { title: 'work' },
  });
  expect(scope.getState(Tasks.instances.$state)).toEqual({
    t: { title: 'read', owner: 'p' },
  });
  await allSettled(lists.set, { scope, params: [{ id: 'p' }] });
  expect(scope.getState(Tasks.instances.$ids)).toEqual([]);
});

test('computed returns a scoped store, reads related values and detects cycles', async () => {
  const Nodes = model({ next: '', value: 1 });
  const $factor = createStore(1);
  const $values = computed(Nodes, node => node.value);
  const $totals = computed(
    Nodes,
    $factor,
    (node, factor, _id, get): number =>
      node.value * factor + (get(node.next) ?? 0),
  );
  const seed = Nodes.instances.seed({
    a: { next: 'b', value: 3 },
    b: { next: '', value: 5 },
  });
  const a = fork({ values: [seed] });
  const b = fork({ values: [seed, [$factor, 2]] });
  expectTypeOf(a.getState($values)).toEqualTypeOf<Record<string, number>>();
  expect(a.getState($totals)).toEqual({ a: 8, b: 5 });
  expect(b.getState($totals)).toEqual({ a: 16, b: 10 });
  await allSettled(Nodes.instances.update, {
    scope: a,
    params: { id: 'b', payload: { value: 8 } },
  });
  expect(a.getState($totals)).toEqual({ a: 11, b: 8 });
  expect(b.getState($totals)).toEqual({ a: 16, b: 10 });
  const cyclic = fork({
    values: [Nodes.instances.seed({ x: { next: 'x', value: 0 } })],
  });
  expect(() => cyclic.getState($totals)).toThrow(/depends on itself/);
});

test('mapping runs once per input and nested ids can depend on the parent', async () => {
  interface ListDto {
    name: string;
    tasks: { name: string }[];
  }
  const Lists = model({ title: '' });
  const Tasks = model({ title: '', owner: '' });
  const tasks = child({ parent: Lists, children: Tasks, field: 'owner' });
  let visits = 0;
  const lists = normalize(Lists, {
    id: (list: ListDto) => list.name,
    data: list => {
      visits++;
      return { title: list.name };
    },
    nested: {
      tasks: {
        relation: tasks,
        id: (task, { parentId }) => parentId + '/' + task.name,
        data: task => ({ title: task.name }),
      },
    },
  });
  const scope = fork();
  await allSettled(lists.set, {
    scope,
    params: [
      { name: 'a', tasks: [{ name: 'x' }] },
      { name: 'b', tasks: [{ name: 'x' }] },
    ],
  });
  expect(visits).toBe(2);
  expect(scope.getState(Tasks.instances.$state)).toEqual({
    'a/x': { title: 'x', owner: 'a' },
    'b/x': { title: 'x', owner: 'b' },
  });
  await allSettled(lists.upsert, {
    scope,
    params: { name: 'a', tasks: [{ name: 'y' }] },
  });
  expect(visits).toBe(3);
  expect(scope.getState(tasks.$idsByParent)).toEqual({
    a: ['a/x', 'a/y'],
    b: ['b/x'],
  });
});
