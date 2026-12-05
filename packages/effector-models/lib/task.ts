import {
  attach,
  createEffect,
  createNode,
  createStore,
  type Effect,
  type Event,
  type EventCallable,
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
}

export interface TaskConfig<State, Params, EffectParams, Done, Fail> {
  /** Эффект, который делает работу. В тестах подменяется как обычно — через `fork`. */
  effect: Effect<EffectParams, Done, Fail>;
  /**
   * Параметры эффекта по запуску. Параметры запуска приходят и вторым аргументом:
   * так их тип достаточно указать один раз — `({ id }, params: Draft) => …`.
   * Без `map` эффект получает `params` как есть.
   */
  map?:
    | ((context: TaskContext<State, Params>, params: Params) => EffectParams)
    | undefined;
}

export type TaskStart<Params> = [Params] extends [void]
  ? { id: string; params?: undefined }
  : { id: string; params: Params };

/**
 * Работа над экземпляром модели: у каждого экземпляра — не больше одного запуска.
 * Если экземпляр удалили, пока работа шла, её результат не доходит ни до `done`,
 * ни до `failed`.
 */
export interface Task<Params, Done, Fail = Error> {
  /** Запускает работу над экземпляром. Пока она идёт, повторный запуск ничего не делает. */
  readonly start: EventCallable<TaskStart<Params>>;
  /** Экземпляры, над которыми идёт работа: `{ [id]: true }`. */
  readonly $pending: Store<Record<string, true>>;
  readonly done: Event<{ id: string; params: Params; result: Done }>;
  readonly failed: Event<{ id: string; params: Params; error: Fail }>;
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
  /** Запуск принят, и его экземпляр на месте. Заявка на занятый экземпляр остаётся `false`. */
  live: boolean;
}

type Runs = Record<string, Launch>;

const without = (runs: Runs, ids: readonly string[]): Runs => {
  const next = { ...runs };

  for (const id of ids) {
    delete next[id];
  }

  return next;
};

// Передаёт каждый вызов как есть. `sample` за такт срабатывает один раз и из нескольких
// вызовов запомнил бы последний — а запусков за такт бывает несколько.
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
  },
): Task<Params, Done, Fail>;
export function task<State, EffectParams, Done, Fail = Error, Params = void>(
  model: TaskTarget<State>,
  config: {
    effect: Effect<EffectParams, Done, Fail>;
    map: (context: TaskContext<State, Params>, params: Params) => EffectParams;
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
        ? { id: real, state: instances[real], params, live: false }
        : null;
    },
  });
  const start = openFx.prepend<{ id: string; params?: unknown }>(
    params => params,
  );
  const claimed = openFx.doneData.filterMap(launch => launch ?? undefined);

  // Заявка и проверка — одна запись: из нескольких `start` одного экземпляра проходит первая.
  $runs.on(claimed, (runs, launch) => {
    if (Object.hasOwn(runs, launch.id)) {
      return runs;
    }

    launch.live = true;

    return { ...runs, [launch.id]: launch };
  });

  // Эффекты выполняются после записей такта: к этому моменту заявка уже принята или нет.
  const runFx = createEffect<Launch, Done | typeof SKIPPED, Fail>(launch => {
    if (!launch.live) {
      return SKIPPED;
    }

    const { id, params } = launch;

    return config.effect(
      (config.map === undefined
        ? params
        : config.map(
            { id, state: launch.state as State, params: params as Params },
            params as Params,
          )) as EffectParams,
    );
  });

  pipe(claimed, runFx);

  $runs.on(runFx.finally, (runs, { params: launch }) =>
    runs[launch.id] === launch ? without(runs, [launch.id]) : runs,
  );

  // Результат запуска, экземпляр которого удалили, и пропущенной заявки никуда не идёт.
  const done = runFx.done.filterMap(({ params: launch, result }) =>
    launch.live
      ? {
          id: launch.id,
          params: launch.params as Params,
          result: result as Done,
        }
      : undefined,
  );
  const failed = runFx.fail.filterMap(({ params: launch, error }) =>
    launch.live
      ? { id: launch.id, params: launch.params as Params, error }
      : undefined,
  );

  // Экземпляр удалили — его запуск больше никому не нужен.
  // `deleted` перечисляет настоящие id: искать их по алиасам не нужно.
  $runs.on(model.deleted, (runs, deleted) => {
    const ids = deleted.filter(id => Object.hasOwn(runs, id));

    for (const id of ids) {
      runs[id]!.live = false;
    }

    return ids.length === 0 ? runs : without(runs, ids);
  });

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
    start: start as EventCallable<TaskStart<Params>>,
    $pending: $runs.map(runs =>
      Object.fromEntries(Object.keys(runs).map(id => [id, true as const])),
    ),
    done,
    failed,
    $aliases: model.$aliases,
    '~kind': 'task',
  };
}
