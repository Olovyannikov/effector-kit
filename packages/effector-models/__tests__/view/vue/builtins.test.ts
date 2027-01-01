/** @vitest-environment jsdom */

import { allSettled, fork, serialize, type Scope } from 'effector';
import { useUnit } from 'effector-vue/composition';
import {
  defineComponent,
  h,
  nextTick,
  ref,
  Suspense,
  Teleport,
  Transition,
  TransitionGroup,
  type Ref,
} from 'vue';
import { beforeEach, expect, test } from 'vitest';

import { model } from '../../../lib';
import { useModel } from '../../../lib/view/vue';
import { mount, hydrate, render } from './app';
import { useCountedSelector } from './counted-length';

const Todos = model(
  { title: '' },
  { renamed: (todo, title: string) => ({ ...todo, title }) },
  { name: 'vue-builtins-todos' },
);

let selectorRuns = 0;
let gate: Promise<void> = Promise.resolve();
let listIds!: Readonly<Ref<string[]>>;

const Row = defineComponent({
  props: { id: { type: String, required: true } },
  setup(props) {
    const todo = useModel(Todos, () => props.id);
    const rows = useUnit(Todos.instances.$state);
    const length = useCountedSelector(
      () => rows.value[props.id]?.title.length ?? 0,
      () => (selectorRuns += 1),
    );

    return () =>
      h(
        'li',
        {
          'data-id': props.id,
          onClick: () => todo.value!.renamed(`${todo.value?.title}!`),
        },
        `${todo.value?.title}:${length.value}`,
      );
  },
});

const AsyncList = defineComponent({
  async setup() {
    // Read the injected scope before the first await.
    const ids = useUnit(Todos.instances.$ids);
    listIds = ids;
    await gate;

    return () =>
      h(
        'ul',
        ids.value.map(id => h(Row, { key: id, id })),
      );
  },
});
const Suspended = defineComponent({
  setup: () => () =>
    h(Suspense, null, {
      default: () => h(AsyncList),
      fallback: () => h('p', { class: 'loading' }, 'loading'),
    }),
});

beforeEach(() => {
  selectorRuns = 0;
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

test('Suspense: запись во время ожидания видна после него, дальше список обновляется', async () => {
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

test('Suspense: размонтирование до конца ожидания не оставляет подписок', async () => {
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

test('Suspense: сервер ждёт setup, гидрация без расхождений, клик после неё', async () => {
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

test('Teleport: строки в другом месте документа обновляются и убираются при размонтировании', async () => {
  const scope = await seeded();
  const target = document.createElement('div');

  target.id = 'vue-teleport-target';
  document.body.appendChild(target);

  const List = defineComponent({
    setup() {
      const ids = useUnit(Todos.instances.$ids);

      return () =>
        h('section', [
          h('p', { class: 'count' }, String(ids.value.length)),
          h(
            Teleport,
            { to: '#vue-teleport-target' },
            h(
              'ul',
              ids.value.map(id => h(Row, { key: id, id })),
            ),
          ),
        ]);
    },
  });
  const { el, unmount } = mount(scope, List);

  expect(rows(el)).toEqual([]);
  expect(rows(target)).toEqual(['A:1', 'B:1']);

  target.querySelector<HTMLElement>('[data-id="a"]')!.click();
  await allSettled(Todos.instances.delete, { scope, params: 'b' });
  await nextTick();
  expect(rows(target)).toEqual(['A!:2']);
  expect(el.querySelector('.count')!.textContent).toBe('1');

  unmount();
  expect(rows(target)).toEqual([]);

  selectorRuns = 0;
  await allSettled(Todos.renamed, {
    scope,
    params: { id: 'a', payload: 'gone' },
  });
  expect(selectorRuns).toBe(0);
});

test('TransitionGroup: добавление, перестановка и удаление строк', async () => {
  const scope = await seeded();
  const List = defineComponent({
    setup() {
      const ids = useUnit(Todos.instances.$ids);

      return () =>
        h(TransitionGroup, { tag: 'ul', css: false }, () =>
          ids.value.map(id => h(Row, { key: id, id })),
        );
    },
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

test('Transition: уходящая строка отписана до конца анимации, пришедшая обновляется', async () => {
  const scope = await seeded();
  const shown = ref('a');
  let finishLeave: (() => void) | undefined;
  const Card = defineComponent({
    setup() {
      const ids = useUnit(Todos.instances.$ids);

      return () =>
        h('ul', [
          h(
            Transition,
            {
              css: false,
              mode: 'out-in',
              // Keep the old DOM node until the test completes the transition.
              onLeave: (_el: Element, done: () => void) => {
                finishLeave = done;
              },
            },
            () =>
              ids.value.includes(shown.value)
                ? h(Row, { key: shown.value, id: shown.value })
                : null,
          ),
        ]);
    },
  });
  const { el } = mount(scope, Card);

  expect(rows(el)).toEqual(['A:1']);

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
