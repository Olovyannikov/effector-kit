import { allSettled, createWatch, fork, type Scope } from 'effector';
import { EffectorScopePlugin } from 'effector-vue/composition';
import { createApp, effectScope, ref, watchSyncEffect } from 'vue';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';

import { form, required } from '../../../lib';
import {
  useField,
  useForm,
  useFormValues,
  useList,
  useListField,
  useListRow,
} from '../../../lib/view/vue';

const order = form({
  name: 'solid-order',
  initial: { customer: '', comment: '' },
  validate: { customer: required('Enter a name') },
  lists: {
    items: {
      initial: { title: '', qty: 1 },
      validate: { title: required('Name the item') },
    },
  },
});

const disposers: (() => void)[] = [];

afterEach(() => {
  disposers.splice(0).forEach(stop => stop());
});

// Run the hooks with the same scope injection as in component setup.
function mount<Result>(scope: Scope, setup: () => Result): Result {
  const app = createApp({ render: () => null });
  const effects = effectScope();

  app.use(EffectorScopePlugin({ scope }));
  disposers.push(() => effects.stop());

  return app.runWithContext(() => effects.run(setup)!);
}

// Count the initial read and each subsequent notification.
function track(read: () => unknown): () => number {
  const effects = effectScope();
  let runs = 0;

  effects.run(() => {
    watchSyncEffect(() => {
      read();
      runs += 1;
    });
  });
  disposers.push(() => effects.stop());

  return () => runs;
}

describe('Vue form bindings', () => {
  test('useField tracks edits and errors only for its own field', async () => {
    const scope = fork();
    const customer = mount(scope, () => useField(order, 'customer'));
    const runs = track(() => customer.value);

    expect(customer).toMatchObject({
      value: '',
      error: undefined,
      touched: false,
      dirty: false,
      validating: false,
    });
    expectTypeOf(customer.value).toEqualTypeOf<string>();
    expectTypeOf(customer.change).parameters.toEqualTypeOf<[string]>();

    customer.change('Ann');
    await allSettled(scope);
    expect(customer).toMatchObject({ value: 'Ann', dirty: true });
    expect(runs()).toBe(2);

    await allSettled(order.change, {
      scope,
      params: { field: 'comment', value: 'Call me' },
    });
    expect(runs()).toBe(2);

    customer.blur();
    await allSettled(scope);
    expect(customer.touched).toBe(true);

    customer.change('');
    await allSettled(order.submit, { scope, params: {} });
    expect(customer.error).toBe('Enter a name');
  });

  test('useForm skips edits that leave form flags unchanged', async () => {
    const scope = fork();
    const submitted: unknown[] = [];

    createWatch({
      unit: order.submitted,
      scope,
      fn: payload => submitted.push(payload),
    });

    const view = mount(scope, () => useForm(order));
    const runs = track(() => view.isValid);

    expect(view).toMatchObject({
      id: 'default',
      isValid: true,
      isDirty: false,
      submitCount: 0,
      isSubmitting: false,
    });

    view.submit();
    await allSettled(scope);
    expect(view).toMatchObject({ isValid: false, submitCount: 1 });
    expect(submitted).toHaveLength(0);

    await allSettled(order.change, {
      scope,
      params: { field: 'customer', value: 'Ann' },
    });
    expect(view).toMatchObject({ isValid: true, isDirty: true });

    const before = runs();

    await allSettled(order.change, {
      scope,
      params: { field: 'customer', value: 'Anna' },
    });
    expect(runs()).toBe(before);

    let prevented = false;

    view.onSubmit({
      preventDefault: () => {
        prevented = true;
      },
    });
    await allSettled(scope);
    expect(prevented).toBe(true);
    expect(submitted).toHaveLength(1);

    view.reset();
    await allSettled(scope);
    expect(view).toMatchObject({ isDirty: false, submitCount: 0 });
  });

  test('list fields and rows follow the selected row ID', async () => {
    const scope = fork();
    const list = mount(scope, () => useList(order, 'items'));
    const idRuns = track(() => list.rowIds);

    list.append({ title: 'Tea' });
    list.append();
    await allSettled(scope);
    expect(list.rowIds).toHaveLength(2);

    const [first, second] = list.rowIds as [string, string];
    const row = ref(first);
    const { title, card } = mount(scope, () => ({
      title: useListField(order, 'items', row, 'title'),
      card: useListRow(order, 'items', row),
    }));
    const before = idRuns();

    expect(title.value).toBe('Tea');
    expect(card.exists).toBe(true);
    expect(card.values).toEqual({ title: 'Tea', qty: 1 });
    expectTypeOf(card.values.qty).toEqualTypeOf<number>();

    title.change('Green tea');
    card.change('qty', 3);
    await allSettled(scope);
    expect(card.values).toEqual({ title: 'Green tea', qty: 3 });
    // Editing cells preserves the list of row IDs.
    expect(idRuns()).toBe(before);

    // Both reads and writes follow the selected row.
    row.value = second;
    expect(title.value).toBe('');
    title.change('Pie');
    await allSettled(scope);
    expect(
      order.getValues(scope.getState(order.$state)['default']!),
    ).toMatchObject({
      items: [
        { title: 'Green tea', qty: 3 },
        { title: 'Pie', qty: 1 },
      ],
    });

    list.move(second, 0);
    await allSettled(scope);
    expect(list.rowIds).toEqual([second, first]);

    list.remove(second);
    await allSettled(scope);
    expect(list.rowIds).toEqual([first]);
    expect(card.exists).toBe(false);
    expect(title.value).toBe('');
  });

  test('useFormValues keeps the same snapshot on blur and updates it on edit', async () => {
    const scope = fork();
    const { values, customer } = mount(scope, () => ({
      values: useFormValues(order),
      customer: useField(order, 'customer'),
    }));
    const before = values.value;

    customer.blur();
    await allSettled(scope);
    expect(customer.touched).toBe(true);
    expect(values.value).toBe(before);

    customer.change('Ann');
    await allSettled(scope);
    expect(values.value).not.toBe(before);
    expect(values.value.customer).toBe('Ann');
  });

  test('useFormValues follows the selected form instance', async () => {
    const scope = fork();
    const id = ref('one');
    const { values, customer, view } = mount(scope, () => ({
      values: useFormValues(order, id),
      customer: useField(order, 'customer', id),
      view: useForm(order, id),
    }));
    const runs = track(() => values.value);

    customer.change('Ann');
    await allSettled(scope);
    expect(values.value).toEqual({ customer: 'Ann', comment: '', items: [] });
    expect(runs()).toBe(2);

    id.value = 'two';
    expect(view.id).toBe('two');
    expect(customer.value).toBe('');

    customer.change('Bob');
    await allSettled(scope);
    expect(values.value.customer).toBe('Bob');

    id.value = 'one';
    expect(customer.value).toBe('Ann');
  });
});
