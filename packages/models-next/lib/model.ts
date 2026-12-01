import {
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
  /** Создаёт экземпляры; существующий id заменяется целиком, поля без значения — из defaults. */
  readonly create: EventCallable<CreateParams<State> | CreateParams<State>[]>;
  /** Дополняет существующий экземпляр или создаёт новый с defaults. */
  readonly upsert: EventCallable<CreateParams<State> | CreateParams<State>[]>;
  /** Дополняет поля или применяет функцию к существующим экземплярам. */
  readonly update: EventCallable<UpdateParams<State>>;
  readonly delete: EventCallable<Ids>;
  /** Переносит экземпляр на новый id одним шагом; экземпляр с id `to` заменяется. */
  readonly rename: EventCallable<RenameParams>;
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

interface Applied<State> {
  instances: Instances<State>;
  missing: string[];
}

// Применяет функцию к существующим экземплярам. Ссылка на словарь меняется, только если поменялся экземпляр.
function applyTo<State>(
  instances: Instances<State>,
  ids: Ids,
  fn: (state: State) => State,
): Applied<State> {
  let next = instances;
  const missing: string[] = [];

  for (const id of toList(ids)) {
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

  const upsert = createEvent<CreateParams<State> | CreateParams<State>[]>({
    name: `${name}/upsert`,
  });
  sample({
    clock: upsert,
    source: $instances,
    fn: (instances, params) => {
      const next = { ...instances };

      for (const { id, data } of toArray(params)) {
        next[id] = { ...(next[id] ?? defaults), ...data };
      }

      return next;
    },
    target: $instances,
  });

  const update = createEvent<UpdateParams<State>>({ name: `${name}/update` });
  sample({
    clock: update,
    source: $instances,
    fn: (instances, { id, data }) => ({
      action: 'update',
      ...applyTo(instances, id, state =>
        typeof data === 'function' ? data(state) : { ...state, ...data },
      ),
    }),
    target: applied,
  });

  const remove = createEvent<Ids>({ name: `${name}/delete` });
  sample({
    clock: remove,
    source: $instances,
    filter: (instances, ids) => toList(ids).some(id => id in instances),
    fn: (instances, ids) => {
      const next = { ...instances };

      for (const id of toList(ids)) {
        delete next[id];
      }

      return next;
    },
    target: $instances,
  });

  const rename = createEvent<RenameParams>({ name: `${name}/rename` });
  sample({
    clock: rename,
    source: $instances,
    fn: (instances, { from, to }) => {
      const current = instances[from];

      if (current === undefined) {
        return { action: 'rename', instances, missing: [from] };
      }

      const next = { ...instances, [to]: current };
      delete next[from];

      return { action: 'rename', instances: next, missing: [] };
    },
    target: applied,
  });

  const clear = createEvent<void>({ name: `${name}/clear` });
  sample({
    clock: clear,
    fn: (): Instances<State> => ({}),
    target: $instances,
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
      source: $instances,
      fn: (instances, { id, payload }) => ({
        action,
        ...applyTo(instances, id, state =>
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
    create,
    upsert,
    update,
    delete: remove,
    rename,
    clear,
    events: events as Model<State, Payloads>['events'],
    missed,
  };
}
