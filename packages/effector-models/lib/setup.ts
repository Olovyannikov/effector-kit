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
  type Store,
  withRegion,
} from 'effector';
import * as effector from 'effector';

// `withFactory` добавляет префикс к sid юнитов, созданных внутри функции. Это та же
// функция, вызовы которой вставляет плагин Effector для фабрик; в типах её нет.
const { withFactory } = effector as unknown as {
  withFactory: <Result>(config: { sid: string; fn: () => Result }) => Result;
};

/** Интерфейс модели: то, что вернула функция описания, — любые юниты. */
export type ModelApi = Record<string, unknown>;

/** Что описание знает о своём экземпляре. */
export interface SetupContext {
  /** Ключ экземпляра в коллекции; у единственного экземпляра — `null`. */
  readonly key: string | null;
  /**
   * Экземпляр убирают из коллекции. По этому событию описание останавливает свои
   * процессы: запросы, таймеры, подписки. У единственного экземпляра не срабатывает.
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

/** Коллекция экземпляров модели по ключу. */
export interface Keyed<Api> {
  readonly name: string;
  /** Ключи экземпляров в порядке добавления. */
  readonly $keys: Store<string[]>;
  /**
   * Состояния всех экземпляров коллекции по ключу — для списков, фильтров и сводных
   * значений. Экземпляр, который не менялся, сохраняет ссылку. Стор создаётся при
   * первом обращении: объявляйте его на уровне модуля.
   */
  readonly $instances: Store<Record<string, InstanceState<Api>>>;
  /** Добавляет экземпляры; существующий ключ пропускается. */
  readonly add: EventCallable<string | readonly string[]>;
  /**
   * Убирает экземпляры из коллекции: каждый узнаёт об этом по событию `removed`
   * из своего описания. Юниты остаются до `destroy`.
   */
  readonly remove: EventCallable<string | readonly string[]>;
  /** Факт: ключи экземпляров, которые были в коллекции и убраны. */
  readonly removed: Event<string[]>;
  /**
   * Интерфейс одного экземпляра: те же юниты, что вернула функция описания. Юниты
   * создаются при первом обращении и дальше берутся из кэша; состояние живёт в scope.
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
   * Уничтожает юниты экземпляра. Вызывайте, когда ключ больше не нужен ни в одном
   * scope: юниты общие для всех scope, поэтому `remove` их не трогает.
   */
  readonly destroy: (key: string) => void;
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
  readonly keyed: (name: string) => Keyed<Api>;
  readonly '~kind': 'setup';
}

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

  const keyed = (name: string): Keyed<Api> => {
    const $keys = createStore<string[]>([], {
      sid: `effector-models:${name}:keys`,
      name: `${name}/$keys`,
    });
    const add = createEvent<string | readonly string[]>({
      name: `${name}/add`,
    });
    const cache = new Map<string, Instance<Api>>();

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

      const region = createNode({ regional: true });
      const made = withRegion(region, () => {
        const units = run(`effector-models:${name}:${key}`, key, $keys);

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

      if (tracking !== undefined) {
        track(key, instance, tracking);
      }

      return instance;
    };

    // Сводный стор нужен не всем, а стоит памяти на каждый экземпляр: он создаётся
    // при первом обращении, и с этого момента экземпляры сообщают в него состояние.
    type States = Record<string, Record<string, unknown>>;
    interface Tracking {
      stateSet: EventCallable<{ key: string; state: Record<string, unknown> }>;
      $instances: Store<States>;
    }
    let tracking: Tracking | undefined;

    const track = (
      key: string,
      instance: Instance<Api>,
      { stateSet }: Tracking,
    ): void => {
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

    const startTracking = (): Tracking => {
      const stateSet = createEvent<{
        key: string;
        state: Record<string, unknown>;
      }>({ name: `${name}/stateSet` });
      // Всё, что сообщили экземпляры, — в том числе убранные из коллекции.
      const $reported = createStore<States>(
        {},
        {
          sid: `effector-models:${name}:instances`,
          name: `${name}/$reported`,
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
      const started = { stateSet, $instances };

      for (const [key, instance] of cache) {
        track(key, instance, started);
      }

      return started;
    };

    // Экземпляр узнаёт об удалении, пока его ключ ещё в коллекции: так он успевает
    // остановить свои процессы через собственные юниты.
    const removeFx = attach({
      source: $keys,
      effect: (keys, removed: string | readonly string[]): string[] => {
        const gone = [...new Set(toList(removed))].filter(key =>
          keys.includes(key),
        );

        for (const key of gone) {
          cache.get(key)?.removed();
        }

        return gone;
      },
    });
    const remove = removeFx.prepend<string | readonly string[]>(keys => keys);
    const removed = removeFx.doneData.filter({ fn: gone => gone.length > 0 });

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
    const materializeFx = createEffect((keys: string | readonly string[]) => {
      for (const key of toList(keys)) {
        // Состояние экземпляра могло остаться в scope с прошлого раза.
        materialize(key).sync?.();
      }
    });

    createNode({ parent: [add], child: [materializeFx] });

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

    return {
      name,
      $keys,
      get $instances() {
        tracking ??= startTracking();

        return tracking.$instances as Store<Record<string, InstanceState<Api>>>;
      },
      add,
      remove,
      removed,
      instance: key => materialize(key).api,
      api: api as KeyedApi<Api>,
      any: anyEvents as unknown as KeyedEvents<Api>,
      destroy: key => {
        const known = cache.get(key);

        if (known !== undefined) {
          clearNode(known.region, { deep: true });
          cache.delete(key);
        }
      },
      '~kind': 'keyed',
    };
  };

  return { single, keyed, '~kind': 'setup' };
}
