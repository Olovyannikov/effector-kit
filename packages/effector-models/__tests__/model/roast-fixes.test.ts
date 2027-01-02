import {
  allSettled,
  createEvent,
  createStore,
  createWatch,
  fork,
  sample,
} from 'effector';
import { describe, expect, test } from 'vitest';

import { child, collection, computed, lens, ref } from '../compat';
import { model } from '../../lib/legacy';

const counter = () => {
  const inc = createEvent();
  const $count = createStore(0).on(inc, count => count + 1);

  return { count: $count, inc };
};

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

const collect = async () => {
  const gc = (globalThis as { gc?: () => void }).gc;

  for (let round = 0; round < 10; round += 1) {
    gc?.();
    await tick();
  }
};

describe('model', () => {
  test('запуск effect не забирает экземпляр с похожим id', async () => {
    const Counters = model(counter, { name: 'rf-run' });
    const scope = fork();

    await allSettled(Counters.create, { scope, params: 'rf-run#1' });
    await allSettled(Counters.events.inc, {
      scope,
      params: { id: 'rf-run#1' },
    });
    await allSettled(
      Counters.effect(async run => run.api.inc()),
      { scope },
    );

    expect(scope.getState(Counters.$ids)).toEqual(['rf-run#1']);
    expect(scope.getState(Counters.$instances)['rf-run#1']).toEqual({
      count: 1,
    });
  });

  test('два create разных id в одном запуске: сборщик мусора не забирает живые', async () => {
    const Counters = model(counter, { name: 'rf-two' });
    const trigger = createEvent();

    sample({ clock: trigger, fn: () => 'a', target: Counters.create });
    sample({ clock: trigger, fn: () => 'b', target: Counters.create });

    const scope = fork();

    await allSettled(trigger, { scope });
    await allSettled(Counters.events.inc, { scope, params: { id: 'b' } });

    const units = Counters.instance('b');

    await collect();

    expect(Counters.instance('b')).toBe(units);
    await allSettled(Counters.events.inc, { scope, params: { id: 'b' } });
    expect(scope.getState(Counters.$instances).b).toEqual({ count: 2 });
  });

  test('два create одного id в одном запуске: после delete юниты уничтожаются', async () => {
    const Counters = model(counter, { name: 'rf-same' });
    const trigger = createEvent();

    sample({ clock: trigger, fn: () => 'a', target: Counters.create });
    sample({ clock: trigger, fn: () => 'a', target: Counters.create });

    const scope = fork();

    await allSettled(trigger, { scope });

    const before = Counters.instance('a');

    await allSettled(Counters.delete, { scope, params: 'a' });
    await tick();

    // Юниты уничтожены: чтение создаёт новые.
    expect(Counters.instance('a')).not.toBe(before);
  });

  test('повтор id в одном вызове events — одна запись', async () => {
    const Counters = model(counter, { name: 'rf-dup' });
    const scope = fork();

    await allSettled(Counters.create, { scope, params: 'a' });
    await allSettled(Counters.events.inc, {
      scope,
      params: { id: ['a', 'a'] },
    });

    expect(scope.getState(Counters.$instances).a).toEqual({ count: 1 });
  });
});

describe('collection', () => {
  test('rename на занятый id: занятый удаляется по правилам, потом переименование', async () => {
    const Folders = collection({ name: 'rf-folders', defaults: { title: '' } });
    const Files = collection({ name: 'rf-files', defaults: { folder: '' } });
    const Links = collection({
      name: 'rf-links',
      defaults: { target: null as string | null },
    });

    child({ parent: Folders, children: Files, key: 'folder' });
    ref({ from: Links, field: 'target', to: Folders });

    const scope = fork();
    const facts: unknown[] = [];

    createWatch({
      unit: Folders.deleted,
      scope,
      fn: ids => facts.push(['deleted', ids]),
    });
    createWatch({
      unit: Folders.renamed,
      scope,
      fn: params => facts.push(['renamed', params]),
    });

    await allSettled(Folders.create, {
      scope,
      params: [
        { id: 'a', data: { title: 'A' } },
        { id: 'b', data: { title: 'B' } },
      ],
    });
    await allSettled(Files.create, {
      scope,
      params: [
        { id: 'fa', data: { folder: 'a' } },
        { id: 'fb', data: { folder: 'b' } },
      ],
    });
    await allSettled(Links.create, {
      scope,
      params: { id: 'lb', data: { target: 'b' } },
    });
    await allSettled(Folders.rename, { scope, params: { from: 'a', to: 'b' } });

    expect(facts).toEqual([
      ['deleted', ['b']],
      ['renamed', { from: 'a', to: 'b' }],
    ]);
    expect(scope.getState(Folders.$instances)).toEqual({ b: { title: 'A' } });
    expect(scope.getState(Files.$instances)).toEqual({ fa: { folder: 'b' } });
    expect(scope.getState(Links.$instances)).toEqual({ lb: { target: null } });
  });

  test('computed с id после rename считается заново', async () => {
    const Todos = collection({ name: 'rf-todos', defaults: { title: '' } });
    const labels = computed(Todos, (todo, id) => `${id}:${todo.title}`);
    const scope = fork();

    await allSettled(Todos.create, {
      scope,
      params: { id: 'a', data: { title: 'x' } },
    });
    expect(scope.getState(labels.$instances)).toEqual({ a: 'a:x' });

    await allSettled(Todos.rename, { scope, params: { from: 'a', to: 'b' } });
    expect(scope.getState(labels.$instances)).toEqual({ b: 'b:x' });
  });

  test('lens.only понимает алиасы', async () => {
    const Todos = collection({ name: 'rf-lens', defaults: { title: '' } });
    const first = lens(Todos).only(['first']);
    const scope = fork();

    await allSettled(Todos.create, {
      scope,
      params: [
        { id: 'a', data: { title: 'A' } },
        { id: 'b', data: { title: 'B' } },
      ],
    });
    await allSettled(Todos.alias, {
      scope,
      params: { alias: 'first', id: 'a' },
    });

    expect(scope.getState(first.$ids)).toEqual(['a']);
  });
});
