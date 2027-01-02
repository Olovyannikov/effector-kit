/** @vitest-environment jsdom */

import { allSettled, fork, serialize, type Scope } from 'effector';
import { useUnit } from 'effector-vue/composition';
import { defineComponent, nextTick, ref, type Ref } from 'vue';
import { beforeEach, expect, test } from 'vitest';

import { model } from '../../../lib';
import { useModel } from '../../../lib/view/vue';
import { mount, hydrate, render, strict } from './app';
import { useCountedLength } from './subscriptions';

const Todos = model(
  { title: '' },
  { renamed: (todo, title: string) => ({ ...todo, title }) },
  { name: 'vue-builtins-todos' },
);

let selectorRuns = 0;
// Read only what useModel returned: the counter above follows its own useUnit.
const readTitle = new Map<string, () => string | undefined>();
let gate: Promise<void> = Promise.resolve();
let listIds!: Readonly<Ref<string[]>>;

const Row = defineComponent({
  props: { id: { type: String, required: true } },
  setup(props) {
    const todo = useModel(Todos, () => props.id, strict);
    readTitle.set(props.id, () => todo.value?.title);
    const rows = useUnit(Todos.instances.$state, strict);
    const length = useCountedLength(
      () => rows.value[props.id]?.title.length ?? 0,
      () => (selectorRuns += 1),
    );

    return { todo, length };
  },
  template: `
    <li :data-id="id" @click="todo.renamed(todo.title + '!')">
      {{ todo?.title }}:{{ length }}
    </li>
  `,
});

const AsyncList = defineComponent({
  components: { Row },
  async setup() {
    // Read the injected scope before the first await.
    const ids = useUnit(Todos.instances.$ids, strict);
    listIds = ids;
    await gate;

    return { ids };
  },
  template: `
    <ul>
      <Row v-for="id in ids" :key="id" :id="id" />
    </ul>
  `,
});
const Suspended = defineComponent({
  components: { AsyncList },
  template: `
    <Suspense>
      <AsyncList />
      <template #fallback>
        <p class="loading">loading</p>
      </template>
    </Suspense>
  `,
});

beforeEach(() => {
  selectorRuns = 0;
  readTitle.clear();
  gate = Promise.resolve();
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

  return scope;
}

const rows = (el: ParentNode) =>
  [...el.querySelectorAll('li')].map(li => li.textContent);
const settle = async () => {
  await new Promise(resolve => setTimeout(resolve, 0));
  await nextTick();
};

test('Suspense: a write made while waiting is shown afterwards, then the list keeps updating', async () => {
  const scope = await seeded();
  let open!: () => void;

  gate = new Promise(resolve => {
    open = resolve;
  });

  const { el } = mount(scope, Suspended);

  await nextTick();
  expect(el.querySelector('.loading')).not.toBeNull();

  await allSettled(Todos.renamed, {
    scope,
    params: { id: 'a', payload: 'Later' },
  });
  await allSettled(Todos.instances.create, {
    scope,
    params: { id: 'c', payload: { title: 'C' } },
  });
  open();
  await settle();

  expect(el.querySelector('.loading')).toBeNull();
  expect(rows(el)).toEqual(['Later:5', 'B:1', 'C:1']);

  el.querySelector<HTMLElement>('[data-id="b"]')!.click();
  await nextTick();
  expect(rows(el)).toEqual(['Later:5', 'B!:2', 'C:1']);
});

test('Suspense: unmounting before setup resolves leaves no subscriptions', async () => {
  const scope = await seeded();
  let open!: () => void;

  gate = new Promise(resolve => {
    open = resolve;
  });

  const { unmount } = mount(scope, Suspended);

  // No row is mounted yet: only the subscription made before `await` can leak.
  await nextTick();
  await allSettled(Todos.instances.create, {
    scope,
    params: { id: 'c', payload: { title: 'C' } },
  });
  expect(listIds.value).toEqual(['a', 'b', 'c']);

  unmount();
  open();
  await settle();

  await allSettled(Todos.instances.create, {
    scope,
    params: { id: 'd', payload: { title: 'D' } },
  });
  expect(scope.getState(Todos.instances.$ids)).toEqual(['a', 'b', 'c', 'd']);
  expect(listIds.value).toEqual(['a', 'b', 'c']);
});

test('Suspense: the server waits for setup, hydration matches, a click works after it', async () => {
  const server = await seeded();
  const html = await render(server, Suspended);
  expect(html).toContain('<li data-id="a">A:1</li>');

  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
  });
  const el = hydrate(client, Suspended, html);
  await settle();
  expect(rows(el)).toEqual(['A:1', 'B:1']);

  el.querySelector<HTMLElement>('[data-id="a"]')!.click();
  await nextTick();
  expect(rows(el)).toEqual(['A!:2', 'B:1']);
  expect(server.getState(Todos.instances.$state).a?.title).toBe('A');
});

test('Teleport: rows elsewhere in the document update and go away on unmount', async () => {
  const scope = await seeded();
  const target = document.createElement('div');

  target.id = 'vue-teleport-target';
  document.body.appendChild(target);

  const List = defineComponent({
    components: { Row },
    setup: () => ({ ids: useUnit(Todos.instances.$ids) }),
    template: `
      <section>
        <p class="count">{{ ids.length }}</p>
        <Teleport to="#vue-teleport-target">
          <ul>
            <Row v-for="id in ids" :key="id" :id="id" />
          </ul>
        </Teleport>
      </section>
    `,
  });
  const { el, unmount } = mount(scope, List);

  expect(rows(el)).toEqual([]);
  expect(rows(target)).toEqual(['A:1', 'B:1']);

  target.querySelector<HTMLElement>('[data-id="a"]')!.click();
  await allSettled(Todos.instances.delete, { scope, params: 'b' });
  await nextTick();
  expect(rows(target)).toEqual(['A!:2']);
  expect(el.querySelector('.count')!.textContent).toBe('1');
  expect(readTitle.get('a')!()).toBe('A!');

  unmount();
  expect(rows(target)).toEqual([]);

  selectorRuns = 0;
  await allSettled(Todos.renamed, {
    scope,
    params: { id: 'a', payload: 'gone' },
  });
  expect(selectorRuns).toBe(0);
  expect(readTitle.get('a')!()).toBe('A!');
});

test('TransitionGroup: rows are added, moved and removed', async () => {
  const scope = await seeded();
  const List = defineComponent({
    components: { Row },
    setup: () => ({ ids: useUnit(Todos.instances.$ids) }),
    template: `
      <TransitionGroup tag="ul" :css="false">
        <Row v-for="id in ids" :key="id" :id="id" />
      </TransitionGroup>
    `,
  });
  const { el } = mount(scope, List);

  expect(rows(el)).toEqual(['A:1', 'B:1']);

  await allSettled(Todos.instances.create, {
    scope,
    params: { id: 'c', payload: { title: 'C' } },
  });
  await allSettled(Todos.instances.move, { scope, params: { id: 'c', to: 0 } });
  await nextTick();
  expect(rows(el)).toEqual(['C:1', 'A:1', 'B:1']);

  await allSettled(Todos.instances.delete, { scope, params: 'a' });
  await nextTick();
  expect(rows(el)).toEqual(['C:1', 'B:1']);

  selectorRuns = 0;
  await allSettled(Todos.renamed, {
    scope,
    params: { id: 'b', payload: 'Bee' },
  });
  await nextTick();
  expect(rows(el)).toEqual(['C:1', 'Bee:3']);
  expect(selectorRuns).toBe(2);
});

test('Transition: the leaving row is unsubscribed before the animation ends, the entering one updates', async () => {
  const scope = await seeded();
  const shown = ref('a');
  let finishLeave: (() => void) | undefined;
  const Card = defineComponent({
    components: { Row },
    setup() {
      const ids = useUnit(Todos.instances.$ids);
      // Keep the old DOM node until the test completes the transition.
      const holdLeave = (_el: Element, done: () => void) => {
        finishLeave = done;
      };

      return { ids, shown, holdLeave };
    },
    template: `
      <ul>
        <Transition mode="out-in" :css="false" @leave="holdLeave">
          <Row v-if="ids.includes(shown)" :key="shown" :id="shown" />
        </Transition>
      </ul>
    `,
  });
  const { el } = mount(scope, Card);

  expect(rows(el)).toEqual(['A:1']);
  expect(readTitle.get('a')!()).toBe('A');

  shown.value = 'b';
  await nextTick();

  expect(rows(el)).toEqual(['A:1']);

  selectorRuns = 0;
  await allSettled(Todos.renamed, {
    scope,
    params: { id: 'a', payload: 'Late' },
  });
  await nextTick();
  expect(rows(el)).toEqual(['A:1']);
  expect(selectorRuns).toBe(0);
  expect(readTitle.get('a')!()).toBe('A');

  finishLeave!();
  await nextTick();
  expect(rows(el)).toEqual(['B:1']);

  selectorRuns = 0;
  await allSettled(Todos.renamed, {
    scope,
    params: { id: 'b', payload: 'Bee' },
  });
  await nextTick();
  expect(rows(el)).toEqual(['Bee:3']);
  expect(selectorRuns).toBe(1);

  finishLeave = undefined;
  await allSettled(Todos.instances.delete, { scope, params: 'b' });
  await nextTick();
  expect(rows(el)).toEqual(['Bee:3']);
  finishLeave!();
  await nextTick();
  expect(rows(el)).toEqual([]);
});
