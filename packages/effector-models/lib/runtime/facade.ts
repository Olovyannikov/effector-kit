import {
  combine,
  createEvent,
  createStore,
  type EventCallable,
  type Store,
} from 'effector';
import {
  bindingAccess,
  createModelEffect,
  route,
  port,
  projectionFactory,
  instanceBinding,
  type Kind,
  type Port,
  type Schema,
} from '../effector/graph';

import { track } from './lifetime';
import type { Failure } from './types';

export type Entry = { id: string; payload?: unknown };
export type State = Record<string, unknown>;
export type Snapshot = {
  ids: string[];
  state: Record<string, State>;
  children: Record<string, Record<string, Snapshot>>;
};
export const empty: Snapshot = { ids: [], state: {}, children: {} };
export type Destination = Entry | { id: readonly string[]; payload?: unknown };
export type Action =
  | { type: 'create'; params: Entry | readonly Entry[] }
  | { type: 'delete'; params: string | readonly string[] }
  | { type: 'reset'; params: string | readonly string[] | void }
  | { type: 'activate' }
  | { type: 'command'; key: string; params: Destination | readonly Entry[] };
type Result = { id: string; state: State };
export type Message =
  | { type: 'created'; value: Entry & Result }
  | { type: 'deleted' | 'restored'; value: Result }
  | { type: 'createFailed' | 'restoreFailed'; value: Failure }
  | { type: 'output'; key: string; value: Entry };
type Path = Failure['path'];
export type Packet = { path: Path; message: Message };
export type Operation = { path: Path; action: Action };
export type Selector = {
  model: string;
  $id: Store<string | null>;
  trySubscribe: ReturnType<typeof bindingAccess>;
};
type Input = { payload?: unknown };
type Add = (path: Selector[], entries: readonly Input[]) => Promise<string[]>;
type Register = (ref: object, path: Selector[], key: string) => void;

export type Layout = {
  schema?: Schema;

  children: Map<string, Layout>;
};
export function layout(): Layout {
  return { children: new Map() };
}
export function branch(parent: Layout, key: string): Layout {
  let child = parent.children.get(key);
  if (!child) {
    child = layout();
    parent.children.set(key, child);
  }
  return child;
}
export function learn(layout: Layout, schema: Schema): void {
  if (layout.schema) return;
  layout.schema = schema;
}

type Boundary = {
  beginDelete: EventCallable<void>;
  endDelete: EventCallable<void>;
};
type View = Boundary & {
  api: object;
  dispatch: EventCallable<Operation>;
  deliver: EventCallable<Packet>;
  commit: EventCallable<Snapshot>;
};
const interfaces = new WeakMap<object, Layout>();
export function commandNames(model: object): string[] {
  const schema = interfaces.get(Reflect.get(model, 'instances'))?.schema;
  return schema
    ? [...schema]
        .filter(([, kind]) => kind === 'command' || kind === 'effect')
        .map(([key]) => key)
    : [];
}

// Only materialize fields when read. Before discovery the namespace fixes
// how the field can be used, independent of the order of property reads.
function lazy(
  home: object,
  shape: Layout,
  kind: 'command' | 'output' | 'model',
  lookup: (key: string) => object,
) {
  const fields = new Map<string, object>();
  const matches = (value?: Kind) =>
    kind === value || (kind === 'command' && value === 'effect');
  return new Proxy(home, {
    get(target, key) {
      if (typeof key !== 'string' || Object.hasOwn(target, key))
        return Reflect.get(target, key);
      if (['then', 'toJSON', '@@unitShape'].includes(key)) return;
      if (shape.schema && !matches(shape.schema.get(key))) return;
      let field = fields.get(key);
      if (!field) {
        field = lookup(key);
        fields.set(key, field);
      }
      return field;
    },
    ownKeys(target) {
      const keys = Reflect.ownKeys(target);
      for (const [key, value] of shape.schema ?? [])
        if (matches(value)) keys.push(key);
      return keys;
    },
    getOwnPropertyDescriptor(target, key) {
      return (
        Reflect.getOwnPropertyDescriptor(target, key) ??
        (typeof key === 'string' && matches(shape.schema?.get(key))
          ? { configurable: true, enumerable: true }
          : undefined)
      );
    },
  });
}

export function facade(
  register: Register,
  add: Add,
  shape: Layout,

  path: Selector[] = [],
  projection?: Store<Snapshot>,
  boundary: Boundary = { beginDelete: createEvent(), endDelete: createEvent() },
): View {
  const { beginDelete, endDelete } = boundary;
  const dispatch = createEvent<Operation>();
  const deliver = createEvent<Packet>();
  const create = createEvent<Entry | readonly Entry[]>();
  const remove = createEvent<string | readonly string[]>();
  const activate = createEvent();
  const reset = createEvent<string | readonly string[]>();
  const resetAll = createEvent();
  const created = createEvent<Entry & Result>();
  const restored = createEvent<Result>();
  const deleted = createEvent<Result>();
  const createFailed = createEvent<Failure>();
  const restoreFailed = createEvent<Failure>();
  const commit = createEvent<Snapshot>();
  const $snapshot =
    projection ??
    createStore(empty, { serialize: 'ignore' }).on(commit, (_, next) => next);
  const $ids = $snapshot.map(s => s.ids);
  const $state = $snapshot.map(s => s.state);
  const inModel = projectionFactory();
  track($state, $snapshot, inModel);
  const roots = new Map<string, Port>();

  route(create, dispatch, params => ({
    path: [],
    action: { type: 'create' as const, params },
  }));
  route(reset, dispatch, params => ({
    path: [],
    action: { type: 'reset' as const, params: params ?? [] },
  }));
  route(resetAll, dispatch, () => ({
    path: [],
    action: { type: 'reset' as const, params: undefined },
  }));
  route(remove, dispatch, params => ({
    path: [],
    action: { type: 'delete' as const, params },
  }));
  route(activate, dispatch, () => ({
    path: [],
    action: { type: 'activate' as const },
  }));
  function forward<T>(type: Message['type'], target: EventCallable<T>) {
    route(deliver, target, packet => packet.message.value as T, {
      filter: packet => !packet.path.length && packet.message.type === type,
    });
  }
  forward('created', created);
  forward('restored', restored);
  forward('deleted', deleted);
  forward('createFailed', createFailed);
  forward('restoreFailed', restoreFailed);

  const commands = new Map<string, EventCallable<any>>();
  function root(key: string) {
    const existing = commands.get(key);
    if (existing) return existing;
    return inModel(() => {
      const event = createEvent<any>(key);
      commands.set(key, event);
      register(event, path, key);
      route(event, dispatch, params => ({
        path: [],
        action: { type: 'command' as const, key, params },
      }));
      return event;
    });
  }
  function output(key: string) {
    const existing = roots.get(key);
    if (existing) return existing;
    return inModel(() => {
      const handle = port(key);
      roots.set(key, handle);
      route(deliver, handle.source, packet => packet.message.value, {
        filter: ({ path, message }) =>
          !path.length && message.type === 'output' && message.key === key,
      });
      return handle;
    });
  }

  function at($id: Store<string | null>, $publicId: Store<string | null>) {
    const inBinding = projectionFactory();
    const $row = combine($publicId, $state, (key, state) =>
      key !== null && Object.hasOwn(state, key) ? state[key]! : null,
    );
    const captured = createEvent<{ id: string | null }>();
    route(beginDelete, captured, (_, id) => ({ id }), {
      selector: $id,
      filter: () => true,
    });
    const $before = createStore<{ id: string | null } | null>(null, {
      serialize: 'ignore',
    })
      .on(captured, (_, value) => value)
      .reset(endDelete);
    const delivery = { selector: $id, captured: $before };
    const opened = createEvent<unknown>();
    const resumed = createEvent<State>();
    const closed = createEvent<State>();
    route(created, opened, v => v.payload, {
      selector: $id,
      filter: (v, id) => v.id === id,
    });
    route(restored, resumed, v => v.state, {
      selector: $id,
      filter: (v, id) => v.id === id,
    });
    route(deleted, closed, v => v.state, {
      ...delivery,
      filter: (v, id) => v.id === id,
    });
    const createHere = createEvent<unknown>();
    const resetHere = createEvent();
    const deleteHere = createEvent();
    const selected = {
      selector: $id,
      filter: (_: unknown, key: string | null) => key !== null,
    };
    route(
      createHere,
      create,
      (payload, id) => ({ id: id!, payload }),
      selected,
    );
    route(resetHere, reset, (_, id) => id!, selected);
    route(deleteHere, remove, (_, id) => id!, selected);
    const instance = {
      models: lazy({}, shape, 'model', key =>
        inBinding(() => project(key), 'child'),
      ),
      create: createHere,
      reset: resetHere,
      delete: deleteHere,
      $id: $publicId,
      $state: $row,
      created: opened.map(v => v),
      restored: resumed.map(v => v),
      deleted: closed.map(v => v),
    };

    function childPath(model: string) {
      return [...path, { model, $id, trySubscribe: bindingAccess($id) }];
    }

    function project(key: string) {
      const $tree = combine($publicId, $snapshot, (id, tree) =>
        id === null ? empty : (tree.children[id]?.[key] ?? empty),
      );
      const child = facade(
        register,
        add,
        branch(shape, key),

        childPath(key),
        $tree,
        boundary,
      );
      route(
        child.dispatch,
        dispatch,
        (op, id) => ({
          action: op.action,
          path: [{ id: id!, model: key }, ...op.path],
        }),
        {
          selector: $id,
          filter: (_, id) => id !== null,
        },
      );
      route(
        deliver,
        child.deliver,
        packet => ({ path: packet.path.slice(1), message: packet.message }),
        {
          ...delivery,
          filter: ({ path }, id) => path[0]?.id === id && path[0].model === key,
        },
      );
      return child.api;
    }

    const outputs = lazy({}, shape, 'output', key =>
      inBinding(() => {
        const local = port(key);
        route(output(key).source, local.source, v => v.payload, {
          ...delivery,
          filter: (v, id) => id === v.id,
        });
        return local.event;
      }),
    );
    return lazy({ instance, outputs }, shape, 'command', key =>
      inBinding(() => {
        const event = createEvent<any>(key);
        route(event, root(key), (payload, id) => ({ id, payload }), {
          selector: $id,
          filter: (_, id) => id !== null,
        });
        return event;
      }),
    );
  }

  // Clients that only use commands need no effect or list projections.
  let $items: Store<State[]> | undefined;
  let $count: Store<number> | undefined;
  const makeAdd = () =>
    createModelEffect((params: Input | readonly Input[] | void) =>
      add(
        path,
        params === undefined
          ? [{}]
          : Array.isArray(params)
            ? params
            : [params as Input],
      ),
    );
  let addFx: ReturnType<typeof makeAdd> | undefined;
  const instances = {
    create,
    reset,
    resetAll,
    get addFx() {
      return (addFx ??= inModel(makeAdd));
    },
    get $items() {
      return ($items ??= inModel(() =>
        $snapshot.map(({ ids, state }) => ids.map(id => state[id]!)),
      ));
    },
    get $count() {
      return ($count ??= inModel(() => $ids.map(ids => ids.length)));
    },
    delete: remove,
    activate,
    $ids,
    $state,
    at: instanceBinding(at, inModel),
    created: created.map(v => v),
    deleted: deleted.map(v => v),
    restored: restored.map(v => v),
    createFailed: createFailed.map(v => v),
    restoreFailed: restoreFailed.map(v => v),
  };
  interfaces.set(instances, shape);
  const outputs = lazy({}, shape, 'output', key => output(key).event);
  const api = lazy({ instances, outputs }, shape, 'command', root);
  return { api, dispatch, deliver, commit, beginDelete, endDelete };
}
