import {
  combine,
  createEvent,
  type Event,
  type EventCallable,
  is,
  sample,
  type Store,
} from 'effector';
import {
  bindingSource,
  orderCommand,
  projectionFactory,
  reconcile,
  selectorGuard,
} from './runtime/graph';

import {
  internal,
  resolveAlias,
  type InstanceEventParams,
  type Collection,
  type ModelLink,
  type CollectionState,
} from './model';

/** Источник для условия линзы: стор или объект со сторами, как в `combine`. */
export type LensSource = Store<any> | Record<string, Store<any>>;

/** Значение источника: значение стора или объект значений. */
export type LensSourceValue<Source> =
  Source extends Store<infer Value>
    ? Value
    : {
        // Не `K`: сборщик типов переименовывает совпадающие имена и ломает соседний mapped type.
        [Name in keyof Source]: Source[Name] extends Store<infer Value>
          ? Value
          : never;
      };

/** Payload события выборки: тот же, что у события экземпляра, но без id. */
type SelectionPayload<Payload> =
  InstanceEventParams<Payload> extends { payload: infer Required }
    ? Required
    : InstanceEventParams<Payload> extends { payload?: infer Optional }
      ? unknown extends Optional
        ? void
        : Optional | void
      : void;

/** Линза на поле выбранных экземпляров: прочитать его и записать. */
export interface FieldLens<Value> {
  /** Значения поля у выбранных экземпляров, в их порядке. */
  readonly $values: Store<Value[]>;
  /** Записывает значение в поле каждого выбранного экземпляра. */
  readonly set: EventCallable<Value>;
  /** Применяет функцию к полю каждого выбранного экземпляра. */
  readonly over: EventCallable<(value: Value) => Value>;
}

type Filter<State, Result> = {
  (predicate: (state: State, id: string) => boolean): Result;
  <Source extends LensSource>(
    source: Source,
    predicate: (
      state: State,
      source: LensSourceValue<Source>,
      id: string,
    ) => boolean,
  ): Result;
};

type SortBy<State, Result> = {
  (compare: (a: State, b: State) => number): Result;
  <Source extends LensSource>(
    source: Source,
    compare: (a: State, b: State, source: LensSourceValue<Source>) => number,
  ): Result;
};

/**
 * Линза — описание выборки экземпляров модели. Сама она ничего не хранит и не делает:
 * из неё берутся сторы (что выбрано сейчас) и события (что сделать с выбранным).
 *
 * Выборка вычисляется в момент записи, по текущему состоянию модели, — поэтому событие
 * линзы можно ставить в `target` напрямую, без `source` и без списка id.
 */
export interface Lens<
  State extends object,
  Payloads extends Record<string, unknown>,
> {
  /**
   * Сужает выборку условием. С источником условие видит и другие сторы — фильтр из
   * интерфейса, экземпляры другой модели:
   *
   * ```ts
   * lens(Todos).where($filter, (todo, filter) => filter === 'all' || todo.completed);
   * ```
   *
   * Запись через такую линзу читает источник как `sample` с `source`.
   */
  readonly where: Filter<State, Lens<State, Payloads>>;
  /** Сужает выборку перечисленными id; порядок остаётся порядком модели. */
  readonly only: (ids: readonly string[]) => Lens<State, Payloads>;
  /**
   * Упорядочивает выборку функцией сравнения, как `Array.prototype.sort`; экземпляры,
   * которые она считает равными, остаются в порядке модели. Сама модель не меняется.
   */
  readonly sortBy: SortBy<State, Lens<State, Payloads>>;
  /** Первый из выбранных. */
  readonly first: () => Lens<State, Payloads>;
  /** Последний из выбранных. */
  readonly last: () => Lens<State, Payloads>;
  /** Линза на поле выбранных экземпляров. */
  readonly field: <K extends keyof State & string>(
    key: K,
  ) => FieldLens<State[K]>;

  /** Id выбранных экземпляров; обновляется, только когда меняется набор или порядок. */
  readonly $ids: Store<string[]>;
  /** Выбранные экземпляры; обновляется, только когда меняется хотя бы один из них. */
  readonly $items: Store<State[]>;
  readonly $count: Store<number>;

  /** Дополняет поля или применяет функцию к каждому выбранному экземпляру. */
  readonly update: EventCallable<Partial<State> | ((state: State) => State)>;
  /** Удаляет выбранные экземпляры. */
  readonly delete: EventCallable<void>;
  /** События экземпляра, применённые к каждому выбранному. */
  readonly events: {
    readonly [K in keyof Payloads]: EventCallable<
      SelectionPayload<Payloads[K]>
    >;
  };
}

// Значения сторов-источников, в порядке их добавления.
type Context = readonly unknown[];
type Select<State> = (
  state: CollectionState<State>,
  context: Context,
) => string[];

interface Call<Payload> {
  payload: Payload;
  context: Context;
}

const noContext: Context = [];

const toStore = (source: unknown): Store<unknown> => {
  if (is.store(source)) return bindingSource(source);
  const stores = source as Record<string, Store<unknown>>;
  for (const $store of Object.values(stores)) bindingSource($store);
  return combine(stores);
};

const sameItems = (next: readonly unknown[], prev: readonly unknown[]) =>
  next.length === prev.length &&
  next.every((item, index) => Object.is(item, prev[index]));

function stable<T>($items: Store<T[]>): Store<T[]> {
  return reconcile($items, (prev, next) =>
    sameItems(next, prev) ? prev : next,
  );
}

// Свойство, которое вычисляется при первом обращении: юниты линзы создаются,
// только если они нужны, и только один раз.
function lazy<Target extends object, Key extends string, Value>(
  inRegion: ReturnType<typeof projectionFactory>,
  target: Target,
  key: Key,
  create: () => Value,
): void {
  let created = false;
  let value: Value;

  Object.defineProperty(target, key, {
    enumerable: true,
    get: () => {
      if (!created) {
        value = inRegion(create);
        created = true;
      }

      return value;
    },
  });
}

function createLens<
  State extends object,
  Payloads extends Record<string, unknown>,
>(
  model: Collection<State, Payloads>,
  select: Select<State>,
  // Сторы, от которых зависит выборка: их значения приходят в `select` вторым аргументом.
  deps: readonly Store<unknown>[],
  mode: 'lens' | 'selection',
): Lens<State, Payloads> {
  const inRegion = projectionFactory();
  const narrow = (
    next: (
      ids: string[],
      state: CollectionState<State>,
      context: Context,
    ) => string[],
    dep?: Store<unknown>,
  ): Lens<State, Payloads> =>
    createLens(
      model,
      (state, context) => next(select(state, context), state, context),
      dep === undefined ? deps : [...deps, dep],
      mode,
    );

  // Значение источника, добавленного этим шагом: оно последнее среди своих.
  const own = (context: Context) => context[deps.length];

  // Производный стор выборки. Без источников зависит только от модели.
  const derive = <Value>(
    compute: (state: CollectionState<State>, context: Context) => Value,
  ): Store<Value> =>
    deps.length === 0
      ? model.$state.map(state => compute(state, noContext))
      : combine([model.$state, ...deps], ([state, ...context]) =>
          compute(state as CollectionState<State>, context),
        );

  // У выборок зависимости читаются на шаге записи. Старые линзы с источниками
  // сохраняют поведение sample с объединением вызовов за один такт.
  const command = <Payload>(
    to: 'applySelected' | 'deleteSelected',
    fn: (call: Call<Payload>) => unknown,
  ): EventCallable<Payload> => {
    const event = createEvent<Payload>();
    if (mode === 'selection') orderCommand(event);

    if (deps.length === 0) {
      model[internal].link(
        event,
        {
          to,
          fn: (payload: Payload) => fn({ payload, context: noContext }),
        } as ModelLink<State, Payload>,
        true,
      );

      return event;
    }

    const target = { to, fn } as ModelLink<State, Call<Payload>>;
    const called = createEvent<Call<Payload>>();
    const available = deps.map(selectorGuard);

    // A sample filter runs after the source read, which would initialize
    // released stores in the calling fork again.
    const accepted: Event<Payload> = event.filter({
      fn: () => available.every(check => check()),
    });
    sample({
      clock: accepted,
      source: [...deps],
      fn: (context, payload) => ({ payload, context }),
      target: called,
      batch: mode !== 'selection',
    });
    model[internal].link(called, target, true);

    return event;
  };

  const applies = <Payload>(
    action: string,
    change: (payload: Payload) => (instance: State) => State | null,
  ): EventCallable<Payload> =>
    command<Payload>('applySelected', ({ payload, context }) => ({
      action,
      select: (state: CollectionState<State>) => select(state, context),
      change: change(payload),
    }));

  const lens = {
    where: (...args: unknown[]) => {
      if (args.length === 1) {
        const predicate = args[0] as (state: State, id: string) => boolean;

        return narrow((ids, state) =>
          ids.filter(id => predicate(state.instances[id]!, id)),
        );
      }

      const predicate = args[1] as (
        state: State,
        source: unknown,
        id: string,
      ) => boolean;

      return narrow(
        (ids, state, context) =>
          ids.filter(id => predicate(state.instances[id]!, own(context), id)),
        toStore(args[0]),
      );
    },
    // Алиас годится, как и id: он означает свой настоящий экземпляр.
    only: allowed =>
      narrow((ids, state) => {
        const set = new Set(allowed.map(id => resolveAlias(state.aliases, id)));

        return ids.filter(id => set.has(id));
      }),
    sortBy: (...args: unknown[]) => {
      if (args.length === 1) {
        const compare = args[0] as (a: State, b: State) => number;

        return narrow((ids, state) =>
          [...ids].sort((a, b) =>
            compare(state.instances[a]!, state.instances[b]!),
          ),
        );
      }

      const compare = args[1] as (
        a: State,
        b: State,
        source: unknown,
      ) => number;

      return narrow(
        (ids, state, context) =>
          [...ids].sort((a, b) =>
            compare(state.instances[a]!, state.instances[b]!, own(context)),
          ),
        toStore(args[0]),
      );
    },
    first: () => narrow(ids => ids.slice(0, 1)),
    last: () => narrow(ids => ids.slice(-1)),

    field: key => {
      const focus = {} as FieldLens<State[typeof key]>;
      const write = (instance: State, value: State[typeof key]): State =>
        Object.is(instance[key], value)
          ? instance
          : { ...instance, [key]: value };

      lazy(inRegion, focus, '$values', () =>
        stable(
          derive((state, context) =>
            select(state, context).map(id => state.instances[id]![key]),
          ),
        ),
      );
      lazy(inRegion, focus, 'set', () =>
        applies<State[typeof key]>(
          'update',
          value => instance => write(instance, value),
        ),
      );
      lazy(inRegion, focus, 'over', () =>
        applies<(value: State[typeof key]) => State[typeof key]>(
          'update',
          change => instance => write(instance, change(instance[key])),
        ),
      );

      return focus;
    },
  } as Lens<State, Payloads>;

  lazy(inRegion, lens, '$ids', () => stable(derive(select)));
  lazy(inRegion, lens, '$items', () =>
    stable(
      derive((state, context) =>
        select(state, context).map(id => state.instances[id]!),
      ),
    ),
  );
  lazy(inRegion, lens, '$count', () =>
    derive((state, context) => select(state, context).length),
  );

  lazy(inRegion, lens, 'update', () =>
    applies<Partial<State> | ((state: State) => State)>(
      'update',
      data => instance =>
        typeof data === 'function' ? data(instance) : { ...instance, ...data },
    ),
  );
  lazy(inRegion, lens, 'delete', () =>
    command<void>(
      'deleteSelected',
      ({ context }) =>
        (state: CollectionState<State>) =>
          select(state, context),
    ),
  );
  lazy(inRegion, lens, 'events', () => {
    const events: Record<string, EventCallable<unknown>> = {};

    for (const [action, reducer] of Object.entries(model[internal].reducers)) {
      events[action] = applies<unknown>(
        action,
        payload => instance =>
          (reducer as (state: State, payload: unknown) => State | null)(
            instance,
            payload,
          ),
      );
    }

    return events;
  });

  return lens;
}

/**
 * Линза на все экземпляры модели. Сужается через `where`, `only`, `first`, `last`;
 * `field` даёт линзу на поле выбранных экземпляров.
 *
 * ```ts
 * const completed = lens(Todos).where(todo => todo.completed);
 *
 * sample({ clock: completedCleared, target: completed.delete });
 * sample({ clock: allToggled, target: lens(Todos).field('completed').set });
 * ```
 *
 * Линзы, как и любые юниты, объявляются на уровне модуля.
 */
export function lens<
  State extends object,
  Payloads extends Record<string, unknown>,
>(collection: Collection<State, Payloads>): Lens<State, Payloads> {
  return createLens(collection, state => state.ids, [], 'lens');
}

// Object models use the same selection and write path as lenses. The public
// surface only exposes the ordered stores and the two selection commands.
type DataLens<S extends object> = Lens<S, Record<never, unknown>>;
export interface Selection<S extends object> {
  readonly $ids: Store<string[]>;
  readonly $items: Store<S[]>;
  readonly $count: Store<number>;
  readonly update: EventCallable<Partial<S> | ((state: S) => S)>;
  readonly delete: EventCallable<void>;
  readonly $state: Store<Record<string, S>>;
  readonly filter: Filter<S, Selection<S>>;
  readonly sortBy: SortBy<S, Selection<S>>;
}

export function selection<S extends object>(
  rows: Collection<S, Record<never, unknown>>,
  inModel: ReturnType<typeof projectionFactory>,
): Selection<S> {
  function project(
    source: DataLens<S>,
    inRegion = projectionFactory(),
  ): Selection<S> {
    let $state: Store<Record<string, S>> | undefined;
    return {
      filter: (...args: unknown[]) =>
        inRegion(
          () => project(Reflect.apply(source.where, source, args)),
          'caller',
        ),
      sortBy: (...args: unknown[]) =>
        inRegion(
          () => project(Reflect.apply(source.sortBy, source, args)),
          'caller',
        ),
      get $state() {
        return ($state ??= inRegion(() =>
          combine(source.$ids, source.$items, (ids, items) =>
            Object.fromEntries(ids.map((id, index) => [id, items[index]!])),
          ),
        ));
      },
      get $ids() {
        return source.$ids;
      },
      get $items() {
        return source.$items;
      },
      get $count() {
        return source.$count;
      },
      get update() {
        return source.update;
      },
      get delete() {
        return source.delete;
      },
    };
  }
  // With a reactive source, keep every command even within a single tick.
  return project(
    createLens(rows, state => state.ids, [], 'selection'),
    inModel,
  );
}
