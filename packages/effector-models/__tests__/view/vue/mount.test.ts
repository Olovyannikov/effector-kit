/** @vitest-environment jsdom */

import { allSettled, createEvent, createStore, fork } from 'effector';
import { useUnit } from 'effector-vue/composition';
import { defineComponent, h, nextTick, ref } from 'vue';
import { beforeEach, expect, test } from 'vitest';

import { model, type Context } from '../../../lib';
import { useModel } from '../../../lib/view/vue';
import { mount } from './app';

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
    const note = useModel(Notes, () => props.id);

    return () => {
      renders[props.id] = (renders[props.id] ?? 0) + 1;

      const row = note.value;

      return row === null
        ? h('li', { 'data-id': props.id, class: 'missing' })
        : h(
            'li',
            {
              'data-id': props.id,
              onClick: () => row.rename(`${row.title}!`),
            },
            row.title,
          );
    };
  },
});

const List = defineComponent({
  setup() {
    const ids = useUnit(Notes.instances.$ids);

    return () =>
      h(
        'ul',
        ids.value.map(id => h(Row, { key: id, id })),
      );
  },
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

test('список рисует строки, команда из шаблона меняет свою строку', async () => {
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

test('запись в одну строку перерисовывает только её', async () => {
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

test('два приложения с разными scope не делят состояние', async () => {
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

test('строка смонтирована до создания: появляется после create, пропадает после delete', async () => {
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

test('удаление из списка и создание заново', async () => {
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

test('команда, сохранённая до await, после смены id уходит прежнему экземпляру', async () => {
  const scope = await seed([
    ['a', 'A'],
    ['b', 'B'],
  ]);
  let grabbed: ((title: string) => void) | undefined;
  const Probe = defineComponent({
    props: { id: { type: String, required: true } },
    setup(props) {
      const note = useModel(Notes, () => props.id);

      return () => {
        grabbed ??= note.value?.rename;

        return h('p', note.value?.title);
      };
    },
  });
  const id = ref('a');
  const { el } = mount(scope, {
    setup: () => () => h(Probe, { id: id.value }),
  });

  expect(el.textContent).toBe('A');

  id.value = 'b';
  await nextTick();
  expect(el.textContent).toBe('B');

  grabbed!('changed');
  await nextTick();
  expect(scope.getState(Notes.instances.$state)).toEqual({
    a: { title: 'changed' },
    b: { title: 'B' },
  });
});

test('после размонтирования приложение не реагирует на записи', async () => {
  const scope = await seed([['a', 'A']]);
  const { el, unmount } = mount(scope, List);

  unmount();

  const before = { ...renders };

  await allSettled(Notes.rename, { scope, params: { id: 'a', payload: 'Z' } });
  await nextTick();

  expect(renders).toEqual(before);
  expect(el.innerHTML).toBe('');
});
