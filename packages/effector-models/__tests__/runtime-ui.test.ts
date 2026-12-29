import {
  createEvent,
  createStore,
  fork,
  scopeBind,
  type Scope,
} from 'effector';
import { Provider } from 'effector-solid';
import { EffectorScopePlugin } from 'effector-vue/composition';
import { createComponent, createRoot, createSignal } from 'solid-js';
import { createApp, effectScope, ref } from 'vue';
import { expect, test } from 'vitest';
import { model } from '../lib';
import { useModel as useVueModel } from '../lib/vue';
import { useModel as useSolidModel } from '../lib/solid';

function notes() {
  return model(({ reset }) => {
    const edit = createEvent<string>();
    const $title = createStore('')
      .on(edit, (_, v) => v)
      .reset(reset);
    return { title: $title, edit, edited: edit.map(v => v) };
  });
}
function verify(
  Notes: ReturnType<typeof notes>,
  scope: Scope,
  current: () => {
    title: string;
    edit: (v: string) => void;
    instance: { id: string; reset(): void; delete(): void };
  } | null,
  choose: (id: string) => void,
) {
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
test('Vue follows a reactive id in the provider from a cold mount', () => {
  const Notes = notes(),
    scope = fork(),
    effects = effectScope(),
    id = ref('a');
  const app = createApp({ render: () => null });
  app.use(EffectorScopePlugin({ scope }));
  try {
    const row = app.runWithContext(() =>
      effects.run(() => useVueModel(Notes, id))!,
    );
    verify(
      Notes,
      scope,
      () => row.value,
      next => {
        id.value = next;
      },
    );
  } finally {
    effects.stop();
  }
});
test('Solid follows a reactive id in the provider from a cold mount', () => {
  const Notes = notes(),
    scope = fork();
  const [id, choose] = createSignal('a');
  let current!: Parameters<typeof verify>[2];
  const dispose = createRoot(stop => {
    const rendered: unknown = createComponent(Provider, {
      value: scope,
      get children() {
        current = useSolidModel(Notes, id);
        return null;
      },
    });
    if (typeof rendered === 'function') rendered();
    return stop;
  });
  try {
    verify(Notes, scope, current, choose);
  } finally {
    dispose();
  }
});
test('strict mode requires an explicit provider in Vue and Solid', () => {
  const Notes = notes();
  const app = createApp({ render: () => null });
  const effects = effectScope();
  try {
    expect(() =>
      app.runWithContext(() =>
        effects.run(() => useVueModel(Notes, 'a', { forceScope: true })),
      ),
    ).toThrow(/scope|provider/i);
  } finally {
    effects.stop();
  }
  createRoot(dispose => {
    try {
      expect(() => useSolidModel(Notes, 'a', { forceScope: true })).toThrow(
        /scope|provider/i,
      );
    } finally {
      dispose();
    }
  });
});
