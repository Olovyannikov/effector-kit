import {
  combine,
  createEvent,
  createStore,
  type Event,
  type EventCallable,
  sample,
  type Store,
  type StoreWritable,
} from 'effector';

export type Instances<State> = Record<string, State>;

/** Редьюсер события экземпляра: чистая функция, новое состояние или то же — если ничего не поменялось. */
export type Reducer<State, Payload = void> = (
  state: State,
  payload: Payload,
) => State;

/** Редьюсеры событий по типам их payload. */
export type Reducers<State, Payloads extends Record<string, unknown>> = {
  [K in keyof Payloads]: (state: State, payload: Payloads[K]) => State;
};

export type Ids = string | readonly string[];

/** Payload события экземпляра: один id или несколько, payload — если редьюсер его принимает. */
export type InstanceEventParams<Payload> = unknown extends Payload
  ? { id: Ids; payload?: Payload }
  : [Payload] extends [void | undefined]
    ? { id: Ids; payload?: undefined }
    : { id: Ids; payload: Payload };

export interface CreateParams<State> {
  id: string;
  data?: Partial<State>;
}

export interface UpdateParams<State> {
  id: Ids;
  data: Partial<State> | ((state: State) => State);
}

export interface RenameParams {
  from: string;
  to: string;
}

export interface AliasParams {
  alias: string;
  /** Id экземпляра или другой алиас: хранится всегда настоящий id. */
  id: string;
}

/** Настоящий id по алиасу; id без алиаса возвращается как есть. */
export function resolveAlias(
  aliases: Record<string, string>,
  id: string,
): string {
  return Object.hasOwn(aliases, id) ? aliases[id]! : id;
}

/** Запись адресована экземплярам, которых нет: они не создаются, а сообщаются сюда. */
export interface Missed {
  action: string;
  ids: string[];
}

export interface ModelConfig<
  State extends object,
  Payloads extends Record<string, unknown>,
> {
  /** Уникальное имя модели: из него строится sid стора экземпляров (serialize/hydrate). */
  name: string;
  defaults: State;
  events?: Reducers<State, Payloads>;
}

export interface Model<
  State extends object,
  Payloads extends Record<string, unknown>,
> {
  readonly name: string;
  readonly defaults: State;
  readonly $instances: StoreWritable<Instances<State>>;
  readonly $ids: Store<string[]>;
  /**
   * Алиас → настоящий id экземпляра. Везде, где модель принимает id, можно передать алиас:
   * в `update`, `upsert`, `delete`, `rename`, события экземпляров и хуки.
   */
  readonly $aliases: Store<Record<string, string>>;
  /** Добавляет алиасы; алиас на несуществующий экземпляр или с id существующего не создаётся. */
  readonly alias: EventCallable<AliasParams | AliasParams[]>;
  /** Убирает алиасы; экземпляры не трогает. */
  readonly unalias: EventCallable<Ids>;
  /** Создаёт экземпляры; существующий id заменяется целиком, поля без значения — из defaults. Алиас с таким id вытесняется. */
  readonly create: EventCallable<CreateParams<State> | CreateParams<State>[]>;
  /** Дополняет существующий экземпляр или создаёт новый с defaults. */
  readonly upsert: EventCallable<CreateParams<State> | CreateParams<State>[]>;
  /** Дополняет поля или применяет функцию к существующим экземплярам. */
  readonly update: EventCallable<UpdateParams<State>>;
  readonly delete: EventCallable<Ids>;
  /**
   * Факт удаления: настоящие id удалённых экземпляров и следом — их алиасы,
   * то есть все id, которые перестали вести к экземпляру.
   */
  readonly deleted: Event<string[]>;
  /** Переносит экземпляр на новый id одним шагом; экземпляр с id `to` заменяется. Алиасы переезжают следом. */
  readonly rename: EventCallable<RenameParams>;
  /** Факт переноса: `from` — настоящий id, под которым экземпляр жил до переноса. */
  readonly renamed: Event<RenameParams>;
  readonly clear: EventCallable<void>;
  readonly events: {
    readonly [K in keyof Payloads]: EventCallable<
      InstanceEventParams<Payloads[K]>
    >;
  };
  readonly missed: Event<Missed>;
}

const toList = (ids: Ids): readonly string[] =>
  typeof ids === 'string' ? [ids] : ids;
const toArray = <T>(value: T | T[]): T[] =>
  Array.isArray(value) ? value : [value];

/** Экземпляры и алиасы, прочитанные в один момент. */
interface Snapshot<State> {
  instances: Instances<State>;
  aliases: Record<string, string>;
}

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

interface Applied<State> {
  instances: Instances<State>;
  missing: string[];
}

// Применяет функцию к существующим экземплярам. Ссылка на словарь меняется, только если поменялся экземпляр.
function applyTo<State>(
  { instances, aliases }: Snapshot<State>,
  ids: Ids,
  fn: (state: State) => State,
): Applied<State> {
  let next = instances;
  const missing: string[] = [];

  // Id и его алиас в одном списке — это одна запись, а не две.
  for (const id of new Set(
    toList(ids).map(item => resolveAlias(aliases, item)),
  )) {
    const current = instances[id];

    if (current === undefined) {
      missing.push(id);
      continue;
    }

    const updated = fn(current);

    if (updated !== current) {
      if (next === instances) {
        next = { ...instances };
      }

      next[id] = updated;
    }
  }

  return { instances: next, missing };
}

export function model<
  State extends object,
  Payloads extends Record<string, unknown> = Record<never, unknown>,
>(config: ModelConfig<State, Payloads>): Model<State, Payloads> {
  const { name, defaults } = config;
  const reducers: Partial<Reducers<State, Payloads>> = config.events ?? {};

  const $instances = createStore<Instances<State>>(
    {},
    { sid: `effector-models:${name}`, name: `${name}/$instances` },
  );
  const $ids = $instances.map(instances => Object.keys(instances));
  const $aliases = createStore<Record<string, string>>(
    {},
    { sid: `effector-models:${name}:aliases`, name: `${name}/$aliases` },
  );
  // Записи читают экземпляры и алиасы вместе: id в payload может быть алиасом.
  const $snapshot = combine({ instances: $instances, aliases: $aliases });

  const missed = createEvent<Missed>({ name: `${name}/missed` });

  // Записи через одну воронку: новый словарь и ненайденные id считаются одним проходом.
  const applied = createEvent<Applied<State> & { action: string }>();
  sample({
    clock: applied,
    source: $instances,
    filter: (instances, result) => result.instances !== instances,
    fn: (_, { instances }) => instances,
    target: $instances,
  });
  sample({
    clock: applied,
    filter: ({ missing }) => missing.length > 0,
    fn: ({ action, missing }): Missed => ({ action, ids: missing }),
    target: missed,
  });

  const create = createEvent<CreateParams<State> | CreateParams<State>[]>({
    name: `${name}/create`,
  });
  sample({
    clock: create,
    source: $instances,
    fn: (instances, params) => {
      const next = { ...instances };

      for (const { id, data } of toArray(params)) {
        next[id] = { ...defaults, ...data };
      }

      return next;
    },
    target: $instances,
  });
  // Экземпляр, созданный с id алиаса, вытесняет алиас: настоящий id всегда важнее.
  sample({
    clock: create,
    source: $aliases,
    fn: (aliases, params) => {
      const created = toArray(params).map(({ id }) => id);

      return withoutAliases(aliases, alias => created.includes(alias));
    },
    target: $aliases,
  });

  const upsert = createEvent<CreateParams<State> | CreateParams<State>[]>({
    name: `${name}/upsert`,
  });
  sample({
    clock: upsert,
    source: $snapshot,
    fn: ({ instances, aliases }, params) => {
      const next = { ...instances };

      for (const { id: given, data } of toArray(params)) {
        const id = resolveAlias(aliases, given);

        next[id] = { ...(next[id] ?? defaults), ...data };
      }

      return next;
    },
    target: $instances,
  });

  const update = createEvent<UpdateParams<State>>({ name: `${name}/update` });
  sample({
    clock: update,
    source: $snapshot,
    fn: (snapshot, { id, data }) => ({
      action: 'update',
      ...applyTo(snapshot, id, state =>
        typeof data === 'function' ? data(state) : { ...state, ...data },
      ),
    }),
    target: applied,
  });

  const remove = createEvent<Ids>({ name: `${name}/delete` });
  const deleted = createEvent<string[]>({ name: `${name}/deleted` });
  // Сначала факт: какие экземпляры действительно удаляются и какие алиасы уходят с ними.
  // На него подписаны и сама модель, и связи.
  const deletedOf = ({ instances, aliases }: Snapshot<State>, ids: Ids) => {
    const real = [
      ...new Set(toList(ids).map(id => resolveAlias(aliases, id))),
    ].filter(id => Object.hasOwn(instances, id));

    return [
      ...real,
      ...Object.keys(aliases).filter(alias => real.includes(aliases[alias]!)),
    ];
  };
  sample({
    clock: remove,
    source: $snapshot,
    filter: (snapshot, ids) => deletedOf(snapshot, ids).length > 0,
    fn: deletedOf,
    target: deleted,
  });
  sample({
    clock: deleted,
    source: $instances,
    fn: (instances, ids) => {
      const next = { ...instances };

      for (const id of ids) {
        delete next[id];
      }

      return next;
    },
    target: $instances,
  });
  sample({
    clock: deleted,
    source: $aliases,
    fn: (aliases, ids) => withoutAliases(aliases, alias => ids.includes(alias)),
    target: $aliases,
  });

  const rename = createEvent<RenameParams>({ name: `${name}/rename` });
  const renamed = createEvent<RenameParams>({ name: `${name}/renamed` });
  sample({
    clock: rename,
    source: $snapshot,
    // Перенос на собственный id (в том числе через алиас) ничего не меняет.
    filter: ({ instances, aliases }, { from, to }) =>
      Object.hasOwn(instances, resolveAlias(aliases, from)) &&
      resolveAlias(aliases, from) !== to,
    fn: ({ aliases }, { from, to }) => ({
      from: resolveAlias(aliases, from),
      to,
    }),
    target: renamed,
  });
  sample({
    clock: rename,
    source: $snapshot,
    filter: ({ instances, aliases }, { from }) =>
      !Object.hasOwn(instances, resolveAlias(aliases, from)),
    fn: ({ aliases }, { from }): Missed => ({
      action: 'rename',
      ids: [resolveAlias(aliases, from)],
    }),
    target: missed,
  });
  sample({
    clock: renamed,
    source: $instances,
    fn: (instances, { from, to }) => {
      const next = { ...instances, [to]: instances[from]! };
      delete next[from];

      return next;
    },
    target: $instances,
  });
  // Алиасы переезжают за экземпляром; алиас с id `to` вытесняется настоящим id.
  sample({
    clock: renamed,
    source: $aliases,
    fn: (aliases, { from, to }) => {
      let next = withoutAliases(aliases, alias => alias === to);

      for (const [alias, id] of Object.entries(next)) {
        if (id === from) {
          if (next === aliases) {
            next = { ...aliases };
          }

          next[alias] = to;
        }
      }

      return next;
    },
    target: $aliases,
  });

  const clear = createEvent<void>({ name: `${name}/clear` });
  sample({
    clock: clear,
    fn: (): Instances<State> => ({}),
    target: $instances,
  });
  sample({
    clock: clear,
    source: $aliases,
    filter: aliases => Object.keys(aliases).length > 0,
    fn: (): Record<string, string> => ({}),
    target: $aliases,
  });

  const alias = createEvent<AliasParams | AliasParams[]>({
    name: `${name}/alias`,
  });
  sample({
    clock: alias,
    source: $snapshot,
    fn: ({ instances, aliases }, params) => {
      let next = aliases;

      for (const { alias: given, id } of toArray(params)) {
        const target = resolveAlias(next, id);

        // Настоящий id нельзя перекрыть алиасом.
        if (
          !Object.hasOwn(instances, target) ||
          Object.hasOwn(instances, given) ||
          next[given] === target
        ) {
          continue;
        }

        if (next === aliases) {
          next = { ...aliases };
        }

        next[given] = target;
      }

      return next;
    },
    target: $aliases,
  });

  const unalias = createEvent<Ids>({ name: `${name}/unalias` });
  sample({
    clock: unalias,
    source: $aliases,
    fn: (aliases, ids) => {
      const removed = toList(ids);

      return withoutAliases(aliases, item => removed.includes(item));
    },
    target: $aliases,
  });

  const events = {} as Record<
    string,
    EventCallable<{ id: Ids; payload?: unknown }>
  >;

  for (const [action, reducer] of Object.entries(reducers)) {
    const event = createEvent<{ id: Ids; payload?: unknown }>({
      name: `${name}/${action}`,
    });
    sample({
      clock: event,
      source: $snapshot,
      fn: (snapshot, { id, payload }) => ({
        action,
        ...applyTo(snapshot, id, state =>
          (reducer as (state: State, payload: unknown) => State)(
            state,
            payload,
          ),
        ),
      }),
      target: applied,
    });
    events[action] = event;
  }

  return {
    name,
    defaults,
    $instances,
    $ids,
    $aliases,
    alias,
    unalias,
    create,
    upsert,
    update,
    delete: remove,
    deleted,
    rename,
    renamed,
    clear,
    events: events as Model<State, Payloads>['events'],
    missed,
  };
}
