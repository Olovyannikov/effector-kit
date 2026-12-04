import {
  createEvent,
  createStore,
  type EventCallable,
  type Store,
  type StoreWritable,
} from 'effector';

import type { InstanceEventParams } from './model';

/** Редьюсеры части по типам их payload: чистые функции, новое значение или то же. */
export type PartReducers<State, Payloads extends Record<string, unknown>> = {
  [K in keyof Payloads]: (state: State, payload: Payloads[K]) => State;
};

/** Часть в самом общем виде — то, что принимают `parts`. */
export interface PartLike<State> {
  readonly defaults: State;
  readonly events: Record<string, (state: State, payload: any) => State>;
  readonly parts: object;
}

/** Части по полям состояния: часть лежит в поле с тем же типом значения. */
export type PartsShape<State> = {
  readonly [K in keyof State]?: PartLike<State[K]>;
};

type NoParts = Record<never, never>;

/**
 * Описание единицы логики без привязки к месту: значение по умолчанию, события-редьюсеры
 * и вложенные части. Само ничего не создаёт — его монтируют: как единственный экземпляр
 * (`single`), как коллекцию (`model`) или как поле другого описания (`parts`).
 */
export interface Part<
  State extends object,
  Payloads extends Record<string, unknown> = Record<never, unknown>,
  Parts extends PartsShape<State> = NoParts,
> {
  readonly defaults: State;
  /** Редьюсеры событий: их можно вызвать и проверить как обычные функции. */
  readonly events: PartReducers<State, Payloads>;
  readonly parts: Parts;
  readonly '~kind': 'part';
}

export interface PartConfig<
  State extends object,
  Payloads extends Record<string, unknown>,
  Parts extends PartsShape<State>,
> {
  defaults: State;
  events?: PartReducers<State, Payloads>;
  /** Вложенные части по полям: логика поля описана отдельно и живёт на своём уровне. */
  parts?: Parts;
}

/**
 * Описывает единицу логики:
 *
 * ```ts
 * const document = part({
 *   defaults: { notServed: false, startDate: null as Date | null },
 *   events: {
 *     notServedChanged: (document, notServed: boolean) =>
 *       notServed ? { notServed, startDate: null } : { ...document, notServed },
 *   },
 * });
 * ```
 */
export function part<
  State extends object,
  Payloads extends Record<string, unknown> = Record<never, unknown>,
  Parts extends PartsShape<State> = NoParts,
>(config: PartConfig<State, Payloads, Parts>): Part<State, Payloads, Parts> {
  return {
    defaults: config.defaults,
    events: config.events ?? ({} as PartReducers<State, Payloads>),
    parts: config.parts ?? ({} as Parts),
    '~kind': 'part',
  };
}

// Событие без payload: редьюсер его не принимает.
type SinglePayload<Payload> = unknown extends Payload ? void : Payload;

type SingleEvents<Payloads> = {
  readonly [K in keyof Payloads]: EventCallable<SinglePayload<Payloads[K]>>;
};

/** Части единственного экземпляра: значение поля и события его части. */
export type SingleParts<Parts> = {
  readonly [K in keyof Parts]-?: NonNullable<Parts[K]> extends Part<
    infer State,
    infer Payloads,
    infer Inner
  >
    ? {
        readonly $state: Store<State>;
        readonly events: SingleEvents<Payloads>;
        readonly parts: SingleParts<Inner>;
      }
    : never;
};

/** Части модели: события части адресуются id экземпляра, в поле которого она лежит. */
export type ModelParts<Parts> = {
  readonly [K in keyof Parts]-?: NonNullable<Parts[K]> extends Part<
    any,
    infer Payloads,
    infer Inner
  >
    ? {
        readonly events: {
          readonly [E in keyof Payloads]: EventCallable<
            InstanceEventParams<Payloads[E]>
          >;
        };
        readonly parts: ModelParts<Inner>;
      }
    : never;
};

type AnyReducer = (state: any, payload: any) => any;

// Редьюсер части как редьюсер целого: меняется только поле по пути, и только если поменялось.
const lift =
  (path: readonly string[], reducer: AnyReducer): AnyReducer =>
  (state, payload) => {
    const over = (whole: Record<string, unknown>, depth: number): unknown => {
      if (depth === path.length) {
        return reducer(whole, payload);
      }

      const field = path[depth]!;
      const current = whole[field];
      const next = over(current as Record<string, unknown>, depth + 1);

      return Object.is(next, current) ? whole : { ...whole, [field]: next };
    };

    return over(state, 0);
  };

interface Mounted {
  events: Record<string, unknown>;
  parts: Record<string, Mounted>;
}

/**
 * Монтирует части в целое: для каждого события части `make` создаёт событие целого.
 * Имя действия — путь к части и имя события: `document.notServedChanged`.
 */
export function mountParts(
  parts: object | undefined,
  make: (action: string, reducer: AnyReducer) => unknown,
  extend: (path: readonly string[]) => object = () => ({}),
  path: readonly string[] = [],
): Record<string, Mounted> {
  const mounted: Record<string, Mounted> = {};

  for (const [field, item] of Object.entries(parts ?? {}) as [
    string,
    PartLike<unknown> | undefined,
  ][]) {
    if (item === undefined) {
      continue;
    }

    const at = [...path, field];
    const events: Record<string, unknown> = {};

    for (const [name, reducer] of Object.entries(item.events)) {
      events[name] = make(`${at.join('.')}.${name}`, lift(at, reducer));
    }

    mounted[field] = {
      ...extend(at),
      events,
      parts: mountParts(item.parts, make, extend, at),
    };
  }

  return mounted;
}

export interface SingleConfig<
  State extends object,
  Payloads extends Record<string, unknown>,
  Parts extends PartsShape<State>,
> extends PartConfig<State, Payloads, Parts> {
  /** Уникальное имя: из него строится sid стора (serialize/hydrate). */
  name: string;
}

/** Единственный экземпляр описания: один стор и события без id. */
export interface Single<
  State extends object,
  Payloads extends Record<string, unknown> = Record<never, unknown>,
  Parts extends PartsShape<State> = NoParts,
> {
  readonly name: string;
  readonly defaults: State;
  readonly $state: StoreWritable<State>;
  readonly events: SingleEvents<Payloads>;
  /** Дополняет поля или применяет функцию. */
  readonly update: EventCallable<Partial<State> | ((state: State) => State)>;
  /** Возвращает значение по умолчанию. */
  readonly reset: EventCallable<void>;
  readonly parts: SingleParts<Parts>;
  readonly '~kind': 'single';
}

/**
 * Запускает описание в одном экземпляре — без коллекции и без id:
 *
 * ```ts
 * const Document = single({ name: 'document', ...document });
 *
 * Document.events.notServedChanged(true);
 * Document.$state; // Store<{ notServed: boolean; startDate: Date | null }>
 * ```
 *
 * То же описание в коллекции — `model({ name: 'documents', ...document })`.
 */
export function single<
  State extends object,
  Payloads extends Record<string, unknown> = Record<never, unknown>,
  Parts extends PartsShape<State> = NoParts,
>(
  config: SingleConfig<State, Payloads, Parts>,
): Single<State, Payloads, Parts> {
  const { name, defaults } = config;
  const $state = createStore<State>(defaults, {
    sid: `effector-models:single:${name}`,
    name: `${name}/$state`,
  });
  const make = (action: string, reducer: AnyReducer): unknown => {
    const event = createEvent<unknown>({ name: `${name}/${action}` });

    $state.on(event, reducer);

    return event;
  };
  const events: Record<string, unknown> = {};

  for (const [action, reducer] of Object.entries(config.events ?? {})) {
    events[action] = make(action, reducer as AnyReducer);
  }

  const update = createEvent<Partial<State> | ((state: State) => State)>({
    name: `${name}/update`,
  });
  const reset = createEvent<void>({ name: `${name}/reset` });

  $state
    .on(update, (state, data) => {
      if (typeof data === 'function') {
        return data(state);
      }

      const changed = (Object.keys(data) as (keyof State)[]).some(
        field => !Object.is(state[field], data[field]),
      );

      return changed ? { ...state, ...data } : state;
    })
    .reset(reset);

  return {
    name,
    defaults,
    $state,
    events: events as SingleEvents<Payloads>,
    update,
    reset,
    parts: mountParts(config.parts, make, path => ({
      $state: $state.map(state =>
        path.reduce<unknown>(
          (value, field) => (value as Record<string, unknown>)[field],
          state,
        ),
      ),
    })) as SingleParts<Parts>,
    '~kind': 'single',
  };
}
