import {
  allSettled,
  createEvent,
  createWatch,
  fork,
  sample,
  serialize,
  type Store,
} from 'effector';
import { describe, expect, expectTypeOf, test } from 'vitest';

import { DEFAULT_FORM_ID, form, required, type StandardSchema } from '../lib';

let counter = 0;
const uniq = (name: string) => `${name}-${counter++}`;

const createLogin = (validateOn?: 'submit' | 'blur' | 'change') =>
  form({
    name: uniq('login'),
    initial: { email: '', password: '', remember: false },
    validate: {
      email: [
        required('Enter an email'),
        value => (value.includes('@') ? null : 'Invalid email'),
      ],
      password: value => (value.length >= 4 ? null : 'Too short'),
    },
    ...(validateOn ? { validateOn } : {}),
  });

// Состояние экземпляра формы; пока в него не писали — начальное.
const stateOf = <State>(
  scope: ReturnType<typeof fork>,
  target: {
    model: { $instances: Store<Record<string, State>> };
    initialState: State;
  },
  id = DEFAULT_FORM_ID,
): State => scope.getState(target.model.$instances)[id] ?? target.initialState;

describe('form', () => {
  test('экземпляр появляется при первой записи; значения типизированы', async () => {
    const login = createLogin();
    const scope = fork();

    expect(scope.getState(login.model.$ids)).toEqual([]);

    await allSettled(login.change, {
      scope,
      params: { field: 'email', value: 'a@b.c' },
    });

    expect(scope.getState(login.model.$ids)).toEqual([DEFAULT_FORM_ID]);
    expect(stateOf(scope, login).values).toEqual({
      email: 'a@b.c',
      password: '',
      remember: false,
    });

    // @ts-expect-error значение не того типа
    login.change.prepend(() => ({ field: 'remember', value: 'yes' }));
  });

  test('validateOn: submit — до отправки ошибок нет, после — проверка при изменении', async () => {
    const login = createLogin();
    const scope = fork();
    const submitted: unknown[] = [];
    const rejected: string[] = [];

    createWatch({ unit: login.submitted, scope, fn: p => submitted.push(p) });
    createWatch({ unit: login.rejected, scope, fn: p => rejected.push(p.id) });

    await allSettled(login.change, {
      scope,
      params: { field: 'email', value: 'nope' },
    });
    await allSettled(login.blur, { scope, params: { field: 'email' } });
    expect(stateOf(scope, login).errors).toEqual({});
    expect(stateOf(scope, login).touched).toEqual({ email: true });

    await allSettled(login.submit, { scope, params: {} });
    expect(stateOf(scope, login).errors).toEqual({
      email: 'Invalid email',
      password: 'Too short',
    });
    expect(stateOf(scope, login).touched).toEqual({
      email: true,
      password: true,
      remember: true,
    });
    expect(rejected).toEqual([DEFAULT_FORM_ID]);
    expect(login.isValid(stateOf(scope, login))).toBe(false);

    await allSettled(login.change, {
      scope,
      params: { field: 'email', value: 'a@b.c' },
    });
    expect(stateOf(scope, login).errors).toEqual({ password: 'Too short' });

    await allSettled(login.change, {
      scope,
      params: { field: 'password', value: 'secret' },
    });
    await allSettled(login.submit, { scope, params: {} });

    expect(submitted).toMatchObject([
      {
        id: DEFAULT_FORM_ID,
        values: { email: 'a@b.c', password: 'secret', remember: false },
      },
    ]);
    expect(stateOf(scope, login).submitCount).toBe(2);
  });

  test('validateOn: blur и change', async () => {
    const onBlur = createLogin('blur');
    const onChange = createLogin('change');
    const scope = fork();

    await allSettled(onBlur.change, {
      scope,
      params: { field: 'email', value: 'x' },
    });
    expect(stateOf(scope, onBlur).errors).toEqual({});
    await allSettled(onBlur.blur, { scope, params: { field: 'email' } });
    expect(stateOf(scope, onBlur).errors).toEqual({ email: 'Invalid email' });
    await allSettled(onBlur.change, {
      scope,
      params: { field: 'email', value: 'x@y' },
    });
    expect(stateOf(scope, onBlur).errors).toEqual({});

    await allSettled(onChange.change, {
      scope,
      params: { field: 'password', value: 'abc' },
    });
    expect(stateOf(scope, onChange).errors).toEqual({ password: 'Too short' });
  });

  test('setErrors ставит ошибку с сервера, изменение поля её снимает; validate не трогает touched', async () => {
    const login = createLogin();
    const scope = fork();

    await allSettled(login.change, {
      scope,
      params: { field: 'email', value: 'taken@b.c' },
    });
    await allSettled(login.setErrors, {
      scope,
      params: { errors: { email: 'Already taken' } },
    });
    expect(stateOf(scope, login).errors).toEqual({ email: 'Already taken' });

    await allSettled(login.change, {
      scope,
      params: { field: 'email', value: 'free@b.c' },
    });
    expect(stateOf(scope, login).errors).toEqual({});

    await allSettled(login.validate, { scope, params: {} });
    expect(stateOf(scope, login).errors).toEqual({ password: 'Too short' });
    expect(stateOf(scope, login).touched).toEqual({});
    expect(stateOf(scope, login).submitCount).toBe(0);

    await allSettled(login.setErrors, {
      scope,
      params: { errors: { password: null } },
    });
    // `null` снимает только ручную ошибку: ошибку правил снимает исправленное значение.
    expect(stateOf(scope, login).errors).toEqual({ password: 'Too short' });
  });

  test('reset возвращает начальное состояние; values задают новые начальные значения', async () => {
    const login = createLogin();
    const scope = fork();

    await allSettled(login.change, {
      scope,
      params: { field: 'email', value: 'a@b.c' },
    });
    expect(login.isDirty(stateOf(scope, login))).toBe(true);

    await allSettled(login.reset, { scope, params: {} });
    expect(stateOf(scope, login)).toBe(login.initialState);
    expect(login.isDirty(stateOf(scope, login))).toBe(false);

    await allSettled(login.reset, {
      scope,
      params: { values: { email: 'saved@b.c' } },
    });
    expect(stateOf(scope, login).values.email).toBe('saved@b.c');
    expect(login.isDirty(stateOf(scope, login))).toBe(false);

    await allSettled(login.change, {
      scope,
      params: { field: 'email', value: 'edited@b.c' },
    });
    expect(login.isDirty(stateOf(scope, login))).toBe(true);
  });

  test('несколько экземпляров одной формы независимы; отправки в одном такте не теряются', async () => {
    const login = createLogin();
    const scope = fork();
    const go = createEvent();
    const submitted: string[] = [];
    const rejected: string[] = [];

    sample({
      clock: go,
      target: [
        login.submit.prepend(() => ({ id: 'a' })),
        login.submit.prepend(() => ({ id: 'b' })),
      ],
    });
    createWatch({
      unit: login.submitted,
      scope,
      fn: p => submitted.push(p.id),
    });
    createWatch({ unit: login.rejected, scope, fn: p => rejected.push(p.id) });

    await allSettled(login.reset, {
      scope,
      params: { id: 'a', values: { email: 'a@b.c', password: 'secret' } },
    });
    await allSettled(login.change, {
      scope,
      params: { id: 'b', field: 'email', value: 'broken' },
    });
    await allSettled(go, { scope });

    expect(submitted).toEqual(['a']);
    expect(rejected).toEqual(['b']);
    expect(stateOf(scope, login, 'a').errors).toEqual({});

    await allSettled(login.model.delete, { scope, params: 'b' });
    expect(scope.getState(login.model.$ids)).toEqual(['a']);
  });

  test('правило видит остальные значения формы', async () => {
    const signup = form({
      name: uniq('signup'),
      initial: { password: '', repeat: '' },
      validate: {
        repeat: (value, values) =>
          value === values.password ? null : 'Passwords differ',
      },
      validateOn: 'change',
    });
    const scope = fork();

    await allSettled(signup.change, {
      scope,
      params: { field: 'password', value: 'one' },
    });
    await allSettled(signup.change, {
      scope,
      params: { field: 'repeat', value: 'two' },
    });
    expect(stateOf(scope, signup).errors).toEqual({
      repeat: 'Passwords differ',
    });
  });

  test('состояние формы сериализуется и гидрируется', async () => {
    const login = createLogin();
    const server = fork();

    await allSettled(login.change, {
      scope: server,
      params: { field: 'email', value: 'a@b.c' },
    });

    const client = fork({ values: serialize(server) });

    expect(stateOf(client, login).values.email).toBe('a@b.c');
  });
});

describe('списки', () => {
  const createOrder = () =>
    form({
      name: uniq('order'),
      initial: { customer: '' },
      validate: { customer: required() },
      lists: {
        items: {
          initial: { title: '', qty: 1 },
          validate: {
            title: required('Name the item'),
            qty: value => (value > 0 ? null : 'At least one'),
          },
        },
      },
    });

  test('append, change, move, remove; значения формы включают строки', async () => {
    const order = createOrder();
    const { items } = order.lists;
    const scope = fork();

    await allSettled(items.append, { scope, params: {} });
    await allSettled(items.append, {
      scope,
      params: { values: { title: 'B' } },
    });
    await allSettled(items.append, {
      scope,
      params: { values: { title: 'C' } },
    });
    await allSettled(items.change, {
      scope,
      params: { row: 'r1', field: 'title', value: 'A' },
    });
    await allSettled(items.move, { scope, params: { row: 'r3', to: 0 } });
    await allSettled(items.remove, { scope, params: { row: 'r2' } });

    const state = stateOf(scope, order);

    expect(state.lists.items.ids).toEqual(['r3', 'r1']);
    expect(order.getValues(state)).toEqual({
      customer: '',
      items: [
        { title: 'C', qty: 1 },
        { title: 'A', qty: 1 },
      ],
    });
    expect(order.isDirty(state)).toBe(true);

    // id строк не переиспользуются
    await allSettled(items.append, { scope, params: {} });
    expect(stateOf(scope, order).lists.items.ids).toEqual(['r3', 'r1', 'r4']);

    expectTypeOf(order.getValues(state).items).toEqualTypeOf<
      { title: string; qty: number }[]
    >();
  });

  test('отправка проверяет строки; ошибка строки снимается при изменении', async () => {
    const order = createOrder();
    const { items } = order.lists;
    const scope = fork();
    const submitted: unknown[] = [];

    createWatch({ unit: order.submitted, scope, fn: p => submitted.push(p) });

    await allSettled(order.change, {
      scope,
      params: { field: 'customer', value: 'Ann' },
    });
    await allSettled(items.append, { scope, params: {} });
    await allSettled(items.append, {
      scope,
      params: { values: { title: 'Tea', qty: 0 } },
    });
    await allSettled(order.submit, { scope, params: {} });

    expect(stateOf(scope, order).lists.items.rows).toMatchObject({
      r1: { errors: { title: 'Name the item' }, touched: { title: true } },
      r2: { errors: { qty: 'At least one' } },
    });
    expect(submitted).toEqual([]);

    await allSettled(items.change, {
      scope,
      params: { row: 'r1', field: 'title', value: 'Milk' },
    });
    await allSettled(items.change, {
      scope,
      params: { row: 'r2', field: 'qty', value: 2 },
    });
    await allSettled(order.submit, { scope, params: {} });

    expect(submitted).toMatchObject([
      {
        id: DEFAULT_FORM_ID,
        values: {
          customer: 'Ann',
          items: [
            { title: 'Milk', qty: 1 },
            { title: 'Tea', qty: 2 },
          ],
        },
      },
    ]);
  });

  test('reset загружает сохранённые строки, и форма остаётся чистой', async () => {
    const order = createOrder();
    const scope = fork();

    await allSettled(order.reset, {
      scope,
      params: {
        values: { customer: 'Ann' },
        lists: { items: [{ title: 'Tea' }, { title: 'Milk', qty: 3 }] },
      },
    });

    const state = stateOf(scope, order);

    expect(order.getValues(state)).toEqual({
      customer: 'Ann',
      items: [
        { title: 'Tea', qty: 1 },
        { title: 'Milk', qty: 3 },
      ],
    });
    expect(order.isDirty(state)).toBe(false);

    await allSettled(order.lists.items.blur, {
      scope,
      params: { row: 'r1', field: 'title' },
    });
    expect(stateOf(scope, order).lists.items.rows.r1?.touched).toEqual({
      title: true,
    });
    expect(order.isDirty(stateOf(scope, order))).toBe(false);
  });
});

describe('Standard Schema', () => {
  // Минимальные схемы по стандарту: библиотека валидации для теста не нужна.
  const minLength = (min: number, message: string): StandardSchema => ({
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: value =>
        typeof value === 'string' && value.length >= min
          ? { value }
          : { issues: [{ message }] },
    },
  });

  const orderSchema: StandardSchema = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: value => {
        const { customer, items } = value as {
          customer: string;
          items: { title: string }[];
        };
        const issues: { message: string; path: (string | number)[] }[] = [];

        if (customer === '') {
          issues.push({ message: 'Customer is required', path: ['customer'] });
        }

        items.forEach((item, index) => {
          if (item.title === '') {
            issues.push({
              message: 'Title is required',
              path: ['items', index, 'title'],
            });
          }
        });

        return issues.length > 0 ? { issues } : { value };
      },
    },
  };

  test('схема как правило поля', async () => {
    const profile = form({
      name: uniq('profile'),
      initial: { nick: '' },
      validate: { nick: minLength(3, 'At least 3 characters') },
      validateOn: 'change',
    });
    const scope = fork();

    await allSettled(profile.change, {
      scope,
      params: { field: 'nick', value: 'ab' },
    });
    expect(stateOf(scope, profile).errors).toEqual({
      nick: 'At least 3 characters',
    });

    await allSettled(profile.change, {
      scope,
      params: { field: 'nick', value: 'abc' },
    });
    expect(stateOf(scope, profile).errors).toEqual({});
  });

  test('схема всей формы: ошибки раскладываются по полям и строкам', async () => {
    const order = form({
      name: uniq('schema-order'),
      initial: { customer: '' },
      lists: { items: { initial: { title: '' } } },
      schema: orderSchema,
    });
    const scope = fork();

    await allSettled(order.lists.items.append, { scope, params: {} });
    await allSettled(order.lists.items.append, {
      scope,
      params: { values: { title: 'Tea' } },
    });
    await allSettled(order.submit, { scope, params: {} });

    expect(stateOf(scope, order).errors).toEqual({
      customer: 'Customer is required',
    });
    expect(stateOf(scope, order).lists.items.rows).toMatchObject({
      r1: { errors: { title: 'Title is required' } },
      r2: { errors: {} },
    });

    await allSettled(order.lists.items.change, {
      scope,
      params: { row: 'r1', field: 'title', value: 'Milk' },
    });
    expect(stateOf(scope, order).lists.items.rows.r1?.errors).toEqual({});
  });

  test('асинхронная схема не поддерживается — ошибка видна в поле', async () => {
    const profile = form({
      name: uniq('async'),
      initial: { nick: '' },
      validate: {
        nick: {
          '~standard': {
            version: 1,
            vendor: 'test',
            validate: async value => ({ value }),
          },
        },
      },
      validateOn: 'change',
    });
    const scope = fork();

    await allSettled(profile.change, {
      scope,
      params: { field: 'nick', value: 'x' },
    });
    expect(stateOf(scope, profile).errors.nick).toMatch(/not supported/);
  });
});

describe('после ревью 0.1.0', () => {
  test('режим change: проверяется изменённое поле, нетронутые поля ошибок не показывают', async () => {
    const login = createLogin('change');
    const scope = fork();

    await allSettled(login.change, {
      scope,
      params: { field: 'email', value: 'x' },
    });

    expect(stateOf(scope, login).errors).toEqual({ email: 'Invalid email' });

    // вернули начальное значение — поле всё равно проверяется
    await allSettled(login.change, {
      scope,
      params: { field: 'email', value: '' },
    });
    expect(stateOf(scope, login).errors).toEqual({ email: 'Enter an email' });
  });

  test('ручная ошибка держится при blur и чужих изменениях, снимается изменением поля и проверкой целиком', async () => {
    const login = createLogin('blur');
    const scope = fork();

    await allSettled(login.reset, {
      scope,
      params: { values: { email: 'a@b.c', password: 'secret' } },
    });
    await allSettled(login.setErrors, {
      scope,
      params: { errors: { email: 'Already taken', unknown: 'x' } as never },
    });
    expect(stateOf(scope, login).errors).toEqual({ email: 'Already taken' });
    expect(stateOf(scope, login).manual).toEqual({ email: true });

    await allSettled(login.blur, { scope, params: { field: 'email' } });
    await allSettled(login.change, {
      scope,
      params: { field: 'password', value: 'secret2' },
    });
    expect(stateOf(scope, login).errors).toEqual({ email: 'Already taken' });

    await allSettled(login.validate, { scope, params: {} });
    expect(stateOf(scope, login).errors).toEqual({});
    expect(stateOf(scope, login).manual).toEqual({});
  });

  test('список: добавили и удалили строку — форма снова чистая; move с дробным и нечисловым to', async () => {
    const order = form({
      name: uniq('dirty-order'),
      initial: { customer: '' },
      lists: { items: { initial: { title: '' } } },
    });
    const { items } = order.lists;
    const scope = fork();

    await allSettled(items.append, { scope, params: {} });
    expect(order.isDirty(stateOf(scope, order))).toBe(true);
    await allSettled(items.remove, { scope, params: { row: 'r1' } });
    expect(order.isDirty(stateOf(scope, order))).toBe(false);

    await allSettled(order.reset, {
      scope,
      params: { lists: { items: [{ title: 'A' }, { title: 'B' }] } },
    });
    const before = stateOf(scope, order);

    await allSettled(items.move, {
      scope,
      params: { row: 'r2', to: Number.NaN },
    });
    await allSettled(items.move, { scope, params: { row: 'r3', to: 1.9 } });
    expect(stateOf(scope, order)).toBe(before);

    await allSettled(items.move, { scope, params: { row: 'r3', to: 0.5 } });
    expect(stateOf(scope, order).lists.items.ids).toEqual(['r3', 'r2']);
    expect(order.isDirty(stateOf(scope, order))).toBe(true);

    await allSettled(items.move, { scope, params: { row: 'r2', to: 0 } });
    expect(order.isDirty(stateOf(scope, order))).toBe(false);
  });

  test('правило строки видит значения всей формы третьим аргументом', async () => {
    const order = form({
      name: uniq('row-root'),
      initial: { limit: 2 },
      lists: {
        items: {
          initial: { qty: 1 },
          validate: {
            qty: (value, row, all) =>
              value <= all.limit && row.qty === value
                ? null
                : `At most ${all.limit}`,
          },
        },
      },
      validateOn: 'change',
    });
    const scope = fork();

    await allSettled(order.lists.items.append, { scope, params: {} });
    await allSettled(order.lists.items.change, {
      scope,
      params: { row: 'r1', field: 'qty', value: 5 },
    });
    expect(stateOf(scope, order).lists.items.rows.r1?.errors).toEqual({
      qty: 'At most 2',
    });

    // изменили поле формы — ошибка строки пересчиталась
    await allSettled(order.change, {
      scope,
      params: { field: 'limit', value: 10 },
    });
    expect(stateOf(scope, order).lists.items.rows.r1?.errors).toEqual({});
  });
});

describe('после ревью 0.2.0', () => {
  const createOrder = (validateOn: 'submit' | 'blur' | 'change') =>
    form({
      name: uniq('reset-order'),
      initial: { customer: '' },
      lists: { items: { initial: { title: '' } } },
      validateOn,
      schema: {
        '~standard': {
          version: 1,
          vendor: 'test',
          validate: value =>
            (value as { items: unknown[] }).items.length === 0
              ? { issues: [{ message: 'Add an item', path: ['items'] }] }
              : { value },
        },
      },
    });

  test('reset() возвращает загруженные данные, включая удалённые строки; reset({ values: {} }) очищает', async () => {
    const order = createOrder('submit');
    const { items } = order.lists;
    const scope = fork();

    await allSettled(order.reset, {
      scope,
      params: {
        values: { customer: 'Ann' },
        lists: { items: [{ title: 'Tea' }, { title: 'Milk' }] },
      },
    });
    await allSettled(order.change, {
      scope,
      params: { field: 'customer', value: 'Bob' },
    });
    await allSettled(items.change, {
      scope,
      params: { row: 'r1', field: 'title', value: 'Coffee' },
    });
    await allSettled(items.remove, { scope, params: { row: 'r2' } });
    await allSettled(items.append, { scope, params: {} });
    await allSettled(order.reset, { scope, params: {} });

    const restored = stateOf(scope, order);

    expect(order.getValues(restored)).toEqual({
      customer: 'Ann',
      items: [{ title: 'Tea' }, { title: 'Milk' }],
    });
    expect(restored.lists.items.ids).toEqual(['r1', 'r2']);
    expect(order.isDirty(restored)).toBe(false);

    // новые строки не берут id удалённой r3
    await allSettled(items.append, { scope, params: {} });
    expect(stateOf(scope, order).lists.items.ids).toEqual(['r1', 'r2', 'r4']);

    await allSettled(order.reset, { scope, params: { values: {} } });
    expect(order.getValues(stateOf(scope, order))).toEqual({
      customer: '',
      items: [],
    });
  });

  test('ошибка списка не появляется от первого нажатия клавиши, только после отправки', async () => {
    const order = createOrder('change');
    const scope = fork();

    await allSettled(order.change, {
      scope,
      params: { field: 'customer', value: 'A' },
    });
    expect(stateOf(scope, order).lists.items.error).toBeUndefined();

    await allSettled(order.submit, { scope, params: {} });
    expect(stateOf(scope, order).lists.items.error).toBe('Add an item');

    await allSettled(order.lists.items.append, { scope, params: {} });
    expect(stateOf(scope, order).lists.items.error).toBeUndefined();
  });

  test('после validate() поле перепроверяется и в режиме submit', async () => {
    const login = createLogin();
    const scope = fork();

    await allSettled(login.validate, { scope, params: {} });
    await allSettled(login.change, {
      scope,
      params: { field: 'password', value: 'secret' },
    });
    expect(stateOf(scope, login).errors.password).toBeUndefined();

    await allSettled(login.change, {
      scope,
      params: { field: 'password', value: 'x' },
    });
    expect(stateOf(scope, login).errors.password).toBe('Too short');
  });
});
