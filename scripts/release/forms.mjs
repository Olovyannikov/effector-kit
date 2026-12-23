// Run in the consumer project before installing Models.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {
  allSettled,
  createEvent,
  createStore,
  fork,
  sample,
  scopeBind,
  serialize,
} from 'effector';
import { createApp, effectScope, watchSyncEffect } from 'vue';
import { EffectorScopePlugin } from 'effector-vue/composition';
import { form } from '@effector-tools/forms';
import { useField } from '@effector-tools/forms/vue';
import '@effector-tools/forms/react';
import '@effector-tools/forms/solid';

assert.equal(existsSync('node_modules/@effector-tools/models'), false);

const order = form({
  name: 'standalone',
  initial: { customer: '', comment: '' },
  lists: { items: { initial: { qty: 1 } } },
});
const both = createEvent();
const $sent = createStore([], { serialize: 'ignore' }).on(
  order.submitted,
  (ids, { id }) => [...ids, id],
);
sample({
  clock: both,
  target: ['a', 'b'].map(id => order.submit.prepend(() => ({ id }))),
});
const scope = fork();
await allSettled(both, { scope });
assert.deepEqual(scope.getState($sent), ['a', 'b']);

const app = createApp({ render: () => null });
app.use(EffectorScopePlugin({ scope }));
const effects = effectScope();
app.runWithContext(() =>
  effects.run(() => {
    const customer = useField(order, 'customer');
    const log = [];
    watchSyncEffect(() => log.push(customer.value));
    scopeBind(order.change, { scope })({ field: 'comment', value: 'Hi' });
    customer.change('Ann');
    assert.deepEqual(log, ['', 'Ann']);
  }),
);
effects.stop();

const items = order.lists.items;
await allSettled(items.append, { scope, params: { count: 2 } });
const client = fork({ values: JSON.parse(JSON.stringify(serialize(scope))) });
await allSettled(items.move, { scope: client, params: { row: 'r2', to: 0 } });
await allSettled(items.append, { scope: client, params: {} });
const state = client.getState(order.$state).default;
assert.equal(state.values.customer, 'Ann');
assert.deepEqual(state.lists.items.ids, ['r2', 'r1', 'r3']);

const check = Promise.withResolvers();
const pending = form({
  name: 'pending',
  initial: { name: 'Ann' },
  validateAsync: { name: () => check.promise },
});
const submitting = allSettled(pending.submit, { scope, params: {} });
assert.equal(scope.getState(pending.$state).default.awaiting, true);
scopeBind(pending.reset, { scope })({});
check.resolve('late error');
await submitting;
const reset = scope.getState(pending.$state).default;
assert.equal(reset.submitCount, 0);
assert.deepEqual(reset.errors, {});
