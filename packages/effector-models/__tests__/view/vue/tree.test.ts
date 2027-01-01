/** @vitest-environment jsdom */

import {
  allSettled,
  createEvent,
  createStore,
  fork,
  sample,
  serialize,
  type Scope,
} from 'effector';
import { useUnit } from 'effector-vue/composition';
import { computed as vueComputed, defineComponent, nextTick } from 'vue';
import { beforeEach, expect, test } from 'vitest';

import { child, model, computed, normalize } from '../../../lib';
import { useModel } from '../../../lib/view/vue';
import { mount, hydrate, render, strict } from './app';
import { useRenderCount } from './subscriptions';

type FilterMode = 'all' | 'active' | 'completed';

const Todos = model(
  { parentId: null as string | null, title: '', completed: false },
  { toggled: todo => ({ ...todo, completed: !todo.completed }) },
  { name: 'vue-tree-todos', createId: index => `todo-${index}` },
);
const todos = child({ parent: Todos, children: Todos, field: 'parentId' });
const filterModeChanged = createEvent<FilterMode>();
const subtaskAdded = createEvent<{ parentId: string; title: string }>();
const $filterMode = createStore<FilterMode>('all', { sid: 'vue-tree-filter' });

sample({ clock: filterModeChanged, target: $filterMode });
sample({
  clock: subtaskAdded,
  fn: payload => ({ payload }),
  target: Todos.instances.addFx,
});

const $rootIds = Todos.instances.filter(todo => todo.parentId === null).$ids;

interface Stats {
  visible: boolean;
  total: number;
}

const $stats = computed(
  Todos,
  { idsByParent: todos.$idsByParent, mode: $filterMode },
  (todo, { idsByParent, mode }, id, get): Stats => {
    let total = 0;

    for (const subtaskId of idsByParent[id] ?? []) {
      const subtask = get(subtaskId);

      if (subtask !== undefined) total += subtask.total + 1;
    }

    return {
      visible: mode === 'all' || (mode === 'completed') === todo.completed,
      total,
    };
  },
);

interface Input {
  title: string;
  subtasks?: Input[];
}

const outline = normalize(Todos, {
  id: (_: Input, { parentId, index }) =>
    parentId === null ? `${index + 1}` : `${parentId}.${index + 1}`,
  nested: { subtasks: { relation: todos, recursive: true } },
});

const tree: Input[] = [
  {
    title: 'A',
    subtasks: [{ title: 'A1', subtasks: [{ title: 'A1x' }] }, { title: 'A2' }],
  },
  { title: 'B' },
  { title: 'C' },
];

const renders: Record<string, number> = {};

// The component finds itself in the template by `name`.
const TodoItem = defineComponent({
  name: 'TodoItem',
  props: { id: { type: String, required: true } },
  setup(props) {
    const todo = useModel(Todos, () => props.id, strict);
    const idsByParent = useUnit(todos.$idsByParent, strict);
    const statsById = useUnit($stats, strict);
    const addSubtask = useUnit(subtaskAdded, strict);
    const subtaskIds = vueComputed(() => idsByParent.value[props.id] ?? null);
    const stats = vueComputed(() => statsById.value[props.id] ?? null);

    useRenderCount(() => {
      renders[props.id] = (renders[props.id] ?? 0) + 1;
    });

    return { todo, subtaskIds, stats, addSubtask };
  },
  template: `
    <ul v-if="todo && stats?.visible" :data-todo="id">
      <li :data-completed="todo.completed || null">
        <span @click="todo.toggled()">{{ todo.title }}</span>
        <em>{{ stats.total }}</em>
        <button
          class="add"
          @click="addSubtask({ parentId: id, title: todo.title + '+' })"
        ></button>
        <button class="remove" @click="todo.instance.delete()"></button>
      </li>
      <TodoItem
        v-for="subtaskId in subtaskIds"
        :key="subtaskId"
        :id="subtaskId"
      />
    </ul>
  `,
});

const Root = defineComponent({
  components: { TodoItem },
  setup: () => ({ rootIds: useUnit($rootIds, strict) }),
  template: `
    <main>
      <TodoItem v-for="id in rootIds" :key="id" :id="id" />
    </main>
  `,
});

beforeEach(() => {
  for (const key of Object.keys(renders)) delete renders[key];
});

async function seeded(): Promise<Scope> {
  const scope = fork();

  await allSettled(outline.set, { scope, params: tree });

  return scope;
}

const shape = (el: Element) =>
  [...el.querySelectorAll('ul')].map(
    ul =>
      `${ul.getAttribute('data-todo')}:${ul.querySelector('li > em')!.textContent}`,
  );
const click = async (el: Element, id: string, selector: string) => {
  el.querySelector<HTMLElement>(
    `[data-todo="${id}"] > li > ${selector}`,
  )!.click();
  await nextTick();
};
const strip = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '');

test('the tree renders in document order with branch counters', async () => {
  const { el } = mount(await seeded(), Root);

  expect(shape(el)).toEqual(['1:3', '1.1:1', '1.1.1:0', '1.2:0', '2:0', '3:0']);
});

test('toggling a leaf renders only the leaf', async () => {
  const scope = await seeded();
  const { el } = mount(scope, Root);
  const before = { ...renders };

  await click(el, '1.1.1', 'span');

  expect(
    el
      .querySelector('[data-todo="1.1.1"] > li')!
      .getAttribute('data-completed'),
  ).toBe('true');
  expect(
    Object.fromEntries(
      Object.entries(renders).map(([id, count]) => [id, count - before[id]!]),
    ),
  ).toEqual({ '1': 0, '1.1': 0, '1.1.1': 1, '1.2': 0, '2': 0, '3': 0 });
});

test('a row accepts subtasks after its sibling is deleted', async () => {
  const scope = await seeded();
  const { el } = mount(scope, Root);

  await click(el, '2', 'button.remove');
  expect(shape(el)).toEqual(['1:3', '1.1:1', '1.1.1:0', '1.2:0', '3:0']);

  await click(el, '1.1.1', 'button.add');
  expect(shape(el)).toEqual([
    '1:4',
    '1.1:2',
    '1.1.1:1',
    'todo-1:0',
    '1.2:0',
    '3:0',
  ]);

  await click(el, '3', 'button.add');
  expect(shape(el).slice(-2)).toEqual(['3:1', 'todo-2:0']);
});

test('deleting a branch removes its descendants from the scope and the page', async () => {
  const scope = await seeded();
  const { el } = mount(scope, Root);

  await click(el, '1', 'button.remove');

  expect(shape(el)).toEqual(['2:0', '3:0']);
  expect(scope.getState(Todos.instances.$ids)).toEqual(['2', '3']);
});

test('the filter hides a row with its branch', async () => {
  const scope = await seeded();
  const { el } = mount(scope, Root);

  await click(el, '1.1', 'span');
  await allSettled(filterModeChanged, { scope, params: 'active' });
  await nextTick();

  expect(shape(el)).toEqual(['1:3', '1.2:0', '2:0', '3:0']);

  await allSettled(filterModeChanged, { scope, params: 'all' });
  await nextTick();
  expect(shape(el)).toEqual(['1:3', '1.1:1', '1.1.1:0', '1.2:0', '2:0', '3:0']);
});

test('the tree is rendered on the server and hydrated, then edited on the client', async () => {
  const server = await seeded();

  await allSettled(Todos.toggled, {
    scope: server,
    params: { id: '1.2' },
  });

  const html = await render(server, Root);
  const values = JSON.parse(JSON.stringify(serialize(server)));
  const client = fork({ values });
  const el = hydrate(client, Root, html);
  await nextTick();

  expect(strip(el.innerHTML)).toBe(strip(html));
  expect(shape(el)).toEqual(['1:3', '1.1:1', '1.1.1:0', '1.2:0', '2:0', '3:0']);
  expect(
    el.querySelector('[data-todo="1.2"] > li')!.getAttribute('data-completed'),
  ).toBe('true');

  await click(el, '2', 'button.remove');
  await click(el, '1.1.1', 'button.add');
  await click(el, '1.1.1', 'span');

  expect(shape(el)).toEqual([
    '1:4',
    '1.1:2',
    '1.1.1:1',
    'todo-1:0',
    '1.2:0',
    '3:0',
  ]);
  expect(
    el
      .querySelector('[data-todo="1.1.1"] > li')!
      .getAttribute('data-completed'),
  ).toBe('true');

  expect(server.getState(Todos.instances.$ids)).toEqual([
    '1',
    '1.1',
    '1.1.1',
    '1.2',
    '2',
    '3',
  ]);
});
