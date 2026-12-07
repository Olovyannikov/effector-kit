import { allSettled, fork } from 'effector';
import { describe, expect, test } from 'vitest';

import { form, required, variants } from '../lib';

let counter = 0;
const uniq = (name: string) => `rf2-${name}-${counter++}`;

describe('поля неначального варианта', () => {
  const make = () =>
    form({
      name: uniq('doc'),
      initial: {
        doc: variants('kind', { person: { name: '' }, company: { inn: '' } }),
      },
    });

  test('isDirty и setErrors видят поле другого варианта', async () => {
    const order = make();
    const scope = fork();

    await allSettled(order.change, {
      scope,
      params: { field: 'doc.kind', value: 'company' },
    });
    await allSettled(order.reset, {
      scope,
      params: { values: { doc: { kind: 'company', inn: '' } } },
    });
    await allSettled(order.change, {
      scope,
      params: { field: 'doc.inn', value: '7700' },
    });

    const state = () => scope.getState(order.model.$instances).default!;

    expect(order.isDirty(state())).toBe(true);

    await allSettled(order.setErrors, {
      scope,
      params: { errors: { 'doc.inn': 'Taken' } },
    });
    expect(state().errors['doc.inn']).toBe('Taken');
  });
});

describe('асинхронная проверка после delete', () => {
  test('ответ прежнего запуска не принимается, свежий принимается', async () => {
    const answers: ((error: string | null) => void)[] = [];
    const signup = form({
      name: uniq('async'),
      initial: { slug: '' },
      validateOn: 'change',
      validateAsync: {
        slug: () =>
          new Promise<string | null>(resolve => {
            answers.push(resolve);
          }),
      },
    });
    const scope = fork();
    const tick = () => new Promise(done => setTimeout(done, 0));
    // Ответа не ждём: им управляет тест.
    const change = async () => {
      void allSettled(signup.change, {
        scope,
        params: { id: 'a', field: 'slug', value: 's' },
      });
      await tick();
    };

    await change();
    void allSettled(signup.delete, { scope, params: 'a' });
    await tick();
    await change();
    expect(answers).toHaveLength(2);

    // Ответ прежнего запуска приходит первым — его не берут.
    answers[0]!('Taken in the old org');
    await tick();

    const state = () => scope.getState(signup.model.$instances).a!;

    expect(state().async.slug).toMatchObject({ pending: true });

    answers[1]!(null);
    await tick();
    expect(state().async.slug).toMatchObject({
      pending: false,
      error: undefined,
    });
    expect(state().errors).toEqual({});
  });
});

describe('patch и setErrors', () => {
  const make = () =>
    form({
      name: uniq('patch'),
      initial: { a: '', b: '' },
      validate: { a: required('Required'), b: required('Required') },
      validateOn: 'change',
    });

  test('patch с undefined не проверяет нетронутое поле', async () => {
    const order = make();
    const scope = fork();

    await allSettled(order.patch, {
      scope,
      params: { values: { a: 'x', b: undefined } },
    });
    expect(scope.getState(order.model.$instances).default!.errors).toEqual({});
  });

  test('setErrors(null) не снимает ошибку правил', async () => {
    const order = make();
    const scope = fork();
    const state = () => scope.getState(order.model.$instances).default!;

    await allSettled(order.validate, { scope, params: {} });
    expect(state().errors.a).toBe('Required');

    await allSettled(order.setErrors, {
      scope,
      params: { errors: { a: null } },
    });
    expect(state().errors.a).toBe('Required');
    expect(order.isValid(state())).toBe(false);

    await allSettled(order.setErrors, {
      scope,
      params: { errors: { b: 'Taken' } },
    });
    await allSettled(order.setErrors, {
      scope,
      params: { errors: { b: null } },
    });
    expect(state().errors.b).toBeUndefined();
  });
});
