/** @vitest-environment jsdom */

import { allSettled, createEvent, createStore, fork } from 'effector';
import { useUnit } from 'effector-vue/composition';
import { defineComponent, nextTick, ref } from 'vue';
import { beforeEach, expect, test } from 'vitest';

import { model, type Context } from '../../../lib';
import { useModel } from '../../../lib/view/vue';
import { mount } from './app';
import { useRenderCount } from './subscriptions';

const Notes = model(
  ({ created }: Context<string>) => {
    const rename = createEvent<string>();
    const $title = createStore('')
      .on(created, (_, title) => title)
      .on(rename, (_, title) => title);

    return { title: $title, rename };
  },
  { name: 'vue-mount-notes' },
);

const renders: Record<string, number> = {};

const Row = defineComponent({
  props: { id: { type: String, required: true } },
  setup(props) {
    useRenderCount(() => {
      renders[props.id] = (renders[props.id] ?? 0) + 1;
    });

    return { note: useModel(Notes, () => props.id) };
  },
  template: `
    <li v-if="note" :data-id="id" @click="note.rename(note.title + '!')">
      {{ note.title }}
    </li>
    <li v-else :data-id="id" class="missing"></li>
  `,
});

const List = defineComponent({
  components: { Row },
  setup: () => ({ ids: useUnit(Notes.instances.$ids) }),
  template: `
    <ul>
      <Row v-for="id in ids" :key="id" :id="id" />
    </ul>
  `,
});

beforeEach(() => {
  for (const key of Object.keys(renders)) delete renders[key];
});

const titles = (el: Element) =>
  [...el.querySelectorAll('li')].map(li => li.textContent);

const seed = async (rows: [string, string][]) => {
  const scope = fork();

  await allSettled(Notes.instances.create, {
    scope,
    params: rows.map(([id, payload]) => ({ id, payload })),
  });

  return scope;
};

test('the list renders rows, a command from the template changes its own row', async () => {
  const scope = await seed([
    ['a', 'A'],
    ['b', 'B'],
  ]);
  const { el } = mount(scope, List);

  expect(titles(el)).toEqual(['A', 'B']);

  el.querySelector<HTMLElement>('[data-id="a"]')!.click();
  await nextTick();

  expect(titles(el)).toEqual(['A!', 'B']);
  expect(scope.getState(Notes.instances.$state).a?.title).toBe('A!');
});

test('a write to one row renders only that row', async () => {
  const scope = await seed([
    ['a', 'A'],
    ['b', 'B'],
    ['c', 'C'],
  ]);
  const { el } = mount(scope, List);

  expect(renders).toEqual({ a: 1, b: 1, c: 1 });

  await allSettled(Notes.rename, {
    scope,
    params: { id: 'b', payload: 'Bee' },
  });
  await nextTick();

  expect(titles(el)).toEqual(['A', 'Bee', 'C']);
  expect(renders).toEqual({ a: 1, b: 2, c: 1 });
});

test('two apps with different scopes do not share state', async () => {
  const first = await seed([['a', 'first']]);
  const second = await seed([['a', 'second']]);
  const one = mount(first, List);
  const two = mount(second, List);

  expect(titles(one.el)).toEqual(['first']);
  expect(titles(two.el)).toEqual(['second']);

  two.el.querySelector<HTMLElement>('[data-id="a"]')!.click();
  await nextTick();

  expect(titles(one.el)).toEqual(['first']);
  expect(titles(two.el)).toEqual(['second!']);
  expect(first.getState(Notes.instances.$state).a?.title).toBe('first');

  expect(Notes.instances.$ids.getState()).toEqual([]);
});

test('a row mounted before its instance appears after create and goes away after delete', async () => {
  const scope = fork();
  const { el } = mount(scope, Row, { id: 'late' });

  expect(el.querySelector('li')!.className).toBe('missing');

  await allSettled(Notes.instances.create, {
    scope,
    params: { id: 'late', payload: 'Late' },
  });
  await nextTick();
  expect(titles(el)).toEqual(['Late']);

  await allSettled(Notes.instances.delete, { scope, params: 'late' });
  await nextTick();
  expect(el.querySelector('li')!.className).toBe('missing');

  await allSettled(Notes.instances.create, {
    scope,
    params: { id: 'late', payload: 'Again' },
  });
  await nextTick();
  expect(titles(el)).toEqual(['Again']);
});

test('an instance is deleted from the list and created again', async () => {
  const scope = await seed([
    ['a', 'A'],
    ['b', 'B'],
  ]);
  const { el } = mount(scope, List);

  await allSettled(Notes.instances.delete, { scope, params: 'a' });
  await nextTick();
  expect(titles(el)).toEqual(['B']);

  await allSettled(Notes.instances.create, {
    scope,
    params: { id: 'a', payload: 'A2' },
  });
  await nextTick();
  expect(titles(el)).toEqual(['B', 'A2']);
});

test('a saved command keeps its instance after the id changes and after unmount', async () => {
  const scope = await seed([
    ['a', 'A'],
    ['b', 'B'],
  ]);
  let savedRename!: (title: string) => void;
  const Probe = defineComponent({
    props: { id: { type: String, required: true } },
    setup(props) {
      const note = useModel(Notes, () => props.id);
      savedRename = note.value!.rename;

      return { note };
    },
    template: `<p>{{ note?.title }}</p>`,
  });
  const id = ref('a');
  const { el, unmount } = mount(scope, {
    components: { Probe },
    setup: () => ({ id }),
    template: `<Probe :id="id" />`,
  });

  expect(el.textContent).toBe('A');

  id.value = 'b';
  await nextTick();
  expect(el.textContent).toBe('B');

  savedRename('changed');
  await nextTick();
  expect(scope.getState(Notes.instances.$state)).toEqual({
    a: { title: 'changed' },
    b: { title: 'B' },
  });

  unmount();
  savedRename('after unmount');
  await nextTick();
  expect(scope.getState(Notes.instances.$state)).toEqual({
    a: { title: 'after unmount' },
    b: { title: 'B' },
  });
  // The command did not fall back to the global state.
  expect(Notes.instances.$ids.getState()).toEqual([]);
});

test('the app does not react to writes after unmount', async () => {
  const scope = await seed([['a', 'A']]);
  const { el, unmount } = mount(scope, List);

  unmount();

  const before = { ...renders };

  await allSettled(Notes.rename, { scope, params: { id: 'a', payload: 'Z' } });
  await nextTick();

  expect(renders).toEqual(before);
  expect(el.innerHTML).toBe('');
});
