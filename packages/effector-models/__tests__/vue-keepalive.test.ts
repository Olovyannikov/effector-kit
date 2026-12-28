/** @vitest-environment jsdom */

import {
  allSettled,
  createEvent,
  createStore,
  fork,
  type Scope,
} from 'effector';
import { useUnit } from 'effector-vue/composition';
import {
  defineComponent,
  h,
  KeepAlive,
  nextTick,
  onActivated,
  onDeactivated,
  ref,
  watchSyncEffect,
} from 'vue';
import { beforeEach, expect, test } from 'vitest';

import { model, type Context } from '../lib';
import { useModel } from '../lib/vue';
import { mount } from './vue-app';
import { collect } from './collect';

const Todos = model(
  { title: '' },
  { renamed: (todo, title: string) => ({ ...todo, title }) },
  { name: 'vue-keepalive-todos' },
);
const Notes = model(
  ({ created }: Context<string>) => {
    const rename = createEvent<string>();
    const $title = createStore('')
      .on(created, (_, title) => title)
      .on(rename, (_, title) => title);

    return { title: $title, rename };
  },
  { name: 'vue-keepalive-notes' },
);

const renders: Record<string, number> = {};
const lifecycle: string[] = [];
let selectorRuns = 0;

const Row = defineComponent({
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

    return () => {
      renders[props.id] = (renders[props.id] ?? 0) + 1;

      return h(
        'li',
        { 'data-id': props.id },
        `${todo.value?.title}:${length.value}`,
      );
    };
  },
});
const TodoList = defineComponent({
  name: 'TodoList',
  setup() {
    const ids = useUnit(Todos.instances.$ids);

    onActivated(() => lifecycle.push('list on'));
    onDeactivated(() => lifecycle.push('list off'));

    return () =>
      h(
        'ul',
        ids.value.map(id => h(Row, { key: id, id })),
      );
  },
});
const NotePage = defineComponent({
  name: 'NotePage',
  setup() {
    const note = useModel(Notes, 'n');

    return () => h('p', { class: 'note' }, note.value?.title ?? 'no note');
  },
});
const Empty = defineComponent({
  name: 'Empty',
  setup: () => () => h('i', 'empty'),
});
const pages = { list: TodoList, note: NotePage, empty: Empty };

beforeEach(() => {
  for (const key of Object.keys(renders)) delete renders[key];
  lifecycle.length = 0;
});

async function seeded(): Promise<Scope> {
  const scope = fork();

  await allSettled(Todos.instances.create, {
    scope,
    params: [
      { id: 'a', payload: { title: 'A' } },
      { id: 'b', payload: { title: 'B' } },
    ],
  });
  await allSettled(Notes.instances.create, {
    scope,
    params: { id: 'n', payload: 'Note' },
  });

  return scope;
}

function mountPages(scope: Scope, max?: number) {
  const page = ref<keyof typeof pages>('list');
  const { el, unmount } = mount(scope, {
    setup: () => () =>
      h(KeepAlive, max === undefined ? null : { max }, {
        default: () => h(pages[page.value]),
      }),
  });

  const show = async (next: keyof typeof pages) => {
    page.value = next;
    await nextTick();
  };

  return { el, unmount, show };
}

const rows = (el: Element) =>
  [...el.querySelectorAll('li')].map(li => li.textContent);

test('скрытый список после возврата показывает текущее состояние', async () => {
  const scope = await seeded();
  const { el, show } = mountPages(scope);

  expect(rows(el)).toEqual(['A:1', 'B:1']);

  await show('note');
  expect(el.querySelector('.note')!.textContent).toBe('Note');

  const hidden = { ...renders };

  await allSettled(Todos.renamed, {
    scope,
    params: { id: 'b', payload: 'Bee' },
  });
  await allSettled(Todos.instances.create, {
    scope,
    params: { id: 'c', payload: { title: 'Sea' } },
  });
  await allSettled(Notes.rename, {
    scope,
    params: { id: 'n', payload: 'Note 2' },
  });
  await nextTick();

  expect(renders).toEqual({ ...hidden, b: hidden.b! + 1, c: 1 });
  expect(el.querySelector('.note')!.textContent).toBe('Note 2');

  await show('list');
  expect(rows(el)).toEqual(['A:1', 'Bee:3', 'Sea:3']);

  expect(renders).toEqual({ ...hidden, b: hidden.b! + 1, c: 1 });

  await allSettled(Notes.rename, {
    scope,
    params: { id: 'n', payload: 'Note 3' },
  });
  await show('note');
  expect(el.querySelector('.note')!.textContent).toBe('Note 3');
  expect(lifecycle).toEqual(['list on', 'list off', 'list on', 'list off']);
});

test('удаление и создание записей, пока список скрыт', async () => {
  const scope = await seeded();
  const { el, show } = mountPages(scope);

  await show('note');
  await allSettled(Todos.instances.delete, { scope, params: 'a' });
  await allSettled(Notes.instances.delete, { scope, params: 'n' });
  await nextTick();
  expect(el.querySelector('.note')!.textContent).toBe('no note');

  await show('list');
  expect(rows(el)).toEqual(['B:1']);

  await allSettled(Todos.renamed, {
    scope,
    params: { id: 'b', payload: 'Back' },
  });
  await nextTick();
  expect(rows(el)).toEqual(['Back:4']);
});

test('вытесненный из KeepAlive список отпускает подписки', async () => {
  const scope = await seeded();
  const { show } = mountPages(scope, 1);

  await show('note');
  await show('empty');

  selectorRuns = 0;
  await allSettled(Todos.renamed, {
    scope,
    params: { id: 'a', payload: 'gone' },
  });
  await nextTick();
  expect(selectorRuns).toBe(0);
});

test('scope освобождается после размонтирования приложения со скрытым списком', async () => {
  const refs: WeakRef<Scope>[] = [];
  const session = async () => {
    const scope = await seeded();
    const { unmount, show } = mountPages(scope);

    await show('note');
    refs.push(new WeakRef(scope));
    unmount();
  };

  for (let index = 0; index < 20; index += 1) await session();

  await collect();
  expect(refs.filter(ref => ref.deref() !== undefined).length).toBe(0);
});
