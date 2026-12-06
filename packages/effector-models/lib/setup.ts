import {
  attach,
  clearNode,
  combine,
  createEffect,
  createEvent,
  createNode,
  createStore,
  type Effect,
  type Event,
  type EventCallable,
  is,
  type Node,
  sample,
  scopeBind,
  type Store,
  withRegion,
} from 'effector';
import * as effector from 'effector';

// `withFactory` добавляет префикс к sid юнитов, созданных внутри функции. Это та же
// функция, вызовы которой вставляет плагин Effector для фабрик; в типах её нет.
const { withFactory } = effector as unknown as {
  withFactory: <Result>(config: { sid: string; fn: () => Result }) => Result;
};

/**
 * Sid, который плагин Effector дал вызову фабрики, или `null`, если плагина нет.
 * Плагин оборачивает вызовы функций из пакетов, перечисленных в его опции `factories`,
 * в `withFactory({ sid, fn })`; внутри такого вызова sid юнитов получают этот префикс.
 */
export function factorySid(): string | null {
  const mark = '~';
  const $probe = createStore(null, { sid: mark, serialize: 'ignore' });
  const sid = $probe.sid ?? mark;

  clearNode($probe);

  return sid === mark ? null : sid.slice(0, -(mark.length + 1));
}

/** Параметры коллекции экземпляров. */
export interface KeyedOptions {
  /**
   * `'ignore'` — коллекцию не сериализовать: её ключи и свод состояний не попадают
   * в `serialize` и не приходят из `fork({ values })`. Так поступают с тем, что живёт
   * только во время работы, — например, с запусками эффектов. Сторы самих экземпляров
   * это не затрагивает: у стора с sid сериализация задаётся там, где он создан.
   */
  serialize?: 'ignore';
  /**
   * Уничтожать юниты экземпляра, когда его убирают из коллекции. По умолчанию `true`:
   * убранный экземпляр перестаёт реагировать на что-либо, а добавленный снова начинает
   * с начального состояния. Юниты общие для всех scope, поэтому уничтожаются они,
   * только когда ключ не добавлен больше ни в одном scope. `false` оставляет юниты
   * до явного `destroy(key)`.
   */
  destroyOnRemove?: boolean;
}

/** Параметры модели с интерфейсом. */
export interface SetupOptions extends KeyedOptions {
  /**
   * Уникальное имя: из него строятся sid коллекции. Необязательно, если sid даёт
   * плагин Effector или если коллекцию не нужно сериализовать.
   */
  name?: string;
}

/** Интерфейс модели: то, что вернула функция описания, — любые юниты. */
export type ModelApi = Record<string, unknown>;

/** Что описание знает о своём экземпляре. */
export interface SetupContext {
  /** Ключ экземпляра в коллекции; у единственного экземпляра — `null`. */
  readonly key: string | null;
  /**
   * Экземпляр уходит: его убрали из коллекции или завершился эффект, который им
   * владеет. По этому событию описание останавливает свои процессы — запросы,
   * таймеры, подписки. Откат сюда не кладут: событие срабатывает и при успехе.
   * У единственного экземпляра не срабатывает.
   */
  readonly removed: Event<void>;
  /**
   * Экземпляр есть в коллекции текущего scope. Юниты экземпляра общие для всех scope,
   * поэтому событие снаружи доходит до них и там, где такого ключа нет, и после
   * удаления. Подписку на внешнее событие ограничивают этим стором:
   * `sample({ clock: outside, filter: $active, target })`.
   * У единственного экземпляра всегда `true`.
   */
  readonly $active: Store<boolean>;
}

// Параметр вызываемого юнита; у юнита без параметра он необязателен.
type CallParams<Params> = [Params] extends [void]
  ? { key: string; params?: undefined }
  : { key: string; params: Params };

type KeyedCall<Params> = EventCallable<
  CallParams<Params> | readonly CallParams<Params>[]
>;

/** Вызываемые юниты интерфейса, адресованные экземпляру по ключу. */
export type KeyedApi<Api> = {
  readonly [
    K in keyof Api as Api[K] extends EventCallable<any> | Effect<any, any, any>
      ? K
      : never
  ]: Api[K] extends EventCallable<infer Params>
    ? KeyedCall<Params>
    : Api[K] extends Effect<infer Params, any, any>
      ? KeyedCall<Params>
      : never;
};

/** События интерфейса со всех экземпляров сразу: срабатывание и ключ экземпляра. */
export type KeyedEvents<Api> = {
  readonly [
    K in keyof Api as Api[K] extends Event<any> ? K : never
  ]: Api[K] extends Event<infer Payload>
    ? Event<{ key: string; payload: Payload }>
    : never;
};

/** Состояние экземпляра: значения сторов его интерфейса под теми же именами. */
export type InstanceState<Api> = {
  readonly [
    K in keyof Api as Api[K] extends Store<any> ? K : never
  ]: Api[K] extends Store<infer Value> ? Value : never;
};

// Юнит интерфейса как функция, привязанная к scope запуска.
type BoundUnit<Unit> =
  Unit extends Effect<infer Params, infer Done, any>
    ? (params: Params) => Promise<Done>
    : Unit extends EventCallable<infer Params>
      ? (params: Params) => void
      : never;

/** Экземпляр, поднятый на время работы эффекта, — каким его видит обработчик. */
export interface Run<Api> {
  /** Ключ экземпляра: уникален для каждого вызова эффекта. */
  readonly key: string;
  /**
   * Вызываемые юниты экземпляра. Привязаны к scope запуска: их можно вызывать
   * и после `await`, и из колбэков.
   */
  readonly api: {
    readonly [UnitName in keyof KeyedApi<Api>]: BoundUnit<
      Api[UnitName & keyof Api]
    >;
  };
  /**
   * Ждёт следующего срабатывания события экземпляра и отдаёт его payload — так
   * работающий эффект получает ответ снаружи. Если экземпляр убрали из коллекции,
   * ожидание завершается ошибкой с именем `AbortError`.
   */
  readonly once: <EventName extends keyof KeyedEvents<Api>>(
    event: EventName,
  ) => Promise<
    KeyedEvents<Api>[EventName] extends Event<{
      key: string;
      payload: infer Payload;
    }>
      ? Payload
      : never
  >;
  /**
   * Текущее состояние экземпляра: значения сторов его интерфейса. `undefined`, если
   * экземпляр уже убрали из коллекции.
   */
  readonly state: () => Promise<InstanceState<Api> | undefined>;
  /** Отменяется, когда экземпляр убирают из коллекции раньше, чем эффект завершился. */
  readonly signal: AbortSignal;
  /**
   * Выполняет функцию в scope запуска — в любой момент, в том числе после `await`.
   * Внутри неё вызывают что угодно: события и эффекты других моделей, вложенные
   * `effect` и `spawn`. Возвращает результат функции.
   */
  readonly call: <Result>(
    fn: () => Result | Promise<Result>,
  ) => Promise<Result>;
}

/** Эффекты интерфейса как операции над экземпляром, который живёт один вызов. */
export type SpawnApi<Api> = {
  readonly [
    FxName in keyof Api as Api[FxName] extends Effect<any, any, any>
      ? FxName
      : never
  ]: Api[FxName] extends Effect<infer Params, infer Done, any>
    ? (params: Params) => Promise<Done>
    : never;
};

/** Коллекция экземпляров модели по ключу. */
export interface Keyed<Api> {
  readonly name: string;
  /** Ключи экземпляров в порядке добавления. */
  readonly $keys: Store<string[]>;
  /**
   * Состояния всех экземпляров коллекции по ключу — для списков, фильтров и сводных
   * значений. Экземпляр, который не менялся, сохраняет ссылку.
   */
  readonly $instances: Store<Record<string, InstanceState<Api>>>;
  /** Добавляет экземпляры; существующий ключ пропускается. */
  readonly add: EventCallable<string | readonly string[]>;
  /**
   * Убирает экземпляры из коллекции: каждый узнаёт об этом по событию `removed`
   * из своего описания, после чего его юниты уничтожаются — если ключ не добавлен
   * больше ни в одном scope. С `destroyOnRemove: false` юниты остаются до `destroy`.
   */
  readonly remove: EventCallable<string | readonly string[]>;
  /** Факт: ключи экземпляров, которые были в коллекции и убраны. */
  readonly removed: Event<string[]>;
  /**
   * Интерфейс одного экземпляра: те же юниты, что вернула функция описания. Юниты
   * создаются при добавлении ключа или при первом обращении — так их получает и
   * экземпляр, пришедший из `fork({ values })`; состояние живёт в scope. Для ключа,
   * юниты которого уже уничтожены, бросает ошибку: его сначала добавляют снова.
   */
  readonly instance: (key: string) => Api;
  /**
   * Вызываемые юниты интерфейса для статического графа: `api.submit({ key, params })`
   * или список таких вызовов. Вызов по ключу, которого нет в коллекции, ничего не делает.
   */
  readonly api: KeyedApi<Api>;
  /** События интерфейса со всех экземпляров: `{ key, payload }`. */
  readonly any: KeyedEvents<Api>;
  /**
   * Уничтожает юниты экземпляра вручную — для коллекции с `destroyOnRemove: false`.
   * Вызывайте, когда ключ больше не нужен ни в одном scope: юниты общие для всех scope.
   */
  readonly destroy: (key: string) => void;
  /**
   * Эффект, который владеет экземпляром: на каждый вызов поднимается свой экземпляр,
   * обработчик работает с ним, а когда эффект завершается — успехом или ошибкой, —
   * экземпляр убирается и его юниты уничтожаются. Пока эффект идёт, его экземпляр
   * виден в `$keys` и `$instances`, а снаружи ему отвечают через `api`.
   */
  readonly effect: <Params = void, Done = void>(
    handler: (run: Run<Api>, params: Params) => Done | Promise<Done>,
  ) => Effect<Params, Awaited<Done>>;
  /**
   * Эффекты интерфейса, вызванные на экземпляре, который живёт один вызов:
   * `spawn.loadFx(params)` поднимает экземпляр, запускает его эффект и, когда тот
   * завершился, убирает экземпляр и уничтожает его юниты. Вызывают внутри
   * обработчика обычного эффекта — так экземпляр попадает в его scope:
   *
   * ```ts
   * const loadTodoFx = createEffect((id: string) => Queries.spawn.loadFx(id));
   * ```
   */
  readonly spawn: SpawnApi<Api>;
  readonly '~kind': 'keyed';
}

/**
 * Описание модели: единица с интерфейсом. Само ничего не создаёт — его запускают
 * в одном экземпляре (`single`) или в коллекции по ключу (`keyed`).
 */
export interface ModelSetup<Api> {
  /** Один экземпляр: юниты создаются на месте вызова, на уровне модуля. */
  readonly single: (name: string) => Api;
  /** Коллекция экземпляров по ключу. */
  readonly keyed: (name: string, options?: KeyedOptions) => Keyed<Api>;
  readonly '~kind': 'setup';
}

/** Модель, описанная функцией и сразу запущенная как коллекция с данным именем. */
export type NamedModel<Api> = Keyed<Api> &
  Pick<ModelSetup<Api>, 'single' | 'keyed'>;

interface Instance<Api> {
  region: Node;
  api: Api;
  removed: EventCallable<void>;
  /** Отправляет текущее состояние экземпляра в сводный стор. */
  sync?: EventCallable<void>;
}

interface Call {
  key: string;
  params?: unknown;
}

const toList = (keys: string | readonly string[]): readonly string[] =>
  typeof keys === 'string' ? [keys] : keys;

/**
 * Модель как единица с интерфейсом: внутри функции — любые юниты и логика,
 * наружу — то, что она вернула.
 */
export function setup<Api extends ModelApi>(
  create: (context: SetupContext) => Api,
): ModelSetup<Api> {
  // Запуск описания: его юниты и событие, которым коллекция сообщает об удалении.
  const run = (
    sid: string,
    key: string | null,
    $keys?: Store<string[]>,
  ): { api: Api; removed: EventCallable<void> } =>
    withFactory({
      sid,
      fn: () => {
        const removed = createEvent<void>();
        let $active: Store<boolean> | undefined;

        return {
          api: create({
            key,
            removed,
            // Нужен не каждому описанию: создаётся при первом обращении.
            get $active() {
              $active ??=
                $keys === undefined || key === null
                  ? createStore(true, { serialize: 'ignore' })
                  : $keys.map(keys => keys.includes(key));

              return $active;
            },
          }),
          removed,
        };
      },
    });

  const single = (name: string): Api =>
    run(`effector-models:${name}`, null).api;

  const keyed = (name: string, options: KeyedOptions = {}): Keyed<Api> => {
    // Sid остаётся и у несериализуемой коллекции: из него строятся sid экземпляров.
    const serialize =
      options.serialize === 'ignore' ? { serialize: 'ignore' as const } : {};
    const $keys = createStore<string[]>([], {
      sid: `effector-models:${name}:keys`,
      name: `${name}/$keys`,
      ...serialize,
    });
    const add = createEvent<string | readonly string[]>({
      name: `${name}/add`,
    });
    const cache = new Map<string, Instance<Api>>();
    // Коллекцию могут создать внутри другого описания. Её экземпляры появляются позже,
    // уже вне того вызова, поэтому путь sid и регион родителя запоминаются здесь:
    // иначе sid экземпляров у разных родителей совпали бы, а юниты пережили бы родителя.
    const sidBase = $keys.sid!.slice(0, -':keys'.length);
    const home = createNode({ regional: true });

    // Интерфейс известен до первого экземпляра: пробный запуск описания, юниты
    // которого сразу уничтожаются.
    const probe = createNode({ regional: true });
    const shape = withRegion(probe, () => run('probe', null, $keys).api);
    const names = Object.keys(shape);
    const callable = names.filter(
      field =>
        is.effect(shape[field]) ||
        (is.event(shape[field]) && is.targetable(shape[field])),
    );
    const emitting = names.filter(field => is.event(shape[field]));
    const stateful = names.filter(field => is.store(shape[field]));
    // Состояние экземпляра, пока его юниты ещё ничего не сообщили.
    const initialState = Object.fromEntries(
      stateful.map(field => [
        field,
        (shape[field] as Store<unknown>).defaultState,
      ]),
    );

    clearNode(probe, { deep: true });

    const anyEvents = Object.fromEntries(
      emitting.map(field => [
        field,
        createEvent<{ key: string; payload: unknown }>({
          name: `${name}/any.${field}`,
        }),
      ]),
    );

    const materialize = (key: string): Instance<Api> => {
      const known = cache.get(key);

      if (known !== undefined) {
        return known;
      }

      const region = withRegion(home, () => createNode({ regional: true }));
      const made = withRegion(region, () => {
        const units = run(`${sidBase}:${key}`, key, $keys);

        // Каждое срабатывание события экземпляра уходит в общее событие с ключом.
        // Узел, а не `sample`: `sample` за такт помнит только последний вызов.
        for (const field of emitting) {
          createNode({
            parent: [units.api[field] as Event<unknown>],
            child: [
              anyEvents[field]!.prepend((payload: unknown) => ({
                key,
                payload,
              })),
            ],
          });
        }

        return units;
      });
      const instance: Instance<Api> = { region, ...made };

      cache.set(key, instance);

      if (stateful.length > 0) {
        track(key, instance);
      }

      return instance;
    };

    // Сводный стор: экземпляры сообщают в него состояние с момента создания.
    // Ленивым он быть не может — состояние, изменённое до подключения, в него бы не попало.
    type States = Record<string, Record<string, unknown>>;
    const stateSet = createEvent<{
      key: string;
      state: Record<string, unknown>;
    }>({ name: `${name}/stateSet` });

    const track = (key: string, instance: Instance<Api>): void => {
      withRegion(instance.region, () => {
        const sync = createEvent<void>();
        const $state = combine(
          Object.fromEntries(
            stateful.map(field => [
              field,
              instance.api[field] as Store<unknown>,
            ]),
          ),
        );

        // Здесь нужно последнее состояние такта, а не каждый вызов — это и делает `sample`.
        sample({
          clock: [sync, $state],
          source: $state,
          fn: state => ({ key, state }),
          target: stateSet,
        });

        instance.sync = sync;
      });
    };

    // Экземпляр узнаёт об удалении, пока его ключ ещё в коллекции: так он успевает
    // остановить свои процессы через собственные юниты.
    const destroyOnRemove = options.destroyOnRemove ?? true;
    // В скольких scope ключ добавлен. Юниты общие, поэтому уничтожать их можно,
    // только когда ключ не нужен больше нигде.
    const owners = new Map<string, number>();
    // Ключи, юниты которых уничтожены и которые с тех пор не добавляли:
    // `instance(key)` для них не создаёт юниты заново.
    const destroyed = new Set<string>();
    // Какие ключи этот scope уже посчитал.
    const $counted = createStore<string[]>([], {
      name: `${name}/$counted`,
      serialize: 'ignore',
    });

    const removeFx = attach({
      source: { keys: $keys, counted: $counted },
      effect: (
        { keys, counted },
        removed: string | readonly string[],
      ): string[] => {
        const gone = [...new Set(toList(removed))].filter(key =>
          keys.includes(key),
        );

        for (const key of gone) {
          cache.get(key)?.removed();
          // Эффект, который владеет экземпляром, узнаёт, что его убрали снаружи.
          stop(key);

          if (counted.includes(key)) {
            owners.set(key, (owners.get(key) ?? 1) - 1);
          }
        }

        if (destroyOnRemove) {
          // После того как экземпляр обработал `removed`: его описание успевает
          // остановить свои процессы. Ключ, добавленный за это время снова, остаётся.
          queueMicrotask(() => {
            for (const key of gone) {
              if ((owners.get(key) ?? 0) <= 0) {
                owners.delete(key);
                destroy(key);
              }
            }
          });
        }

        return gone;
      },
    });
    const remove = removeFx.prepend<string | readonly string[]>(keys => keys);
    const removed = removeFx.doneData.filter({ fn: gone => gone.length > 0 });

    // Всё, что сообщили экземпляры, — в том числе убранные из коллекции.
    const $reported = createStore<States>(
      {},
      {
        sid: `effector-models:${name}:instances`,
        name: `${name}/$reported`,
        ...serialize,
      },
    )
      .on(stateSet, (states, { key, state }) => ({ ...states, [key]: state }))
      .on(removed, (states, gone) => {
        const next = { ...states };

        for (const key of gone) {
          delete next[key];
        }

        return next;
      });
    const $instances = combine($keys, $reported, (keys, reported) =>
      Object.fromEntries(
        keys.map(key => [
          key,
          Object.hasOwn(reported, key) ? reported[key]! : initialState,
        ]),
      ),
    );

    $keys
      .on(add, (keys, added) => {
        const fresh = [...new Set(toList(added))].filter(
          key => !keys.includes(key),
        );

        return fresh.length === 0 ? keys : [...keys, ...fresh];
      })
      .on(removed, (keys, gone) => keys.filter(key => !gone.includes(key)));

    // Юниты добавленных экземпляров создаются сразу: так до них доходят и события,
    // на которые описание подписалось снаружи.
    const materializeFx = attach({
      source: $counted,
      effect: (counted, keys: string | readonly string[]): string[] => {
        const fresh = [...new Set(toList(keys))].filter(
          key => !counted.includes(key),
        );

        for (const key of fresh) {
          owners.set(key, (owners.get(key) ?? 0) + 1);
        }

        for (const key of toList(keys)) {
          destroyed.delete(key);
          // Состояние экземпляра могло остаться в scope с прошлого раза.
          materialize(key).sync?.();
        }

        return fresh;
      },
    });

    createNode({ parent: [add], child: [materializeFx] });
    $counted
      .on(materializeFx.doneData, (counted, fresh) =>
        fresh.length === 0 ? counted : [...counted, ...fresh],
      )
      .on(removed, (counted, gone) =>
        counted.filter(key => !gone.includes(key)),
      );

    const api = Object.fromEntries(
      callable.map(field => {
        const callFx = attach({
          source: $keys,
          effect: (keys, calls: Call | readonly Call[]): void => {
            const list = Array.isArray(calls)
              ? (calls as readonly Call[])
              : [calls as Call];

            for (const { key, params } of list) {
              if (keys.includes(key)) {
                void (
                  materialize(key).api[field] as (params: unknown) => unknown
                )(params);
              }
            }
          },
        });

        return [
          field,
          callFx.prepend((calls: Call | readonly Call[]) => calls),
        ];
      }),
    );

    const destroy = (key: string): void => {
      const known = cache.get(key);

      if (known !== undefined) {
        clearNode(known.region, { deep: true });
        cache.delete(key);

        if ((owners.get(key) ?? 0) <= 0) {
          destroyed.add(key);
        }
      }
    };

    // Запуски эффектов, владеющих экземплярами. Ключ запуска уникален для вызова,
    // поэтому сведения о нём можно держать вне scope: чужой scope его не увидит.
    interface Live {
      controller: AbortController;
      waiters: Map<
        string,
        {
          resolve: (payload: unknown) => void;
          reject: (error: Error) => void;
        }[]
      >;
    }
    const live = new Map<string, Live>();
    let runs = 0;
    const gone = (): Error => {
      const error = new Error('The instance was removed');

      error.name = 'AbortError';

      return error;
    };
    const stop = (key: string): void => {
      const run = live.get(key);

      if (run === undefined) {
        return;
      }

      live.delete(key);
      run.controller.abort();

      for (const list of run.waiters.values()) {
        for (const { reject } of list) {
          reject(gone());
        }
      }
    };

    // Ожидание `run.once` разрешается эффектом, подключённым к графу, а не `.watch`.
    const resolveFx = createEffect(
      ({
        field,
        key,
        payload,
      }: {
        field: string;
        key: string;
        payload: unknown;
      }) => {
        const list = live.get(key)?.waiters.get(field);

        if (list !== undefined) {
          live.get(key)!.waiters.delete(field);
          list.forEach(({ resolve }) => resolve(payload));
        }
      },
    );

    for (const field of emitting) {
      createNode({
        parent: [anyEvents[field]!],
        child: [
          resolveFx.prepend(
            ({ key, payload }: { key: string; payload: unknown }) => ({
              field,
              key,
              payload,
            }),
          ),
        ],
      });
    }

    const readFx = attach({
      source: $instances,
      effect: (instances, key: string) => instances[key],
    });
    // Вызов внутри обработчика эффекта остаётся в его scope: так запуск вызывает
    // чужие юниты и вложенные запуски и после `await`.
    const callFx = createEffect((fn: () => unknown) => fn());

    // Поднимает экземпляр на время работы `body` и убирает его следом. Вызывается
    // синхронно внутри обработчика эффекта: тогда всё привязывается к его scope.
    const during = async <Result>(
      body: (
        run: Run<Api>,
        instance: Instance<Api>,
      ) => Result | Promise<Result>,
    ): Promise<Result> => {
      const key = `${name}#${(runs += 1)}`;
      // Всё, что понадобится после первого `await`, привязывается к scope заранее.
      const removeBound = scopeBind(remove, { safe: true });
      const read = scopeBind(readFx, { safe: true });
      const call = scopeBind(callFx, { safe: true });
      const instance = materialize(key);
      const controller = new AbortController();
      const state: Live = { controller, waiters: new Map() };

      live.set(key, state);
      add(key);

      const run: Run<Api> = {
        key,
        api: Object.fromEntries(
          callable.map(field => [
            field,
            scopeBind(instance.api[field] as EventCallable<unknown>, {
              safe: true,
            }),
          ]),
        ) as Run<Api>['api'],
        once: event =>
          new Promise((resolve, reject) => {
            if (!live.has(key)) {
              reject(gone());

              return;
            }

            const field = event as string;
            const list = state.waiters.get(field) ?? [];

            list.push({
              resolve: resolve as (payload: unknown) => void,
              reject,
            });
            state.waiters.set(field, list);
          }),
        state: () => read(key) as Promise<InstanceState<Api> | undefined>,
        signal: controller.signal,
        call: fn => call(fn) as Promise<never>,
      };

      try {
        return await body(run, instance);
      } finally {
        live.delete(key);
        removeBound(key);
        destroy(key);
        // Ключ запуска больше не встретится: помнить его незачем.
        destroyed.delete(key);
      }
    };

    const effect = <Params, Done>(
      handler: (run: Run<Api>, params: Params) => Done | Promise<Done>,
    ): Effect<Params, Awaited<Done>> =>
      createEffect((params: Params) =>
        during(run => handler(run, params)),
      ) as unknown as Effect<Params, Awaited<Done>>;

    const spawn = Object.fromEntries(
      names
        .filter(field => is.effect(shape[field]))
        .map(field => [
          field,
          (params: unknown) =>
            during(run =>
              (run.api as Record<string, (params: unknown) => unknown>)[field]!(
                params,
              ),
            ),
        ]),
    ) as SpawnApi<Api>;

    return {
      name,
      $keys,
      $instances: $instances as Store<Record<string, InstanceState<Api>>>,
      add,
      remove,
      removed,
      instance: key => {
        if (destroyed.has(key)) {
          throw new Error(
            `${name}: the units of the instance "${key}" are destroyed. ` +
              'Add the key again before reading the instance.',
          );
        }

        return materialize(key).api;
      },
      api: api as KeyedApi<Api>,
      any: anyEvents as unknown as KeyedEvents<Api>,
      destroy,
      effect,
      spawn,
      '~kind': 'keyed',
    };
  };

  return { single, keyed, '~kind': 'setup' };
}
