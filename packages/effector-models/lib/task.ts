import {
  createEffect,
  createEvent,
  createStore,
  type Effect,
  type Event,
  type EventCallable,
  sample,
  type Store,
} from 'effector';

import { type Instances, resolveAlias } from './model';

/** Часть модели, нужная задаче. */
export interface TaskTarget<State> {
  readonly name: string;
  readonly $instances: Store<Instances<State>>;
  readonly $aliases: Store<Record<string, string>>;
  readonly deleted: Event<string[]>;
  readonly renamed: Event<{ from: string; to: string }>;
}

/** Что известно о запуске, когда строятся параметры эффекта. */
export interface TaskContext<State, Params> {
  /** Настоящий id экземпляра. */
  id: string;
  /** Экземпляр в момент запуска. */
  state: State;
  params: Params;
  /** Отменяется вместе с задачей: его передают в `fetch` или проверяют сами. */
  signal: AbortSignal;
}

export interface TaskConfig<State, Params, EffectParams, Done, Fail> {
  /** Эффект, который делает работу. В тестах подменяется как обычно — через `fork`. */
  effect: Effect<EffectParams, Done, Fail>;
  /**
   * Параметры эффекта по запуску. Без `map` эффект получает `params` как есть —
   * и не узнаёт об отмене: его результат просто отбрасывается.
   */
  map?: ((context: TaskContext<State, Params>) => EffectParams) | undefined;
}

export type TaskStart<Params> = [Params] extends [void]
  ? { id: string; params?: undefined }
  : { id: string; params: Params };

/**
 * Работа над экземпляром модели: у каждого экземпляра — не больше одного запуска.
 * Запуск отменяется по `abort` и вместе с удалением экземпляра; результат отменённого
 * запуска не доходит ни до `done`, ни до `failed`.
 */
export interface Task<Params, Done, Fail = Error> {
  /** Запускает работу над экземпляром. Пока она идёт, повторный запуск ничего не делает. */
  readonly start: EventCallable<TaskStart<Params>>;
  /** Отменяет работу над экземплярами — по id или алиасу. */
  readonly abort: EventCallable<string | readonly string[]>;
  /** Экземпляры, над которыми идёт работа: `{ [id]: true }`. */
  readonly $pending: Store<Record<string, true>>;
  readonly done: Event<{ id: string; params: Params; result: Done }>;
  readonly failed: Event<{ id: string; params: Params; error: Fail }>;
  /** Факт отмены: id экземпляров, работа над которыми шла и была отменена. */
  readonly aborted: Event<string[]>;
  readonly $aliases: Store<Record<string, string>>;
  readonly '~kind': 'task';
}

interface Run {
  controller: AbortController;
  params: unknown;
}

interface Launch extends Run {
  id: string;
  state: unknown;
}

type Runs = Record<string, Run>;

const without = (runs: Runs, ids: readonly string[]): Runs => {
  const next = { ...runs };

  for (const id of ids) {
    delete next[id];
  }

  return next;
};

// Запуск ищется по своему контроллеру: id экземпляра мог смениться через `rename`.
const idOf = (runs: Runs, controller: AbortController): string | undefined =>
  Object.keys(runs).find(id => runs[id]!.controller === controller);

export function task<State, Params, Done, Fail = Error>(
  model: TaskTarget<State>,
  config: { effect: Effect<Params, Done, Fail>; map?: undefined },
): Task<Params, Done, Fail>;
export function task<State, EffectParams, Done, Fail = Error, Params = void>(
  model: TaskTarget<State>,
  config: {
    effect: Effect<EffectParams, Done, Fail>;
    map: (context: TaskContext<State, Params>) => EffectParams;
  },
): Task<Params, Done, Fail>;
export function task<State, Params, EffectParams, Done, Fail>(
  model: TaskTarget<State>,
  config: TaskConfig<State, Params, EffectParams, Done, Fail>,
): Task<Params, Done, Fail> {
  const start = createEvent<{ id: string; params?: unknown }>();
  const abort = createEvent<string | readonly string[]>();
  const $runs = createStore<Runs>({}, { serialize: 'ignore' });

  const runFx = createEffect<Launch, Done, Fail>(
    ({ id, state, params, controller }) =>
      config.effect(
        (config.map === undefined
          ? params
          : config.map({
              id,
              state: state as State,
              params: params as Params,
              signal: controller.signal,
            })) as EffectParams,
      ),
  );

  const launched = sample({
    clock: start,
    source: {
      instances: model.$instances,
      aliases: model.$aliases,
      runs: $runs,
    },
    filter: ({ instances, aliases, runs }, { id }) => {
      const real = resolveAlias(aliases, id);

      return Object.hasOwn(instances, real) && !Object.hasOwn(runs, real);
    },
    fn: ({ instances, aliases }, { id, params }): Launch => {
      const real = resolveAlias(aliases, id);

      return {
        id: real,
        state: instances[real],
        params,
        controller: new AbortController(),
      };
    },
  });

  // Запись о запуске появляется в том же такте: второй `start` его уже видит.
  $runs.on(launched, (runs, { id, controller, params }) => ({
    ...runs,
    [id]: { controller, params },
  }));

  sample({ clock: launched, target: runFx });

  // Дошёл результат запуска, который ещё числится: отменённые сюда не попадают.
  const settled = sample({
    clock: runFx.finally,
    source: $runs,
    filter: (runs, { params }) => idOf(runs, params.controller) !== undefined,
    fn: (runs, result) => ({
      ...result,
      id: idOf(runs, result.params.controller)!,
    }),
  });

  $runs.on(settled, (runs, { id }) => without(runs, [id]));

  const done = settled.filterMap(result =>
    result.status === 'done'
      ? {
          id: result.id,
          params: result.params.params as Params,
          result: result.result,
        }
      : undefined,
  );
  const failed = settled.filterMap(result =>
    result.status === 'fail'
      ? {
          id: result.id,
          params: result.params.params as Params,
          error: result.error,
        }
      : undefined,
  );

  const abortFx = createEffect((controllers: AbortController[]) => {
    for (const controller of controllers) {
      controller.abort();
    }
  });

  const stopped = sample({
    clock: [abort, model.deleted],
    source: { aliases: model.$aliases, runs: $runs },
    fn: ({ aliases, runs }, ids) => {
      const real = [
        ...new Set(
          (typeof ids === 'string' ? [ids] : ids).map(id =>
            resolveAlias(aliases, id),
          ),
        ),
      ].filter(id => Object.hasOwn(runs, id));

      return { ids: real, controllers: real.map(id => runs[id]!.controller) };
    },
  });

  const cancelled = stopped.filter({ fn: ({ ids }) => ids.length > 0 });

  $runs.on(cancelled, (runs, { ids }) => without(runs, ids));

  sample({
    clock: cancelled,
    fn: ({ controllers }) => controllers,
    target: abortFx,
  });

  // Экземпляр переехал на новый id — запуск переезжает следом.
  $runs.on(model.renamed, (runs, { from, to }) => {
    if (!Object.hasOwn(runs, from) || from === to) {
      return runs;
    }

    const { [from]: run, ...rest } = runs;

    return { ...rest, [to]: run! };
  });

  return {
    start: start as EventCallable<TaskStart<Params>>,
    abort,
    $pending: $runs.map(runs =>
      Object.fromEntries(Object.keys(runs).map(id => [id, true as const])),
    ),
    done,
    failed,
    aborted: cancelled.map(({ ids }) => ids),
    $aliases: model.$aliases,
    '~kind': 'task',
  };
}
