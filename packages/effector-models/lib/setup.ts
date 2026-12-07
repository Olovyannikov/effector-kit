import { type At, type AtId, atOf } from './at';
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

/** Параметры экземпляров модели. */
export interface ModelOptions {
  /**
   * `'ignore'` — экземпляры не сериализовать: их id и свод состояний не попадают
   * в `serialize` и не приходят из `fork({ values })`. Так поступают с тем, что живёт
   * только во время работы, — например, с запусками эффектов. Сторы самих экземпляров
   * это не затрагивает: у стора с sid сериализация задаётся там, где он создан.
   */
  serialize?: 'ignore';
  /**
   * Уничтожать юниты экземпляра, когда его удаляют из модели. По умолчанию `true`:
   * удалённый экземпляр перестаёт реагировать на что-либо, а созданный снова начинает
   * с начального состояния. Юниты общие для всех scope, поэтому уничтожаются они,
   * только когда экземпляр не создан больше ни в одном scope. `false` оставляет юниты
   * до явного `destroy(id)`.
   */
  destroyOnDelete?: boolean;
}

/** Параметры модели. */
export interface SetupOptions extends ModelOptions {
  /**
   * Уникальное имя: из него строятся sid модели. Необязательно, если sid даёт
   * плагин Effector или если модель не нужно сериализовать.
   */
  name?: string;
}

/** Интерфейс модели: то, что вернула функция описания, — любые юниты. */
export type ModelApi = Record<string, unknown>;

/** Что описание знает о своём экземпляре. */
export interface SetupContext {
  /** Id экземпляра в модели; у единственного экземпляра — `null`. */
  readonly id: string | null;
  /**
   * Экземпляр удаляют из модели — командой `delete` или потому, что завершился
   * эффект, который им владеет. По этому событию описание останавливает свои
   * процессы — запросы, таймеры, подписки. Откат сюда не кладут: событие
   * срабатывает и при успехе эффекта. У единственного экземпляра не срабатывает.
   */
  readonly deleted: Event<void>;
  /**
   * Экземпляр есть в модели текущего scope. Юниты экземпляра общие для всех scope,
   * поэтому событие снаружи доходит до них и там, где такого экземпляра нет, и после
   * удаления. Подписку на внешнее событие ограничивают этим стором:
   * `sample({ clock: outside, filter: $active, target })`.
   * У единственного экземпляра всегда `true`.
   */
  readonly $active: Store<boolean>;
}

// Вызов события экземпляра — как в коллекции: один id или несколько и payload;
// у юнита без параметра payload необязателен.
type EventCall<Payload> = [Payload] extends [void]
  ? { id: string | readonly string[]; payload?: undefined }
  : { id: string | readonly string[]; payload: Payload };

/**
 * События и эффекты интерфейса, адресованные экземпляру по id: `{ id, payload }`
 * или список таких вызовов — у каждого свой payload.
 */
export type ModelEvents<Api> = {
  readonly [
    K in keyof Api as Api[K] extends EventCallable<any> | Effect<any, any, any>
      ? K
      : never
  ]: Api[K] extends EventCallable<infer Payload>
    ? EventCallable<EventCall<Payload> | readonly EventCall<Payload>[]>
    : Api[K] extends Effect<infer Payload, any, any>
      ? EventCallable<EventCall<Payload> | readonly EventCall<Payload>[]>
      : never;
};

/**
 * События интерфейса, которые экземпляры отправляют наружу: на каждое срабатывание
 * события любого экземпляра — `{ id, payload }` с id этого экземпляра.
 */
export type ModelEmitted<Api> = {
  readonly [
    K in keyof Api as Api[K] extends Event<any> ? K : never
  ]: Api[K] extends Event<infer Payload>
    ? Event<{ id: string; payload: Payload }>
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

// Имена событий интерфейса — тех, на которые можно подписаться.
type EventNames<Api> = {
  [K in keyof Api]: Api[K] extends Event<any> ? K : never;
}[keyof Api];

/** Экземпляр, поднятый на время работы эффекта, — каким его видит обработчик. */
export interface Run<Api> {
  /**
   * Вызываемые юниты экземпляра. Привязаны к scope запуска: их можно вызывать
   * и после `await`, и из колбэков.
   */
  readonly api: {
    readonly [UnitName in keyof ModelEvents<Api>]: BoundUnit<
      Api[UnitName & keyof Api]
    >;
  };
  /**
   * Ждёт следующего срабатывания события экземпляра и отдаёт его payload — так
   * работающий эффект получает ответ снаружи. Если экземпляр удалили из модели,
   * ожидание завершается ошибкой с именем `AbortError`.
   */
  readonly once: <EventName extends EventNames<Api>>(
    event: EventName,
  ) => Promise<Api[EventName] extends Event<infer Payload> ? Payload : never>;
  /** Отменяется, когда экземпляр удаляют из модели раньше, чем эффект завершился. */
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
    ? (params: Params, config?: SpawnConfig) => Promise<Done>
    : never;
};

/** Настройки эффекта, который владеет экземпляром. */
export interface EffectConfig<Params> {
  /**
   * Ключ экземпляра по параметрам вызова: экземпляр живёт под ним, и его находят
   * в `$instances` по этому ключу. Если ключ в scope уже занят — экземпляром или
   * другим запуском, — эффект падает с ошибкой `KeyTakenError`. Без него ключ служебный.
   */
  readonly key?: (params: Params) => string;
}

/** Настройки вызова `spawn`. */
export interface SpawnConfig {
  /** Ключ экземпляра; занятый ключ — ошибка `KeyTakenError`. Без него ключ служебный. */
  readonly key?: string;
}

/** События и эффекты интерфейса для одного экземпляра: payload без `id`. */
export type AtEvents<Api> = {
  readonly [
    K in keyof Api as Api[K] extends EventCallable<any> | Effect<any, any, any>
      ? K
      : never
  ]: Api[K] extends Effect<infer Payload, any, any>
    ? EventCallable<Payload>
    : Api[K] extends EventCallable<infer Payload>
      ? EventCallable<Payload>
      : never;
};

/** Модель: экземпляры по id и юниты, которыми ими управляют. */
export interface Model<Api> {
  readonly name: string;
  /** Id экземпляров в порядке создания. */
  readonly $ids: Store<string[]>;
  /**
   * Состояния всех экземпляров модели по id — для списков, фильтров и сводных
   * значений. Экземпляр, который не менялся, сохраняет ссылку.
   */
  readonly $instances: Store<Record<string, InstanceState<Api>>>;
  /** Создаёт экземпляры с этими id; существующий пропускается. */
  readonly create: EventCallable<string | readonly string[]>;
  /**
   * Удаляет экземпляры из модели: каждый узнаёт об этом по событию `deleted`
   * из своего описания, после чего его юниты уничтожаются — если экземпляр не создан
   * больше ни в одном scope. С `destroyOnDelete: false` юниты остаются до `destroy`.
   */
  readonly delete: EventCallable<string | readonly string[]>;
  /** Факт: id экземпляров, которые были в модели и удалены. */
  readonly deleted: Event<string[]>;
  /**
   * Интерфейс одного экземпляра: те же юниты, что вернула функция описания. Юниты
   * создаются при создании экземпляра или при первом обращении — так их получает и
   * экземпляр, пришедший из `fork({ values })`; состояние живёт в scope. Для id,
   * юниты которого уже уничтожены, бросает ошибку: экземпляр сначала создают снова.
   */
  readonly instance: (id: string) => Api;
  /**
   * События и эффекты интерфейса для статического графа, как события экземпляра
   * в коллекции: `events.submit({ id, payload })` или список таких вызовов.
   * Вызов для id, которого нет в модели, ничего не делает.
   */
  readonly events: ModelEvents<Api>;
  /**
   * События интерфейса, которые срабатывают внутри экземпляров, — для подписки
   * из статического графа: `emitted.saved` получает `{ id, payload }` на каждое
   * срабатывание `saved` любого экземпляра, кто бы его ни вызвал. Сюда попадают
   * и вызываемые, и производные события; эффекты — нет.
   */
  readonly emitted: ModelEmitted<Api>;
  /**
   * Уничтожает юниты экземпляра вручную — для модели с `destroyOnDelete: false`.
   * Вызывайте, когда экземпляр больше не нужен ни в одном scope: юниты общие для всех.
   */
  readonly destroy: (id: string) => void;
  /**
   * Эффект, который владеет экземпляром: на каждый вызов поднимается свой экземпляр,
   * обработчик работает с ним, а когда эффект завершается — успехом или ошибкой, —
   * экземпляр убирается и его юниты уничтожаются. Пока эффект идёт, его экземпляр
   * виден в `$ids` и `$instances`, а снаружи ему отвечают через `events`.
   */
  readonly effect: <Params = void, Done = void>(
    handler: (run: Run<Api>, params: Params) => Done | Promise<Done>,
    config?: EffectConfig<Params>,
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
  /**
   * Один экземпляр по id из стора или по строке: `$state` — его состояние или `null`,
   * `events` — события и эффекты интерфейса без `id`. Вызов уходит в экземпляр, чей id
   * в сторе в момент вызова; при `null` или отсутствующем экземпляре он теряется.
   * Вызывают на уровне модуля.
   */
  readonly at: (id: AtId) => At<InstanceState<Api>, AtEvents<Api>>;
  readonly '~kind': 'model';
}

/**
 * Описание модели: единица с интерфейсом. Само ничего не создаёт — его запускают
 * в одном экземпляре (`single`) или по ключу (`keyed`).
 */
export interface ModelSetup<Api> {
  /** Один экземпляр: юниты создаются на месте вызова, на уровне модуля. */
  readonly single: (name: string) => Api;
  /** Коллекция экземпляров по ключу. */
  readonly keyed: (name: string, options?: ModelOptions) => Model<Api>;
  readonly '~kind': 'setup';
}

/** Модель, описанная функцией и сразу запущенная по ключу с данным именем. */
export type NamedModel<Api> = Model<Api> &
  Pick<ModelSetup<Api>, 'single' | 'keyed'>;

interface Instance<Api> {
  region: Node;
  api: Api;
  removed: EventCallable<void>;
  /** Отправляет текущее состояние экземпляра в сводный стор. */
  sync?: EventCallable<void>;
}

interface Call {
  id: string | readonly string[];
  payload?: unknown;
}

// Предупреждения — только при разработке.
const dev = (): boolean =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env?.NODE_ENV !== 'production';

// Узлы, созданные в регионе, — и во вложенных в него регионах: у региона нет `op`.
const ownedBy = (region: Node, seen = new Set<Node>()): Node[] =>
  region.family.links.flatMap(node => {
    if (seen.has(node)) {
      return [];
    }

    seen.add(node);

    return node.meta.op === undefined ? ownedBy(node, seen) : [node];
  });

const toList = (keys: string | readonly string[]): readonly string[] =>
  typeof keys === 'string' ? [keys] : keys;

/**
 * Модель как единица с интерфейсом: внутри функции — любые юниты и логика,
 * наружу — то, что она вернула.
 */
export function setup<Api extends ModelApi>(
  create: (context: SetupContext) => Api,
): ModelSetup<Api> {
  // Запуск описания: его юниты и событие, которым модель сообщает об удалении.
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
            id: key,
            deleted: removed,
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

  const keyed = (name: string, options: ModelOptions = {}): Model<Api> => {
    // Sid остаётся и у несериализуемой модели: из него строятся sid экземпляров.
    const serialize =
      options.serialize === 'ignore' ? { serialize: 'ignore' as const } : {};
    const $keys = createStore<string[]>([], {
      sid: `effector-models:${name}:ids`,
      name: `${name}/$ids`,
      ...serialize,
    });
    const add = createEvent<string | readonly string[]>({
      name: `${name}/create`,
    });
    const cache = new Map<string, Instance<Api>>();
    // Коллекцию могут создать внутри другого описания. Её экземпляры появляются позже,
    // уже вне того вызова, поэтому путь sid и регион родителя запоминаются здесь:
    // иначе sid экземпляров у разных родителей совпали бы, а юниты пережили бы родителя.
    const sidBase = $keys.sid!.slice(0, -':ids'.length);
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

    // Сторы описания без sid: их состояние не сериализуется. Производные и
    // `serialize: 'ignore'` не в счёт — их и не должны сериализовать.
    const unserialized =
      options.serialize === 'ignore' || !dev()
        ? []
        : ownedBy(probe)
            .filter(
              node =>
                node.meta.op === 'store' &&
                !node.meta.derived &&
                !node.meta.sid &&
                node.meta.serialize !== 'ignore',
            )
            .map(
              node =>
                stateful.find(
                  field =>
                    (shape[field] as { graphite?: Node }).graphite === node,
                ) ?? null,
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

    // Наружу — с id вместо служебного ключа. `map`, а не `sample`: на каждый вызов.
    const emitted = Object.fromEntries(
      emitting.map(field => [
        field,
        anyEvents[field]!.map(({ key, payload }) => ({ id: key, payload })),
      ]),
    ) as ModelEmitted<Api>;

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
    let warned = false;
    const warnFx = createEffect((key: string) => {
      if (warned || unserialized.length === 0) {
        return;
      }

      warned = true;

      const fields = unserialized.filter(field => field !== null);
      const hidden = unserialized.length - fields.length;
      const list = [
        ...fields.map(field => `"${field}"`),
        ...(hidden > 0 ? [`${hidden} store(s) outside the interface`] : []),
      ].join(', ');

      console.warn(
        `${name}: the instance "${key}" came from fork({ values }), but some ` +
          `stores of the model have no sid: ${list}. Their state is not ` +
          'serialized, so they start from the defaults and overwrite what the ' +
          'server sent. Add "@effector-tools/models" to "factories" of the ' +
          'Effector plugin or give these stores a sid; a model that is not ' +
          "serialized takes { serialize: 'ignore' }.",
      );
    });

    type States = Record<string, Record<string, unknown>>;
    type FieldState = { key: string; field: string; value: unknown };
    // Поле экземпляра изменилось в scope.
    const fieldChanged = createEvent<FieldState>({
      name: `${name}/fieldChanged`,
    });
    // Поле экземпляра переписано в сводный стор при подключении экземпляра.
    const fieldSynced = createEvent<FieldState>({
      name: `${name}/fieldSynced`,
    });

    // Каждое поле сообщает о себе само: `sample` от стора стоит ~2 KB, а `combine`
    // из сторов экземпляра и проверка владения на каждом экземпляре — ~20 KB.
    // Здесь нужно последнее значение такта, а не каждое — это и делает `sample`.
    const track = (key: string, instance: Instance<Api>): void => {
      withRegion(instance.region, () => {
        const sync = createEvent<void>();

        for (const field of stateful) {
          const $field = instance.api[field] as Store<unknown>;

          sample({
            clock: $field,
            fn: value => ({ key, field, value }),
            target: fieldChanged,
          });
          sample({
            clock: sync,
            source: $field,
            fn: value => ({ key, field, value }),
            target: fieldSynced,
          });
        }

        instance.sync = sync;
      });
    };

    // Экземпляр узнаёт об удалении, пока его ключ ещё в модели: так он успевает
    // остановить свои процессы через собственные юниты.
    const destroyOnDelete = options.destroyOnDelete ?? true;
    // В скольких scope ключ добавлен. Юниты общие, поэтому уничтожать их можно,
    // только когда ключ не нужен больше нигде.
    const owners = new Map<string, number>();
    // Запуски эффектов, владеющих экземплярами, — в состоянии scope: ключ,
    // заданный приложением, может быть занят одновременно в разных scope, и
    // удаление в одном не должно останавливать запуск в другом.
    interface Live {
      controller: AbortController;
      waiters: Map<
        string,
        {
          resolve: (payload: unknown) => void;
          reject: (error: Error) => void;
        }[]
      >;
      /** Запуск завершился или его экземпляр удалили: ответов он больше не ждёт. */
      done: boolean;
    }
    const $live = createStore<Record<string, Live>>(
      {},
      { name: `${name}/$live`, serialize: 'ignore' },
    );
    // Какие ключи этот scope уже посчитал.
    const $counted = createStore<string[]>([], {
      name: `${name}/$counted`,
      serialize: 'ignore',
    });
    // Метка scope: живёт в его состоянии и уходит вместе с ним. Scope запроса на
    // сервере никто не удаляет — он просто становится мусором. Когда сборщик мусора
    // забирает метку, экземпляры этого scope больше никому не нужны: счётчики
    // уменьшаются, как при `delete`, и юниты, не нужные другим scope, уничтожаются.
    interface Holder {
      keys: Set<string>;
    }
    const $holder = createStore<Holder | null>(null, {
      name: `${name}/$holder`,
      serialize: 'ignore',
    });
    const released = new FinalizationRegistry<Set<string>>(keys => {
      for (const key of keys) {
        const left = (owners.get(key) ?? 1) - 1;

        if (left > 0) {
          owners.set(key, left);
        } else {
          owners.delete(key);

          if (destroyOnDelete) {
            // Scope ушёл, а не удалил экземпляр: id можно прочитать снова,
            // например в scope, пришедшем из `fork({ values })`.
            destroy(key);
          }
        }
      }
    });

    // Scope становится владельцем экземпляров: пока он их держит, их юниты не
    // уничтожаются, даже если другой scope удалил те же id.
    interface Owned {
      fresh: string[];
      holder: Holder;
    }
    const newHolder = (): Holder => {
      const holder = { keys: new Set<string>() };

      released.register(holder, holder.keys);

      return holder;
    };
    // Метка появляется до того, как её прочтут эффекты: записи в стор идут раньше
    // эффектов. Иначе два `create` одного запуска прочли бы `null` и завели бы
    // две метки — тогда сборщик мусора забрал бы одну вместе с живыми ключами.
    const touched = createEvent<string | readonly string[]>();

    $holder.on([add, touched], holder => holder ?? newHolder());

    const own = (
      counted: string[],
      known: Holder | null,
      keys: readonly string[],
    ): Owned => {
      const holder = known ?? newHolder();
      // Метка общая для всех эффектов scope и меняется сразу: ключ, посчитанный
      // в этом же запуске, второй раз не считается.
      const fresh = [...new Set(keys)].filter(
        key => !counted.includes(key) && !holder.keys.has(key),
      );

      for (const key of fresh) {
        owners.set(key, (owners.get(key) ?? 0) + 1);
        holder.keys.add(key);
      }

      return { fresh, holder };
    };
    // Id пришёл из `fork({ values })`: `create` для него не вызывали, и владельцем
    // scope становится при первом касании — вызове через `events` или изменении
    // экземпляра.
    const ownFx = attach({
      source: { keys: $keys, counted: $counted, holder: $holder },
      effect: (
        { keys, counted, holder },
        touched: string | readonly string[],
      ): Owned =>
        own(
          counted,
          holder,
          toList(touched).filter(key => keys.includes(key)),
        ),
    });

    createNode({ parent: [touched], child: [ownFx] });

    // Ключи, удаление которых запрошено в этом такте и не отменено добавлением.
    // Редьюсеры идут в порядке вызовов, а эффект удаления — позже: `delete` и
    // следом `create` того же id в одном такте оставляют экземпляр.
    const $removing = createStore<string[]>([], {
      name: `${name}/$removing`,
      serialize: 'ignore',
    });
    const removeFx = attach({
      source: {
        keys: $keys,
        counted: $counted,
        holder: $holder,
        removing: $removing,
        live: $live,
      },
      effect: (
        { keys, counted, holder, removing, live },
        removed: string | readonly string[],
      ): string[] => {
        const gone = [...new Set(toList(removed))].filter(
          key => keys.includes(key) && removing.includes(key),
        );

        for (const key of gone) {
          cache.get(key)?.removed();
          // Эффект, который владеет экземпляром, узнаёт, что его убрали снаружи.
          stop(Object.hasOwn(live, key) ? live[key] : undefined);

          if (counted.includes(key)) {
            owners.set(key, (owners.get(key) ?? 1) - 1);
            holder?.keys.delete(key);
          }
        }

        if (destroyOnDelete) {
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

    $live.on(removed, (live, gone) =>
      gone.some(key => Object.hasOwn(live, key))
        ? Object.fromEntries(
            Object.entries(live).filter(([key]) => !gone.includes(key)),
          )
        : live,
    );

    $removing
      .on(remove, (removing, keys) => [...removing, ...toList(keys)])
      .on(add, (removing, keys) => {
        const added = toList(keys);

        return removing.some(key => added.includes(key))
          ? removing.filter(key => !added.includes(key))
          : removing;
      })
      .on(removeFx.finally, (removing, { params }) => {
        const done = toList(params);

        return removing.filter(key => !done.includes(key));
      });

    // Экземпляр пришёл из `fork({ values })` и впервые меняется в этом scope:
    // scope становится его владельцем. Сторы без sid при этом начинают
    // с начальных значений и затирают то, что прислал сервер, — об этом
    // предупреждение. Одна проверка на модель, а не на каждый экземпляр.
    sample({
      clock: fieldChanged,
      source: { keys: $keys, counted: $counted },
      filter: ({ keys, counted }, { key }) =>
        keys.includes(key) && !counted.includes(key),
      fn: (_, { key }) => key,
      target: [touched, warnFx],
    });

    // Всё, что сообщили экземпляры, — в том числе убранные из модели.
    const $reported = createStore<States>(
      {},
      {
        sid: `effector-models:${name}:instances`,
        name: `${name}/$reported`,
        ...serialize,
      },
    )
      .on([fieldChanged, fieldSynced], (states, { key, field, value }) => {
        const known = states[key];

        return known !== undefined && Object.is(known[field], value)
          ? states
          : { ...states, [key]: { ...initialState, ...known, [field]: value } };
      })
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
      source: { counted: $counted, holder: $holder },
      effect: (
        { counted, holder },
        keys: string | readonly string[],
      ): Owned => {
        const owned = own(counted, holder, toList(keys));

        for (const key of toList(keys)) {
          // Состояние экземпляра могло остаться в scope с прошлого раза.
          materialize(key).sync?.();
        }

        return owned;
      },
    });

    createNode({ parent: [add], child: [materializeFx] });
    $counted
      .on([materializeFx.doneData, ownFx.doneData], (counted, { fresh }) =>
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

            for (const { id, payload } of list) {
              // Повтор id в одном вызове — одна запись, как в коллекции.
              for (const key of new Set(toList(id))) {
                if (keys.includes(key)) {
                  void (
                    materialize(key).api[field] as (payload: unknown) => unknown
                  )(payload);
                }
              }
            }
          },
        });

        const call = callFx.prepend((calls: Call | readonly Call[]) => calls);

        createNode({
          parent: [call],
          child: [
            touched.prepend((calls: Call | readonly Call[]) =>
              (Array.isArray(calls) ? calls : [calls]).flatMap(({ id }: Call) =>
                toList(id),
              ),
            ),
          ],
        });

        return [field, call];
      }),
    );

    // Юниты уничтоженного экземпляра `instance(id)` создаёт заново: id мог прийти
    // в другой scope из `fork({ values })`, а общий запрет сломал бы его там.
    function destroy(key: string): void {
      const known = cache.get(key);

      if (known !== undefined) {
        clearNode(known.region, { deep: true });
        cache.delete(key);
      }
    }

    let runs = 0;
    const keyTaken = (model: string, key: string): Error => {
      const error = new Error(`${model}: key "${key}" is taken`);

      error.name = 'KeyTakenError';

      return error;
    };
    const gone = (): Error => {
      const error = new Error('The instance was removed');

      error.name = 'AbortError';

      return error;
    };
    const stop = (run: Live | undefined): void => {
      if (run === undefined || run.done) {
        return;
      }

      run.done = true;
      run.controller.abort();

      for (const list of run.waiters.values()) {
        for (const { reject } of list) {
          reject(gone());
        }
      }
    };

    // Ожидание `run.once` разрешается эффектом, подключённым к графу, а не `.watch`.
    const resolveFx = attach({
      source: $live,
      effect: (
        live,
        {
          field,
          key,
          payload,
        }: {
          field: string;
          key: string;
          payload: unknown;
        },
      ) => {
        const run = Object.hasOwn(live, key) ? live[key] : undefined;
        const list = run?.waiters.get(field);

        if (run !== undefined && list !== undefined) {
          run.waiters.delete(field);
          list.forEach(({ resolve }) => resolve(payload));
        }
      },
    });

    // Запуск занимает ключ и освобождает его записями в стор: редьюсер идёт сразу
    // при вызове, поэтому ответ — занят ли ключ, свой ли это запуск — виден в той
    // же строке. Проверка и занятие — один редьюсер: редьюсеры двух запусков
    // одного такта идут подряд, раньше остального кода их обработчиков.
    interface Claim {
      key: string;
      run: Live;
      /** Ключ занят экземпляром модели. */
      used?: boolean;
      /** Запуск занял ключ в реестре. */
      took?: boolean;
    }
    interface Release {
      key: string;
      run: Live;
      mine?: boolean;
    }
    const claimed = createEvent<Claim>();
    const started = createEvent<{ key: string; run: Live }>();
    const finished = createEvent<Release>();

    $keys.on(claimed, (keys, claim) => {
      claim.used = keys.includes(claim.key);

      return keys;
    });
    $live
      .on(claimed, (live, claim) => {
        if (Object.hasOwn(live, claim.key)) {
          return live;
        }

        claim.took = true;

        return { ...live, [claim.key]: claim.run };
      })
      .on(started, (live, { key, run }) => ({ ...live, [key]: run }))
      .on(finished, (live, release) => {
        if (
          !Object.hasOwn(live, release.key) ||
          live[release.key] !== release.run
        ) {
          return live;
        }

        release.mine = true;

        const { [release.key]: _, ...rest } = live;

        return rest;
      });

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
      // Ключ, заданный приложением; без него — служебный.
      given?: string,
    ): Promise<Result> => {
      // Всё, что понадобится после первого `await`, привязывается к scope заранее.
      const removeBound = scopeBind(remove, { safe: true });
      const call = scopeBind(callFx, { safe: true });
      const claim = scopeBind(claimed, { safe: true });
      const start = scopeBind(started, { safe: true });
      const finish = scopeBind(finished, { safe: true });
      const controller = new AbortController();
      const state: Live = { controller, waiters: new Map(), done: false };
      let key: string;

      if (given === undefined) {
        // Служебный id не должен совпасть с id, который уже где-то занят: иначе
        // запуск забрал бы чужой экземпляр и удалил бы его, завершившись.
        key = `${name}#${(runs += 1)}`;

        while (cache.has(key) || owners.has(key)) {
          key = `${name}#${(runs += 1)}`;
        }

        start({ key, run: state });
      } else {
        key = given;

        // Ключ занят в этом scope — экземпляром или другим запуском: чужой
        // экземпляр запуск не забирает.
        const check: Claim = { key, run: state };

        claim(check);

        if (check.used === true || check.took !== true) {
          if (check.took === true) {
            finish({ key, run: state });
          }

          throw keyTaken(name, key);
        }
      }

      const instance = materialize(key);

      add(key);

      const run: Run<Api> = {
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
            if (state.done) {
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
        signal: controller.signal,
        call: fn => call(fn) as Promise<never>,
      };

      try {
        return await body(run, instance);
      } finally {
        state.done = true;

        const release: Release = { key, run: state };

        finish(release);

        // Экземпляр удаляет только тот запуск, которому он принадлежит: если его
        // удалили снаружи и ключ уже занял новый запуск, тот остаётся.
        if (release.mine) {
          removeBound(key);
        }

        // Юниты служебного ключа больше никому не нужны. Юниты ключа приложения
        // общие для всех scope: их уничтожает удаление, когда ключ не нужен нигде.
        if (given === undefined) {
          destroy(key);
        }
      }
    };

    const effect = <Params, Done>(
      handler: (run: Run<Api>, params: Params) => Done | Promise<Done>,
      config?: EffectConfig<Params>,
    ): Effect<Params, Awaited<Done>> =>
      createEffect((params: Params) =>
        during(run => handler(run, params), config?.key?.(params)),
      ) as unknown as Effect<Params, Awaited<Done>>;

    const spawn = Object.fromEntries(
      names
        .filter(field => is.effect(shape[field]))
        .map(field => [
          field,
          (params: unknown, config?: SpawnConfig) =>
            during(
              run =>
                (run.api as Record<string, (params: unknown) => unknown>)[
                  field
                ]!(params),
              config?.key,
            ),
        ]),
    ) as SpawnApi<Api>;

    return {
      name,
      $ids: $keys,
      $instances: $instances as Store<Record<string, InstanceState<Api>>>,
      create: add,
      delete: remove,
      deleted: removed,
      instance: key => materialize(key).api,
      events: api as ModelEvents<Api>,
      emitted,
      destroy,
      effect,
      spawn,
      at: id =>
        atOf<InstanceState<Api>, AtEvents<Api>>(
          {
            $instances: $instances as Store<Record<string, InstanceState<Api>>>,
            events: api as unknown as Record<string, EventCallable<unknown>>,
          },
          id,
        ),
      '~kind': 'model',
    };
  };

  return { single, keyed, '~kind': 'setup' };
}
