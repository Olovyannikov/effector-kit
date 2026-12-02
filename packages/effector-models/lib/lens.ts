import { createEvent, type EventCallable, type Store } from 'effector';

import type { InstanceEventParams, Model, ModelState } from './model';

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
  /** Сужает выборку условием. */
  readonly where: (
    predicate: (state: State, id: string) => boolean,
  ) => Lens<State, Payloads>;
  /** Сужает выборку перечисленными id; порядок остаётся порядком модели. */
  readonly only: (ids: readonly string[]) => Lens<State, Payloads>;
  /**
   * Упорядочивает выборку функцией сравнения, как `Array.prototype.sort`; экземпляры,
   * которые она считает равными, остаются в порядке модели. Сама модель не меняется.
   */
  readonly sortBy: (
    compare: (a: State, b: State) => number,
  ) => Lens<State, Payloads>;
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

type Select<State> = (state: ModelState<State>) => string[];

const sameItems = (next: readonly unknown[], prev: readonly unknown[]) =>
  next.length === prev.length &&
  next.every((item, index) => Object.is(item, prev[index]));

// Возвращает прежний массив, если новый равен ему по содержимому: производный стор
// не обновляется, пока выборка по сути та же.
function stable<Item>(compute: () => Item[], last: { value: Item[] }): Item[] {
  const next = compute();

  if (sameItems(next, last.value)) {
    return last.value;
  }

  last.value = next;

  return next;
}

// Свойство, которое вычисляется при первом обращении: юниты линзы создаются,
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

function createLens<
  State extends object,
  Payloads extends Record<string, unknown>,
>(model: Model<State, Payloads>, select: Select<State>): Lens<State, Payloads> {
  const narrow = (
    next: (ids: string[], state: ModelState<State>) => string[],
  ): Lens<State, Payloads> =>
    createLens(model, state => next(select(state), state));

  const lens = {
    where: predicate =>
      narrow((ids, state) =>
        ids.filter(id => predicate(state.instances[id]!, id)),
      ),
    only: allowed => {
      const set = new Set(allowed);

      return narrow(ids => ids.filter(id => set.has(id)));
    },
    sortBy: compare =>
      narrow((ids, state) =>
        [...ids].sort((a, b) =>
          compare(state.instances[a]!, state.instances[b]!),
        ),
      ),
    first: () => narrow(ids => ids.slice(0, 1)),
    last: () => narrow(ids => ids.slice(-1)),

    field: key => {
      const focus = {} as FieldLens<State[typeof key]>;

      lazy(focus, '$values', () => {
        const last = { value: [] as State[typeof key][] };

        return model.$state.map(state =>
          stable(
            () => select(state).map(id => state.instances[id]![key]),
            last,
          ),
        );
      });
      lazy(focus, 'set', () => {
        const event = createEvent<State[typeof key]>();

        model['~link'](
          event,
          {
            to: 'applySelected',
            fn: value => ({
              action: 'update',
              select,
              change: instance =>
                Object.is(instance[key], value)
                  ? instance
                  : { ...instance, [key]: value },
            }),
          },
          true,
        );

        return event;
      });
      lazy(focus, 'over', () => {
        const event =
          createEvent<(value: State[typeof key]) => State[typeof key]>();

        model['~link'](
          event,
          {
            to: 'applySelected',
            fn: change => ({
              action: 'update',
              select,
              change: instance => {
                const value = change(instance[key]);

                return Object.is(instance[key], value)
                  ? instance
                  : { ...instance, [key]: value };
              },
            }),
          },
          true,
        );

        return event;
      });

      return focus;
    },
  } as Lens<State, Payloads>;

  lazy(lens, '$ids', () => {
    const last = { value: [] as string[] };

    return model.$state.map(state => stable(() => select(state), last));
  });
  lazy(lens, '$items', () => {
    const last = { value: [] as State[] };

    return model.$state.map(state =>
      stable(() => select(state).map(id => state.instances[id]!), last),
    );
  });
  lazy(lens, '$count', () => model.$state.map(state => select(state).length));

  lazy(lens, 'update', () => {
    const event = createEvent<Partial<State> | ((state: State) => State)>();

    model['~link'](
      event,
      {
        to: 'applySelected',
        fn: data => ({
          action: 'update',
          select,
          change: instance =>
            typeof data === 'function'
              ? data(instance)
              : { ...instance, ...data },
        }),
      },
      true,
    );

    return event;
  });
  lazy(lens, 'delete', () => {
    const event = createEvent<void>();

    model['~link'](event, { to: 'deleteSelected', fn: () => select }, true);

    return event;
  });
  lazy(lens, 'events', () => {
    const events: Record<string, EventCallable<unknown>> = {};

    for (const [action, reducer] of Object.entries(model['~reducers'])) {
      const event = createEvent<unknown>();

      model['~link'](
        event,
        {
          to: 'applySelected',
          fn: payload => ({
            action,
            select,
            change: instance =>
              (reducer as (state: State, payload: unknown) => State)(
                instance,
                payload,
              ),
          }),
        },
        true,
      );
      events[action] = event;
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
>(model: Model<State, Payloads>): Lens<State, Payloads> {
  return createLens(model, state => state.ids);
}
