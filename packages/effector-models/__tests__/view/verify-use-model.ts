import {
  createEvent,
  createStore,
  scopeBind,
  type Event,
  type EventCallable,
  type Scope,
  type Store,
} from 'effector';
import { expect } from 'vitest';
import { model, type Model } from '../../lib';

type Notes = Model<
  void,
  { title: Store<string>; edit: EventCallable<string>; edited: Event<string> }
>;

export function notes(): Notes {
  return model(({ reset }) => {
    const edit = createEvent<string>();
    const $title = createStore('')
      .on(edit, (_, v) => v)
      .reset(reset);
    return { title: $title, edit, edited: edit.map(v => v) };
  });
}
/** The same contract for every adapter: commands follow the selected id. */
export function verify(
  Notes: Notes,
  scope: Scope,
  current: () => {
    title: string;
    edit: (v: string) => void;
    instance: { id: string; reset(): void; delete(): void };
  } | null,
  choose: (id: string) => void,
): void {
  expect(current()).toBeNull();
  scopeBind(Notes.instances.create, { scope })([{ id: 'a' }, { id: 'b' }]);
  expect(current()).not.toHaveProperty('edited');
  const { edit, instance } = current()!;
  expect(instance.id).toBe('a');
  expect(instance).not.toHaveProperty('update');
  edit('A');
  expect(current()?.title).toBe('A');
  expect(current()?.edit).toBe(edit);
  expect(current()?.instance).toBe(instance);
  choose('b');
  current()!.edit('B');
  expect(scope.getState(Notes.instances.$state)).toEqual({
    a: { title: 'A' },
    b: { title: 'B' },
  });
  expect(Notes.instances.$ids.getState()).toEqual([]);
  instance.reset();
  expect(scope.getState(Notes.instances.$state).a?.title).toBe('');
  expect(current()?.title).toBe('B');
  const stale = current()!.edit;
  current()!.instance.delete();
  expect(scope.getState(Notes.instances.$ids)).toEqual(['a']);
  expect(current()).toBeNull();
  scopeBind(Notes.instances.create, { scope })({ id: 'b' });
  const replacement = current()!;
  const attempts: string[] = [];
  Notes.edit.watch(value => {
    if ('payload' in value) attempts.push(value.payload);
  });
  stale('stale');
  expect(attempts).toEqual([]);
  expect(current()?.title).toBe('');
  replacement.edit('fresh');
  expect(attempts).toEqual(['fresh']);
}
