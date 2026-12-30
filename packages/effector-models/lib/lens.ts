import {
  combine,
  createEvent,
  type EventCallable,
  is,
  type Store,
} from 'effector';
import {
  commandClock,
  ownedSelector,
  orderCommand,
  projectionFactory,
  reconcile,
  routeSelection,
  type SelectionCall,
} from './effector/graph';

import {
  internal,
  type Writer,
  type ModelLink,
  type CollectionState,
} from './model';

/** Источник для условия выборки: стор или объект со сторами, как в `combine`. */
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

// Значения сторов-источников, в порядке их добавления.
type Context = readonly unknown[];
type Select<State> = (
  state: CollectionState<State>,
  context: Context,
) => string[];

const noContext: Context = [];

const toStore = (source: unknown): Store<unknown> => {
  if (is.store(source)) return source;
  const stores = source as Record<string, Store<unknown>>;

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

// Свойство, которое вычисляется при первом обращении: юниты выборки создаются,
// только если они нужны, и только один раз.
function lazy<Target extends object, Key extends string, Value>(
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
        value = create();
        created = true;
      }

      return value;
    },
  });
}

export function selection<State extends object>(
  model: Writer<State>,
  inRegion: ReturnType<typeof projectionFactory>,
  extension = false,
  select: Select<State> = state => state.ids,
  deps: readonly Store<unknown>[] = [],
): Selection<State> {
  const narrow = (
    next: (
      ids: string[],
      state: CollectionState<State>,
      context: Context,
    ) => string[],
    dep?: Store<unknown>,
  ): Selection<State> =>
    selection(
      model,
      projectionFactory('selection'),
      extension,
      (state, context) => next(select(state, context), state, context),
      dep === undefined ? deps : [...deps, dep],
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

  const command = <Payload>(
    to: 'applySelected' | 'deleteSelected',
    fn: (call: SelectionCall<Payload>) => unknown,
  ): EventCallable<Payload> => {
    // The caller owns the public attempt. Only the delivery route should
    // disappear with the source that supplied the selection.
    const event = inRegion(
      () => orderCommand(createEvent<Payload>()),
      'attempt',
    );
    inRegion(() => {
      const accepted = commandClock(event, deps);

      if (deps.length === 0) {
        model[internal].link(
          accepted,
          {
            to,
            fn: (payload: Payload) => fn({ payload, context: noContext }),
          } as ModelLink<State, Payload>,
          true,
        );

        return;
      }

      const target = { to, fn } as ModelLink<State, SelectionCall<Payload>>;
      const called = createEvent<SelectionCall<Payload>>();
      routeSelection(accepted, combine([...deps]), called);
      model[internal].link(called, target, true);
    });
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

  function refine(args: unknown[], create: () => Selection<State>) {
    const inputs = sources(args);
    const selection = inRegion(create, 'caller', inputs);
    // A source or extension can disappear while the caller still holds the
    // selection. Build attempts now so they can be called after teardown.
    if (extension || inputs.some(ownedSelector)) {
      void selection.update;
      void selection.delete;
    }
    return selection;
  }

  function sources(args: unknown[]): Store<unknown>[] {
    if (args.length === 1) return [];
    const source = args[0] as LensSource;
    return is.store(source) ? [source] : Object.values(source);
  }

  const view = {
    filter: (...args: unknown[]) =>
      refine(args, () => {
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
      }),
    sortBy: (...args: unknown[]) =>
      refine(args, () => {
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
      }),
  } as Selection<State>;
  // Read lazy dependencies in the caller's region. Otherwise reading
  // $state first would put the public $ids and $items inside the owner.
  lazy(view, '$ids', () => inRegion(() => stable(derive(select))));
  lazy(view, '$items', () => {
    const { $ids } = view;
    return inRegion(() =>
      stable(
        combine($ids, model.$instances, (ids, rows) =>
          ids.map(id => rows[id]!),
        ),
      ),
    );
  });
  lazy(view, '$count', () => {
    const { $ids } = view;
    return inRegion(() => $ids.map(ids => ids.length));
  });
  lazy(view, '$state', () => {
    const { $ids, $items } = view;
    return inRegion(() =>
      combine($ids, $items, (ids, rows) =>
        Object.fromEntries(ids.map((id, i) => [id, rows[i]!])),
      ),
    );
  });
  lazy(view, 'update', () =>
    applies<Partial<State> | ((state: State) => State)>(
      'update',
      data => instance =>
        typeof data === 'function' ? data(instance) : { ...instance, ...data },
    ),
  );
  lazy(view, 'delete', () =>
    command<void>(
      'deleteSelected',
      ({ context }) =>
        (state: CollectionState<State>) =>
          select(state, context),
    ),
  );
  return view;
}
