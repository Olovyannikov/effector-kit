import { isCommand, type Schema } from './schema';
import { createEvent, scopeBind, type Effect } from 'effector';
import { generateIds } from '../ids';
import { factorySid } from '../effector/factory-sid';
import {
  facade,
  layout,
  learn,
  type Action,
  type Destination,
  type Entry,
  type Layout,
  type Selector,
} from './facade';
import {
  closeWrites,
  dispose,
  inScope,
  listen,
  type DisposalMode,
} from '../effector/graph';
import { build, read, stop, Preparation, type Notice } from './instance';
import { expire } from './lifetime';
import { persistence, removeSaved, type Saved } from './snapshot';
import { abortError, KeyTakenError } from './errors';
import { register, type Request } from './spawn';
import type { Context, Failure, Model, Shape } from './types';
import {
  active,
  attachScope,
  emit,
  enqueue,
  flush,
  ownerClosing,
  publish,
  report,
  save,
  subtree,
  type Definition,
  type Environment,
  type Slot,
} from './environment';

export type ModelOptions = {
  name?: string;
  serialize?: 'ignore';
  createId?: (index: number) => string;
};
// Capture only synchronous calls to model() made by this description.
let collecting: Map<object, Definition> | undefined;

function list<T>(values: T | readonly T[]): readonly T[] {
  return Array.isArray(values) ? values : [values as T];
}
function isCurrent(env: Environment, slot: Slot) {
  return env.slots.get(slot.id) === slot;
}
function release(env: Environment, slot: Slot, mode: DisposalMode) {
  env.slots.delete(slot.id);
  dispose(slot.region, env.scope, mode);
}
function rollback(env: Environment, slot: Slot) {
  const started = slot.phase !== 'constructed';
  slot.phase = 'closing';
  closeWrites(slot.controller.signal, slot.region);
  if (started) stop(slot);
  else slot.controller.abort();
  for (const child of slot.owned) {
    for (const item of child.slots.values()) rollback(child, item);
  }
  release(env, slot, 'rollback');
}

function validate(schema: Schema, expected: Schema | undefined) {
  if (!expected) return;
  for (const key of new Set([...expected.keys(), ...schema.keys()])) {
    const actual = schema.get(key),
      wanted = expected.get(key);
    if (actual !== wanted)
      throw Error(
        `Inconsistent instance interface at "${key}", expected ${wanted ?? 'absent'}, received ${actual ?? 'absent'}`,
      );
  }
}
// A closure over the slot here would also retain its child environments
// through the description callback passed to build().
function childKey(fields: Shape, api: object) {
  return Object.keys(fields).find(key => fields[key] === api);
}
function construct(
  env: Environment,
  id: string,
  saved: Saved | undefined,
  temporary: boolean,
  preparing: Preparation,
) {
  const { definition, scope } = env;
  const children = new Map<object, Definition>();
  const nested = new Set<object>();
  const instance = build(
    ctx => {
      const previous = collecting;
      collecting = children;
      try {
        const fields = definition.describe(ctx);
        for (const api of children.keys()) nested.add(api);
        return fields;
      } finally {
        collecting = previous;
      }
    },
    id,
    scope,
    definition.notify,
    nested,
    env.persistent && !temporary,
    preparing,
    env.owner,
    saved,
  );
  const slot: Slot = {
    ...instance,
    children: new Map(),
    owned: [],
    phase: 'constructed',
    pending: new Map(),
    preparing,
    temporary,
  };
  env.slots.set(id, slot);
  try {
    const names = new Set<string>();
    for (const [api, child] of children) {
      const key = childKey(slot.fields, api);
      const name = key ?? child.name;
      if (name && names.has(name))
        throw Error('Duplicate child model name: ' + name);
      if (name) names.add(name);
      const book =
        name &&
        !child.ignore &&
        saved?.children &&
        Object.hasOwn(saved.children, name)
          ? saved.children[name]
          : undefined;
      const local = attachScope(child, scope, { env, slot, key, name }, book);
      slot.owned.push(local);
      if (key) slot.children.set(key, local);
    }
    return slot;
  } catch (error) {
    preparing.close();
    rollback(env, slot);
    throw error;
  }
}

type Prepared = { slot: Slot; payload: unknown; saved: Saved | undefined };
function prepareBatch(
  env: Environment,
  entries: readonly Entry[],
  request?: Request,
  accepted: Map<Layout, Schema> = new Map(),
): Prepared[] | Failure {
  const batch: Prepared[] = [];
  // A nested description can fail before its slot exists. Its first abort
  // must already see every writer in the surrounding batch as closed.
  const preparing = env.owner?.slot.preparing ?? new Preparation();
  let id = '';
  const stagedLayouts = new Map<Layout, Schema>();
  try {
    for (const entry of entries) {
      id = entry.id;
      if (typeof id !== 'string') throw new TypeError('Expected a string id');
      if (env.slots.has(id)) continue;
      const restoring = env.cold.has(id);
      const saved = env.cold.get(id);
      if (restoring && !saved) throw Error('Missing snapshot for ' + id);
      const slot = construct(env, id, saved, !!request, preparing);
      batch.push({ slot, payload: entry.payload, saved });
      preparing.throwIfFailed();
      for (const shape of env.layouts) {
        validate(
          slot.schema,
          shape.schema ?? accepted.get(shape) ?? stagedLayouts.get(shape),
        );
        stagedLayouts.set(shape, slot.schema);
      }
      if (request && slot.schema.get(request.field) !== 'effect')
        throw new TypeError('Expected a local effect: ' + request.field);
    }
    for (const { slot, payload, saved } of batch) {
      if (!isCurrent(env, slot)) continue;
      id = slot.id;
      if (saved) {
        for (const child of slot.owned) {
          activate(child, child.order);
          preparing.throwIfFailed();
        }
      }
      slot.phase = 'started';
      if (saved) slot.restored();
      else slot.created(payload);
      preparing.throwIfFailed();
      for (const [shape, schema] of slot.pending) {
        validate(
          schema,
          shape.schema ?? accepted.get(shape) ?? stagedLayouts.get(shape),
        );
        stagedLayouts.set(shape, schema);
      }
    }
    for (const [shape, schema] of stagedLayouts) accepted.set(shape, schema);
    return batch;
  } catch (error) {
    const failure = preparing.fail(env.owner, id, error);
    preparing.close();
    for (const { slot } of batch) if (isCurrent(env, slot)) rollback(env, slot);
    return failure;
  } finally {
    for (const { slot } of batch) delete slot.preparing;
  }
}
function commit(env: Environment, batch: Prepared[]) {
  // A later sibling's restored handler can delete or replace a prepared
  // instance before the batch publishes. Never read a disposed region.
  if (env.owner) batch = batch.filter(({ slot }) => isCurrent(env, slot));
  if (!batch.length) return;
  // Local descriptions may already use their child interface. Public handles
  // must wait for the whole root batch to succeed before changing direction.
  function expose(shape: Layout, schema: Schema) {
    if (
      env.owner &&
      env.owner.slot.phase !== 'active' &&
      shape !== env.definition.shape
    ) {
      env.owner.slot.pending.set(shape, schema);
    } else learn(shape, schema);
  }
  for (const shape of env.layouts) expose(shape, batch[0]!.slot.schema);
  for (const { slot } of batch) {
    slot.pending.forEach((schema, shape) => expose(shape, schema));
    slot.pending.clear();
  }
  const state = { ...env.snapshot.state };
  const children = { ...env.snapshot.children };
  for (const { slot, saved } of batch) {
    slot.phase = 'active';
    if (saved) env.cold.delete(slot.id);
    else env.order.push(slot.id);
    Object.defineProperty(state, slot.id, {
      value: read(slot, env.scope),
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(children, slot.id, {
      value: subtree(slot),
      enumerable: true,
      configurable: true,
    });
  }
  publish(
    env,
    { state, children, ids: env.order.filter(id => env.slots.has(id)) },
    batch.some(v => !v.slot.temporary),
  );
  for (const { slot, payload, saved } of batch) {
    // Publishing the view or a previous event can run an inline child command.
    if (ownerClosing(env)) return;
    if (!isCurrent(env, slot)) continue;
    const id = slot.id;
    if (saved)
      emit(env, { type: 'restored', value: { id, state: state[id]! } });
    else
      emit(env, { type: 'created', value: { id, payload, state: state[id]! } });
    if (isCurrent(env, slot)) flush(env, slot);
  }
}
function open(
  env: Environment,
  entries: readonly Entry[],
  request?: Request,
  lastId?: number,
) {
  const batch = prepareBatch(env, entries, request);
  if (Array.isArray(batch)) {
    if (lastId !== undefined) env.lastId = lastId;
    commit(env, batch);
    return undefined;
  }
  if (!env.owner?.slot.preparing)
    emit(env, {
      type: env.cold.has(batch.id) ? 'restoreFailed' : 'createFailed',
      value: batch,
    });
  return batch;
}

function activate(env: Environment, ids: readonly string[]) {
  const ready: Prepared[] = [];
  const accepted = new Map<Layout, Schema>();
  const errors: Failure[] = [];
  for (const id of new Set(ids)) {
    // An earlier restored handler can discard a saved sibling before it starts.
    if (!env.cold.has(id)) continue;
    const batch = prepareBatch(env, [{ id }], undefined, accepted);
    if (Array.isArray(batch)) ready.push(...batch);
    else {
      // The parent owns rollback and failure reporting for the whole tree.
      if (env.owner?.slot.preparing) return;
      errors.push(batch);
    }
  }
  commit(env, ready);
  for (const value of errors) emit(env, { type: 'restoreFailed', value });
}

function beginCascade(env: Environment, batch: Slot[]) {
  // A local binding can depend on its parent or a sibling. Capture every
  // selection before any abort or deleted handler can change those stores.
  const closing: Slot[] = [];
  function collect(owner: Environment, slot: Slot) {
    expire(owner.snapshot, slot.id);
    closing.push(slot);
    for (const child of slot.owned) {
      if (!child.slots.size) continue;
      child.definition.view.beginDelete();
      for (const item of child.slots.values()) collect(child, item);
    }
  }
  for (const slot of batch) collect(env, slot);
  for (const slot of closing) {
    slot.phase = 'closing';
    closeWrites(slot.controller.signal, slot.region);
    slot.buffer = [];
  }
  for (const slot of closing) slot.controller.abort();
}

function close(env: Environment, ids: readonly string[], subtree = false) {
  const batch: Slot[] = [];
  const remove = new Set(ids);
  let dirty = false;
  for (const id of remove) {
    const slot = env.slots.get(id);
    if (slot) batch.push(slot);
    if (env.cold.delete(id) || (slot && !slot.temporary)) dirty = true;
  }
  env.order = env.order.filter(id => !remove.has(id));
  if (!batch.length) {
    if (dirty) save(env);
    return;
  }
  // A recursive close uses the selection captured by beginCascade and
  // releases it here while the child view still belongs to a live region.
  const views = [env.definition.view];
  if (!subtree) {
    for (
      let owner = env.owner;
      owner?.key && owner.slot.phase === 'active';
      owner = owner.env.owner
    )
      views.push(owner.env.definition.view);
    for (const view of views) view.beginDelete();
    beginCascade(env, batch);
  }
  for (const slot of batch) {
    stop(slot);
    for (const child of slot.owned) close(child, child.order, true);
  }
  const state = { ...env.snapshot.state };
  const children = { ...env.snapshot.children };
  const last = batch.map(slot => {
    const row = read(slot, env.scope);
    delete state[slot.id];
    delete children[slot.id];
    release(env, slot, 'delete');
    return { slot, row };
  });
  publish(
    env,
    { state, children, ids: env.order.filter(id => env.slots.has(id)) },
    dirty,
  );
  for (const { slot, row } of last) {
    flush(env, slot);
    emit(env, { type: 'deleted', value: { id: slot.id, state: row } });
  }
  for (const view of views) view.endDelete();
}

function resolvePath(
  env: Environment,
  path: Failure['path'],
  action?: Action,
): Environment | undefined {
  for (const [index, { model, id }] of path.entries()) {
    const saved = env.cold.get(id);
    if (saved && action?.type === 'delete') {
      const updated = removeSaved(
        saved,
        model,
        path.slice(index + 1),
        list(action.params),
      );
      if ('error' in updated) {
        emit(env, { type: 'restoreFailed', value: { id, ...updated } });
        return;
      }
      if (updated.row !== saved) {
        env.cold.set(id, updated.row);
        save(env);
      }
      return;
    }
    if (env.cold.has(id)) activate(env, [id]);
    if (ownerClosing(env)) return;
    const child = env.slots.get(id)?.children.get(model);
    if (!child) return;
    env = child;
  }
  return env;
}
function apply(env: Environment, action: Action) {
  switch (action.type) {
    case 'activate':
      return activate(env, env.order);
    case 'create':
      return open(env, list(action.params));
    case 'delete':
      return close(env, list(action.params));
    case 'reset': {
      const ids = [
        ...new Set(
          action.params === undefined ? env.order : list(action.params),
        ),
      ];
      if (env.cold.size) activate(env, ids);
      for (const id of ids) {
        if (ownerClosing(env)) return;
        const slot = env.slots.get(id);
        if (slot && slot.phase !== 'closing') slot.reset();
      }
      return;
    }
    case 'command': {
      const items = list<Destination>(action.params);
      if (env.cold.size)
        activate(
          env,
          items.flatMap(item => list(item.id)),
        );
      for (const item of items) {
        for (const id of new Set(list(item.id))) {
          if (ownerClosing(env)) return;
          const slot = env.slots.get(id);
          const kind = slot?.schema.get(action.key);
          if (!slot || slot.phase === 'closing' || !isCommand(kind)) continue;
          const invoke = slot.fields[action.key] as (value: unknown) => unknown;
          invoke(item.payload);
        }
      }
    }
  }
}

function schedule<T>(
  definition: Definition,
  selectors: Selector[],
  run: (
    local: Environment,
    resolve: (value: T) => void,
    reject: (error: unknown) => void,
  ) => void,
): Promise<T> {
  return inScope<T>((scope, resolve, reject) => {
    const env = active(definition, scope);
    if (!env) return reject(abortError());
    const path = selectors.map(({ model, $id, trySubscribe }) => {
      if (!trySubscribe(scope)) throw abortError();
      // Capture the selection before a queued creation or deletion changes it.
      // eslint-disable-next-line effector/no-getState
      const id = env.scope ? env.scope.getState($id) : $id.getState();
      if (id === null) throw abortError();
      return { model, id };
    });
    enqueue(env.jobs, () => {
      try {
        if (selectors.some(({ trySubscribe }) => !trySubscribe(scope)))
          return reject(abortError());
        const local = resolvePath(env, path);
        if (!local || ownerClosing(local)) return reject(abortError());
        run(local, resolve, reject);
      } catch (error) {
        reject(error);
      }
    });
  });
}

function add(
  definition: Definition,
  selectors: Selector[],
  inputs: readonly { payload?: unknown }[],
) {
  return schedule<string[]>(definition, selectors, (local, resolve, reject) => {
    const { name, createId } = local.definition;
    const { ids, lastId } = generateIds(
      inputs.length,
      local.lastId,
      createId ?? (index => `${name ?? 'model'}-${index}`),
      id => local.slots.has(id) || local.cold.has(id),
      true,
    );
    const entries = ids.map((id, index) => ({
      id,
      payload: inputs[index]!.payload,
    }));
    const failure = open(local, entries, undefined, lastId);
    if (failure) reject(failure.error);
    else resolve(ids);
  });
}

function start(
  definition: Definition,
  request: Request,
  selectors: Selector[],
) {
  return schedule<unknown>(definition, selectors, (local, resolve, reject) => {
    let id = request.key;
    if (id === undefined) {
      do {
        id = 'spawn-' + ++local.nextId;
      } while (local.slots.has(id) || local.cold.has(id));
    }
    if (local.slots.has(id) || local.cold.has(id))
      return reject(new KeyTakenError(id));
    const failed = open(local, [{ id, payload: request.payload }], request);
    if (failed) return reject(failed.error);
    const slot = local.slots.get(id)!;
    slot.cancel = reject;
    const finish = scopeBind(
      (done: (value: unknown) => void, value: unknown) => {
        enqueue(local.jobs, () => {
          if (local.slots.get(slot.id) !== slot) return;
          delete slot.cancel;
          close(local, [slot.id]);
          done(value);
        });
      },
      { safe: true },
    );
    // Let commands issued by created (including deletion of a parent)
    // run first. A replacement with the same id belongs to another call.
    enqueue(local.jobs, () => {
      if (local.slots.get(slot.id) !== slot) return;
      try {
        const localFx = slot.fields[request.field] as Effect<
          unknown,
          unknown,
          unknown
        >;
        localFx(request.params).then(
          result => finish(resolve, result),
          error => finish(reject, error),
        );
      } catch (error) {
        finish(reject, error);
      }
    });
  });
}

// Validate the inferred shape afterwards. Contextually typing the fields as
// Event<any> or Nested widens the defaults of inline createEvent() and model().
export function model<A extends object, C = void>(
  describe: (ctx: Context<C>) => A &
    ([A] extends [Shape] ? unknown : never) & {
      outputs?: never;
      instance?: never;
      instances?: never;
      then?: never;
      toJSON?: never;
      '@@unitShape'?: never;
    },
  options?: ModelOptions,
): Model<C, A> {
  const name = options?.name ?? factorySid() ?? undefined;
  const ignore = options?.serialize === 'ignore';
  const shape = layout();
  const storage =
    !collecting && name && !ignore ? persistence(name) : undefined;
  const view = facade(
    (ref, selectors, key) =>
      register(
        ref,
        request => start(definition, request, selectors),
        key,
        definition.nested,
      ),
    (selectors, inputs) => add(definition, selectors, inputs),
    shape,
  );
  const notify = createEvent<Notice>();
  const definition: Definition = {
    nested: !!collecting,
    describe: describe as (ctx: Context<unknown>) => Shape,
    view,
    notify,
    shape,
    name,
    createId: options?.createId,
    ignore,
    storage,
    forks: new WeakMap(),
  };
  collecting?.set(view.api, definition);
  listen(notify, (notice, scope) => {
    const env = active(definition, scope);
    if (!env) return;
    enqueue(env.notices, () => report(env, notice));
  });
  listen(view.dispatch, ({ path, action }, scope) => {
    let env: Environment | undefined;
    try {
      env = active(definition, scope);
    } catch (error) {
      view.deliver({
        path: [],
        message: { type: 'restoreFailed', value: { id: '', path: [], error } },
      });
      return;
    }
    if (!env) return;
    const execute = () => {
      if (ownerClosing(env)) return;
      const local = resolvePath(env, path, action);
      if (local) apply(local, action);
    };
    // Child commands run inline during initialization. A whole batch enters
    // closing before its first abort, even if this owner's signal is still live.
    if (env.owner && env.owner.slot.phase !== 'active') execute();
    else enqueue(env.jobs, execute);
  });
  return view.api as Model<C, A>;
}
