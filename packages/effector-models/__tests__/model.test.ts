import {
  allSettled,
  combine,
  createEvent,
  createStore,
  createWatch,
  fork,
  sample,
  serialize,
} from 'effector';
import { describe, expect, test } from 'vitest';

import { collection, collectionState } from '../lib';

interface Document {
  title: string;
  pending: string | null;
  failed: boolean;
}

const defaults: Document = { title: '', pending: null, failed: false };

const createDocuments = (name = 'documents') =>
  collection({
    name,
    defaults,
    events: {
      patched: (doc, patch: string) => ({
        ...doc,
        pending: (doc.pending ?? '') + patch,
        failed: false,
      }),
      sent: doc => ({ ...doc, pending: null }),
      renamed: (doc, title: string) =>
        doc.title === title ? doc : { ...doc, title },
    },
  });

describe('создание и удаление', () => {
  test('create заполняет поля по умолчанию', async () => {
    const Documents = createDocuments();
    const scope = fork();

    await allSettled(Documents.create, {
      scope,
      params: { id: 'a', data: { title: 'A' } },
    });

    expect(scope.getState(Documents.$instances)).toEqual({
      a: { title: 'A', pending: null, failed: false },
    });
    expect(scope.getState(Documents.$ids)).toEqual(['a']);
  });

  test('create по существующему id заменяет экземпляр, upsert — дополняет', async () => {
    const Documents = createDocuments();
    const scope = fork();

    await allSettled(Documents.create, {
      scope,
      params: { id: 'a', data: { title: 'A', pending: 'x' } },
    });
    await allSettled(Documents.upsert, {
      scope,
      params: { id: 'a', data: { title: 'B' } },
    });

    expect(scope.getState(Documents.$instances).a).toEqual({
      title: 'B',
      pending: 'x',
      failed: false,
    });

    await allSettled(Documents.create, {
      scope,
      params: { id: 'a', data: { title: 'C' } },
    });

    expect(scope.getState(Documents.$instances).a).toEqual({
      title: 'C',
      pending: null,
      failed: false,
    });
  });

  test('upsert несуществующего создаёт с полями по умолчанию', async () => {
    const Documents = createDocuments();
    const scope = fork();

    await allSettled(Documents.upsert, {
      scope,
      params: [{ id: 'a', data: { title: 'A' } }, { id: 'b' }],
    });

    expect(scope.getState(Documents.$instances)).toEqual({
      a: { title: 'A', pending: null, failed: false },
      b: defaults,
    });
  });

  test('delete и clear удаляют экземпляры', async () => {
    const Documents = createDocuments();
    const scope = fork();

    await allSettled(Documents.create, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    });
    await allSettled(Documents.delete, { scope, params: ['a', 'c'] });

    expect(scope.getState(Documents.$ids)).toEqual(['b']);

    await allSettled(Documents.clear, { scope });

    expect(scope.getState(Documents.$instances)).toEqual({});
  });

  test('rename переносит экземпляр на новый id одним шагом', async () => {
    const Documents = createDocuments();
    const scope = fork();

    await allSettled(Documents.create, {
      scope,
      params: { id: 'draft:1', data: { pending: 'x' } },
    });
    await allSettled(Documents.rename, {
      scope,
      params: { from: 'draft:1', to: 'doc-1' },
    });

    expect(scope.getState(Documents.$instances)).toEqual({
      'doc-1': { title: '', pending: 'x', failed: false },
    });
  });
});

describe('события экземпляра', () => {
  test('событие применяется к своему экземпляру, остальные не трогает', async () => {
    const Documents = createDocuments();
    const scope = fork();

    await allSettled(Documents.create, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }],
    });
    const untouched = scope.getState(Documents.$instances).b;
    await allSettled(Documents.events.patched, {
      scope,
      params: { id: 'a', payload: 'x' },
    });

    expect(scope.getState(Documents.$instances).a?.pending).toBe('x');
    expect(scope.getState(Documents.$instances).b).toBe(untouched);
  });

  test('событие без payload и событие на несколько id', async () => {
    const Documents = createDocuments();
    const scope = fork();

    await allSettled(Documents.create, {
      scope,
      params: [
        { id: 'a', data: { pending: 'x' } },
        { id: 'b', data: { pending: 'y' } },
      ],
    });
    await allSettled(Documents.events.sent, {
      scope,
      params: { id: ['a', 'b'] },
    });

    expect(
      Object.values(scope.getState(Documents.$instances)).map(
        ({ pending }) => pending,
      ),
    ).toEqual([null, null]);
  });

  // Главное отличие от оригинала: запись синхронная, sample на том же такте видит новое значение.
  test('запись видна sample на том же такте', async () => {
    const Documents = createDocuments();
    const save = createEvent<string>();
    const $seen = createStore<string | null>(null);
    sample({
      clock: save,
      fn: patch => ({ id: 'a', payload: patch }),
      target: Documents.events.patched,
    });
    sample({
      clock: save,
      source: Documents.$instances,
      fn: instances => instances.a?.pending ?? null,
      target: $seen,
    });
    const scope = fork();

    await allSettled(Documents.create, { scope, params: { id: 'a' } });
    await allSettled(save, { scope, params: 'x' });

    expect(scope.getState($seen)).toBe('x');
  });

  test('производные сторы пересчитываются, редьюсер без изменений не обновляет стор', async () => {
    const Documents = createDocuments();
    const $titles = combine(Documents.$instances, instances =>
      Object.values(instances).map(({ title }) => title),
    );
    const scope = fork();

    await allSettled(Documents.create, {
      scope,
      params: { id: 'a', data: { title: 'A' } },
    });
    await allSettled(Documents.events.renamed, {
      scope,
      params: { id: 'a', payload: 'B' },
    });

    expect(scope.getState($titles)).toEqual(['B']);

    const before = scope.getState(Documents.$instances);
    await allSettled(Documents.events.renamed, {
      scope,
      params: { id: 'a', payload: 'B' },
    });

    expect(scope.getState(Documents.$instances)).toBe(before);
  });

  test('update дополняет поля или применяет функцию', async () => {
    const Documents = createDocuments();
    const scope = fork();

    await allSettled(Documents.create, { scope, params: { id: 'a' } });
    await allSettled(Documents.update, {
      scope,
      params: { id: 'a', data: { title: 'A', failed: true } },
    });
    await allSettled(Documents.update, {
      scope,
      params: { id: 'a', data: doc => ({ ...doc, pending: 'x' }) },
    });

    expect(scope.getState(Documents.$instances).a).toEqual({
      title: 'A',
      pending: 'x',
      failed: true,
    });
  });

  test('запись в несуществующий экземпляр не создаёт его и приходит в missed', async () => {
    const Documents = createDocuments();
    const $missed = createStore<unknown[]>([]);
    sample({
      clock: Documents.missed,
      source: $missed,
      fn: (list, item) => [...list, item],
      target: $missed,
    });
    const scope = fork();

    await allSettled(Documents.create, { scope, params: { id: 'a' } });
    await allSettled(Documents.events.patched, {
      scope,
      params: { id: ['a', 'ghost'], payload: 'x' },
    });
    await allSettled(Documents.update, {
      scope,
      params: { id: 'nobody', data: { title: 'X' } },
    });
    await allSettled(Documents.rename, {
      scope,
      params: { from: 'nobody', to: 'b' },
    });

    expect(scope.getState(Documents.$ids)).toEqual(['a']);
    expect(scope.getState($missed)).toEqual([
      { action: 'patched', ids: ['ghost'] },
      { action: 'update', ids: ['nobody'] },
      { action: 'rename', ids: ['nobody'] },
    ]);
  });
});

describe('scope', () => {
  test('scope изолированы', async () => {
    const Documents = createDocuments();
    const first = fork();
    const second = fork();

    await allSettled(Documents.create, {
      scope: first,
      params: { id: 'a', data: { title: 'first' } },
    });
    await allSettled(Documents.create, {
      scope: second,
      params: { id: 'a', data: { title: 'second' } },
    });
    await allSettled(Documents.events.renamed, {
      scope: first,
      params: { id: 'a', payload: 'changed' },
    });

    expect(first.getState(Documents.$instances).a?.title).toBe('changed');
    expect(second.getState(Documents.$instances).a?.title).toBe('second');
  });

  test('засев через fork({ values }) и сериализация по sid из имени модели', async () => {
    const Documents = createDocuments('serialized-documents');
    const scope = fork({
      values: [
        [
          Documents.$state,
          collectionState({ a: { title: 'A', pending: null, failed: false } }),
        ],
      ],
    });

    await allSettled(Documents.events.patched, {
      scope,
      params: { id: 'a', payload: 'x' },
    });

    expect(scope.getState(Documents.$ids)).toEqual(['a']);
    expect(serialize(scope)).toEqual({
      'effector-models:serialized-documents': {
        ids: ['a'],
        instances: { a: { title: 'A', pending: 'x', failed: false } },
        aliases: {},
      },
    });
  });
});

describe('applied и autoCreate', () => {
  test('applied сообщает действие и экземпляры до и после — на каждый вызов в такте', async () => {
    const Counters = collection({
      name: 'applied-counters',
      defaults: { n: 0 },
      events: { added: (counter, by: number) => ({ n: counter.n + by }) },
    });
    const go = createEvent();

    sample({
      clock: go,
      target: [
        Counters.events.added.prepend(() => ({ id: 'a', payload: 1 })),
        Counters.events.added.prepend(() => ({ id: ['a', 'b'], payload: 10 })),
        Counters.update.prepend(() => ({ id: 'a', data: { n: 0 } })),
        // ничего не меняет — факта нет
        Counters.update.prepend(() => ({ id: 'a', data: state => state })),
      ],
    });

    const scope = fork();
    const seen: unknown[] = [];

    createWatch({ unit: Counters.applied, scope, fn: fact => seen.push(fact) });
    await allSettled(Counters.create, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }],
    });
    await allSettled(go, { scope });

    expect(seen).toEqual([
      {
        action: 'added',
        changes: [{ id: 'a', prev: { n: 0 }, next: { n: 1 } }],
      },
      {
        action: 'added',
        changes: [
          { id: 'a', prev: { n: 1 }, next: { n: 11 } },
          { id: 'b', prev: { n: 0 }, next: { n: 10 } },
        ],
      },
      {
        action: 'update',
        changes: [{ id: 'a', prev: { n: 11 }, next: { n: 0 } }],
      },
    ]);
  });

  test('autoCreate: первая запись создаёт экземпляр из defaults', async () => {
    const Counters = collection({
      name: 'auto-counters',
      defaults: { n: 0 },
      autoCreate: true,
      events: {
        added: (counter, by: number) =>
          by === 0 ? counter : { n: counter.n + by },
      },
    });
    const scope = fork();
    const missed: unknown[] = [];

    createWatch({
      unit: Counters.missed,
      scope,
      fn: item => missed.push(item),
    });
    await allSettled(Counters.events.added, {
      scope,
      params: { id: 'b', payload: 2 },
    });
    await allSettled(Counters.update, {
      scope,
      params: { id: 'a', data: { n: 5 } },
    });
    // редьюсер ничего не поменял — экземпляр не создаётся
    await allSettled(Counters.events.added, {
      scope,
      params: { id: 'c', payload: 0 },
    });

    expect(scope.getState(Counters.$ids)).toEqual(['b', 'a']);
    expect(scope.getState(Counters.$instances)).toEqual({
      b: { n: 2 },
      a: { n: 5 },
    });
    expect(missed).toEqual([]);
  });
});
