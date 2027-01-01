import {
  allSettled,
  createEffect,
  createEvent,
  createStore,
  createWatch,
  fork,
  sample,
  type Event,
} from 'effector';
import { describe, expect, expectTypeOf, test } from 'vitest';

import { model } from '../../lib/legacy';

const Notes = model(
  () => {
    const edit = createEvent<string>();
    const save = createEvent();
    const reset = createEvent();
    const $text = createStore('').on(edit, (_, text) => text);
    const noteSaveFx = createEffect((text: string) => text.length);
    const saved = noteSaveFx.doneData;

    sample({ clock: save, source: $text, target: noteSaveFx });
    sample({ clock: saved, fn: () => '', target: edit });

    return { $text, edit, save, reset, saved, noteSaveFx };
  },
  { name: 'emitted-notes' },
);

const collect = <Payload>(
  unit: Event<Payload>,
  scope: ReturnType<typeof fork>,
) => {
  const calls: Payload[] = [];

  createWatch({ unit, scope, fn: payload => calls.push(payload) });

  return calls;
};

describe('emitted', () => {
  test('производное событие экземпляра приходит наружу с id', async () => {
    const scope = fork();
    const saved = collect(Notes.emitted.saved, scope);

    await allSettled(Notes.create, { scope, params: ['a', 'b'] });
    await allSettled(Notes.events.edit, {
      scope,
      params: [
        { id: 'a', payload: 'hello' },
        { id: 'b', payload: 'hi' },
      ],
    });
    await allSettled(Notes.events.save, { scope, params: { id: ['a', 'b'] } });

    expect(saved).toEqual([
      { id: 'a', payload: 5 },
      { id: 'b', payload: 2 },
    ]);
  });

  test('вызываемое событие: каждое срабатывание, в том числе изнутри экземпляра', async () => {
    const scope = fork();
    const edits = collect(Notes.emitted.edit, scope);

    await allSettled(Notes.create, { scope, params: 'a' });
    await allSettled(Notes.events.edit, {
      scope,
      params: [
        { id: 'a', payload: 'one' },
        { id: 'a', payload: 'two' },
      ],
    });
    await allSettled(Notes.events.save, { scope, params: { id: 'a' } });

    // третий вызов сделал сам экземпляр: `sample` после сохранения
    expect(edits).toEqual([
      { id: 'a', payload: 'one' },
      { id: 'a', payload: 'two' },
      { id: 'a', payload: '' },
    ]);
  });

  test('событие без параметра и подписка из статического графа', async () => {
    const scope = fork();
    const $lastReset = createStore<string | null>(null);

    sample({
      clock: Notes.emitted.reset,
      fn: ({ id }) => id,
      target: $lastReset,
    });

    await allSettled(Notes.create, { scope, params: ['a', 'b'] });
    await allSettled(Notes.instance('b').reset, { scope });

    expect(scope.getState($lastReset)).toBe('b');
  });

  test('чужой scope не получает срабатываний', async () => {
    const one = fork();
    const other = fork();
    const heard = collect(Notes.emitted.reset, other);

    await allSettled(Notes.create, { scope: one, params: 'a' });
    await allSettled(Notes.create, { scope: other, params: 'a' });
    await allSettled(Notes.events.reset, { scope: one, params: { id: 'a' } });

    expect(heard).toEqual([]);
  });

  test('экземпляр эффекта сообщает под своим служебным id', async () => {
    const scope = fork();
    const saved = collect(Notes.emitted.saved, scope);
    const writeFx = Notes.effect(async run => {
      run.api.edit('draft');
      await run.api.noteSaveFx('draft');
    });

    await allSettled(writeFx, { scope });

    expect(saved).toHaveLength(1);
    expect(saved[0]!.id).toMatch(/^emitted-notes#\d+$/);
    expect(saved[0]!.payload).toBe(5);
  });

  test('типы: только события, payload — из интерфейса', () => {
    expectTypeOf(Notes.emitted.saved).toEqualTypeOf<
      Event<{ id: string; payload: number }>
    >();
    expectTypeOf(Notes.emitted.edit).toEqualTypeOf<
      Event<{ id: string; payload: string }>
    >();
    // @ts-expect-error у сторов нет исходящих событий
    expect(Notes.emitted.$text).toBeUndefined();
    // @ts-expect-error эффекты не попадают
    expect(Notes.emitted.noteSaveFx).toBeUndefined();
  });
});
