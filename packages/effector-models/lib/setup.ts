import {
  attach,
  clearNode,
  createEffect,
  createEvent,
  createNode,
  createStore,
  type Effect,
  type Event,
  type EventCallable,
  is,
  type Node,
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

// Параметр вызываемого юнита; у юнита без параметра он необязателен.
type CallParams<Params> = [Params] extends [void]
  ? { key: string; params?: undefined }
  : { key: string; params: Params };

/** Вызываемые юниты интерфейса, адресованные экземпляру по ключу. */
export type KeyedApi<Api> = {
  readonly [
    K in keyof Api as Api[K] extends EventCallable<any> | Effect<any, any, any>
      ? K
      : never
  ]: Api[K] extends EventCallable<infer Params>
    ? EventCallable<CallParams<Params>>
    : Api[K] extends Effect<infer Params, any, any>
      ? EventCallable<CallParams<Params>>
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

/** Коллекция экземпляров модели по ключу. */
export interface Keyed<Api> {
  readonly name: string;
  /** Ключи экземпляров в порядке добавления. */
  readonly $keys: Store<string[]>;
  /** Добавляет экземпляры; существующий ключ пропускается. */
  readonly add: EventCallable<string | readonly string[]>;
  /** Убирает экземпляры из коллекции. Юниты остаются до `destroy`. */
  readonly remove: EventCallable<string | readonly string[]>;
  /**
   * Интерфейс одного экземпляра: те же юниты, что вернула функция описания. Юниты
   * создаются при первом обращении и дальше берутся из кэша; состояние живёт в scope.
   */
  readonly instance: (key: string) => Api;
  /**
   * Вызываемые юниты интерфейса для статического графа: `api.submit({ key, params })`.
   * Вызов по ключу, которого нет в коллекции, ничего не делает.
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
}

const toList = (keys: string | readonly string[]): readonly string[] =>
  typeof keys === 'string' ? [keys] : keys;

/**
 * Модель как единица с интерфейсом: внутри функции — любые юниты и логика,
 * наружу — то, что она вернула.
 */
export function setup<Api extends ModelApi>(
  create: () => Api,
): ModelSetup<Api> {
  const single = (name: string): Api =>
    withFactory({ sid: `effector-models:${name}`, fn: create });

  const keyed = (name: string): Keyed<Api> => {
    const $keys = createStore<string[]>([], {
      sid: `effector-models:${name}:keys`,
      name: `${name}/$keys`,
    });
    const add = createEvent<string | readonly string[]>({
      name: `${name}/add`,
    });
    const remove = createEvent<string | readonly string[]>({
      name: `${name}/remove`,
    });
    const cache = new Map<string, Instance<Api>>();

    // Интерфейс известен до первого экземпляра: пробный запуск описания, юниты
    // которого сразу уничтожаются.
    const probe = createNode({ regional: true });
    const shape = withRegion(probe, create);
    const names = Object.keys(shape);
    const callable = names.filter(
      field =>
        is.effect(shape[field]) ||
        (is.event(shape[field]) && is.targetable(shape[field])),
    );
    const emitting = names.filter(field => is.event(shape[field]));

    clearNode(probe, { deep: true });

    const anyEvents = Object.fromEntries(
      emitting.map(field => [
        field,
        createEvent<{ key: string; payload: unknown }>({
          name: `${name}/any.${field}`,
        }),
      ]),
    );

    const instance = (key: string): Api => {
      const known = cache.get(key);

      if (known !== undefined) {
        return known.api;
      }

      const region = createNode({ regional: true });
      const api = withRegion(region, () => {
        const units = withFactory({
          sid: `effector-models:${name}:${key}`,
          fn: create,
        });

        // Каждое срабатывание события экземпляра уходит в общее событие с ключом.
        // Узел, а не `sample`: `sample` за такт помнит только последний вызов.
        for (const field of emitting) {
          createNode({
            parent: [units[field] as Event<unknown>],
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

      cache.set(key, { region, api });

      return api;
    };

    $keys
      .on(add, (keys, added) => {
        const fresh = [...new Set(toList(added))].filter(
          key => !keys.includes(key),
        );

        return fresh.length === 0 ? keys : [...keys, ...fresh];
      })
      .on(remove, (keys, removed) => {
        const gone = toList(removed);
        const next = keys.filter(key => !gone.includes(key));

        return next.length === keys.length ? keys : next;
      });

    // Юниты добавленных экземпляров создаются сразу: так до них доходят и события,
    // на которые описание подписалось снаружи.
    const materializeFx = createEffect((keys: string | readonly string[]) => {
      toList(keys).forEach(instance);
    });

    createNode({ parent: [add], child: [materializeFx] });

    const api = Object.fromEntries(
      callable.map(field => {
        const callFx = attach({
          source: $keys,
          effect: (
            keys,
            { key, params }: { key: string; params?: unknown },
          ): void => {
            if (keys.includes(key)) {
              void (instance(key)[field] as (params: unknown) => unknown)(
                params,
              );
            }
          },
        });

        return [
          field,
          callFx.prepend((call: { key: string; params?: unknown }) => call),
        ];
      }),
    );

    return {
      name,
      $keys,
      add,
      remove,
      instance,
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
