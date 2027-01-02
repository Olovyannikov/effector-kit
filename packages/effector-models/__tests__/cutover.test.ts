import { allSettled, fork, serialize } from 'effector';
import { expect, test } from 'vitest';
import * as api from '../lib';
import * as react from '../lib/view/react';
import * as solid from '../lib/view/solid';
import * as vue from '../lib/view/vue';
import { collection } from './compat';

test('the public model entry and adapters expose only the supported operations', () => {
  expect(Object.keys(api).sort()).toEqual([
    'KeyTakenError',
    'child',
    'computed',
    'model',
    'normalize',
    'ref',
    'spawn',
    'union',
  ]);
  for (const adapter of [react, solid, vue]) {
    expect(Object.keys(adapter)).toEqual(['useModel']);
  }
});

test('a 0.13 snapshot retains order and data under its original sid and drops aliases', async () => {
  const name = 'versioned-tasks';
  const sid = 'effector-models:' + name;
  const defaults = { title: '' };
  const old = collection({ name, defaults });
  const server = fork({
    values: [old.seed({ b: { title: 'Milk' }, a: defaults }, { draft: 'b' })],
  });
  const data = JSON.parse(JSON.stringify(serialize(server)));
  const current = api.model(defaults, {}, { name: sid }).instances;
  const client = fork({ values: data });
  expect(client.getState(current.$snapshot)).toEqual({
    ids: ['b', 'a'],
    instances: data[sid].instances,
    lastId: 0,
  });
  await allSettled(current.update, {
    scope: client,
    params: { id: 'draft', payload: { title: 'wrong' } },
  });
  expect(client.getState(current.$state).b?.title).toBe('Milk');
  await allSettled(current.addFx, { scope: client, params: {} });
  expect(serialize(client)[sid]).toEqual(client.getState(current.$snapshot));
  expect(client.getState(current.$snapshot).lastId).toBe(1);
});

test('a version boundary can supply an empty alias table to a 0.13 client', async () => {
  const defaults = { title: '' };
  const current = api.model(defaults, {}, { name: 'new-tasks' }).instances;
  const server = fork();
  await allSettled(current.addFx, {
    scope: server,
    params: { payload: { title: 'Tea' } },
  });
  const snapshot = server.getState(current.$snapshot);
  const old = collection({ name: 'old-tasks', defaults });
  const client = fork({
    values: { 'effector-models:old-tasks': { ...snapshot, aliases: {} } },
  });
  expect(client.getState(old.$ids)).toEqual(snapshot.ids);
  await allSettled(old.update, {
    scope: client,
    params: { id: snapshot.ids[0]!, data: { title: 'Coffee' } },
  });
  expect(client.getState(old.$instances)[snapshot.ids[0]!]!.title).toBe(
    'Coffee',
  );
});
