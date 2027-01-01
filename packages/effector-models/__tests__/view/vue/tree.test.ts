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
import {
  computed as vueComputed,
  defineComponent,
  h,
  nextTick,
  type VNode,
} from 'vue';
import { beforeEach, expect, test } from 'vitest';

import { child, model, computed, normalize } from '../../../lib';
import { useModel } from '../../../lib/view/vue';
import { mount, hydrate, render } from './app';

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

const TodoItem = defineComponent({
  name: 'TodoItem',
  props: { id: { type: String, required: true } },
  setup(props) {
    const todo = useModel(Todos, () => props.id);
    const idsByParent = useUnit(todos.$idsByParent);
    const allStats = useUnit($stats);
    const subtaskIds = vueComputed(() => idsByParent.value[props.id] ?? null);
    const counts = vueComputed(() => allStats.value[props.id] ?? null);
    const onSubtaskAdd = useUnit(subtaskAdded);

    return (): VNode | null => {
      renders[props.id] = (renders[props.id] ?? 0) + 1;

      if (!todo.value || counts.value?.visible === false) return null;

      return h('ul', { 'data-todo': props.id }, [
        h('li', { 'data-completed': todo.value.completed || null }, [
          h('span', { onClick: () => todo.value!.toggled() }, todo.value.title),
          h('em', String(counts.value?.total ?? 0)),
          h('button', {
            class: 'add',
            onClick: () =>
              onSubtaskAdd({
                parentId: props.id,
                title: `${todo.value!.title}+`,
              }),
          }),
          h('button', {
            class: 'remove',
            onClick: () => todo.value!.instance.delete(),
          }),
        ]),
        ...(subtaskIds.value ?? []).map(id => h(TodoItem, { key: id, id })),
      ]);
    };
  },
});

const Root = defineComponent({
  setup() {
    const rootIds = useUnit($rootIds);

    return () =>
      h(
        'main',
        rootIds.value.map(id => h(TodoItem, { key: id, id })),
      );
  },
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

test('дерево рисуется в порядке документа со счётчиками веток', async () => {
  const { el } = mount(await seeded(), Root);

  expect(shape(el)).toEqual(['1:3', '1.1:1', '1.1.1:0', '1.2:0', '2:0', '3:0']);
});

test('переключение листа перерисовывает только его', async () => {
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

test('после удаления соседа строка принимает подзадачи', async () => {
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

test('удаление ветки убирает всех потомков из scope и со страницы', async () => {
  const scope = await seeded();
  const { el } = mount(scope, Root);

  await click(el, '1', 'button.remove');

  expect(shape(el)).toEqual(['2:0', '3:0']);
  expect(scope.getState(Todos.instances.$ids)).toEqual(['2', '3']);
});

test('фильтр скрывает строку вместе с веткой', async () => {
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

test('SSR и гидрация дерева, затем правки на клиенте', async () => {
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
