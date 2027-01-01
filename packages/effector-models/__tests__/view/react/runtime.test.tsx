/** @vitest-environment jsdom */
import { act, renderHook, cleanup } from '@testing-library/react';
import { allSettled, createEvent, createStore, fork } from 'effector';
import { Provider, useStoreMap } from 'effector-react';
import { afterEach, expect, test } from 'vitest';
import { model, child, ref, union, type UnionRef } from '../../../lib';
import { useModel } from '../../../lib/view/react';
import { commandFixture, extensionFixture } from '../../extension-fixture';

afterEach(cleanup);

test('a hook mounted before the first creation learns the commands in its provider', async () => {
  const scope = fork();
  const Rows = model(() => {
    const rename = createEvent<string>();
    const $name = createStore('').on(rename, (_, name) => name);
    return { name: $name, rename, renamed: rename.map(v => v) };
  });
  const { result } = renderHook(() => useModel(Rows, 'a'), {
    wrapper: ({ children }) => <Provider value={scope}>{children}</Provider>,
  });
  expect(result.current).toBeNull();
  const create = () =>
    act(async () => {
      await allSettled(Rows.instances.create, { scope, params: { id: 'a' } });
    });
  await create();
  expect(result.current).not.toHaveProperty('renamed');
  const rename = result.current!.rename;
  act(() => rename('hello'));
  expect(result.current?.name).toBe('hello');
  expect(result.current?.rename).toBe(rename);
  expect(Rows.instances.$ids.getState()).toEqual([]);
  await act(async () => {
    await allSettled(Rows.instances.delete, { scope, params: 'a' });
  });
  expect(result.current).toBeNull();
  await create();
  expect(result.current?.name).toBe('');
});

test('a React hook can use a nested binding made before either model exists', async () => {
  const scope = fork();
  const Groups = model(() => {
    const Rows = model(() => {
      const rename = createEvent<string>();
      const $title = createStore('').on(rename, (_, title) => title);
      return { title: $title, rename };
    });
    return { Rows };
  });
  const Rows = Groups.instances.at('g').instance.models.Rows;
  const { result } = renderHook(() => useModel(Rows, 'a'), {
    wrapper: ({ children }) => <Provider value={scope}>{children}</Provider>,
  });
  expect(result.current).toBeNull();
  await act(async () => {
    await allSettled(Groups.instances.create, { scope, params: { id: 'g' } });
    await allSettled(Rows.instances.create, { scope, params: { id: 'a' } });
  });
  act(() => result.current!.rename('A'));
  expect(result.current?.title).toBe('A');
});

test('object commands follow the interface, provider and selected id', async () => {
  const Base = model({ title: '' });
  const Edit = Base.api({
    renamed: (row, title: string) => ({ ...row, title }),
  });
  const scope = fork({
    values: [Base.instances.seed({ a: { title: 'A' }, b: { title: 'B' } })],
  });
  const { result, rerender } = renderHook(
    ({ id }: { id: string | null }) => useModel(Edit, id),
    {
      wrapper: ({ children }) => <Provider value={scope}>{children}</Provider>,
      initialProps: { id: 'a' } as { id: string | null },
    },
  );
  const rename = result.current!.renamed;
  act(() => rename('first'));
  expect(result.current!.renamed).toBe(rename);
  expect(result.current!.title).toBe('first');
  rerender({ id: null });
  expect(result.current).toBeNull();
  rerender({ id: 'b' });
  expect(result.current!.instance.id).toBe('b');
  act(() => result.current!.instance.update({ title: 'edit' }));
  expect(result.current!.title).toBe('edit');
  act(() => result.current!.instance.reset());
  expect(result.current!.title).toBe('');
  act(() => result.current!.instance.rename('c'));
  expect(result.current).toBeNull();
  rerender({ id: 'c' });
  act(() => result.current!.instance.delete());
  expect(result.current).toBeNull();
  expect(scope.getState(Base.instances.$state)).toEqual({
    a: { title: 'first' },
  });
  expect(fork().getState(Edit.instances.$ids)).toEqual([]);
});

test('a child id subscription only rerenders when its own list changes', async () => {
  const Parents = model({ name: '' });
  const Rows = model({ parent: '', text: '' });
  const relation = child({ parent: Parents, children: Rows, field: 'parent' });
  const scope = fork({
    values: [Rows.instances.seed({ a: { parent: 'p', text: '' } })],
  });
  let renders = 0;
  const { result } = renderHook(
    () => {
      renders++;
      return useStoreMap(relation.$idsByParent, index => index.p);
    },
    {
      wrapper: ({ children }) => <Provider value={scope}>{children}</Provider>,
    },
  );
  expect(result.current).toEqual(['a']);
  await act(async () => {
    await allSettled(Rows.instances.update, {
      scope,
      params: { id: 'a', payload: { text: 'update' } },
    });
  });
  await act(async () => {
    await allSettled(Rows.instances.create, {
      scope,
      params: { id: 'b', payload: { parent: 'q' } },
    });
  });
  expect(renders).toBe(1);
  await act(async () => {
    await allSettled(Rows.instances.create, {
      scope,
      params: { id: 'c', payload: { parent: 'p' } },
    });
  });
  expect(result.current).toEqual(['a', 'c']);
  expect(renders).toBe(2);
});

test('a union hook follows the kind and id, binds commands to the provider and skips unrelated changes', async () => {
  const A = model({ title: '' }).api({
    rename: (row, title: string) => ({ ...row, title }),
  });
  const B = model({ n: 1 }, { increment: row => ({ n: row.n + 1 }) });
  const Rows = union({ a: A, b: B });
  type Address = UnionRef<typeof Rows.models> | null;
  const scope = fork({
    values: [
      A.instances.seed({ x: { title: 'X' } }),
      B.instances.seed({ x: { n: 2 }, y: { n: 3 } }),
    ],
  });
  const { result, rerender } = renderHook(
    (address: Address) => useModel(Rows, address),
    {
      initialProps: null as Address,
      wrapper: ({ children }) => <Provider value={scope}>{children}</Provider>,
    },
  );
  expect(result.current).toBeNull();
  rerender({ kind: 'a', id: 'x' });
  if (result.current?.kind !== 'a') throw Error('Expected a');
  const rename = result.current.rename;
  act(() => rename('A'));
  expect(result.current).toMatchObject({
    title: 'A',
    kind: 'a',
    instance: { id: 'x' },
  });
  rerender({ kind: 'b', id: 'x' });
  const selected = result.current;
  expect(selected).toMatchObject({ n: 2, kind: 'b' });
  expect(selected).not.toHaveProperty('rename');
  act(() => rename('another title'));
  expect(result.current).toBe(selected);
  act(() => {
    const row = result.current;
    if (row?.kind === 'b') row.increment();
  });
  expect(scope.getState(B.instances.$state).x?.n).toBe(3);
  expect(B.instances.$ids.getState()).toEqual([]);
  rerender({ kind: 'b', id: 'y' });
  expect(result.current?.instance.id).toBe('y');
  act(() => result.current?.instance.delete());
  expect(result.current).toBeNull();
  expect(scope.getState(B.instances.$ids)).toEqual(['x']);
  rerender({ kind: 'a', id: 'missing' });
  expect(result.current).toBeNull();
});

test('functional lifecycle commands are bound to an existing id and its provider', async () => {
  const Rows = model(({ reset }) => {
    const edit = createEvent<string>();
    const $title = createStore('')
      .on(edit, (_, value) => value)
      .reset(reset);
    return { title: $title, edit };
  });
  const scope = fork();
  await allSettled(Rows.instances.create, {
    scope,
    params: [{ id: 'a' }, { id: 'b' }],
  });
  const { result, rerender } = renderHook((id: string) => useModel(Rows, id), {
    initialProps: 'a',
    wrapper: ({ children }) => <Provider value={scope}>{children}</Provider>,
  });
  const first = result.current!;
  expect(first.instance.id).toBe('a');
  expect(first.instance).not.toHaveProperty('update');
  act(() => first.edit('first'));
  expect(result.current!.instance).toBe(first.instance);
  rerender('b');
  act(() => result.current!.edit('second'));
  act(() => first.instance.reset());
  expect(scope.getState(Rows.instances.$state)).toEqual({
    a: { title: '' },
    b: { title: 'second' },
  });
  act(() => result.current!.instance.delete());
  expect(result.current).toBeNull();
  expect(scope.getState(Rows.instances.$ids)).toEqual(['a']);
});

test('a reference list rerenders only when the selected target gains or loses a link', async () => {
  const Items = model({ name: '' });
  const Lists = model({ items: [] as string[], title: '' });
  const links = ref({ from: Lists, to: Items, field: 'items' });
  const scope = fork({
    values: [Lists.instances.seed({ a: { items: ['x'], title: '' } })],
  });
  let renders = 0;
  const { result } = renderHook(
    () => {
      renders++;
      return useStoreMap(links.$idsByTarget, rows => rows.x ?? null);
    },
    {
      wrapper: ({ children }) => <Provider value={scope}>{children}</Provider>,
    },
  );
  expect(result.current).toEqual(['a']);
  await act(async () => {
    await allSettled(Lists.instances.update, {
      scope,
      params: { id: 'a', payload: { title: 'edit' } },
    });
    await allSettled(Lists.instances.create, {
      scope,
      params: { id: 'b', payload: { items: ['y'] } },
    });
  });
  expect(renders).toBe(1);
  await act(async () => {
    await allSettled(Lists.instances.update, {
      scope,
      params: { id: 'b', payload: { items: ['x'] } },
    });
  });
  expect(result.current).toEqual(['a', 'b']);
  expect(renders).toBe(2);
  await act(async () => {
    await allSettled(Lists.instances.clear, { scope });
  });
  expect(result.current).toBeNull();
  expect(renders).toBe(3);
});

test('callbacks follow a rename and expire before an attempt on a replacement', () => {
  const rows = model({ n: 0 }, { inc: s => ({ n: s.n + 1 }) });
  const i = rows.instances;
  i.create({ id: 'a' });
  const { result, unmount } = renderHook(() => useModel(rows, 'a'));
  const old = result.current!;
  const calls: string[] = [];
  rows.inc.watch(call => {
    if ('id' in call) calls.push(String(call.id));
  });
  act(() => {
    old.instance.rename('b');
    old.inc();
  });
  expect(i.$state.getState().b?.n).toBe(1);
  unmount();
  old.inc();
  i.delete('b');
  i.create([{ id: 'b' }, { id: 'a' }]);
  old.inc();
  expect(calls).toEqual(['b', 'b']);
  const hook = renderHook(() => useModel(rows, 'a'));
  const previous = hook.result.current!;
  act(() => i.restore(i.$snapshot.getState()));
  act(() => previous.inc());
  expect(calls).toEqual(['b', 'b']);
  act(() => hook.result.current!.inc());
  expect(calls).toEqual(['b', 'b', 'a']);
});
test('functional callbacks expire on same-tick recreation', () => {
  const rows = model(() => ({ inc: createEvent() }));
  const i = rows.instances;
  i.create({ id: 'a' });
  const { result } = renderHook(() => useModel(rows, 'a'));
  const old = result.current!;
  const calls: string[] = [];
  rows.inc.watch(call => {
    if ('id' in call) calls.push(String(call.id));
  });
  act(() => {
    i.delete('a');
    i.create({ id: 'a' });
    old.inc();
  });
  expect(calls).toEqual([]);
  act(() => result.current!.inc());
  expect(calls).toEqual(['a']);
});

test('strict mode requires a provider even for an empty selection', () => {
  const rows = model({ n: 0 });
  expect(() =>
    renderHook(() => useModel(rows, null, { forceScope: true })),
  ).toThrow(/scope|Provider/i);
});

test('abort cannot deliver a saved command to a replacement in the same scope', async () => {
  const Rows = model(({ $signal }) => {
    const edit = createEvent();
    return { signal: $signal, edit, n: createStore(0).on(edit, n => n + 1) };
  });
  const $attempts = createStore(0).on(Rows.edit, n => n + 1);
  const scope = fork();
  await allSettled(Rows.instances.create, { scope, params: { id: 'x' } });
  const { result, unmount } = renderHook(() => useModel(Rows, 'x'), {
    wrapper: ({ children }) => <Provider value={scope}>{children}</Provider>,
  });
  const saved = result.current!;
  unmount();
  saved.signal.addEventListener('abort', () => {
    Rows.instances.create({ id: 'x' });
    saved.edit();
  });
  await allSettled(Rows.instances.delete, { scope, params: 'x' });
  expect(scope.getState($attempts)).toBe(0);
  expect(scope.getState(Rows.instances.$state).x?.n).toBe(0);
  expect(scope.getState(Rows.instances.$state).x?.signal).not.toBe(
    saved.signal,
  );
});

test('a saved union command expires before an upstream abort listener runs', async () => {
  const fixture = extensionFixture();
  const { base, source, reader } = fixture;
  const $attempts = createStore(0).on(base.instances.delete, n => n + 1);
  const scope = fork({ values: [base.instances.seed({ x: { n: 1 } })] });
  await allSettled(source.create, { scope, params: { id: 's' } });
  await allSettled(reader.create, { scope, params: { id: 'r' } });
  const { group } = fixture;
  const { result, unmount } = renderHook(
    () => useModel(group, { kind: 'base', id: 'x' }),
    {
      wrapper: ({ children }) => <Provider value={scope}>{children}</Provider>,
    },
  );
  const saved = result.current!;
  unmount();
  scope
    .getState(source.$state)
    .s!.signal.addEventListener('abort', () => saved.instance.delete());
  await allSettled(source.delete, { scope, params: 's' });
  expect(scope.getState($attempts)).toBe(0);
  expect(scope.getState(base.instances.$ids)).toEqual(['x']);
});

test.each(['inside', 'outside'])(
  'a union declared %s its owner clears a mounted view on disposal',
  async when => {
    const base = model({ n: 1 });
    const extend = () => base.api({});
    let prior!: ReturnType<typeof extend>;
    const make = () => union({ base, prior });
    let group!: ReturnType<typeof make>;
    const source = model(() => {
      prior = extend();
      if (when === 'inside') group = make();
      return {};
    }).instances;
    const scope = fork({ values: [base.instances.seed({ x: { n: 1 } })] });
    await allSettled(source.create, { scope, params: { id: 's' } });
    if (when === 'outside') group = make();
    const { result, rerender } = renderHook(
      () => useModel(group, { kind: 'base', id: 'x' }),
      {
        wrapper: ({ children }) => (
          <Provider value={scope}>{children}</Provider>
        ),
      },
    );
    expect(result.current?.n).toBe(1);
    await act(async () => {
      await allSettled(source.delete, { scope, params: 's' });
    });
    expect(result.current).toBeNull();
    rerender();
    expect(result.current).toBeNull();
  },
);

test('a saved inherited command follows its own owner after the extension closes', async () => {
  const fixture = commandFixture(0);
  const { base, source } = fixture;
  const scope = fork({ values: [base.instances.seed({ x: { n: 0 } })] });
  await allSettled(source.create, { scope, params: { id: 's' } });
  const { result } = renderHook(() => useModel(fixture.extended, 'x'), {
    wrapper: ({ children }) => <Provider value={scope}>{children}</Provider>,
  });
  const saved = result.current!;
  act(() => saved.extra());
  expect(result.current?.n).toBe(10);
  await act(async () => {
    await allSettled(source.delete, { scope, params: 's' });
  });
  act(() => {
    saved.extra();
    saved.inc();
  });
  expect(result.current?.n).toBe(11);
  act(() => result.current!.inc());
  expect(scope.getState(base.instances.$state).x?.n).toBe(12);
});
