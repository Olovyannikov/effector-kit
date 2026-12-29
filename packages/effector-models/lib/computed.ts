import { createStore, combine, is, type Store } from 'effector';

import { interfaceAccess, projectionFactory } from './effector/graph';
import type { LensSource, LensSourceValue } from './lens';
import type { Instances } from './model';
import { rowsOf, type DataModel } from './relations';

/** Часть модели, нужная вычисляемым значениям: подходит модель и другое вычисляемое значение. */
export interface ComputedTarget<State> {
  readonly $instances: Store<Instances<State>>;
  readonly $ids: Store<string[]>;
  readonly $aliases: Store<Record<string, string>>;
}

/**
 * Вычисляемое значение экземпляров: по одному на каждый экземпляр модели.
 * Хранит только результат — его нельзя записать, он следует за моделью и источником.
 */
export interface Computed<Result> extends ComputedTarget<Result> {
  readonly '~kind': 'computed';
}

/** Значение другого экземпляра того же вычисления; `undefined` — такого экземпляра нет. */
export type ComputedGet<Result> = (id: string) => Result | undefined;

interface Entry {
  state: unknown;
  source: unknown;
  result: unknown;
  /** Значение зависит от других экземпляров: по одному своему экземпляру его не узнать. */
  dependencies: Map<string, unknown>;
}

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  Object.getPrototypeOf(value) === Object.prototype;

// Равенство на один уровень: результат с теми же полями считается тем же результатом.
function sameResult(next: unknown, prev: unknown): boolean {
  if (Object.is(next, prev)) {
    return true;
  }

  if (Array.isArray(next) && Array.isArray(prev)) {
    return (
      next.length === prev.length &&
      next.every((item, index) => Object.is(item, prev[index]))
    );
  }

  if (isPlain(next) && isPlain(prev)) {
    const keys = Object.keys(next);

    return (
      keys.length === Object.keys(prev).length &&
      keys.every(
        key => Object.hasOwn(prev, key) && Object.is(next[key], prev[key]),
      )
    );
  }

  return false;
}

export function computed<State extends object, Result>(
  target: DataModel<State>,
  fn: (state: State, id: string, get: ComputedGet<Result>) => Result,
): Store<Instances<Result>>;
export function computed<
  State extends object,
  Source extends LensSource,
  Result,
>(
  target: DataModel<State>,
  source: Source,
  fn: (
    state: State,
    source: LensSourceValue<Source>,
    id: string,
    get: ComputedGet<Result>,
  ) => Result,
): Store<Instances<Result>>;
export function computed(
  model: DataModel<any>,
  ...args: unknown[]
): Store<Instances<unknown>> {
  const rows = rowsOf(model);
  const given = args[0];
  const inputs =
    args.length === 1
      ? []
      : is.store(given)
        ? [given]
        : Object.values(given as Record<string, Store<unknown>>);
  return projectionFactory(undefined, interfaceAccess([model]))(
    () => computeRows(rows, args),
    'caller',
    [rows.$instances, ...inputs],
  );
}

export function collectionComputed<State, Result>(
  target: ComputedTarget<State>,
  fn: (state: State, id: string, get: ComputedGet<Result>) => Result,
): Computed<Result>;
export function collectionComputed<State, Source extends LensSource, Result>(
  target: ComputedTarget<State>,
  source: Source,
  fn: (
    state: State,
    source: LensSourceValue<Source>,
    id: string,
    get: ComputedGet<Result>,
  ) => Result,
): Computed<Result>;
export function collectionComputed(
  target: ComputedTarget<unknown>,
  ...args: unknown[]
): Computed<unknown> {
  return {
    '~kind': 'computed',
    $instances: computeRows(target, args),
    $ids: target.$ids,
    $aliases: target.$aliases,
  };
}

function computeRows(
  target: ComputedTarget<unknown>,
  args: unknown[],
): Store<Instances<unknown>> {
  const withSource = args.length === 2;
  const fn = args.at(-1) as (...params: unknown[]) => unknown;
  const call = (
    state: unknown,
    source: unknown,
    id: string,
    get: ComputedGet<unknown>,
  ): unknown => (withSource ? fn(state, source, id, get) : fn(state, id, get));

  // The same immutable row can be seeded into forks with different links.
  const $cache = createStore(null, { serialize: 'ignore' }).map(
    () => new Map<string, Entry>(),
  );
  const compute = (
    instances: Instances<unknown>,
    source: unknown,
    cache: Map<string, Entry>,
  ): Instances<unknown> => {
    const results: Instances<unknown> = {};
    const pending = new Set<string>();
    for (const id of cache.keys())
      if (!Object.hasOwn(instances, id)) cache.delete(id);

    const resolve = (id: string): unknown => {
      if (Object.hasOwn(results, id)) {
        return results[id];
      }

      if (!Object.hasOwn(instances, id)) {
        return undefined;
      }

      if (pending.has(id)) {
        throw new Error(
          `computed: the value of "${id}" depends on itself through get()`,
        );
      }

      const state = instances[id];
      const known = cache.get(id);

      pending.add(id);
      // A missing address is also a dependency. Follow only the previous
      // reads until a value changes, then replace the entire dependency set.
      let valid =
        known !== undefined &&
        Object.is(known.source, source) &&
        Object.is(known.state, state);
      if (valid && known)
        for (const [other, value] of known.dependencies) {
          if (!Object.is(resolve(other), value)) {
            valid = false;
            break;
          }
        }
      let result = known?.result;
      if (!valid) {
        const dependencies = new Map<string, unknown>();
        const fresh = call(state, source, id, other => {
          const value = resolve(other);
          dependencies.set(other, value);
          return value;
        });
        result =
          known && sameResult(fresh, known.result) ? known.result : fresh;
        cache.set(id, { state, source, result, dependencies });
      }
      pending.delete(id);
      Object.defineProperty(results, id, {
        value: result,
        enumerable: true,
        writable: true,
        configurable: true,
      });

      return result;
    };

    for (const id of Object.keys(instances)) {
      resolve(id);
    }

    // Порядок ключей — порядок модели, а не порядок обхода через get().
    const ordered: Instances<unknown> = {};

    for (const id of Object.keys(instances)) {
      Object.defineProperty(ordered, id, {
        value: results[id],
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }

    return ordered;
  };

  const given = withSource ? args[0] : undefined;
  const $source: Store<unknown> | undefined = !withSource
    ? undefined
    : is.store(given)
      ? given
      : combine(given as Record<string, Store<unknown>>);

  const $instances =
    $source === undefined
      ? combine(target.$instances, $cache, (instances, cache) =>
          compute(instances, undefined, cache),
        )
      : combine(target.$instances, $source, $cache, compute);

  return $instances;
}
