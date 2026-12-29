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
  isReleased,
  setKind,
  type Port,
  type Schema,
} from './graph';
import { registerEarly } from './spawn';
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
  early: Map<string, WeakRef<Port>[]>;
  children: Map<string, Layout>;
};
export function layout(): Layout {
  return { early: new Map(), children: new Map() };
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
  for (const [key, refs] of layout.early) {
    for (const ref of refs) {
      const handle = ref.deref();
      if (handle) setKind(handle, schema.get(key));
    }
  }
  layout.early.clear();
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

function lazy(home: object, lookup: (key: string) => object, shape: Layout) {
  return new Proxy(home, {
    get(target, key) {
      if (typeof key !== 'string' || Object.hasOwn(target, key))
        return Reflect.get(target, key);
      if (['then', 'toJSON', '@@unitShape'].includes(key)) return undefined;
      const kind = shape.schema?.get(key);
      if (shape.schema && (!kind || kind === 'store')) return undefined;
      return lookup(key);
    },
    ownKeys(target) {
      const keys = Reflect.ownKeys(target);
      for (const [name, kind] of shape.schema ?? [])
        if (kind !== 'store' && kind !== 'model') keys.push(name);
      return keys;
    },
    getOwnPropertyDescriptor(target, key) {
      return (
        Reflect.getOwnPropertyDescriptor(target, key) ??
        (typeof key === 'string' && shape.schema?.has(key)
          ? { configurable: true, enumerable: true }
          : undefined)
      );
    },
  });
}

const eventMetadata = new Set([
  'kind',
  'id',
  'sid',
  'shortName',
  'targetable',
  'compositeName',
  'defaultConfig',
]);

// Before the first creation, row.edit.map(fn) and row.Tasks.map can both
// be valid. A child command always takes an address, an event operator a
// callback or configuration. Only build the child graph when used as a unit.
function earlyMember(
  local: Port,
  project: () => object,
  savedChild: () => boolean,
) {
  let child: object | undefined;
  const field = (key: string) => Reflect.get((child ??= project()), key);
  const methods = new Map<string, object>();
  // Until the first creation, Tasks.kind may be a command while edit.kind
  // is event metadata. Effector 23 probes for kind or graphite when wiring
  // a unit. Reading instances explicitly identifies a child model.
  let access: 'unit' | 'model' | undefined;
  return new Proxy(local.event, {
    has(event, key) {
      if (key === 'kind' || key === 'graphite') access ??= 'unit';
      return Reflect.has(event, key);
    },
    get(event, key) {
      if (
        typeof key !== 'string' ||
        key === 'then' ||
        (local.kind && local.kind !== 'model') ||
        (key === 'graphite' && access === 'unit' && !local.kind)
      )
        return Reflect.get(event, key);
      const cached = methods.get(key);
      if (cached) return cached;
      if (key === 'instances') access = 'model';
      if (
        local.kind === 'model' ||
        access === 'model' ||
        !(key in event) ||
        key === 'name' ||
        key === 'length' ||
        (access !== 'unit' && eventMetadata.has(key))
      )
        return field(key);
      const method = Reflect.get(event, key);
      if (key !== 'graphite' && typeof method !== 'function') return method;
      // A saved command can first be used after disposal. Keep attempts
      // observable on its own event without reopening the released binding.
      let resolved: EventCallable<unknown> | undefined;
      const command = (): EventCallable<unknown> =>
        (resolved ??= isReleased(local) ? createEvent(key) : field(key));
      const remember = (member: object) => {
        methods.set(key, member);
        registerEarly(member, () => field(key));
        return member;
      };
      if (key === 'graphite') {
        // launch, createNode and scoped createWatch can read graphite without
        // a unit probe. Keep the node's id for scope links. Wiring the child
        // command instead reads its own graphite through the fallback.
        const member = new Proxy((params: unknown) => command()(params), {
          get(_, prop) {
            if (Object.hasOwn(method, prop)) {
              access ??= 'unit';
              return Reflect.get(method, prop);
            }
            return Reflect.get(command(), prop);
          },
          has: (_, prop) => Reflect.has(command(), prop),
        });
        return remember(member);
      }
      // Inherited methods such as apply, call and bind can also name
      // commands. Resolve them like map and filter when wired as units.
      const inherited = !Object.hasOwn(event, key);
      let wired = false;
      const memberTarget = (prop: PropertyKey) => {
        // Proxy traps must expose fixed properties such as Function.prototype.
        const descriptor = Object.getOwnPropertyDescriptor(method, prop);
        if (
          descriptor?.configurable === false ||
          (local.kind && local.kind !== 'model')
        )
          return method;
        if (prop === 'graphite') wired = true;
        return command();
      };
      const member = new Proxy(method, {
        get: (_, prop) => Reflect.get(memberTarget(prop), prop),
        has: (_, prop) => Reflect.has(memberTarget(prop), prop),
        apply(fn, receiver, args) {
          if (local.kind === 'model' || (!local.kind && access === 'model'))
            return command()(args[0]);
          const [param] = args;
          // A native method's thisArg may itself be an array or have an id.
          // A detached command has no receiver. For an ambiguous method call,
          // the saved tree can identify a child before its first activation.
          if (
            !local.kind &&
            args.length === 1 &&
            (Array.isArray(param) ||
              (param && typeof param === 'object' && 'id' in param)) &&
            (!inherited ||
              wired ||
              receiver == null ||
              key === 'constructor' ||
              savedChild())
          )
            return command()(param);
          return Reflect.apply(fn, receiver, args);
        },
      });
      return remember(member);
    },
  });
}

export function facade(
  register: Register,
  add: Add,
  shape: Layout,
  hasChild?: (path: Selector[]) => boolean,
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
  const reset = createEvent<string | readonly string[] | void>();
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
  const roots = new Map<string, Port>();

  route(create, dispatch, params => ({
    path: [],
    action: { type: 'create' as const, params },
  }));
  route(reset, dispatch, params => ({
    path: [],
    action: { type: 'reset' as const, params },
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

  function make(key: string) {
    const handle = port(key);
    if (shape.schema) setKind(handle, shape.schema.get(key));
    else {
      const refs = shape.early.get(key) ?? [];
      refs.push(new WeakRef(handle));
      shape.early.set(key, refs);
    }
    return handle;
  }
  function root(key: string) {
    const existing = roots.get(key);
    if (existing) return existing;
    return inModel(() => {
      const handle = make(key);
      roots.set(key, handle);
      register(handle.event, path, key);
      route(
        handle.event,
        dispatch,
        params => ({
          path: [],
          action: { type: 'command' as const, key, params },
        }),
        { filter: () => handle.kind !== 'output' },
      );
      route(deliver, handle.source, packet => packet.message.value, {
        filter: ({ path, message }) =>
          path.length === 0 && message.type === 'output' && message.key === key,
      });
      return handle;
    });
  }

  function at($id: Store<string | null>, $publicId: Store<string | null>) {
    const inBinding = projectionFactory();
    const $row = combine($id, $state, (key, state) =>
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
      create: createHere,
      reset: resetHere,
      delete: deleteHere,
      $id: $publicId,
      $state: $row,
      created: opened.map(v => v),
      restored: resumed.map(v => v),
      deleted: closed.map(v => v),
    };
    const members = new Map<string, object>();

    function childPath(model: string) {
      return [...path, { model, $id, trySubscribe: bindingAccess($id) }];
    }

    function project(key: string) {
      const $tree = combine($id, $snapshot, (id, tree) =>
        id === null ? empty : (tree.children[id]?.[key] ?? empty),
      );
      const child = facade(
        register,
        add,
        branch(shape, key),
        hasChild,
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

    return lazy(
      { instance },
      key => {
        const existing = members.get(key);
        if (existing) return existing;
        const child = () => inBinding(() => project(key), 'child');
        const member =
          shape.schema?.get(key) === 'model'
            ? child()
            : inBinding(() => {
                const global = root(key);
                const local = make(key);
                if (global.kind !== 'output') {
                  route(
                    local.event,
                    global.event,
                    (payload, id) => ({ id, payload }),
                    {
                      selector: $id,
                      filter: (_, id) => id !== null && local.kind !== 'output',
                    },
                  );
                }
                route(global.source, local.source, v => v.payload, {
                  ...delivery,
                  filter: (v, id) => id === v.id,
                });
                return local.kind
                  ? local.event
                  : earlyMember(
                      local,
                      child,
                      () => hasChild?.(childPath(key)) ?? false,
                    );
              });
        members.set(key, member);
        return member;
      },
      shape,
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
  const api = lazy({ instances }, key => root(key).event, shape);
  return { api, dispatch, deliver, commit, beginDelete, endDelete };
}
