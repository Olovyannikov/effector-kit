import {
  attach,
  createEffect,
  createNode,
  createStore,
  type Effect,
  type Event,
  type EventCallable,
  merge,
  scopeBind,
  type Store,
} from 'effector';

import { type Instances, resolveAlias, type UpdateParams } from './model';

/** Часть модели, нужная задаче. */
export interface TaskTarget<State> {
  readonly name: string;
  readonly $instances: Store<Instances<State>>;
  readonly $aliases: Store<Record<string, string>>;
  readonly deleted: Event<string[]>;
  readonly renamed: Event<{ from: string; to: string }>;
  readonly update: EventCallable<UpdateParams<State>>;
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
  /**
   * Запись в экземпляр по ходу работы — прогресс, промежуточный результат. Её можно
   * вызывать откуда угодно, в том числе из таймера или колбэка запроса. Когда запуск
   * завершён или остановлен, запись ничего не делает.
   */
  update: (data: Partial<State> | ((state: State) => State)) => void;
}

export interface TaskConfig<State, Params, EffectParams, Done, Fail> {
  /** Эффект, который делает работу. В тестах подменяется как обычно — через `fork`. */
  effect: Effect<EffectParams, Done, Fail>;
  /**
   * Параметры эффекта по запуску. Параметры запуска приходят и вторым аргументом:
   * так их тип достаточно указать один раз — `({ id, signal }, params: Draft) => …`. Без `map` эффект получает `params` как есть —
   * и не узнаёт об отмене: его результат просто отбрасывается.
   */
  map?:
    | ((context: TaskContext<State, Params>, params: Params) => EffectParams)
    | undefined;
  /**
   * Оптимистичная запись: экземпляр меняется сразу, не дожидаясь эффекта. Если эффект
   * завершился ошибкой или запуск отменили, запись откатывается — по полям: возвращаются
   * только те поля, которые она поменяла и которые с тех пор никто не трогал.
   */
  optimistic?: ((state: State, params: Params) => State) | undefined;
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
  /**
   * Запускает работу над экземпляром — или над несколькими, если передан список.
   * Пока она идёт, повторный запуск ничего не делает.
   */
  readonly start: EventCallable<
    TaskStart<Params> | readonly TaskStart<Params>[]
  >;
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

// Один запуск. Объект живёт столько же, сколько запуск, и меняется вместе с ним:
// по нему эффекты узнают, что случилось с запуском к моменту их выполнения.
interface Launch {
  /** Настоящий id экземпляра; меняется вместе с ним при `rename`. */
  id: string;
  state: unknown;
  params: unknown;
  controller: AbortController;
  /** Что поменяла оптимистичная запись: поле → значение до и после. */
  patch: Record<string, { before: unknown; after: unknown }>;
  /** Запуск принят и не отменён. Заявка на занятый экземпляр остаётся `false`. */
  live: boolean;
  /** Эффект закончил работу. */
  settled: boolean;
}

interface Stop {
  ids: readonly string[];
  /** Удалённому экземпляру откатывать нечего. */
  rollback: boolean;
  /** Запуски, которые эта остановка действительно прервала. */
  stopped: Launch[];
}

type Runs = Record<string, Launch>;

const without = (runs: Runs, ids: readonly string[]): Runs => {
  const next = { ...runs };

  for (const id of ids) {
    delete next[id];
  }

  return next;
};

// Откат по полям: поле возвращается, только если в нём всё ещё оптимистичное значение.
const revert = <State>(state: State, patch: Launch['patch']): State => {
  const current = state as Record<string, unknown>;
  const fields = Object.keys(patch).filter(field =>
    Object.is(current[field], patch[field]!.after),
  );

  return fields.length === 0
    ? state
    : ({
        ...current,
        ...Object.fromEntries(
          fields.map(field => [field, patch[field]!.before]),
        ),
      } as State);
};

// Передаёт каждый вызов как есть. `sample` за такт срабатывает один раз и из нескольких
// вызовов запомнил бы последний — а запусков и остановок за такт бывает несколько.
const pipe = <Payload>(
  from: Event<Payload>,
  to: EventCallable<Payload> | Effect<Payload, any, any>,
): void => {
  createNode({ parent: [from], node: [], child: [to] });
};

const SKIPPED = Symbol('skipped');

export function task<State, Params, Done, Fail = Error>(
  model: TaskTarget<State>,
  config: {
    effect: Effect<Params, Done, Fail>;
    map?: undefined;
    optimistic?: (state: State, params: Params) => State;
  },
): Task<Params, Done, Fail>;
export function task<State, EffectParams, Done, Fail = Error, Params = void>(
  model: TaskTarget<State>,
  config: {
    effect: Effect<EffectParams, Done, Fail>;
    map: (context: TaskContext<State, Params>, params: Params) => EffectParams;
    optimistic?: (state: State, params: Params) => State;
  },
): Task<Params, Done, Fail>;
export function task<State, Params, EffectParams, Done, Fail>(
  model: TaskTarget<State>,
  config: TaskConfig<State, Params, EffectParams, Done, Fail>,
): Task<Params, Done, Fail> {
  const $runs = createStore<Runs>({}, { serialize: 'ignore' });

  // Состояние модели читается на каждый вызов отдельно.
  const openFx = attach({
    source: { instances: model.$instances, aliases: model.$aliases },
    effect: (
      { instances, aliases },
      { id, params }: { id: string; params?: unknown },
    ): Launch | null => {
      const real = resolveAlias(aliases, id);

      return Object.hasOwn(instances, real)
        ? {
            id: real,
            state: instances[real],
            params,
            controller: new AbortController(),
            patch: {},
            live: false,
            settled: false,
          }
        : null;
    },
  });
  // Список запусков раскладывается на отдельные вызовы: вызов эффекта из обработчика
  // остаётся в том же scope.
  const startFx = createEffect(
    (list: readonly { id: string; params?: unknown }[]): void => {
      for (const item of list) {
        void openFx(item);
      }
    },
  );
  const start = startFx.prepend<
    | { id: string; params?: unknown }
    | readonly { id: string; params?: unknown }[]
  >(params => (Array.isArray(params) ? params : [params]));
  const claimed = openFx.doneData.filterMap(launch => launch ?? undefined);

  // Заявка и проверка — одна запись: из нескольких `start` одного экземпляра проходит первая.
  $runs.on(claimed, (runs, launch) => {
    if (Object.hasOwn(runs, launch.id)) {
      return runs;
    }

    launch.live = true;

    return { ...runs, [launch.id]: launch };
  });

  const rollback = ({ id, patch }: Launch): void => {
    if (Object.keys(patch).length > 0) {
      model.update({ id, data: state => revert(state, patch) });
    }
  };

  // Эффекты выполняются после записей такта: к этому моменту заявка уже принята или нет.
  const runFx = createEffect<Launch, Done | typeof SKIPPED, Fail>(launch => {
    if (!launch.live) {
      return SKIPPED;
    }

    // Запись по ходу работы вызывают и вне эффектора — она привязана к scope запуска.
    const write = scopeBind(model.update, { safe: true });
    const update = (data: UpdateParams<State>['data']): void => {
      if (launch.live && !launch.settled) {
        write({ id: launch.id, data });
      }
    };
    const settle = (): void => {
      launch.settled = true;
    };

    const { optimistic } = config;
    const { id, params, patch } = launch;

    if (optimistic !== undefined) {
      model.update({
        id,
        data: current => {
          const next = optimistic(current, params as Params);

          for (const field of Object.keys(next as object)) {
            const before = (current as Record<string, unknown>)[field];
            const after = (next as Record<string, unknown>)[field];

            if (!Object.is(before, after)) {
              patch[field] = { before, after };
            }
          }

          return next;
        },
      });
    }

    const work = config.effect(
      (config.map === undefined
        ? params
        : config.map(
            {
              id,
              state: launch.state as State,
              params: params as Params,
              signal: launch.controller.signal,
              update,
            },
            params as Params,
          )) as EffectParams,
    );

    void work.then(settle, settle);

    return work;
  });

  pipe(claimed, runFx);

  $runs.on(runFx.finally, (runs, { params: launch }) =>
    runs[launch.id] === launch ? without(runs, [launch.id]) : runs,
  );

  // Результат отменённого запуска и пропущенной заявки никуда не идёт.
  const done = runFx.done.filterMap(({ params: launch, result }) =>
    launch.live
      ? {
          id: launch.id,
          params: launch.params as Params,
          result: result as Done,
        }
      : undefined,
  );
  const failedRun = runFx.fail.filterMap(({ params: launch, error }) =>
    launch.live ? { launch, error } : undefined,
  );
  const failed = failedRun.map(({ launch, error }) => ({
    id: launch.id,
    params: launch.params as Params,
    error,
  }));

  if (config.optimistic !== undefined) {
    // Эффект не справился: оптимистичная запись откатывается.
    pipe(
      failedRun.map(({ launch }) => launch),
      createEffect(rollback),
    );
  }

  const resolveFx = attach({
    source: model.$aliases,
    effect: (aliases, ids: string | readonly string[]): Stop => ({
      ids: [
        ...new Set(
          (typeof ids === 'string' ? [ids] : ids).map(id =>
            resolveAlias(aliases, id),
          ),
        ),
      ],
      rollback: true,
      stopped: [],
    }),
  });
  const abort = resolveFx.prepend<string | readonly string[]>(ids => ids);
  const stopRequested = merge([
    resolveFx.doneData,
    // `deleted` перечисляет настоящие id: искать их по алиасам уже не нужно.
    model.deleted.map((ids): Stop => ({ ids, rollback: false, stopped: [] })),
  ]);

  $runs.on(stopRequested, (runs, stop) => {
    const ids = stop.ids.filter(id => Object.hasOwn(runs, id));

    for (const id of ids) {
      runs[id]!.live = false;
      stop.stopped.push(runs[id]!);
    }

    return ids.length === 0 ? runs : without(runs, ids);
  });

  const stopFx = createEffect((stop: Stop): string[] => {
    for (const launch of stop.stopped) {
      launch.controller.abort();

      if (stop.rollback) {
        rollback(launch);
      }
    }

    return stop.stopped.map(launch => launch.id);
  });

  pipe(stopRequested, stopFx);

  // Экземпляр переехал на новый id — запуск переезжает следом.
  $runs.on(model.renamed, (runs, { from, to }) => {
    if (!Object.hasOwn(runs, from) || from === to) {
      return runs;
    }

    const { [from]: launch, ...rest } = runs;

    launch!.id = to;

    return { ...rest, [to]: launch! };
  });

  return {
    start: start as EventCallable<
      TaskStart<Params> | readonly TaskStart<Params>[]
    >,
    abort,
    $pending: $runs.map(runs =>
      Object.fromEntries(Object.keys(runs).map(id => [id, true as const])),
    ),
    done,
    failed,
    aborted: stopFx.doneData.filter({ fn: ids => ids.length > 0 }),
    $aliases: model.$aliases,
    '~kind': 'task',
  };
}
