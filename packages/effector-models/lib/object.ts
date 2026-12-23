import {
  createEffect,
  combine,
  createEvent,
  createStore,
  sample,
  type Effect,
  type Event,
  type EventCallable,
  type Store,
  type StoreWritable,
} from 'effector';
import {
  followSelection,
  orderCommand,
  orderCommands,
  projectionFactory,
  route,
} from './runtime/graph';
import { type AtId } from './at';
import { selection, type Selection } from './lens';
import { factorySid } from './factory-sid';
import {
  buildCollection,
  deletedRows,
  internal,
  snapshotOf,
  setOwn,
  type ObjectSnapshot,
  type Created,
  type Deleted,
  type Ids,
  type Instances,
  type Collection,
  type CollectionState,
  type CreateParams,
  type MoveParams,
  type RenameParams,
} from './model';
import { model as functional, type ModelOptions } from './runtime/model';
import type { Cmd } from './runtime/types';

const reserved = [
  'api',
  'instance',
  'instances',
  'then',
  'toJSON',
  '@@unitShape',
] as const;
type Reserved = (typeof reserved)[number];
type Free<K extends PropertyKey> = { [F in K]?: never };
type Data<S extends object> = S &
  (S extends Function | readonly unknown[] ? never : unknown) &
  Free<Reserved>;
type Payloads = Record<string, unknown>;
type Empty = Record<never, unknown>;
type Actions<S, P extends Payloads, Used> = {
  [K in keyof P]: K extends Reserved | keyof S | keyof Used
    ? never
    : (state: S, payload: P[K]) => S | null;
};
type Commands<P, Bound extends boolean> = {
  readonly [K in keyof P]: EventCallable<
    Bound extends true ? Param<P[K]> : Cmd<Param<P[K]>>
  >;
};
type Param<T> = unknown extends T ? void : T;
type Input<S> = { payload?: Partial<S> };
type Entry<S> = Input<S> & { id: string };
type Batch<T> = T | readonly T[];
type Patch<S> = Partial<S> | ((state: S) => S);
export type ObjectModelOptions = ModelOptions;

type ObjectAt<S, P> = Commands<P, true> & {
  readonly instance: {
    readonly $id: Store<string | null>;
    readonly $state: Store<S | null>;
    readonly created: Event<Partial<S> | undefined>;
    readonly deleted: Event<S>;
    readonly create: EventCallable<Partial<S> | void>;
    readonly delete: EventCallable<void>;
    readonly reset: EventCallable<void>;
    readonly update: EventCallable<Patch<S>>;
    readonly upsert: EventCallable<Partial<S>>;
    readonly rename: EventCallable<string>;
  };
};
export type ObjectModel<
  S extends object,
  P extends Payloads = Empty,
> = Commands<P, false> & {
  api<N extends Payloads = Empty>(
    reducers: Actions<S, N, P>,
  ): ObjectModel<S, P & N>;
  readonly instances: {
    readonly [internal]: { readonly defaults: S };
    readonly filter: Selection<S>['filter'];
    readonly sortBy: Selection<S>['sortBy'];
    readonly $state: Store<Instances<S>>;
    readonly $ids: Store<string[]>;
    readonly $items: Store<S[]>;
    readonly $count: Store<number>;
    readonly $snapshot: Store<ObjectSnapshot<S>>;
    readonly restore: EventCallable<ObjectSnapshot<S>>;
    readonly seed: (
      state: Instances<S>,
    ) => [StoreWritable<CollectionState<S>>, CollectionState<S>];
    readonly created: Event<Created<S>>;
    readonly deleted: Event<Deleted<S>>;
    readonly create: EventCallable<Batch<Entry<S>>>;
    readonly delete: EventCallable<Ids>;
    readonly update: EventCallable<{ id: Ids; payload: Patch<S> }>;
    readonly upsert: EventCallable<Batch<Entry<S>>>;
    readonly set: EventCallable<readonly Entry<S>[]>;
    readonly addFx: Effect<Batch<Input<S>> | void, string[]>;
    readonly reset: EventCallable<Ids | void>;
    readonly clear: EventCallable<void>;
    readonly move: EventCallable<MoveParams>;
    readonly rename: EventCallable<RenameParams>;
    readonly renamed: Event<RenameParams>;
    at(id: AtId): ObjectAt<S, P>;
  };
};

type ObjectFactory = {
  <S extends object>(initial: Data<S>): ObjectModel<S>;
  <S extends object, P extends Payloads = Empty>(
    initial: Data<S>,
    reducers: Actions<S, P, Empty>,
    options?: ObjectModelOptions,
  ): ObjectModel<S, P>;
};

// A callable first argument always describes a graph. No option or data
// field (including "state" and "reducers") is used for dispatch.
export const model: ObjectFactory & typeof functional = ((
  first: object,
  second?: object,
  options?: ObjectModelOptions,
) => {
  if (typeof first === 'function')
    return functional(first as Parameters<typeof functional>[0], second);
  return objectModel(first, second ?? {}, options);
}) as typeof functional & ObjectFactory;

function checkKeys(fields: object, ...used: object[]) {
  if (
    !fields ||
    typeof fields !== 'object' ||
    (Object.getPrototypeOf(fields) !== Object.prototype &&
      Object.getPrototypeOf(fields) !== null)
  )
    throw new TypeError('Expected a plain object');
  for (const key of Object.keys(fields)) {
    if (
      reserved.some(name => name === key) ||
      used.some(other => Object.hasOwn(other, key))
    )
      throw new TypeError('Conflicting model field: ' + key);
    if (used.length && typeof Reflect.get(fields, key) !== 'function')
      throw new TypeError('Expected a reducer for ' + key);
  }
}

function list<T>(values: Batch<T>): readonly T[] {
  return Array.isArray(values) ? values : [values as T];
}
function entries<S>(values: Batch<Entry<S>>): CreateParams<S>[] {
  return list(values).map(({ id, payload }) =>
    payload === undefined ? { id } : { id, data: payload },
  );
}

function operations<S extends object>(
  rows: Collection<S, Empty>,
  restore: EventCallable<ObjectSnapshot<S>>,
) {
  // Connect directly to the writer, so create and commands in one tick
  // arrive at the same graph depth.
  const create = createEvent<Batch<Entry<S>>>();
  const upsert = createEvent<Batch<Entry<S>>>();
  const set = createEvent<readonly Entry<S>[]>();
  const update = createEvent<{ id: Ids; payload: Patch<S> }>();
  const reset = createEvent<Ids | void>();
  const { link } = rows[internal];
  link(create, { to: 'create', fn: entries<S> }, true);
  link(upsert, { to: 'upsert', fn: entries<S> }, true);
  link(set, { to: 'set', fn: entries<S> }, true);
  link(
    update,
    {
      to: 'applySelected',
      fn: ({ id, payload }) => ({
        action: 'update',
        select: () => idsOf(id),
        change: state =>
          typeof payload === 'function'
            ? payload(state)
            : { ...state, ...payload },
      }),
    },
    true,
  );
  link(
    reset,
    {
      to: 'applySelected',
      fn: ids => ({
        action: 'reset',
        select: state => (ids === undefined ? state.ids : idsOf(ids)),
        change: () => ({ ...rows.defaults }),
      }),
    },
    true,
  );
  const addFx = createEffect((input: Batch<Input<S>> | void) =>
    rows[internal].allocate(
      input === undefined
        ? [undefined]
        : list(input).map(entry => entry.payload),
    ),
  );
  const $snapshot = rows.$state.map(snapshotOf<S>);
  return {
    ...orderCommands(
      {
        create,
        upsert,
        set,
        update,
        reset,
        restore,
        delete: rows.delete,
        clear: rows.clear,
        rename: rows.rename,
        move: rows.move,
      },
      rows,
    ),
    addFx,
    renamed: rows.renamed,
    $state: rows.$instances,
    $ids: rows.$ids,
    $snapshot,
    seed: (values: Instances<S>) => rows.seed(values),
  };
}

function idsOf(ids: Ids): string[] {
  return typeof ids === 'string' ? [ids] : [...ids];
}

type Call = { id: Ids; payload?: unknown };
type CommandsMap = Record<string, EventCallable<Batch<Call>>>;
function register<S extends object>(
  rows: Collection<S, Empty>,
  action: string,
  reduce: (s: S, p: unknown) => S | null,
) {
  const event = createEvent<Batch<Call>>(action);
  rows[internal].link(
    event,
    {
      to: 'applySelected',
      fn: input => {
        if (!Array.isArray(input)) {
          const { id, payload } = input as Call;
          return {
            action,
            select: () => idsOf(id),
            change: state => reduce(state, payload),
          };
        }
        // A batch can address one id several times with distinct payloads.
        const byId = new Map<string, unknown[]>();
        for (const call of input) {
          for (const id of new Set(idsOf(call.id))) {
            const values = byId.get(id) ?? [];
            values.push(call.payload);
            byId.set(id, values);
          }
        }
        return {
          action,
          select: () => [...byId.keys()],
          change: (state, id) => {
            let next: S | null = state;
            for (const payload of byId.get(id)!) {
              if (next === null) break;
              next = reduce(next, payload);
            }
            return next;
          },
        };
      },
    },
    true,
  );
  return orderCommand(event, rows);
}

function objectModel<S extends object>(
  initial: S,
  reducers: object,
  options: ObjectModelOptions = {},
) {
  checkKeys(initial);

  const name = options.name ?? factorySid();
  const restore = createEvent<ObjectSnapshot<S>>();
  const created = createEvent<Created<S>>();
  const deleted = createEvent<Deleted<S>>();
  const applying = createEvent<CollectionState<S>>();
  const rows = buildCollection(
    {
      name: name ?? 'model',
      defaults: initial,
      ...(options.createId ? { createId: options.createId } : {}),
    },
    {
      sid: options.serialize === 'ignore' ? null : name,
      restore,
      created,
      deleted,
      applying,
    },
  );
  const all = selection(rows);
  const shared = {
    ...operations(rows, restore),
    [internal]: rows,
    filter: all.filter,
    sortBy: all.sortBy,
    created: created.map(v => v),
    deleted: deleted.map(v => v),
  };

  function extend(inherited: CommandsMap, extra: object): object {
    checkKeys(extra, initial, inherited);
    const commands = { ...inherited };
    for (const [action, reduce] of Object.entries(extra)) {
      const event = register(rows, action, reduce);
      setOwn(commands, action, event);
    }

    function at(id: AtId) {
      const $id =
        typeof id === 'string'
          ? createStore<string | null>(id, { serialize: 'ignore' }).map(x => x)
          : id;
      const $state = combine($id, shared.$state, (key, states) =>
        key !== null && Object.hasOwn(states, key) ? states[key]! : null,
      );
      function bind<P, T>(
        target: EventCallable<T>,
        address: (id: string, p: P) => T,
      ) {
        const trigger = createEvent<P>();
        route(trigger, target, (payload, key) => address(key!, payload), {
          bound: true,
          selector: $id,
          filter: (_, key) => key !== null,
        });
        return orderCommand(trigger, rows);
      }
      const bound = Object.fromEntries(
        Object.entries(commands).map(([name, target]) => [
          name,
          bind(target, (id, payload) => ({ id, payload })),
        ]),
      );
      const opened = createEvent<Partial<S> | undefined>();

      route(created, opened, v => v.payload, {
        selector: $id,
        filter: (v, id) => v.id === id,
      });
      const inBinding = projectionFactory();
      let closed: Event<S> | undefined;
      function onDelete() {
        if (typeof id === 'string')
          return deleted.filterMap(row =>
            row.id === id ? row.state : undefined,
          );
        // Only a consumer of deleted needs the id from before each write.
        followSelection(rows, $id);
        return sample({
          clock: applying,
          source: $id,
          fn: (key, next) =>
            deletedRows(next)?.find(row => row.id === key)?.state,
          batch: false,
        }).filterMap(state => state);
      }
      return {
        ...bound,
        instance: {
          $id,
          $state,
          created: opened.map(v => v),
          get deleted() {
            return (closed ??= inBinding(onDelete));
          },
          create: bind(shared.create, (id, payload: Partial<S>) => ({
            id,
            payload,
          })),
          upsert: bind(shared.upsert, (id, payload: Partial<S>) => ({
            id,
            payload,
          })),
          update: bind(shared.update, (id, payload: Patch<S>) => ({
            id,
            payload,
          })),
          reset: bind(shared.reset, id => id),
          delete: bind(shared.delete, id => id),
          rename: bind(shared.rename, (from, to: string) => ({ from, to })),
        },
      };
    }
    return {
      ...commands,
      instances: {
        ...shared,
        at,
        get $items() {
          return all.$items;
        },
        get $count() {
          return all.$count;
        },
      },
      api: (next: object) => extend(commands, next),
    };
  }
  return extend({}, reducers);
}
