/** @vitest-environment jsdom */

import { allSettled, fork, serialize, type Scope } from 'effector';
import { useUnit } from 'effector-vue/composition';
import {
  computed as vueComputed,
  defineComponent,
  nextTick,
  type PropType,
  shallowRef,
} from 'vue';
import { beforeEach, expect, test } from 'vitest';

import {
  child,
  model,
  computed,
  ref,
  union,
  type UnionRef,
} from '../../../lib';
import { useModel } from '../../../lib/view/vue';
import { mount, hydrate, render, strict } from './app';
import { useRenderCount } from './subscriptions';

interface Subtask {
  todoId: string;
  done: boolean;
}

const Todos = model(
  { title: '' },
  { renamed: (todo, title: string) => ({ ...todo, title }) },
  { name: 'vue-rel-todos' },
);
const Subtasks = model(
  { todoId: '', done: false } as Subtask,
  { toggled: subtask => ({ ...subtask, done: !subtask.done }) },
  { name: 'vue-rel-subtasks' },
);
const subtasks = child({ parent: Todos, children: Subtasks, field: 'todoId' });
const $titleLength = computed(Todos, todo => todo.title.length);
const $children = computed(
  Todos,
  { ids: subtasks.$idsByParent, rows: Subtasks.instances.$state },
  (_, { ids, rows }, id) => (ids[id] ?? []).map(key => rows[key]!),
);

const Adults = model(
  { name: '', passport: '' },
  { cleared: adult => ({ ...adult, passport: '' }) },
  { name: 'vue-rel-adults' },
);
const Kids = model(
  { name: '', age: 0 },
  { grown: (kid, years: number) => ({ ...kid, age: kid.age + years }) },
  { name: 'vue-rel-kids' },
);
const passengers = union({ adult: Adults, kid: Kids });

type Passenger = UnionRef<{ adult: typeof Adults; kid: typeof Kids }>;

const Boards = model(
  { pinned: [] as string[] },
  {},
  { name: 'vue-rel-boards' },
);
const pinned = ref({ from: Boards, field: 'pinned', to: Todos });
const Bookings = model(
  { passengers: [] as Passenger[] },
  {},
  { name: 'vue-rel-bookings' },
);
const booked = ref({ from: Bookings, field: 'passengers', to: passengers });

const renders: Record<string, number> = {};
const seen = (key: string): void => {
  renders[key] = (renders[key] ?? 0) + 1;
};

const PassengerRow = defineComponent({
  props: { target: { type: Object as PropType<Passenger>, required: true } },
  setup(props) {
    const passenger = useModel(passengers, () => props.target, strict);
    const bookingIds = useUnit(booked.$idsByTarget, strict);
    const bookings = vueComputed(() => {
      const { kind, id } = props.target;
      return bookingIds.value[kind]?.[id]?.join(',') ?? '';
    });
    const label = vueComputed(() => {
      const view = passenger.value;
      if (view === null) return '';
      return view.kind === 'kid'
        ? `${view.name} ${view.age}`
        : `${view.name} ${view.passport || 'no passport'}`;
    });
    const change = () => {
      if (passenger.value?.kind === 'kid') passenger.value.grown(1);
      else passenger.value?.cleared();
    };

    useRenderCount(() => seen(`${props.target.kind}:${props.target.id}`));

    return { passenger, bookings, label, change };
  },
  template: `
    <li
      v-if="passenger"
      :data-passenger="passenger.kind + ':' + passenger.instance.id"
      @click="change"
    >
      {{ label }}<em>{{ bookings }}</em>
      <button class="remove" @click.stop="passenger.instance.delete()"></button>
    </li>
    <li v-else class="missing"></li>
  `,
});

const PassengerCard = defineComponent({
  props: {
    target: { type: Object as PropType<Passenger | null>, default: null },
  },
  setup: props => ({
    passenger: useModel(passengers, () => props.target, strict),
  }),
  template: `
    <p class="card">
      <template v-if="passenger">
        {{ passenger.kind }}:{{ passenger.instance.id }}:{{ passenger.name }}
      </template>
      <template v-else>none</template>
    </p>
  `,
});

const TodoRow = defineComponent({
  props: { id: { type: String, required: true } },
  setup(props) {
    const todo = useModel(Todos, () => props.id, strict);
    const lengths = useUnit($titleLength, strict);
    const childrenByParent = useUnit($children, strict);
    const boardIds = useUnit(pinned.$idsByTarget, strict);
    const length = vueComputed(() => lengths.value[props.id] ?? 0);
    const children = vueComputed(() => childrenByParent.value[props.id] ?? []);
    const doneCount = vueComputed(
      () => children.value.filter(({ done }) => done).length,
    );
    const marks = vueComputed(() =>
      children.value.map(({ done }) => (done ? 'x' : '-')).join(''),
    );
    const boards = vueComputed(() => boardIds.value[props.id]?.join(',') ?? '');

    useRenderCount(() => seen(`todo:${props.id}`));

    return { todo, length, children, doneCount, marks, boards };
  },
  template: `
    <li v-if="todo" :data-todo="id" :data-id="todo.instance.id">
      <span class="title">{{ todo.title }}</span>
      <span class="length">{{ length }}</span>
      <span class="done">{{ doneCount }}/{{ children.length }}</span>
      <span class="children">{{ marks }}</span>
      <span class="boards">{{ boards }}</span>
    </li>
    <li v-else class="missing" :data-todo="id"></li>
  `,
});

const TodoList = defineComponent({
  components: { TodoRow },
  setup: () => ({ ids: useUnit(Todos.instances.$ids, strict) }),
  template: `
    <ul>
      <TodoRow v-for="id in ids" :key="id" :id="id" />
    </ul>
  `,
});

beforeEach(() => {
  for (const key of Object.keys(renders)) delete renders[key];
});

async function seeded(): Promise<Scope> {
  const scope = fork();

  await allSettled(Todos.instances.create, {
    scope,
    params: [
      { id: 'a', payload: { title: 'A' } },
      { id: 'b', payload: { title: 'Bee' } },
    ],
  });
  await allSettled(Subtasks.instances.create, {
    scope,
    params: [
      { id: 'a1', payload: { todoId: 'a', done: true } },
      { id: 'a2', payload: { todoId: 'a' } },
      { id: 'b1', payload: { todoId: 'b' } },
    ],
  });
  await allSettled(Adults.instances.create, {
    scope,
    params: { id: 'p1', payload: { name: 'Ann', passport: '42' } },
  });
  await allSettled(Kids.instances.create, {
    scope,
    params: { id: 'p1', payload: { name: 'Kit', age: 5 } },
  });
  await allSettled(Boards.instances.create, {
    scope,
    params: [
      { id: 'x', payload: { pinned: ['a'] } },
      { id: 'y', payload: { pinned: ['a', 'b'] } },
    ],
  });
  await allSettled(Bookings.instances.create, {
    scope,
    params: [
      { id: 'trip', payload: { passengers: [{ kind: 'adult', id: 'p1' }] } },
      {
        id: 'tour',
        payload: {
          passengers: [
            { kind: 'adult', id: 'p1' },
            { kind: 'kid', id: 'p1' },
          ],
        },
      },
    ],
  });

  return scope;
}

const text = (el: Element, selector: string) =>
  el.querySelector(selector)?.textContent;
const todoRow = (el: Element, id: string) =>
  [...el.querySelectorAll(`[data-todo="${id}"] > span`)].map(
    span => span.textContent,
  );

test('a row shows its computed value, selected children and references', async () => {
  const scope = await seeded();
  const { el } = mount(scope, TodoList);

  expect(todoRow(el, 'a')).toEqual(['A', '1', '1/2', 'x-', 'x,y']);
  expect(todoRow(el, 'b')).toEqual(['Bee', '3', '0/1', '-', 'y']);
});

test('writes to another subtask, title and board do not render the row', async () => {
  const scope = await seeded();
  const { el } = mount(scope, TodoList);
  const before = { ...renders };

  await allSettled(Subtasks.toggled, { scope, params: { id: 'b1' } });
  await allSettled(Todos.renamed, {
    scope,
    params: { id: 'b', payload: 'Bumble' },
  });
  await allSettled(Boards.instances.update, {
    scope,
    params: { id: 'y', payload: { pinned: ['a'] } },
  });
  await nextTick();

  expect(todoRow(el, 'b')).toEqual(['Bumble', '6', '1/1', 'x', '']);
  expect(todoRow(el, 'a')).toEqual(['A', '1', '1/2', 'x-', 'x,y']);
  expect(renders['todo:a']).toBe(before['todo:a']);
});

test('its own subtask, a new subtask and a deleted board update the row', async () => {
  const scope = await seeded();
  const { el } = mount(scope, TodoList);

  await allSettled(Subtasks.toggled, { scope, params: { id: 'a2' } });
  await allSettled(Subtasks.instances.create, {
    scope,
    params: { id: 'a3', payload: { todoId: 'a' } },
  });
  await allSettled(Boards.instances.delete, { scope, params: 'x' });
  await nextTick();

  expect(todoRow(el, 'a')).toEqual(['A', '1', '2/3', 'xx-', 'y']);
});

test('after rename the row waits for the new id, relations follow the todo', async () => {
  const scope = await seeded();
  const id = shallowRef('a');
  const { el } = mount(scope, {
    components: { TodoRow },
    setup: () => ({ id }),
    template: `<TodoRow :id="id" />`,
  });
  expect(todoRow(el, 'a')).toEqual(['A', '1', '1/2', 'x-', 'x,y']);
  await allSettled(Todos.instances.rename, {
    scope,
    params: { from: 'a', to: 'next' },
  });
  await nextTick();
  expect(el.querySelector('li.missing')).toBeTruthy();
  id.value = 'next';
  await nextTick();
  expect(el.querySelector('li')?.dataset.id).toBe('next');
  expect(todoRow(el, 'next')).toEqual(['A', '1', '1/2', 'x-', 'x,y']);
});

const Cabin = defineComponent({
  components: { PassengerRow, PassengerCard },
  props: {
    targets: { type: Array as PropType<Passenger[]>, required: true },
    card: { type: Object as PropType<Passenger | null>, default: null },
  },
  template: `
    <main>
      <ul>
        <PassengerRow
          v-for="target in targets"
          :key="target.kind + ':' + target.id"
          :target="target"
        />
      </ul>
      <PassengerCard :target="card" />
    </main>
  `,
});

test('union: a command changes only its own kind when ids are equal', async () => {
  const scope = await seeded();
  const { el } = mount(scope, Cabin, {
    targets: [
      { kind: 'adult', id: 'p1' },
      { kind: 'kid', id: 'p1' },
      { kind: 'kid', id: 'nobody' },
    ],
    card: { kind: 'adult', id: 'p1' },
  });

  expect(text(el, '[data-passenger="adult:p1"]')).toBe('Ann 42trip,tour');
  expect(text(el, '[data-passenger="kid:p1"]')).toBe('Kit 5tour');
  expect(el.querySelectorAll('li.missing').length).toBe(1);
  expect(text(el, '.card')).toBe('adult:p1:Ann');

  const before = { ...renders };

  el.querySelector<HTMLElement>('[data-passenger="kid:p1"]')!.click();
  await nextTick();
  expect(text(el, '[data-passenger="kid:p1"]')).toBe('Kit 6tour');
  expect(scope.getState(Kids.instances.$state).p1?.age).toBe(6);

  expect(scope.getState(Adults.instances.$state).p1?.passport).toBe('42');
  expect(renders['adult:p1']).toBe(before['adult:p1']);

  el.querySelector<HTMLElement>('[data-passenger="adult:p1"]')!.click();
  await nextTick();
  expect(text(el, '[data-passenger="adult:p1"]')).toBe(
    'Ann no passporttrip,tour',
  );
});

test('union: a reactive reference switches the kind, deleting removes the row', async () => {
  const scope = await seeded();
  const card = shallowRef<Passenger | null>({ kind: 'adult', id: 'p1' });
  const { el } = mount(scope, {
    components: { Cabin },
    setup: () => ({ card }),
    template: `<Cabin :targets="[{ kind: 'adult', id: 'p1' }]" :card="card" />`,
  });

  expect(text(el, '.card')).toBe('adult:p1:Ann');

  card.value = { kind: 'kid', id: 'p1' };
  await nextTick();
  expect(text(el, '.card')).toBe('kid:p1:Kit');

  card.value = null;
  await nextTick();
  expect(text(el, '.card')).toBe('none');

  el.querySelector<HTMLElement>(
    '[data-passenger="adult:p1"] > button.remove',
  )!.click();
  await nextTick();
  expect(el.querySelectorAll('li.missing').length).toBe(1);
  expect(scope.getState(Adults.instances.$ids)).toEqual([]);
  expect(scope.getState(Kids.instances.$ids)).toEqual(['p1']);
});

test('references to a union: who points to the passenger', async () => {
  const scope = await seeded();
  const { el } = mount(scope, Cabin, {
    targets: [
      { kind: 'adult', id: 'p1' },
      { kind: 'kid', id: 'p1' },
    ],
  });
  const refs = (key: string) => text(el, `[data-passenger="${key}"] > em`);

  expect([refs('adult:p1'), refs('kid:p1')]).toEqual(['trip,tour', 'tour']);

  await allSettled(Bookings.instances.delete, { scope, params: 'tour' });
  await nextTick();
  expect([refs('adult:p1'), refs('kid:p1')]).toEqual(['trip', '']);
});

test('server and hydration: relations render the same, later edits go to the client scope', async () => {
  const server = await seeded();
  const Page = defineComponent({
    components: { TodoList, Cabin },
    template: `
      <main>
        <TodoList />
        <Cabin
          :targets="[{ kind: 'adult', id: 'p1' }, { kind: 'kid', id: 'p1' }]"
          :card="{ kind: 'kid', id: 'p1' }"
        />
      </main>
    `,
  });
  const html = await render(server, Page);
  expect(html).toContain('data-passenger="adult:p1"');
  expect(html).toContain('<span class="done">1/2</span>');

  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
  });
  const el = hydrate(client, Page, html);
  await nextTick();
  expect(el.innerHTML).toBe(html);

  el.querySelector<HTMLElement>('[data-passenger="kid:p1"]')!.click();
  await allSettled(Subtasks.toggled, {
    scope: client,
    params: { id: 'a2' },
  });
  await nextTick();
  expect(text(el, '.card')).toBe('kid:p1:Kit');
  expect(text(el, '[data-passenger="kid:p1"]')).toBe('Kit 6tour');
  expect(todoRow(el, 'a')).toEqual(['A', '1', '2/2', 'xx', 'x,y']);
  expect(server.getState(Kids.instances.$state).p1?.age).toBe(5);
});
