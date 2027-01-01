/** @vitest-environment jsdom */
import { allSettled, createWatch, fork, serialize, type Scope } from 'effector';
import { EffectorScopePlugin } from 'effector-vue/composition';
import {
  type App,
  type Component,
  createApp,
  createSSRApp,
  defineComponent,
  nextTick,
  onMounted,
  onUpdated,
} from 'vue';
import { renderToString } from 'vue/server-renderer';
import {
  afterEach,
  beforeEach,
  expect,
  onTestFinished,
  test,
  vi,
} from 'vitest';

import { DEFAULT_FORM_ID, form, required } from '../../../lib';
import {
  useField,
  useForm,
  useList,
  useListField,
} from '../../../lib/view/vue';

const order = form({
  name: 'vue-order',
  initial: { customer: '', comment: '' },
  validate: { customer: required('Enter a name') },
  lists: {
    items: {
      initial: { title: '', qty: 1 },
      validate: { title: required('Name the item') },
    },
  },
});

const renders: Record<string, number> = {};
/** Count the first render of the component and every update after it. */
const useRenderCount = (key: string) => {
  const count = () => {
    renders[key] = (renders[key] ?? 0) + 1;
  };

  onMounted(count);
  onUpdated(count);
};

const Customer = defineComponent({
  setup() {
    useRenderCount('customer');

    return { field: useField(order, 'customer') };
  },
  template: `
    <label>
      <input
        class="customer"
        :value="field.value"
        @input="field.change($event.target.value)"
        @blur="field.blur()"
      />
      <em class="customer-error">{{ field.error }}</em>
    </label>
  `,
});

const Comment = defineComponent({
  setup() {
    useRenderCount('comment');

    return { field: useField(order, 'comment') };
  },
  template: `
    <textarea
      class="comment"
      :value="field.value"
      @input="field.change($event.target.value)"
    ></textarea>
  `,
});

const Item = defineComponent({
  props: { row: { type: String, required: true } },
  emits: ['remove'],
  setup(props) {
    useRenderCount(`item:${props.row}`);

    return { title: useListField(order, 'items', () => props.row, 'title') };
  },
  template: `
    <li :data-row="row">
      <input
        class="title"
        :value="title.value"
        @input="title.change($event.target.value)"
      />
      <em class="title-error">{{ title.error }}</em>
      <button class="remove" type="button" @click="$emit('remove')"></button>
    </li>
  `,
});

const Items = defineComponent({
  components: { Item },
  setup() {
    useRenderCount('items');

    return { list: useList(order, 'items') };
  },
  template: `
    <ul>
      <Item
        v-for="row in list.rowIds"
        :key="row"
        :row="row"
        @remove="list.remove(row)"
      />
      <button class="append" type="button" @click="list.append()"></button>
    </ul>
  `,
});

const OrderForm = defineComponent({
  components: { Customer, Comment, Items },
  setup() {
    useRenderCount('form');

    return { view: useForm(order) };
  },
  template: `
    <form
      :class="view.isValid ? 'valid' : 'invalid'"
      :data-submits="view.submitCount"
      @submit="view.onSubmit"
    >
      <Customer />
      <Comment />
      <Items />
    </form>
  `,
});

const apps: App[] = [];
let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  for (const key of Object.keys(renders)) delete renders[key];
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount());
  expect(warn.mock.calls).toEqual([]);
  expect(error.mock.calls).toEqual([]);
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

function mount(scope: Scope, root: Component = OrderForm) {
  const el = document.createElement('div');
  const app = createApp(root);

  document.body.append(el);
  app.use(EffectorScopePlugin({ scope })).mount(el);
  apps.push(app);

  return el;
}

async function type(input: Element, value: string, scope: Scope) {
  (input as HTMLInputElement).value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await allSettled(scope);
  await nextTick();
}

async function click(target: Element, scope: Scope) {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await allSettled(scope);
  await nextTick();
}

async function submit(el: Element, scope: Scope) {
  el.querySelector('form')!.dispatchEvent(
    new Event('submit', { bubbles: true, cancelable: true }),
  );
  await allSettled(scope);
  await nextTick();
}

const valuesOf = (scope: Scope) =>
  order.getValues(scope.getState(order.$state)[DEFAULT_FORM_ID]!);

test('typing reaches the store and does not render the other field', async () => {
  const scope = fork();
  const el = mount(scope);

  expect(renders).toEqual({ form: 1, customer: 1, comment: 1, items: 1 });

  await type(el.querySelector('.customer')!, 'Ann', scope);
  expect(valuesOf(scope)).toMatchObject({ customer: 'Ann' });
  expect(el.querySelector<HTMLInputElement>('.customer')!.value).toBe('Ann');
  expect(renders).toMatchObject({ customer: 2, comment: 1, items: 1 });

  await type(el.querySelector('.comment')!, 'Call me', scope);
  expect(valuesOf(scope)).toMatchObject({ comment: 'Call me' });
  expect(renders).toMatchObject({ customer: 2, comment: 2, items: 1 });
});

test('submit shows a field error, then succeeds with the values', async () => {
  const scope = fork();
  const submitted: unknown[] = [];

  const stop = createWatch({
    unit: order.submitted,
    scope,
    fn: payload => submitted.push(payload),
  });

  onTestFinished(() => stop());
  const el = mount(scope);

  await submit(el, scope);
  expect(el.querySelector('form')!.className).toBe('invalid');
  expect(el.querySelector('form')!.dataset.submits).toBe('1');
  expect(el.querySelector('.customer-error')!.textContent).toBe('Enter a name');
  expect(submitted).toHaveLength(0);

  await type(el.querySelector('.customer')!, 'Ann', scope);
  expect(el.querySelector('.customer-error')!.textContent).toBe('');
  expect(el.querySelector('form')!.className).toBe('valid');

  await submit(el, scope);
  expect(submitted).toHaveLength(1);
  expect(submitted[0]).toMatchObject({ values: { customer: 'Ann' } });
});

test('list: a row is added, edited and removed without rendering the other row', async () => {
  const scope = fork();
  const el = mount(scope);

  await click(el.querySelector('.append')!, scope);
  await click(el.querySelector('.append')!, scope);

  const [first, second] = [...el.querySelectorAll('li')].map(
    li => li.dataset.row!,
  ) as [string, string];

  expect(new Set([first, second]).size).toBe(2);

  const before = { ...renders };

  await type(el.querySelector(`[data-row="${first}"] .title`)!, 'Tea', scope);
  expect(valuesOf(scope)).toMatchObject({
    items: [
      { title: 'Tea', qty: 1 },
      { title: '', qty: 1 },
    ],
  });
  expect(renders[`item:${first}`]).toBe(before[`item:${first}`]! + 1);
  expect(renders[`item:${second}`]).toBe(before[`item:${second}`]);
  expect(renders.items).toBe(before.items);

  // Only the empty row gets an error.
  await type(el.querySelector('.customer')!, 'Ann', scope);
  await submit(el, scope);
  expect(
    [...el.querySelectorAll('.title-error')].map(em => em.textContent),
  ).toEqual(['', 'Name the item']);

  await click(el.querySelector(`[data-row="${second}"] .remove`)!, scope);
  expect([...el.querySelectorAll('li')].map(li => li.dataset.row)).toEqual([
    first,
  ]);
  expect(valuesOf(scope)).toMatchObject({ items: [{ title: 'Tea', qty: 1 }] });
});

test('server and hydration: markup matches, fields work after hydration', async () => {
  const server = fork();

  await allSettled(order.change, {
    scope: server,
    params: { field: 'customer', value: 'Ann' },
  });
  await allSettled(order.lists.items.append, {
    scope: server,
    params: { id: DEFAULT_FORM_ID, values: { title: 'Tea' } },
  });

  const html = await renderToString(
    createSSRApp(OrderForm).use(EffectorScopePlugin({ scope: server })),
  );

  expect(html).toContain('value="Ann"');
  expect(html).toContain('value="Tea"');

  // The snapshot goes through JSON, as on the way to the browser.
  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
  });
  const el = document.createElement('div');

  el.innerHTML = html;
  document.body.append(el);

  const input = el.querySelector('.customer')!;
  const app = createSSRApp(OrderForm);

  app.use(EffectorScopePlugin({ scope: client })).mount(el);
  apps.push(app);
  await nextTick();

  // Hydration keeps the server nodes.
  expect(el.querySelector('.customer')).toBe(input);
  expect(el.querySelectorAll('li')).toHaveLength(1);

  await type(input, 'Anna', client);
  expect(valuesOf(client)).toMatchObject({
    customer: 'Anna',
    items: [{ title: 'Tea', qty: 1 }],
  });
  // The server scope is untouched.
  expect(valuesOf(server)).toMatchObject({ customer: 'Ann' });
});

test('unmount stops rendering and the subscriptions of the hooks', async () => {
  const scope = fork();
  let read!: () => unknown;
  const Reader = defineComponent({
    components: { OrderForm },
    setup() {
      const customer = useField(order, 'customer');
      const items = useList(order, 'items');
      const view = useForm(order);
      // Reads only what the hooks returned, with no subscription of its own.
      read = () => ({
        customer: customer.value,
        rows: items.rowIds.length,
        submits: view.submitCount,
      });
    },
    template: `<OrderForm />`,
  });
  const el = mount(scope, Reader);

  await click(el.querySelector('.append')!, scope);
  await type(el.querySelector('.customer')!, 'Alive', scope);
  expect(read()).toEqual({ customer: 'Alive', rows: 1, submits: 0 });

  const before = { ...renders };

  apps.splice(0).forEach(app => app.unmount());
  await allSettled(order.change, {
    scope,
    params: { field: 'customer', value: 'Late' },
  });
  await allSettled(order.lists.items.append, {
    scope,
    params: { id: DEFAULT_FORM_ID },
  });
  await allSettled(order.submit, { scope, params: { id: DEFAULT_FORM_ID } });
  await nextTick();

  expect(renders).toEqual(before);
  expect(valuesOf(scope)).toMatchObject({
    customer: 'Late',
    items: [{ title: '' }, { title: '' }],
  });
  expect(scope.getState(order.$state)[DEFAULT_FORM_ID]!.submitCount).toBe(1);
  expect(read()).toEqual({ customer: 'Alive', rows: 1, submits: 0 });
});
