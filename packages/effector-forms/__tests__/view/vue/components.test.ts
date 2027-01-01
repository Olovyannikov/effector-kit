/** @vitest-environment jsdom */
import { allSettled, createWatch, fork, serialize, type Scope } from 'effector';
import { EffectorScopePlugin } from 'effector-vue/composition';
import {
  type App,
  type Component,
  createApp,
  createSSRApp,
  defineComponent,
  h,
  nextTick,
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
const count = (key: string) => {
  renders[key] = (renders[key] ?? 0) + 1;
};

const Customer = defineComponent({
  setup() {
    const field = useField(order, 'customer');

    return () => {
      count('customer');

      return h('label', [
        h('input', {
          class: 'customer',
          value: field.value,
          onInput: (event: Event) =>
            field.change((event.target as HTMLInputElement).value),
          onBlur: () => field.blur(),
        }),
        h('em', { class: 'customer-error' }, field.error ?? ''),
      ]);
    };
  },
});

const Comment = defineComponent({
  setup() {
    const field = useField(order, 'comment');

    return () => {
      count('comment');

      return h('textarea', {
        class: 'comment',
        value: field.value,
        onInput: (event: Event) =>
          field.change((event.target as HTMLTextAreaElement).value),
      });
    };
  },
});

const Item = defineComponent({
  props: { row: { type: String, required: true } },
  emits: ['remove'],
  setup(props, { emit }) {
    const title = useListField(order, 'items', () => props.row, 'title');

    return () => {
      count(`item:${props.row}`);

      return h('li', { 'data-row': props.row }, [
        h('input', {
          class: 'title',
          value: title.value,
          onInput: (event: Event) =>
            title.change((event.target as HTMLInputElement).value),
        }),
        h('em', { class: 'title-error' }, title.error ?? ''),
        h('button', {
          class: 'remove',
          type: 'button',
          onClick: () => emit('remove'),
        }),
      ]);
    };
  },
});

const Items = defineComponent({
  setup() {
    const list = useList(order, 'items');

    return () => {
      count('items');

      return h('ul', [
        list.rowIds.map(row =>
          h(Item, { key: row, row, onRemove: () => list.remove(row) }),
        ),
        h('button', {
          class: 'append',
          type: 'button',
          onClick: () => list.append(),
        }),
      ]);
    };
  },
});

const OrderForm = defineComponent({
  setup() {
    const view = useForm(order);

    return () => {
      count('form');

      return h(
        'form',
        {
          class: view.isValid ? 'valid' : 'invalid',
          'data-submits': view.submitCount,
          onSubmit: view.onSubmit,
        },
        [h(Customer), h(Comment), h(Items)],
      );
    };
  },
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

test('ввод в поле: значение доходит до стора, соседнее поле не перерисовывается', async () => {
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

test('отправка: ошибка у поля, затем успешная отправка со значениями', async () => {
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

test('список: строка добавляется, меняется и удаляется без перерисовки соседней строки', async () => {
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

  // Ошибка строки появляется только у пустой строки.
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

test('сервер и гидрация: разметка совпадает, поля работают после гидрации', async () => {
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

  // Снимок проходит через JSON, как при передаче в браузер.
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

  // Узлы сервера остались на месте: гидрация их не пересоздала.
  expect(el.querySelector('.customer')).toBe(input);
  expect(el.querySelectorAll('li')).toHaveLength(1);

  await type(input, 'Anna', client);
  expect(valuesOf(client)).toMatchObject({
    customer: 'Anna',
    items: [{ title: 'Tea', qty: 1 }],
  });
  // Scope сервера не затронут.
  expect(valuesOf(server)).toMatchObject({ customer: 'Ann' });
});

test('размонтирование: запись после него не обращается к компонентам', async () => {
  const scope = fork();
  const el = mount(scope);

  await click(el.querySelector('.append')!, scope);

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
  await nextTick();
  expect(renders).toEqual(before);
  expect(valuesOf(scope)).toMatchObject({ customer: 'Late' });
});
