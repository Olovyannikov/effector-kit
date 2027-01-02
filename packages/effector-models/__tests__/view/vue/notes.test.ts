/** @vitest-environment jsdom */

import { allSettled, createStore, fork } from 'effector';
import { useUnit } from 'effector-vue/composition';
import {
  computed,
  defineComponent,
  nextTick,
  ref,
  watch,
  watchSyncEffect,
} from 'vue';
import { expect, test } from 'vitest';

import { child, model, type Context } from '../../../lib';
import { useModel } from '../../../lib/view/vue';
import { mount } from './app';

const Todos = model(
  { title: '' },
  { renamed: (todo, title: string) => ({ ...todo, title }) },
  { name: 'vue-notes-todos' },
);
const Subtasks = model(
  { todoId: '', title: '' },
  {},
  { name: 'vue-notes-subtasks' },
);
const subtasks = child({ parent: Todos, children: Subtasks, field: 'todoId' });

const Projects = model(
  () => {
    const Tasks = model(({ created }: Context<string>) => ({
      text: createStore('').on(created, (_, text) => text),
    }));

    return { Tasks };
  },
  { name: 'vue-notes-projects' },
);

test('destructuring view.value keeps a snapshot and a working command', async () => {
  const scope = fork();

  await allSettled(Todos.instances.create, {
    scope,
    params: { id: 'a', payload: { title: 'A' } },
  });

  const Row = defineComponent({
    setup() {
      const todo = useModel(Todos, 'a');

      const { title, renamed } = todo.value!;

      return { title, renamed, todo };
    },
    template: `
      <li @click="renamed('B')">
        <span class="frozen">{{ title }}</span>
        <span class="live">{{ todo?.title }}</span>
      </li>
    `,
  });
  const { el } = mount(scope, Row);

  el.querySelector('li')!.click();
  await nextTick();

  expect(scope.getState(Todos.instances.$state).a?.title).toBe('B');
  expect(el.querySelector('.live')!.textContent).toBe('B');
  expect(el.querySelector('.frozen')!.textContent).toBe('A');
});

test('useModel takes the model once: a nested model follows its parent only through key', async () => {
  const scope = fork();

  for (const [project, text] of [
    ['p1', 'one'],
    ['p2', 'two'],
  ] as const) {
    await allSettled(Projects.instances.create, {
      scope,
      params: { id: project },
    });
    await allSettled(
      Projects.instances.at(project).instance.models.Tasks.instances.create,
      {
        scope,
        params: { id: 't', payload: text },
      },
    );
  }

  const Task = defineComponent({
    props: { project: { type: String, required: true } },
    setup(props) {
      // A keyed component runs setup again when its parent changes.
      const task = useModel(
        Projects.instances.at(props.project).instance.models.Tasks,
        't',
      );

      return { task };
    },
    template: `<li>{{ task?.text ?? 'none' }}</li>`,
  });
  const current = ref('p1');
  const { el } = mount(scope, {
    components: { Task },
    setup: () => ({ current }),
    template: `
      <ul>
        <Task class="plain" :project="current" />
        <Task class="keyed" :key="current" :project="current" />
      </ul>
    `,
  });

  expect(el.querySelector('.plain')!.textContent).toBe('one');
  expect(el.querySelector('.keyed')!.textContent).toBe('one');

  current.value = 'p2';
  await nextTick();
  expect(el.querySelector('.plain')!.textContent).toBe('one');
  expect(el.querySelector('.keyed')!.textContent).toBe('two');
});

test('one launch, two stores: rendering and a regular watcher see a consistent state, a synchronous watcher sees an intermediate one', async () => {
  const scope = fork();

  await allSettled(Todos.instances.create, {
    scope,
    params: { id: 'a', payload: { title: 'A' } },
  });

  const rendered: string[] = [];
  const seenByWatch: string[] = [];
  const seenBySync: string[] = [];

  mount(scope, {
    setup() {
      const idsByParent = useUnit(subtasks.$idsByParent);
      const ids = computed(() => idsByParent.value.a ?? []);
      const known = useModel(Subtasks, () => ids.value.at(-1));
      const describe = () =>
        `${ids.value.join(',')}|${known.value?.title ?? 'missing'}`;

      watch(describe, value => seenByWatch.push(value));
      watchSyncEffect(() => seenBySync.push(describe()));

      // Called from the template: records what every render sees.
      const renderState = () => {
        const text = describe();
        rendered.push(text);
        return text;
      };

      return { renderState };
    },
    template: `<p>{{ renderState() }}</p>`,
  });

  await allSettled(Subtasks.instances.create, {
    scope,
    params: { id: 's1', payload: { todoId: 'a', title: 'first' } },
  });
  await nextTick();
  await allSettled(Subtasks.instances.create, {
    scope,
    params: { id: 's2', payload: { todoId: 'a', title: 'second' } },
  });
  await nextTick();
  await allSettled(Subtasks.instances.delete, { scope, params: 's2' });
  await nextTick();
  expect(rendered).toEqual([
    '|missing',
    's1|first',
    's1,s2|second',
    's1|first',
  ]);

  expect(seenByWatch).toEqual(['s1|first', 's1,s2|second', 's1|first']);

  // A synchronous watcher can see the index before the row store updates.
  // The number of its runs depends on the binding, so only the states are compared.
  expect([...new Set(seenBySync)]).toEqual([
    '|missing',
    's1|missing',
    's1|first',
    's1,s2|missing',
    's1,s2|second',
  ]);
});
