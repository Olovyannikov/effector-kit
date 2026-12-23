import {
  createEvent,
  createStore,
  type Event,
  type EventCallable,
  type Store,
} from 'effector';
import { own, type AnyForm } from './state';
import type { FormSnapshot, FormStorage } from './types';

type Ids = string | readonly string[];
type Command<P> = unknown extends P ? { id: Ids } : { id: Ids; payload: P };
type Change = { id: string; prev: AnyForm; next: AnyForm };

export function createFormStore<P extends Record<string, unknown>>({
  name,
  initialState,
  reducers,
}: {
  name: string;
  initialState: AnyForm;
  reducers: { [K in keyof P]: (state: AnyForm, payload: P[K]) => AnyForm };
}): {
  model: FormStorage<AnyForm>;
  $state: Store<Record<string, AnyForm>>;
  $ids: Store<string[]>;
  delete: EventCallable<Ids>;
  events: { [K in keyof P]: EventCallable<Command<P[K]>> };
  applied: Event<{ action: keyof P; changes: Change[] }>;
} {
  type Snapshot = FormSnapshot<AnyForm>;
  const empty: Snapshot = { ids: [], instances: {}, aliases: {} };
  const $table = createStore(empty, {
    sid: `effector-models:form:${name}`,
    name: `form:${name}/$state`,
  });
  const $state = $table.map(table => table.instances);
  const $ids = $table.map(table => table.ids);

  // The snapshot identifies one write, even for several submissions in the
  // same tick. Consume its changes without keeping old field values in SSR data.
  const writes = new WeakMap<
    Snapshot,
    { action: keyof P; changes: Change[] }
  >();
  const applied = $table.updates.filterMap(table => {
    const write = writes.get(table);
    writes.delete(table);
    return write;
  });

  const events = {} as { [K in keyof P]: EventCallable<Command<P[K]>> };
  for (const action of Object.keys(reducers) as (keyof P & string)[]) {
    const event = createEvent<Command<P[typeof action]>>(action);
    events[action] = event;
    const reduce = reducers[action];
    $table.on(event, (table, params) => {
      const changes: Change[] = [];
      const added: string[] = [];
      for (const id of typeof params.id === 'string'
        ? [params.id]
        : params.id) {
        const current = own(table.instances, id);
        const prev = current ?? initialState;
        const next = reduce(
          prev,
          ('payload' in params
            ? params.payload
            : undefined) as P[typeof action],
        );
        if (next === prev) continue;
        changes.push({ id, prev, next });
        if (!current) added.push(id);
      }
      if (!changes.length) return table;
      const instances = { ...table.instances };
      for (const { id, next } of changes) {
        Object.defineProperty(instances, id, {
          value: next,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      const updated = {
        ...table,
        instances,
        ids: added.length ? [...table.ids, ...added] : table.ids,
      };
      writes.set(updated, { action, changes });
      return updated;
    });
  }

  const remove = createEvent<Ids>();
  $table.on(remove, (table, ids) => {
    const gone = new Set(typeof ids === 'string' ? [ids] : ids);
    const kept = table.ids.filter(id => !gone.has(id));
    if (kept.length === table.ids.length) return table;
    const instances = { ...table.instances };
    for (const id of gone) delete instances[id];
    return { ...table, instances, ids: kept };
  });

  // Preserve the existing snapshot and fork entry points during migration.
  const restore = createEvent<Snapshot>();
  const clear = createEvent();
  $table.on(restore, (_, value) => value).reset(clear);
  const model: FormStorage<AnyForm> = {
    name: `form:${name}`,
    defaults: initialState,
    $state: $table,
    $instances: $state,
    $ids,
    delete: remove,
    restore,
    clear,
    seed: (instances: Snapshot['instances']) => [
      $table,
      { ids: Object.keys(instances), instances, aliases: {} },
    ],
  };
  return { $state, $ids, delete: remove, events, applied, model };
}
