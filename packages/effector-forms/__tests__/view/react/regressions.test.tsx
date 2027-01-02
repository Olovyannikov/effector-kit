/** @vitest-environment jsdom */

// Регрессионные тесты ревью 0.1.0: названия описывают ошибку до исправления.
// Тест T1 в конце — на типы: до исправления он не проходил `tsc --noEmit -p .`.

import { act, cleanup, renderHook } from '@testing-library/react';
import {
  allSettled,
  createWatch,
  fork,
  type Scope,
  serialize,
  type Store,
} from 'effector';
import { Provider } from 'effector-react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, test } from 'vitest';

import {
  DEFAULT_FORM_ID,
  form,
  required,
  type StandardSchema,
} from '../../../lib';
import { useFormValues } from '../../../lib/view/react';

let counter = 0;
const uniq = (name: string) => `review-${name}-${counter++}`;

const stateOf = <State,>(
  scope: Scope,
  target: {
    $state: Store<Record<string, State>>;
    initialState: State;
  },
  id = DEFAULT_FORM_ID,
): State => scope.getState(target.$state)[id] ?? target.initialState;

const wrapperFor =
  (scope: Scope) =>
  ({ children }: PropsWithChildren) => (
    <Provider value={scope}>{children}</Provider>
  );

const schemaOf = (
  issues: (value: any) => { message: string; path?: PropertyKey[] }[],
): StandardSchema => ({
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: value => {
      const list = issues(value);

      return list.length > 0 ? { issues: list } : { value };
    },
  },
});

const outcomes = (
  scope: Scope,
  target: { submitted: any; rejected: any },
): string[] => {
  const log: string[] = [];

  createWatch({ unit: target.submitted, scope, fn: () => log.push('ok') });
  createWatch({ unit: target.rejected, scope, fn: () => log.push('rejected') });

  return log;
};

afterEach(cleanup);

describe('manual errors', () => {
  test('E1 blur не должен снимать ошибку сервера (validateOn: blur)', async () => {
    const login = form({
      name: uniq('login'),
      initial: { email: '' },
      validate: { email: required('Enter an email') },
      validateOn: 'blur',
    });
    const scope = fork();

    await allSettled(login.change, {
      scope,
      params: { field: 'email', value: 'taken@b.c' },
    });
    await allSettled(login.setErrors, {
      scope,
      params: { errors: { email: 'Already taken' } },
    });
    await allSettled(login.blur, { scope, params: { field: 'email' } });

    expect(stateOf(scope, login).errors).toEqual({ email: 'Already taken' });
  });

  test('E2 blur после отправки не должен снимать ошибку сервера (validateOn: submit)', async () => {
    const login = form({
      name: uniq('login'),
      initial: { email: 'taken@b.c' },
    });
    const scope = fork();

    await allSettled(login.submit, { scope, params: {} });
    await allSettled(login.setErrors, {
      scope,
      params: { errors: { email: 'Already taken' } },
    });
    await allSettled(login.blur, { scope, params: { field: 'email' } });

    expect(stateOf(scope, login).errors).toEqual({ email: 'Already taken' });
  });

  test('E3 blur строки не должен снимать ошибку сервера', async () => {
    const order = form({
      name: uniq('order'),
      initial: {},
      lists: { items: { initial: { title: 'Tea' } } },
      validateOn: 'blur',
    });
    const scope = fork();

    await allSettled(order.lists.items.append, { scope, params: {} });
    await allSettled(order.lists.items.setErrors, {
      scope,
      params: { row: 'r1', errors: { title: 'Out of stock' } },
    });
    await allSettled(order.lists.items.blur, {
      scope,
      params: { row: 'r1', field: 'title' },
    });

    expect(stateOf(scope, order).lists.items.rows.r1?.errors).toEqual({
      title: 'Out of stock',
    });
  });
});

describe('schema: потерянные ошибки', () => {
  test('S1 ошибка схемы без path: форма не должна уходить в submitted', async () => {
    const signup = form({
      name: uniq('signup'),
      initial: { password: 'one', repeat: 'two' },
      schema: schemaOf(v =>
        v.password === v.repeat ? [] : [{ message: 'Passwords differ' }],
      ),
    });
    const scope = fork();
    const log = outcomes(scope, signup);

    await allSettled(signup.submit, { scope, params: {} });

    expect(log).toEqual(['rejected']);
  });

  test('S2 ошибка схемы на сам список (path: [items])', async () => {
    const order = form({
      name: uniq('order'),
      initial: { customer: 'Ann' },
      lists: { items: { initial: { title: '' } } },
      schema: schemaOf(v =>
        v.items.length > 0
          ? []
          : [{ message: 'Add at least one item', path: ['items'] }],
      ),
    });
    const scope = fork();
    const log = outcomes(scope, order);

    await allSettled(order.submit, { scope, params: {} });

    expect(log).toEqual(['rejected']);
  });

  test('S3 ошибка схемы внутри значения поля (path: [tags, 0])', async () => {
    const post = form({
      name: uniq('post'),
      initial: { tags: [''] as string[] },
      schema: schemaOf(v =>
        v.tags[0] === '' ? [{ message: 'Empty tag', path: ['tags', 0] }] : [],
      ),
    });
    const scope = fork();
    const log = outcomes(scope, post);

    await allSettled(post.submit, { scope, params: {} });

    expect(log).toEqual(['rejected']);
  });

  test('S4 асинхронная схема формы: ошибка должна быть видна, форма не отправляется', async () => {
    const profile = form({
      name: uniq('profile'),
      initial: { nick: '' },
      schema: {
        '~standard': {
          version: 1,
          vendor: 'test',
          validate: async () => ({
            issues: [{ message: 'Bad', path: ['nick'] }],
          }),
        },
      },
    });
    const scope = fork();
    const log = outcomes(scope, profile);

    await allSettled(profile.submit, { scope, params: {} });

    expect(log).toEqual(['rejected']);
  });
});

describe('cross-field', () => {
  const createSignup = () =>
    form({
      name: uniq('signup'),
      initial: { password: '', repeat: '' },
      validate: {
        repeat: (value, values) =>
          value === values.password ? null : 'Passwords differ',
      },
      validateOn: 'change',
    });

  test('C1 устаревшая ошибка: исправили другое поле — ошибка зависимого осталась', async () => {
    const signup = createSignup();
    const scope = fork();

    await allSettled(signup.change, {
      scope,
      params: { field: 'repeat', value: 'secret' },
    });
    expect(stateOf(scope, signup).errors).toEqual({
      repeat: 'Passwords differ',
    });

    await allSettled(signup.change, {
      scope,
      params: { field: 'password', value: 'secret' },
    });

    expect(stateOf(scope, signup).errors).toEqual({});
    expect(signup.isValid(stateOf(scope, signup))).toBe(true);
  });

  test('C2 устаревшее «валидно»: после проверки изменили другое поле', async () => {
    const signup = createSignup();
    const scope = fork();

    await allSettled(signup.change, {
      scope,
      params: { field: 'password', value: 'secret' },
    });
    await allSettled(signup.change, {
      scope,
      params: { field: 'repeat', value: 'secret' },
    });
    await allSettled(signup.change, {
      scope,
      params: { field: 'password', value: 'other' },
    });

    expect(stateOf(scope, signup).errors).toEqual({
      repeat: 'Passwords differ',
    });
  });
});

describe('lists', () => {
  const createOrder = () =>
    form({
      name: uniq('order'),
      initial: { customer: '' },
      lists: { items: { initial: { title: '', qty: 1 } } },
    });

  test('L1 id строк не переиспользуются после reset', async () => {
    const order = createOrder();
    const scope = fork();

    await allSettled(order.lists.items.append, {
      scope,
      params: { values: { title: 'Tea' } },
    });
    await allSettled(order.reset, { scope, params: {} });
    await allSettled(order.lists.items.append, {
      scope,
      params: { values: { title: 'Milk' } },
    });

    expect(stateOf(scope, order).lists.items.ids).not.toEqual(['r1']);
  });

  test('L1b id строк не переиспользуются после reset({ lists })', async () => {
    const order = createOrder();
    const scope = fork();

    await allSettled(order.lists.items.append, {
      scope,
      params: { values: { title: 'Tea' } },
    });
    await allSettled(order.reset, {
      scope,
      params: { lists: { items: [{ title: 'Milk' }] } },
    });

    expect(stateOf(scope, order).lists.items.ids).not.toEqual(['r1']);
  });

  test('L3 имя списка совпадает с именем поля: форма не создаётся', () => {
    expect(() =>
      form({
        name: uniq('order'),
        initial: { items: 'note' },
        lists: { items: { initial: { title: '' } } },
      }),
    ).toThrow(/same name as a field/);
  });
});

describe('поля без ключа в values', () => {
  test('O1 необязательное поле без значения в initial: правило должно сработать при отправке', async () => {
    const profile = form<{ name: string; nick?: string }>({
      name: uniq('profile'),
      initial: { name: 'Ann' },
      validate: { nick: required('Enter a nick') },
    });
    const scope = fork();
    const log = outcomes(scope, profile);

    await allSettled(profile.submit, { scope, params: {} });

    expect(log).toEqual(['rejected']);
    expect(stateOf(scope, profile).errors).toEqual({ nick: 'Enter a nick' });
  });

  test('O2 поле с undefined после сериализации в JSON: правило должно сработать', async () => {
    const profile = form({
      name: uniq('profile'),
      initial: { name: '', age: undefined as number | undefined },
      validate: { age: required('Enter an age') },
    });
    const server = fork();

    await allSettled(profile.change, {
      scope: server,
      params: { field: 'name', value: 'Ann' },
    });

    const client = fork({
      values: JSON.parse(JSON.stringify(serialize(server))),
    });
    const log = outcomes(client, profile);

    await allSettled(profile.submit, { scope: client, params: {} });

    expect(log).toEqual(['rejected']);
  });

  test('O3 reset({ values: { field: undefined } }) не должен затирать начальное значение', async () => {
    const login = form({ name: uniq('login'), initial: { email: '' } });
    const scope = fork();
    const saved: { email?: string } = {};

    await allSettled(login.reset, {
      scope,
      // так выглядит вызов в проекте без exactOptionalPropertyTypes
      params: { values: { email: saved.email } as { email: string } },
    });

    expect(stateOf(scope, login).values.email).toBe('');
  });
});

describe('submit', () => {
  test('X2 правило бросает исключение — отправка не должна молча пропадать', async () => {
    const login = form({
      name: uniq('login'),
      initial: { email: null as string | null },
      validate: { email: value => (value!.includes('@') ? null : 'Bad') },
    });
    const scope = fork();
    const log = outcomes(scope, login);

    await allSettled(login.submit, { scope, params: {} });

    expect(log).toHaveLength(1);
  });
});

describe('react', () => {
  const order = form({
    name: uniq('react-order'),
    initial: { customer: '', comment: 'c' },
    lists: { items: { initial: { title: '', qty: 1 } } },
  });

  test('R1 useFormValues: blur строки не меняет значений — ссылка та же', async () => {
    const scope = fork();

    await allSettled(order.lists.items.append, { scope, params: {} });

    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useFormValues(order);
      },
      { wrapper: wrapperFor(scope) },
    );
    const before = result.current;
    const rendersBefore = renders;

    await act(async () => {
      await allSettled(order.lists.items.blur, {
        scope,
        params: { row: 'r1', field: 'title' },
      });
    });

    expect(renders).toBe(rendersBefore);
    expect(result.current).toBe(before);
  });
});

describe('types', () => {
  test('T1 значения, описанные через interface, должны приниматься ', () => {
    interface LoginValues {
      email: string;
      password: string;
    }

    const initial: LoginValues = { email: '', password: '' };
    const login = form({ name: uniq('typed'), initial });

    expect(login.initialState.values).toEqual(initial);
  });
});
