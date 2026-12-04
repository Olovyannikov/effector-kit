import { allSettled, createEvent, fork, sample, type Store } from 'effector';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FORM_ID, form, required, variants } from '../lib';

const stateOf = <State>(
  scope: ReturnType<typeof fork>,
  target: {
    model: { $instances: Store<Record<string, State>> };
    initialState: State;
  },
): State =>
  scope.getState(target.model.$instances)[DEFAULT_FORM_ID] ??
  target.initialState;

describe('patch', () => {
  const create = () =>
    form({
      name: 'patch',
      initial: {
        hasMiddlename: true,
        middlename: null as string | null,
        name: '',
      },
      validate: {
        name: required('name'),
        middlename: (value, values) =>
          values.hasMiddlename && !value ? 'middlename' : null,
      },
      lists: {
        people: {
          initial: {
            name: '',
            age: 0,
            document: variants('type', {
              passport: { number: '' },
              foreign: { number: '', citizenship: null as string | null },
            }),
          },
          // `document.citizenship` has no rule and is not a field of the
          // initial variant: it is known only from the description of the group.
          validate: { name: required('name') },
        },
      },
      validateOn: 'change',
    });

  it('writes several fields with one update of the model', async () => {
    const order = create();
    const scope = fork();
    let updates = 0;

    const unwatch = order.model.$instances.watch(() => {
      updates += 1;
    });

    updates = 0;
    await allSettled(order.patch, {
      scope,
      params: { values: { hasMiddlename: false, name: 'Ann' } },
    });
    unwatch();

    expect(updates).toBe(1);
    expect(order.getValues(stateOf(scope, order))).toMatchObject({
      hasMiddlename: false,
      middlename: null,
      name: 'Ann',
    });
  });

  it('checks the written fields together', async () => {
    const order = create();
    const scope = fork();

    await allSettled(order.patch, {
      scope,
      params: { values: { hasMiddlename: true, middlename: null, name: '' } },
    });

    // `hasMiddlename` did not change, the other two are the same as before:
    // nothing was written, nothing is checked.
    expect(stateOf(scope, order).errors).toEqual({});

    await allSettled(order.patch, {
      scope,
      params: { values: { middlename: 'x', name: 'Ann' } },
    });
    await allSettled(order.patch, {
      scope,
      params: { values: { hasMiddlename: false, middlename: null } },
    });

    // The rule of `middlename` saw the new `hasMiddlename`.
    expect(stateOf(scope, order).errors).toEqual({});

    await allSettled(order.patch, {
      scope,
      params: { values: { hasMiddlename: true, name: '' } },
    });

    expect(stateOf(scope, order).errors).toEqual({
      name: 'name',
      middlename: 'middlename',
    });
  });

  it('skips undefined and unknown fields', async () => {
    const order = create();
    const scope = fork();

    await allSettled(order.patch, {
      scope,
      params: {
        values: { name: undefined, unknown: 1 } as never,
      },
    });

    expect(stateOf(scope, order)).toBe(order.initialState);
  });

  it('patches a row and writes the switch of a group first', async () => {
    const order = create();
    const scope = fork();

    await allSettled(order.lists.people.append, { scope, params: {} });

    const [row] = stateOf(scope, order).lists.people.ids;

    await allSettled(order.lists.people.patch, {
      scope,
      params: {
        row: row!,
        values: {
          name: 'Ann',
          'document.citizenship': 'fr',
          'document.type': 'foreign',
        },
      },
    });

    const state = stateOf(scope, order);

    expect(order.getValues(state).people[0]).toEqual({
      name: 'Ann',
      age: 0,
      document: { type: 'foreign', number: '', citizenship: 'fr' },
    });
    expect(state.lists.people.rows[row!]!.errors).toEqual({});
  });

  it('is a single target for an event with linked changes', async () => {
    const order = create();
    const toggled = createEvent<boolean>();

    sample({
      clock: toggled,
      fn: hasMiddlename => ({
        values: hasMiddlename
          ? { hasMiddlename }
          : { hasMiddlename, middlename: null },
      }),
      target: order.patch,
    });

    const scope = fork();

    await allSettled(order.change, {
      scope,
      params: { field: 'middlename', value: 'Lee' },
    });
    await allSettled(toggled, { scope, params: false });

    expect(order.getValues(stateOf(scope, order))).toMatchObject({
      hasMiddlename: false,
      middlename: null,
    });
    expect(stateOf(scope, order).errors).toEqual({});
  });
});
