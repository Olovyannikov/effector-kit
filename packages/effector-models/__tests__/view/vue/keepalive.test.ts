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
  computed,
  defineComponent,
  nextTick,
  onActivated,
  onDeactivated,
  ref,
} from 'vue';
import { beforeEach, expect, test } from 'vitest';

import { model, type Context } from '../../../lib';
import { useModel } from '../../../lib/view/vue';
import { mount } from './app';
import { useCountedLength, useRenderCount } from './subscriptions';
import { collect } from '../../collect';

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
// Read only what useModel returned: the counter above follows its own useUnit.
const readTitle = new Map<string, () => string | undefined>();

const Row = defineComponent({
  props: { id: { type: String, required: true } },
  setup(props) {
    const todo = useModel(Todos, () => props.id);
    readTitle.set(props.id, () => todo.value?.title);
    const rows = useUnit(Todos.instances.$state);
    const length = useCountedLength(
      () => rows.value[props.id]?.title.length ?? 0,
      () => (selectorRuns += 1),
    );

    useRenderCount(() => {
      renders[props.id] = (renders[props.id] ?? 0) + 1;
    });

    return { todo, length };
  },
  template: `<li :data-id="id">{{ todo?.title }}:{{ length }}</li>`,
});
const TodoList = defineComponent({
  components: { Row },
  setup() {
    onActivated(() => lifecycle.push('list on'));
    onDeactivated(() => lifecycle.push('list off'));

    return { ids: useUnit(Todos.instances.$ids) };
  },
  template: `
    <ul>
      <Row v-for="id in ids" :key="id" :id="id" />
    </ul>
  `,
});
const NotePage = defineComponent({
  setup: () => ({ note: useModel(Notes, 'n') }),
  template: `<p class="note">{{ note?.title ?? 'no note' }}</p>`,
});
const Empty = defineComponent({ template: `<i>empty</i>` });
const pages = { list: TodoList, note: NotePage, empty: Empty };

beforeEach(() => {
  for (const key of Object.keys(renders)) delete renders[key];
  readTitle.clear();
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
  const Pages = defineComponent({
    setup: () => ({ current: computed(() => pages[page.value]), max }),
    template: `
      <KeepAlive :max="max">
        <component :is="current" />
      </KeepAlive>
    `,
  });
  const { el, unmount } = mount(scope, Pages);

  const show = async (next: keyof typeof pages) => {
    page.value = next;
    await nextTick();
  };

  return { el, unmount, show };
}

const rows = (el: Element) =>
  [...el.querySelectorAll('li')].map(li => li.textContent);

test('a hidden list shows the current state when it comes back', async () => {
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

test('instances are deleted and renamed while the list is hidden', async () => {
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

test('a list evicted from KeepAlive releases its subscriptions', async () => {
  const scope = await seeded();
  const { show } = mountPages(scope, 1);

  expect(readTitle.get('a')!()).toBe('A');

  await show('note');
  await show('empty');

  selectorRuns = 0;
  await allSettled(Todos.renamed, {
    scope,
    params: { id: 'a', payload: 'gone' },
  });
  await nextTick();
  expect(selectorRuns).toBe(0);
  expect(readTitle.get('a')!()).toBe('A');
});

test('the scope is released after unmounting an app with a hidden list', async () => {
  const refs: WeakRef<Scope>[] = [];
  const session = async () => {
    const scope = await seeded();
    const { unmount, show } = mountPages(scope);

    await show('note');
    refs.push(new WeakRef(scope));
    unmount();
  };

  for (let index = 0; index < 20; index += 1) await session();
  // The getters hold the scope too.
  readTitle.clear();

  await collect();
  expect(refs.filter(ref => ref.deref() !== undefined).length).toBe(0);
});
