/** @vitest-environment jsdom */

import { act, cleanup, render, screen } from '@testing-library/react';
import {
  allSettled,
  createEffect,
  createEvent,
  createWatch,
  fork,
  sample,
  type Scope,
} from 'effector';
import { Provider } from 'effector-react';
import { afterEach, describe, expect, test } from 'vitest';

import { DEFAULT_FORM_ID, form, required } from '../lib';
import { useField, useForm } from '../lib/react';

afterEach(cleanup);

let counter = 0;
const uniq = (name: string) => `async-${name}-${counter++}`;

// Отложенный ответ «сервера»: тест сам решает, когда и чем он закончится.
function deferred() {
  const pending: { value: string; resolve: (error: string | null) => void }[] =
    [];
  const checkFx = createEffect(
    (value: string) =>
      new Promise<string | null>(resolve => {
        pending.push({ value, resolve });
      }),
  );

  return { pending, checkFx };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function signup(validateOn: 'submit' | 'blur' | 'change' = 'change') {
  const server = deferred();
  const signupForm = form({
    name: uniq('signup'),
    initial: { email: '', name: '' },
    validate: { email: required('Enter an email') },
    validateAsync: { email: value => server.checkFx(value) },
    validateOn,
  });
  const scope = fork();
  const stateOf = (target: Scope = scope) =>
    target.getState(signupForm.model.$instances)[DEFAULT_FORM_ID] ??
    signupForm.initialState;
  const outcomes: string[] = [];
  createWatch({
    unit: signupForm.submitted,
    scope,
    fn: ({ values }) => outcomes.push(`submitted:${values.email}`),
  });
  createWatch({
    unit: signupForm.rejected,
    scope,
    fn: () => outcomes.push('rejected'),
  });
  // Событие запускается, но ответа «сервера» не ждём: им управляет тест.
  const change = async (value: string) => {
    void allSettled(signupForm.change, {
      scope,
      params: { field: 'email', value },
    });
    await tick();
  };
  const submit = async () => {
    void allSettled(signupForm.submit, { scope, params: {} });
    await tick();
  };
  const answer = async (error: string | null, index = 0) => {
    server.pending.splice(index, 1)[0]!.resolve(error);
    await tick();
  };

  return {
    ...server,
    signupForm,
    scope,
    stateOf,
    outcomes,
    change,
    submit,
    answer,
  };
}

describe('асинхронное правило поля', () => {
  test('запускается после обычных правил; ошибка попадает в поле', async () => {
    const { pending, stateOf, change, answer, signupForm } = signup();

    await change('taken@example.com');

    expect(pending.map(item => item.value)).toEqual(['taken@example.com']);
    expect(stateOf().async.email).toMatchObject({
      value: 'taken@example.com',
      pending: true,
      error: undefined,
    });
    expect(signupForm.isValidating(stateOf())).toBe(true);

    await answer('Already taken');

    expect(stateOf().errors).toEqual({ email: 'Already taken' });
    expect(signupForm.isValidating(stateOf())).toBe(false);
    expect(signupForm.isValid(stateOf())).toBe(false);
  });

  test('не запускается, пока поле не прошло обычные правила', async () => {
    const { pending, stateOf, change } = signup();

    await change('x');
    pending.length = 0;
    await change('');

    expect(pending).toEqual([]);
    expect(stateOf().errors).toEqual({ email: 'Enter an email' });
    expect(stateOf().async).toEqual({});
  });

  test('опоздавший ответ на прежнее значение отбрасывается', async () => {
    const { pending, stateOf, change, answer } = signup();

    await change('first@example.com');
    await change('second@example.com');
    expect(pending.map(item => item.value)).toEqual([
      'first@example.com',
      'second@example.com',
    ]);

    // Ответы приходят не по порядку: сначала на второе значение, потом на первое.
    await answer(null, 1);
    await answer('Already taken', 0);

    expect(stateOf().errors).toEqual({});
    expect(stateOf().async.email).toMatchObject({
      value: 'second@example.com',
      pending: false,
      error: undefined,
    });
  });

  test('для уже проверенного значения проверка не повторяется', async () => {
    const { pending, change, answer, signupForm, scope } = signup();

    await change('a@example.com');
    await answer(null);
    await allSettled(signupForm.change, {
      scope,
      params: { field: 'name', value: 'Ann' },
    });
    await allSettled(signupForm.blur, { scope, params: { field: 'email' } });

    expect(pending).toEqual([]);
  });

  test('отклонённый промис становится текстом ошибки', async () => {
    const failing = form({
      name: uniq('failing'),
      initial: { email: '' },
      validateAsync: {
        email: async () => {
          throw new Error('Network is down');
        },
      },
      validateOn: 'change',
    });
    const scope = fork();

    await allSettled(failing.change, {
      scope,
      params: { field: 'email', value: 'a' },
    });

    expect(
      scope.getState(failing.model.$instances)[DEFAULT_FORM_ID]?.errors,
    ).toEqual({ email: 'Network is down' });
  });

  test('validateOn: blur — проверка начинается, когда поле теряет фокус', async () => {
    const { pending, change, signupForm, scope } = signup('blur');

    await change('a@example.com');
    expect(pending).toEqual([]);

    void allSettled(signupForm.blur, { scope, params: { field: 'email' } });
    await tick();

    expect(pending.map(item => item.value)).toEqual(['a@example.com']);
  });

  test('reset убирает проверку; опоздавший ответ ничего не меняет', async () => {
    const { stateOf, change, answer, signupForm, scope } = signup();

    await change('a@example.com');
    void allSettled(signupForm.reset, { scope, params: {} });
    await tick();
    await answer('Already taken');

    expect(stateOf()).toEqual(signupForm.initialState);
  });
});

describe('отправка с асинхронными правилами', () => {
  test('ждёт проверку: submitted срабатывает после её успеха', async () => {
    const { stateOf, outcomes, change, submit, answer } = signup('submit');

    await change('a@example.com');
    await submit();

    expect(outcomes).toEqual([]);
    expect(stateOf().awaiting).toBe(true);

    await answer(null);

    expect(outcomes).toEqual(['submitted:a@example.com']);
    expect(stateOf().awaiting).toBe(false);
  });

  test('rejected, если проверка нашла ошибку', async () => {
    const { stateOf, outcomes, change, submit, answer } = signup('submit');

    await change('taken@example.com');
    await submit();
    await answer('Already taken');

    expect(outcomes).toEqual(['rejected']);
    expect(stateOf().errors).toEqual({ email: 'Already taken' });
    expect(stateOf().awaiting).toBe(false);
  });

  test('ошибка обычных правил отклоняет сразу, без запроса', async () => {
    const { pending, outcomes, submit } = signup('submit');

    await submit();

    expect(outcomes).toEqual(['rejected']);
    expect(pending).toEqual([]);
  });

  test('уже проверенная форма отправляется сразу', async () => {
    const { pending, outcomes, change, submit, answer } = signup();

    await change('a@example.com');
    await answer(null);
    await submit();

    expect(outcomes).toEqual(['submitted:a@example.com']);
    expect(pending).toEqual([]);
  });

  test('известная ошибка проверки отклоняет сразу', async () => {
    const { outcomes, change, submit, answer } = signup();

    await change('taken@example.com');
    await answer('Already taken');
    await submit();

    expect(outcomes).toEqual(['rejected']);
  });

  test('правка во время ожидания отменяет отправку', async () => {
    const { stateOf, outcomes, change, submit, answer } = signup('submit');

    await change('a@example.com');
    await submit();
    await change('b@example.com');

    expect(stateOf().awaiting).toBe(false);

    await answer(null, 0);
    await answer(null, 0);

    expect(outcomes).toEqual([]);
  });

  test('два экземпляра, отправленные в одном такте, проверяются оба', async () => {
    const { pending, signupForm, scope, answer } = signup('submit');
    const outcomes: string[] = [];
    createWatch({
      unit: signupForm.submitted,
      scope,
      fn: ({ id }) => outcomes.push(id),
    });
    await allSettled(signupForm.reset, {
      scope,
      params: { id: 'one', values: { email: 'one@example.com' } },
    });
    await allSettled(signupForm.reset, {
      scope,
      params: { id: 'two', values: { email: 'two@example.com' } },
    });
    const bothSubmitted = createEvent();
    sample({
      clock: bothSubmitted,
      target: [
        signupForm.submit.prepend(() => ({ id: 'one' })),
        signupForm.submit.prepend(() => ({ id: 'two' })),
      ],
    });

    void allSettled(bothSubmitted, { scope });
    await tick();

    expect(pending.map(item => item.value).sort()).toEqual([
      'one@example.com',
      'two@example.com',
    ]);

    await answer(null);
    await answer(null);

    expect(outcomes.sort()).toEqual(['one', 'two']);
  });
});

describe('строки списка', () => {
  test('асинхронное правило строки получает значения строки и формы', async () => {
    const seen: unknown[] = [];
    const order = form({
      name: uniq('order'),
      initial: { customer: 'Ann' },
      lists: {
        items: {
          initial: { sku: '' },
          validateAsync: {
            sku: async (value, row, all) => {
              seen.push([value, row, all]);

              return value === 'gone' ? 'Out of stock' : null;
            },
          },
        },
      },
      validateOn: 'change',
    });
    const scope = fork();
    await allSettled(order.lists.items.append, { scope, params: {} });
    await allSettled(order.lists.items.append, { scope, params: {} });

    await allSettled(order.lists.items.change, {
      scope,
      params: { row: 'r2', field: 'sku', value: 'gone' },
    });

    const state = scope.getState(order.model.$instances)[DEFAULT_FORM_ID]!;
    expect(state.lists.items.rows.r2?.errors).toEqual({ sku: 'Out of stock' });
    expect(state.lists.items.rows.r1?.errors).toEqual({});
    expect(seen).toEqual([
      [
        'gone',
        { sku: 'gone' },
        { customer: 'Ann', items: [{ sku: '' }, { sku: 'gone' }] },
      ],
    ]);
    expect(order.isValid(state)).toBe(false);
  });
});

describe('React', () => {
  test('useField.validating и useForm.isValidating / isSubmitting', async () => {
    const { signupForm, scope, change, submit, answer } = signup('submit');

    function View() {
      const email = useField(signupForm, 'email');
      const state = useForm(signupForm);

      return (
        <output>
          {[
            email.validating ? 'field:validating' : 'field:idle',
            state.isValidating ? 'form:validating' : 'form:idle',
            state.isSubmitting ? 'submitting' : 'waiting',
            email.error ?? 'no error',
          ].join(' ')}
        </output>
      );
    }
    render(
      <Provider value={scope}>
        <View />
      </Provider>,
    );
    const text = () => screen.getByRole('status').textContent;

    expect(text()).toBe('field:idle form:idle waiting no error');

    await act(async () => {
      await change('taken@example.com');
      await submit();
    });
    expect(text()).toBe('field:validating form:validating submitting no error');

    await act(() => answer('Already taken'));
    expect(text()).toBe('field:idle form:idle waiting Already taken');
  });
});
