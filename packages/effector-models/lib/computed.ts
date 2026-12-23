import { combine, is, type Store } from 'effector';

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
  /** Id, с которым посчитан результат: после `rename` объект экземпляра тот же, а id другой. */
  id: string;
  source: unknown;
  result: unknown;
  /** Значение зависит от других экземпляров: по одному своему экземпляру его не узнать. */
  linked: boolean;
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
  return computeRows(rowsOf(model), args);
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

  // Память — по самому объекту экземпляра: он неизменяем, так что запись верна в любом
  // scope, а когда экземпляр заменён, запись уходит вместе с ним.
  const cache = new WeakMap<object, Entry>();

  const compute = (
    instances: Instances<unknown>,
    source: unknown,
  ): Instances<unknown> => {
    const results: Instances<unknown> = {};
    const pending = new Set<string>();
    let used = false;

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
      const key = typeof state === 'object' && state !== null ? state : null;
      const known = key === null ? undefined : cache.get(key);

      // Экземпляр и источник те же, чужие значения не читались — результат прежний.
      if (
        known !== undefined &&
        !known.linked &&
        known.source === source &&
        known.id === id
      ) {
        Object.defineProperty(results, id, {
          value: known.result,
          enumerable: true,
          writable: true,
          configurable: true,
        });

        return known.result;
      }

      pending.add(id);

      const outer = used;

      used = false;

      const fresh = call(state, source, id, other => {
        used = true;

        return resolve(other);
      });
      const linked = used;

      used = outer || linked;
      pending.delete(id);

      const result =
        known !== undefined && sameResult(fresh, known.result)
          ? known.result
          : fresh;

      if (key !== null) {
        cache.set(key, { id, source, result, linked });
      }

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
      ? target.$instances.map(instances => compute(instances, undefined))
      : combine(target.$instances, $source, compute);

  return $instances;
}
