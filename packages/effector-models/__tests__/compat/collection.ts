import {
  createEvent,
  createStore,
  createEffect,
  type EventCallable,
  type Event,
} from 'effector';
import { atOf } from '../../lib/model/at';
import {
  attachWriter,
  takeFacts,
  renameIn,
  removeFrom,
  type Fact,
  internal,
  applyTo,
  toArray,
  toList,
  commit,
  resolveAlias,
  setOwn,
  type Collection,
  type CollectionConfig,
  type CollectionState,
  type Reducers,
  type Ids,
  type AliasParams,
  type Applied,
  type CreateParams,
  type UpdateParams,
} from '../../lib/model/model';
// Убирает алиасы по условию; ссылка сохраняется, если убирать нечего.
const withoutAliases = (
  aliases: Record<string, string>,
  isRemoved: (alias: string, id: string) => boolean,
): Record<string, string> => {
  let next = aliases;

  for (const [alias, id] of Object.entries(aliases)) {
    if (isRemoved(alias, id)) {
      if (next === aliases) {
        next = { ...aliases };
      }

      delete next[alias];
    }
  }

  return next;
};

// Only the historical collection can address an instance by multiple names.
function reconcileAliases<S>(state: CollectionState<S>, facts: Fact[]) {
  let aliases = state.aliases;
  for (const fact of facts) {
    if (fact.type === 'deleted') {
      const gone = new Set(fact.payload);
      fact.payload = [...fact.payload];
      aliases = withoutAliases(aliases, (alias, id) => {
        if (!gone.has(id)) return false;
        fact.payload.push(alias);
        return true;
      });
    }
    if (fact.type === 'renamed') {
      const { from, to } = fact.payload;
      for (const [alias, id] of Object.entries(aliases))
        if (id === from) {
          if (aliases === state.aliases) aliases = { ...aliases };
          setOwn(aliases, alias, to);
        }
    }
  }
  aliases = withoutAliases(aliases, alias =>
    Object.hasOwn(state.instances, alias),
  );
  return aliases === state.aliases ? state : { ...state, aliases };
}
/**
 * Коллекция: много простых записей одной формы, хранимых как данные, — с
 * редьюсерами, связями и линзами, без юнитов на каждую запись. Дополнение к модели
 * для нормализованных данных.
 */
export function collection<
  State extends object,
  Payloads extends Record<string, unknown> = Record<never, unknown>,
>(config: CollectionConfig<State, Payloads>): Collection<State, Payloads> {
  const { name, defaults } = config;
  const $state = createStore<CollectionState<State>>(
    { ids: [], instances: {}, aliases: {} },
    { sid: `effector-models:${name}`, name: `${name}/$state` },
  );
  const { rows, on, stamp, reduceAdd, facts } = attachWriter<State>(config, {
    $state,
    $seed: $state,
    connect: (clock, reduce) => {
      $state.on(clock, reduce);
    },
    replaceExisting: true,
    reconcile: reconcileAliases,
    onOccupied: (state, from, to) => {
      const cleared = removeFrom(state, [to]);
      const next = renameIn(cleared, from, to);
      return commit(next, {}, [...takeFacts(cleared), ...takeFacts(next)]);
    },
  });
  const { $instances, $aliases } = rows;
  const reducers: Partial<Reducers<State, Payloads>> = config.events ?? {};
  const restore = createEvent<CollectionState<State>>({
    name: name + '/restore',
  });
  $state.on(restore, (_, state) => state);
  const created = facts.filterMap(
    list => list.find(f => f.type === 'created')?.payload,
  );
  const missed = facts.filterMap(
    list => list.find(f => f.type === 'missed')?.payload,
  );
  const applied = facts.filterMap(
    list => list.find(f => f.type === 'applied')?.payload,
  ) as Event<Applied<State>>;
  const implicit = config.autoCreate ? defaults : undefined;

  const create = createEvent<CreateParams<State> | CreateParams<State>[]>({
    name: `${name}/create`,
  });
  rows[internal].link(create, { to: 'create', fn: toArray }, true);
  const add = createEvent<Partial<State> | Partial<State>[] | void>({
    name: `${name}/add`,
  });
  const toItems = (params: Partial<State> | Partial<State>[] | void) =>
    params === undefined ? [undefined] : toArray(params);
  on(add, (state, params) => reduceAdd(state, toItems(params))[0]);

  const addFx = createEffect<
    Partial<State> | Partial<State>[] | void,
    string[]
  >({
    name: name + '/addFx',
    handler: params => rows[internal].allocate(toItems(params)),
  });
  const upsert = createEvent<CreateParams<State> | CreateParams<State>[]>({
    name: `${name}/upsert`,
  });
  rows[internal].link(upsert, { to: 'upsert', fn: toArray }, true);
  const set = createEvent<CreateParams<State>[]>({ name: `${name}/set` });
  rows[internal].link(set, { to: 'set', fn: items => items }, true);
  const update = createEvent<UpdateParams<State>>({ name: `${name}/update` });
  on(update, (state, { id, data }) =>
    applyTo(state, 'update', id, stamp, implicit, instance =>
      typeof data === 'function' ? data(instance) : { ...instance, ...data },
    ),
  );

  const alias = createEvent<AliasParams | AliasParams[]>({
    name: `${name}/alias`,
  });
  on(alias, (state, params) => {
    let aliases = state.aliases;

    for (const { alias: given, id } of toArray(params)) {
      const target = resolveAlias(aliases, id);

      // Настоящий id нельзя перекрыть алиасом.
      if (
        !Object.hasOwn(state.instances, target) ||
        Object.hasOwn(state.instances, given) ||
        (Object.hasOwn(aliases, given) && aliases[given] === target)
      ) {
        continue;
      }

      if (aliases === state.aliases) {
        aliases = { ...state.aliases };
      }

      setOwn(aliases, given, target);
    }

    return commit(state, { aliases });
  });

  const unalias = createEvent<Ids>({ name: `${name}/unalias` });
  on(unalias, (state, ids) => {
    const removed = toList(ids).filter(item =>
      Object.hasOwn(state.aliases, item),
    );

    if (removed.length === 0) {
      return state;
    }

    // Снятый алиас больше не ведёт к экземпляру: связи узнают об этом из `deleted`,
    // как об удалённом id.
    return commit(
      state,
      {
        aliases: withoutAliases(state.aliases, item => removed.includes(item)),
      },
      [{ type: 'deleted', payload: removed }],
    );
  });

  const events = {} as Record<
    string,
    EventCallable<{ id: Ids; payload?: unknown }>
  >;

  for (const [action, reducer] of Object.entries(reducers)) {
    const event = createEvent<{ id: Ids; payload?: unknown }>({
      name: `${name}/${action}`,
    });
    on(event, (state, { id, payload }) =>
      applyTo(state, action, id, stamp, implicit, instance =>
        (reducer as (state: State, payload: unknown) => State | null)(
          instance,
          payload,
        ),
      ),
    );
    events[action] = event;
  }

  return {
    ...rows,
    alias,
    unalias,
    create,
    add,
    addFx,
    upsert,
    set,
    created,
    update,
    missed,
    applied,
    restore,
    events: events as Collection<State, Payloads>['events'],
    at: id => atOf({ $instances, $aliases, events: events as never }, id),
    [internal]: { ...rows[internal], reducers },
  };
}
