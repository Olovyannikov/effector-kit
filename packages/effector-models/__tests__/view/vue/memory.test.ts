/** @vitest-environment jsdom */

import {
  allSettled,
  createEvent,
  createStore,
  fork,
  type Scope,
} from 'effector';
import { EffectorScopePlugin, useUnit } from 'effector-vue/composition';
import { createApp, createSSRApp, defineComponent, nextTick } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { expect, test } from 'vitest';

import { model, type Context } from '../../../lib';
import { useModel } from '../../../lib/view/vue';
import { collect } from '../../collect';
import { mount, strict } from './app';
import { useCountedLength } from './subscriptions';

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
  setup: props => ({ note: useModel(Notes, () => props.id, strict) }),
  template: `<li>{{ note?.title }}</li>`,
});
const TodoRow = defineComponent({
  props: { id: { type: String, required: true } },
  setup(props) {
    const todo = useModel(Todos, () => props.id, strict);
    const rows = useUnit(Todos.instances.$state, strict);
    const length = useCountedLength(
      () => rows.value[props.id]?.title.length ?? 0,
      () => (selectorRuns += 1),
    );

    return { todo, length };
  },
  template: `<li>{{ todo?.title }}:{{ length }}</li>`,
});
const Page = defineComponent({
  components: { NoteRow, TodoRow },
  setup() {
    const [noteIds, todoIds] = useUnit(
      [Notes.instances.$ids, Todos.instances.$ids],
      strict,
    );

    return { noteIds, todoIds };
  },
  template: `
    <main>
      <ul>
        <NoteRow v-for="id in noteIds" :key="id" :id="id" />
      </ul>
      <ul>
        <TodoRow v-for="id in todoIds" :key="id" :id="id" />
      </ul>
    </main>
  `,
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

test('the request scope is released after renderToString', async () => {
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

test('the instance read by useModel stops following the store after unmount', async () => {
  const scope = await filled();
  let readTitles!: () => (string | undefined)[];
  let readCommands!: () => unknown[];
  const Reader = defineComponent({
    setup() {
      const note = useModel(Notes, 'a', strict);
      const todo = useModel(Todos, 'x', strict);
      // Reads only what the hook returned, with no subscription of its own.
      readTitles = () => [note.value?.title, todo.value?.title];
      readCommands = () => [
        typeof note.value?.rename,
        typeof todo.value?.renamed,
      ];

      return { note, todo };
    },
    template: `<p>{{ note?.title }} {{ todo?.title }}</p>`,
  });
  const rename = async (note: string, todo: string) => {
    await allSettled(Notes.rename, {
      scope,
      params: { id: 'a', payload: note },
    });
    await allSettled(Todos.renamed, {
      scope,
      params: { id: 'x', payload: todo },
    });
    await nextTick();
  };
  const { el, unmount } = mount(scope, Reader);

  await rename('AA', 'XX');
  expect(el.textContent).toBe('AA XX');
  expect(readTitles()).toEqual(['AA', 'XX']);
  expect(readCommands()).toEqual(['function', 'function']);

  unmount();
  await rename('AAA', 'XXX');
  expect(scope.getState(Notes.instances.$state).a?.title).toBe('AAA');
  expect(scope.getState(Todos.instances.$state).x?.title).toBe('XXX');
  expect(readTitles()).toEqual(['AA', 'XX']);

  // A view that is still subscribed would lose its commands here.
  await allSettled(Notes.instances.delete, { scope, params: 'a' });
  await allSettled(Todos.instances.delete, { scope, params: 'x' });
  expect(readTitles()).toEqual(['AA', 'XX']);
  expect(readCommands()).toEqual(['function', 'function']);
});

test('selectors do not run after unmount, the app scope is released', async () => {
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
