/** @vitest-environment jsdom */

import {
  allSettled,
  createEvent,
  createStore,
  fork,
  type Scope,
} from 'effector';
import { EffectorScopePlugin, useUnit } from 'effector-vue/composition';
import {
  createApp,
  createSSRApp,
  defineComponent,
  h,
  ref,
  watchSyncEffect,
} from 'vue';
import { renderToString } from 'vue/server-renderer';
import { expect, test } from 'vitest';

import { model, type Context } from '../lib';
import { useModel } from '../lib/vue';
import { collect } from './collect';

const Notes = model(
  ({ created }: Context<string>) => {
    const rename = createEvent<string>();
    const $title = createStore('')
      .on(created, (_, title) => title)
      .on(rename, (_, title) => title);

    return { title: $title, rename };
  },
  { name: 'vue-memory-notes' },
);
const Todos = model(
  { title: '' },
  { renamed: (todo, title: string) => ({ ...todo, title }) },
  { name: 'vue-memory-todos' },
);

let selectorRuns = 0;

const NoteRow = defineComponent({
  props: { id: { type: String, required: true } },
  setup(props) {
    const note = useModel(Notes, () => props.id);

    return () => h('li', note.value?.title);
  },
});
const TodoRow = defineComponent({
  props: { id: { type: String, required: true } },
  setup(props) {
    const todo = useModel(Todos, () => props.id);
    const rows = useUnit(Todos.instances.$state);
    const length = ref(0);

    // Count active selectors even when the result does not change.
    watchSyncEffect(() => {
      selectorRuns += 1;
      length.value = rows.value[props.id]?.title.length ?? 0;
    });

    return () => h('li', `${todo.value?.title}:${length.value}`);
  },
});
const Page = defineComponent({
  setup() {
    const noteIds = useUnit(Notes.instances.$ids);
    const todoIds = useUnit(Todos.instances.$ids);

    return () =>
      h('main', [
        h(
          'ul',
          noteIds.value.map(id => h(NoteRow, { key: id, id })),
        ),
        h(
          'ul',
          todoIds.value.map(id => h(TodoRow, { key: id, id })),
        ),
      ]);
  },
});

async function filled(): Promise<Scope> {
  const scope = fork();

  await allSettled(Notes.instances.create, {
    scope,
    params: [
      { id: 'a', payload: 'A' },
      { id: 'b', payload: 'B' },
    ],
  });
  await allSettled(Todos.instances.create, {
    scope,
    params: [
      { id: 'x', payload: { title: 'X' } },
      { id: 'y', payload: { title: 'Y' } },
    ],
  });

  return scope;
}

test('scope запроса освобождается после renderToString', async () => {
  const refs: WeakRef<Scope>[] = [];
  const handle = async () => {
    const scope = await filled();
    const app = createSSRApp(Page);

    app.use(EffectorScopePlugin({ scope }));
    refs.push(new WeakRef(scope));

    return renderToString(app);
  };

  for (let index = 0; index < 20; index += 1) {
    expect(await handle()).toContain('<li>X:1</li>');
  }

  await collect();

  expect(refs.filter(ref => ref.deref() !== undefined).length).toBe(0);
});

test('после размонтирования селекторы не вызываются, scope приложения освобождается', async () => {
  const live = await filled();
  const mountOnce = () => {
    const el = document.createElement('div');
    const app = createApp(Page);

    app.use(EffectorScopePlugin({ scope: live }));
    app.mount(el);
    app.unmount();
  };

  for (let index = 0; index < 50; index += 1) mountOnce();

  selectorRuns = 0;
  await allSettled(Todos.renamed, {
    scope: live,
    params: { id: 'x', payload: 'XX' },
  });
  expect(selectorRuns).toBe(0);

  const refs: WeakRef<Scope>[] = [];
  const session = async () => {
    const scope = await filled();
    const el = document.createElement('div');
    const app = createApp(Page);

    app.use(EffectorScopePlugin({ scope }));
    app.mount(el);
    refs.push(new WeakRef(scope));
    app.unmount();
  };

  for (let index = 0; index < 20; index += 1) await session();

  await collect();
  expect(refs.filter(ref => ref.deref() !== undefined).length).toBe(0);
});
