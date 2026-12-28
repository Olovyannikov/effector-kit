import {
  createEffect,
  createEvent,
  createStore,
  launch,
  type Effect,
  type Event,
  type EventCallable,
  type Store,
  type StoreWritable,
} from 'effector';

import { type At, type AtId, atOf } from './at';
import { abortError } from './runtime/errors';
import {
  guardObjectWrites,
  queueRows,
  relationClock,
  relationHooks,
  reduceTo,
  setSnapshotSid,
} from './runtime/graph';
import { generateIds } from './ids';

export type Instances<State> = Record<string, State>;
export type Created<S> = {
  id: string;
  payload: Partial<S> | undefined;
  state: S;
};
export type Deleted<S> = { id: string; state: S };
export type ObjectSnapshot<State> = {
  ids: string[];
  instances: Instances<State>;
  lastId: number;
};
export function snapshotOf<S>({
  ids,
  instances,
  lastId,
}: CollectionState<S>): ObjectSnapshot<S> {
  return { ids, instances, lastId: lastId ?? 0 };
}

/**
 * Редьюсер события экземпляра: чистая функция. Возвращает новое состояние, то же — если
 * ничего не поменялось, или `null` — если экземпляра больше нет: он удаляется.
 */
export type Reducer<State, Payload = void> = (
  state: State,
  payload: Payload,
) => State | null;

/** Редьюсеры событий по типам их payload. */
export type Reducers<State, Payloads extends Record<string, unknown>> = {
  [K in keyof Payloads]: (state: State, payload: Payloads[K]) => State | null;
};

export type Ids = string | readonly string[];

/** Payload события экземпляра: один id или несколько, payload — если редьюсер его принимает. */
export type InstanceEventParams<Payload> = unknown extends Payload
  ? { id: Ids; payload?: Payload }
  : [Payload] extends [void | undefined]
    ? { id: Ids; payload?: undefined }
    : undefined extends Payload
      ? { id: Ids; payload?: Payload }
      : { id: Ids; payload: Payload };

export interface CreateParams<State> {
  id: string;
  data?: Partial<State>;
}

export interface UpdateParams<State> {
  id: Ids;
  data: Partial<State> | ((state: State) => State);
}

export interface RenameParams {
  from: string;
  to: string;
}

/**
 * Куда переставить экземпляр: на позицию `to` (считая без него самого; за пределами списка —
 * в начало или в конец), перед экземпляром `before` или сразу после `after`.
 */
export type MoveParams = { id: string } & (
  | { to: number }
  | { before: string }
  | { after: string }
);

export interface AliasParams {
  alias: string;
  /** Id экземпляра или другой алиас: хранится всегда настоящий id. */
  id: string;
}

/** Ключ служебной части коллекции. Не экспортируется из пакета. */
export const internal: unique symbol = Symbol('effector-tools/models');

/** Настоящий id по алиасу; id без алиаса возвращается как есть. */
export function resolveAlias(
  aliases: Record<string, string>,
  id: string,
): string {
  return Object.hasOwn(aliases, id) ? aliases[id]! : id;
}

/** Запись адресована экземплярам, которых нет: они не создаются, а сообщаются сюда. */
export interface Missed {
  action: string;
  ids: string[];
}

/** Всё состояние модели: единственный источник правды, остальные сторы выводятся из него. */
export interface CollectionState<State> {
  /** Id экземпляров в порядке модели: порядок создания, пока его не поменяли `move` или `set`. */
  ids: string[];
  instances: Instances<State>;
  aliases: Record<string, string>;
  /**
   * Номер последнего id, выданного через `add`. Появляется с первым `add`
   * и только растёт: id не повторяются и после удаления экземпляров.
   */
  lastId?: number;
}

export interface CollectionConfig<
  State extends object,
  Payloads extends Record<string, unknown>,
> {
  /** Уникальное имя модели: из него строится sid стора экземпляров (serialize/hydrate). */
  name: string;
  defaults: State;
  events?: Reducers<State, Payloads>;
  /**
   * Создавать экземпляр при первой записи: `update` и события экземпляра, адресованные
   * отсутствующему id, применяются к `defaults`, а не уходят в `missed`.
   * Удобно, когда экземпляр один или появляется сам собой — например, форма.
   */
  autoCreate?: boolean;
  /**
   * Id экземпляра, созданного через `add`, по его порядковому номеру (с единицы).
   * По умолчанию — `<name>-<номер>`.
   */
  createId?: (index: number) => string;
}

/** Факт записи: что `update` или событие экземпляра изменили. */
export interface Applied<State> {
  /** Имя события экземпляра или `update`. */
  action: string;
  changes: { id: string; prev: State; next: State }[];
}

export interface Collection<
  State extends object,
  Payloads extends Record<string, unknown>,
> {
  readonly name: string;
  readonly defaults: State;
  /**
   * Состояние коллекции одним стором с sid: экземпляры и алиасы. Только для чтения: в него
   * пишут команды коллекции, а запись мимо них обошла бы факты, связи и `missed`.
   */
  readonly $state: Store<CollectionState<State>>;
  /**
   * Начальное состояние для `fork({ values })`: `fork({ values: [Todos.seed({ a: { ... } })] })`.
   * Экземпляры идут в порядке ключей словаря. `lastId` — с какого номера продолжит
   * `add`: без него номера после засеянных и удалённых id могут повториться.
   */
  readonly seed: (
    instances: Instances<State>,
    aliases?: Record<string, string>,
    lastId?: number,
  ) => [StoreWritable<CollectionState<State>>, CollectionState<State>];
  /**
   * Заменяет состояние целиком, без фактов и проверки связей: для сохранения
   * (`persist({ source: Todos.$state, target: Todos.restore })`) и отмены по снимку.
   */
  readonly restore: EventCallable<CollectionState<State>>;
  readonly $instances: Store<Instances<State>>;
  /**
   * Id экземпляров в порядке модели: порядок создания, пока его не поменяли `move` или `set`.
   * Обновляется, только когда меняется набор или порядок id.
   */
  readonly $ids: Store<string[]>;
  /**
   * Алиас → настоящий id экземпляра. Везде, где модель принимает id, можно передать алиас:
   * в `update`, `upsert`, `delete`, `rename`, события экземпляров и хуки.
   */
  readonly $aliases: Store<Record<string, string>>;
  /** Добавляет алиасы; алиас на несуществующий экземпляр или с id существующего не создаётся. */
  readonly alias: EventCallable<AliasParams | AliasParams[]>;
  /** Убирает алиасы; экземпляры не трогает. */
  readonly unalias: EventCallable<Ids>;
  /** Создаёт экземпляры; существующий id заменяется целиком, поля без значения — из defaults. Алиас с таким id вытесняется. */
  readonly create: EventCallable<CreateParams<State> | CreateParams<State>[]>;
  /**
   * Создаёт экземпляры с id, которые модель выдаёт сама (`createId` в конфигурации).
   * Id не повторяются и после удаления; какие id выданы, сообщает факт `created`.
   * Без аргумента — один экземпляр с defaults.
   */
  readonly add: EventCallable<Partial<State> | Partial<State>[] | void>;
  /**
   * То же, что `add`, но возвращает выданные id — в порядке данных. Чтобы получить
   * id именно своих вызовов, берут копию через `attach`: её `doneData` приходит
   * только на них. Факт `created` срабатывает так же, как у `add`.
   */
  readonly addFx: Effect<Partial<State> | Partial<State>[] | void, string[]>;
  /** Дополняет существующий экземпляр или создаёт новый с defaults. */
  readonly upsert: EventCallable<CreateParams<State> | CreateParams<State>[]>;
  /**
   * Заменяет коллекцию списком: экземпляры, которых в списке нет, удаляются (факт `deleted`),
   * новые создаются (факт `created`), остальные заменяются на `defaults` + `data`.
   * Экземпляр, значения которого не поменялись, сохраняет ссылку; порядок id — порядок списка.
   * Так в модель кладут свежие данные с сервера: ссылки на оставшиеся экземпляры не страдают.
   */
  readonly set: EventCallable<CreateParams<State>[]>;
  /**
   * Факт создания: id экземпляров, которых до записи не было, — через `create`, `upsert`,
   * `set` или первую запись при `autoCreate`. Замена существующего экземпляра сюда не попадает.
   */
  readonly created: Event<string[]>;
  /** Дополняет поля или применяет функцию к существующим экземплярам. */
  readonly update: EventCallable<UpdateParams<State>>;
  readonly delete: EventCallable<Ids>;
  /**
   * Факт удаления: настоящие id удалённых экземпляров и следом — их алиасы,
   * то есть все id, которые перестали вести к экземпляру.
   */
  readonly deleted: Event<string[]>;
  /** Переносит экземпляр на новый id одним шагом; экземпляр с id `to` заменяется. Алиасы переезжают следом. */
  readonly rename: EventCallable<RenameParams>;
  /** Факт переноса: `from` — настоящий id, под которым экземпляр жил до переноса. */
  readonly renamed: Event<RenameParams>;
  /**
   * Переставляет экземпляр в порядке модели: `{ id, to }`, `{ id, before }` или `{ id, after }`.
   * Отсутствующий экземпляр или ориентир сообщается в `missed`.
   */
  readonly move: EventCallable<MoveParams>;
  /** Удаляет все экземпляры и алиасы; сообщает о них в `deleted`. */
  readonly clear: EventCallable<void>;
  readonly events: {
    readonly [K in keyof Payloads]: EventCallable<
      InstanceEventParams<Payloads[K]>
    >;
  };
  readonly missed: Event<Missed>;
  /**
   * Один экземпляр по id из стора или по строке: `$state` — его состояние или `null`,
   * `events` — его события без `id`. Событие уходит в экземпляр, чей id в сторе в
   * момент вызова: отсутствующий сообщается в `missed`, при `null` вызов теряется.
   * Алиас работает вместо id. Вызывают на уровне модуля.
   */
  readonly at: (id: AtId) => At<
    State,
    {
      // Событие без payload (`unknown` у редьюсера без аргумента) вызывается без аргумента.
      readonly [K in keyof Payloads]: EventCallable<
        unknown extends Payloads[K] ? void : Payloads[K]
      >;
    }
  >;
  /**
   * Факт записи через `update` или событие экземпляра: имя действия и экземпляры до и после.
   * Срабатывает на каждый вызов, изменивший хотя бы один экземпляр, — в отличие от `sample`
   * с `source`, который за такт помнит только последний вызов.
   */
  readonly applied: Event<Applied<State>>;
  /** Служебное для связей, линз и `normalize`; не часть публичного API. */
  readonly [internal]: CollectionInternals<State, Payloads>;
}

/** Служебная часть коллекции: связи, линзы и `normalize` пишут в неё через это. */
export interface CollectionInternals<
  State,
  Payloads extends Record<string, unknown>,
> {
  /**
   * Для связей: запись в модель по чужому событию, минуя `sample`.
   * `sample` за такт срабатывает один раз и запомнил бы только последний из нескольких вызовов.
   */
  readonly link: <Payload>(
    clock: Event<Payload>,
    link: ModelLink<State, Payload>,
    /** Событие создано специально для этой записи и больше нигде в модели не используется. */
    own?: boolean,
  ) => void;
  /**
   * Для связей: реакция на факт модели `source`. Если это сама модель (дерево, ссылка на себя),
   * реакция выполняется внутри той же записи — команды того же такта не вклиниваются между ними.
   */
  /** Для связей: запоминать момент записи поля, на которое опирается связь. */
  readonly track: (field: string) => void;
  readonly applying: Event<unknown> | undefined;
  readonly allocate: (
    items: (Partial<State> | undefined)[],
  ) => Promise<string[]>;
  /** Для линз: редьюсеры событий экземпляра. */
  readonly reducers: Partial<Reducers<State, Payloads>>;
  readonly react: <Type extends 'deleted' | 'renamed'>(
    source: { readonly [K in Type]: Event<FactPayload[K]> },
    fact: Type,
    link: ModelLink<State, FactPayload[Type]>,
  ) => void;
}

interface FactPayload {
  deleted: string[];
  renamed: RenameParams;
}

/** Что сделать с моделью по событию; `undefined` из функции — ничего не делать. */
export type ModelLink<State, Payload> =
  | {
      to: 'create' | 'upsert' | 'set';
      fn: (payload: Payload) => CreateParams<State>[] | undefined;
    }
  | { to: 'delete'; fn: (payload: Payload) => Ids | undefined }
  | {
      /** Удаляет экземпляры по условию — как `delete`, с фактом `deleted`. */
      to: 'deleteWhere';
      fn: (payload: Payload) => (state: State, id: string) => boolean;
    }
  | {
      /**
       * Удаляет экземпляры, выбранные из текущего состояния, — как `delete`, с фактом `deleted`.
       */
      to: 'deleteSelected';
      fn: (payload: Payload) => (state: CollectionState<State>) => string[];
    }
  | {
      /**
       * Применяет функцию к экземплярам, выбранным из текущего состояния, — как событие
       * экземпляра: с фактом `applied` и отметкой о записи.
       */
      to: 'applySelected';
      fn: (payload: Payload) => {
        action: string;
        select: (state: CollectionState<State>) => string[];
        change: (instance: State, id: string) => State | null;
      };
    }
  | {
      /** Заменяет значения экземпляров, не меняя набор id. */
      to: 'patch';
      fn: (
        payload: Payload,
      ) => (instances: Instances<State>) => Instances<State>;
    };

/**
 * Записывает собственное свойство. Обычное присваивание для ключа `__proto__` меняет прототип,
 * а не добавляет ключ, — id и алиасы приходят снаружи и могут быть любыми строками.
 */
export function setOwn<Value>(
  target: Record<string, Value>,
  key: string,
  value: Value,
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

const toList = (ids: Ids): readonly string[] =>
  typeof ids === 'string' ? [ids] : ids;
const toArray = <T>(value: T | T[]): T[] =>
  Array.isArray(value) ? value : [value];

// Убирает алиасы по условию; ссылка сохраняется, если убирать нечего.
const withoutAliases = (
  aliases: Record<string, string>,
  isRemoved: (alias: string, id: string) => boolean,
): Record<string, string> => {
  let next = aliases;

  for (const [alias, id] of Object.entries(aliases)) {
    if (isRemoved(alias, id)) {
      if (next === aliases) {
        next = { ...aliases };
      }

      delete next[alias];
    }
  }

  return next;
};

const sameFields = (a: object, b: object): boolean => {
  const keys = Object.keys(a);

  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      key =>
        Object.hasOwn(b, key) &&
        Object.is(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key],
        ),
    )
  );
};

/**
 * Состояние модели из словаря экземпляров — для засева `$state` в тестах и при гидрации.
 * Порядок id берётся из порядка ключей.
 */
export function collectionState<State>(
  instances: Instances<State>,
  aliases: Record<string, string> = {},
  lastId?: number,
): CollectionState<State> {
  const ids = Object.keys(instances);

  return lastId === undefined
    ? { ids, instances, aliases }
    : { ids, instances, aliases, lastId };
}

type Fact<State = any> =
  | {
      type: 'created';
      payload: string[];
      inputs?: readonly CreateParams<State>[];
      rows?: Created<State>[];
    }
  | { type: 'deleted'; payload: string[]; rows?: Deleted<State>[] }
  | { type: 'renamed'; payload: RenameParams }
  | { type: 'missed'; payload: Missed }
  | { type: 'applied'; payload: Applied<State> };

// Факты, которыми сопровождается переход в новое состояние. Они не часть состояния
// (не сериализуются и не засеваются), поэтому лежат рядом, по ссылке на объект состояния.
const factsOf = new WeakMap<object, Fact[]>();

// Две записи подряд в одной команде: факты первой идут перед фактами второй.
function withFacts<State>(
  first: CollectionState<State>,
  second: CollectionState<State>,
): CollectionState<State> {
  const facts = [...(factsOf.get(first) ?? []), ...(factsOf.get(second) ?? [])];

  if (facts.length > 0) {
    factsOf.set(second, facts);
  }

  return second;
}

// Факты читаются один раз: состояние, записанное в стор повторно (откат к снимку),
// не должно сообщать о них заново.
function takeFacts(state: object): Fact[] {
  const facts = factsOf.get(state) ?? [];

  factsOf.delete(state);

  return facts;
}

// Несколько удалений одной записи (экземпляр и каскад по его ветке) — один факт.
// Созданное и тут же удалённое каскадом той же записи созданным не считается.
function mergeFacts<State>(
  facts: Fact<State>[],
  instances: Instances<State>,
  before?: Instances<State>,
): Fact<State>[] {
  const merged: Fact<State>[] = [];
  const added = facts
    .flatMap(fact => (fact.type === 'created' ? fact.payload : []))
    .filter(id => Object.hasOwn(instances, id));
  const gone = facts.flatMap(fact =>
    fact.type === 'deleted' ? fact.payload : [],
  );

  if (added.length > 0) {
    const payload = [...new Set(added)];
    // Capture the state at this write. A subsequent command in the same
    // tick may already have changed or recreated the instance at delivery.
    if (before) {
      const inputs = new Map<string, Partial<State> | undefined>();
      for (const fact of facts) {
        if (fact.type !== 'created' || !fact.inputs) continue;
        for (const input of fact.inputs) inputs.set(input.id, input.data);
      }
      const rows = payload.map(id => ({
        id,
        payload: inputs.get(id),
        state: instances[id]!,
      }));
      merged.push({ type: 'created', payload, rows });
    } else merged.push({ type: 'created', payload });
  }

  if (gone.length > 0) {
    const payload = [...new Set(gone)];
    if (before) {
      const rows = payload
        .filter(id => Object.hasOwn(before, id))
        .map(id => ({ id, state: before[id]! }));
      merged.push({ type: 'deleted', payload, rows });
    } else merged.push({ type: 'deleted', payload });
  }

  for (const type of ['renamed', 'missed', 'applied'] as const) {
    const found = facts.find(fact => fact.type === type);

    if (found) {
      merged.push(found);
    }
  }

  return merged;
}

function commit<State>(
  state: CollectionState<State>,
  next: Partial<CollectionState<State>>,
  facts: Fact[] = [],
): CollectionState<State> {
  const ids = next.ids ?? state.ids;
  const instances = next.instances ?? state.instances;
  const aliases = next.aliases ?? state.aliases;

  if (
    ids === state.ids &&
    instances === state.instances &&
    aliases === state.aliases &&
    (next.lastId ?? state.lastId) === state.lastId &&
    facts.length === 0
  ) {
    return state;
  }

  const lastId = next.lastId ?? state.lastId;
  const result: CollectionState<State> =
    lastId === undefined
      ? { ids, instances, aliases }
      : { ids, instances, aliases, lastId };

  if (facts.length > 0) {
    factsOf.set(result, facts);
  }

  return result;
}

// Порядок записей. Связь между двумя моделями реагирует на факт позже команд, которые уже
// стоят в очереди того же такта, — к этому времени в модель могли записать новые данные.
// Чтобы реакция их не тронула, запоминается, когда поле со ссылкой было записано,
// и когда случился факт: записанное после факта к нему не относится.
let now = 0;
const writtenAt = new WeakMap<object, Record<string, number>>();
const factAt = new WeakMap<object, number>();

/** Поле экземпляра записано после факта (payload события `deleted` или `renamed`). */
export function writtenAfter(
  instance: object,
  field: string,
  fact: object,
): boolean {
  const at = factAt.get(fact);

  // Факт ещё в той же записи (связь модели с собой) — всё существующее записано до него.
  return at !== undefined && (writtenAt.get(instance)?.[field] ?? 0) > at;
}

// Применяет функцию к существующим экземплярам. Ссылка на словарь меняется, только если поменялся экземпляр.
function applyTo<State>(
  state: CollectionState<State>,
  action: string,
  ids: Ids,
  onWrite: (prev: State | undefined, next: State) => void,
  // Если заданы — отсутствующий экземпляр создаётся из них при первой записи.
  defaults: State | undefined,
  fn: (state: State, id: string) => State | null,
): CollectionState<State> {
  const { instances, aliases } = state;
  let next = instances;
  const missing: string[] = [];
  const added: string[] = [];
  const changes: Applied<State>['changes'] = [];
  const dropped: string[] = [];

  // Id и его алиас в одном списке — это одна запись, а не две.
  for (const id of new Set(
    toList(ids).map(item => resolveAlias(aliases, item)),
  )) {
    const exists = Object.hasOwn(instances, id);

    if (!exists && defaults === undefined) {
      missing.push(id);
      continue;
    }

    const current = exists ? instances[id]! : defaults!;
    const updated = fn(current, id);

    // Редьюсер сказал, что экземпляра больше нет.
    if (updated === null) {
      if (exists) {
        dropped.push(id);
      }

      continue;
    }

    if (updated !== current) {
      if (next === instances) {
        next = { ...instances };
      }

      setOwn<State>(next, id, updated);
      onWrite(exists ? current : undefined, updated);
      changes.push({ id, prev: current, next: updated });

      if (!exists) {
        added.push(id);
      }
    }
  }

  const facts: Fact[] = [];

  if (missing.length > 0) {
    facts.push({ type: 'missed', payload: { action, ids: missing } });
  }

  if (changes.length > 0) {
    facts.push({ type: 'applied', payload: { action, changes } });
  }

  if (added.length > 0) {
    facts.push({ type: 'created', payload: added });
  }

  const written = commit(state, {
    ids: added.length > 0 ? [...state.ids, ...added] : state.ids,
    instances: next,
  });
  // Удаление — обычное: с алиасами, фактом `deleted` и каскадом по связям.
  const cleaned = dropped.length > 0 ? removeFrom(written, dropped) : written;

  if (cleaned !== written) {
    facts.push(...takeFacts(cleaned));
  }

  return facts.length > 0 ? commit(cleaned, {}, facts) : cleaned;
}

// Удаляет экземпляры по настоящим id вместе с их алиасами.
function removeFrom<State>(
  state: CollectionState<State>,
  ids: readonly string[],
): CollectionState<State> {
  const real = [...new Set(ids)].filter(id =>
    Object.hasOwn(state.instances, id),
  );

  if (real.length === 0) {
    return state;
  }

  const instances = { ...state.instances };

  for (const id of real) {
    delete instances[id];
  }

  const names = Object.keys(state.aliases).filter(alias =>
    real.includes(state.aliases[alias]!),
  );

  return commit(
    state,
    {
      ids: state.ids.filter(id => !real.includes(id)),
      instances,
      aliases: withoutAliases(state.aliases, alias => names.includes(alias)),
    },
    // Все id, которые перестали вести к экземпляру: настоящие и следом алиасы.
    [{ type: 'deleted', payload: [...real, ...names] }],
  );
}

/**
 * Коллекция: много простых записей одной формы, хранимых как данные, — с
 * редьюсерами, связями и линзами, без юнитов на каждую запись. Дополнение к модели
 * для нормализованных данных.
 */
export function collection<
  State extends object,
  Payloads extends Record<string, unknown> = Record<never, unknown>,
>(config: CollectionConfig<State, Payloads>): Collection<State, Payloads> {
  return buildCollection(config);
}

// Legacy collections replace duplicate ids. Object models use the same writer
// but have their own creation, persistence and conflict policies.
export function buildCollection<
  State extends object,
  Payloads extends Record<string, unknown> = Record<never, unknown>,
>(
  config: CollectionConfig<State, Payloads>,
  object?: {
    sid: string | null;
    restore: EventCallable<ObjectSnapshot<State>>;
    created: EventCallable<Created<State>>;
    deleted: EventCallable<Deleted<State>>;
    renamed: EventCallable<RenameParams>;
    applying: EventCallable<CollectionState<State>>;
  },
): Collection<State, Payloads> {
  const { name, defaults } = config;
  const accepts = object && guardObjectWrites(object.restore);
  const reducers: Partial<Reducers<State, Payloads>> = config.events ?? {};

  // Все записи — редьюсеры одного стора. Так команды, пришедшие подряд в одном такте,
  // выполняются по очереди и каждая видит результат предыдущей.
  const $state = createStore<CollectionState<State>, any>(
    { ids: [], instances: {}, aliases: {} },
    object?.sid === null
      ? { name: `${name}/$state`, serialize: 'ignore' }
      : object
        ? {
            sid: object.sid,
            name: `${name}/$state`,
            serialize: {
              write: snapshotOf,
              read: ({
                ids,
                instances,
                lastId = 0,
              }: ObjectSnapshot<State>) => ({
                ids,
                instances,
                lastId,
                aliases: {},
              }),
            },
          }
        : { sid: `effector-models:${name}`, name: `${name}/$state` },
  );
  if (object?.sid) setSnapshotSid($state, object.sid);
  const restore = createEvent<CollectionState<State>>({
    name: `${name}/restore`,
  });

  $state.on(restore, (_, state) => state);
  if (object) {
    // A sample clock would retain the entire previous snapshot after restore.
    $state.on(object.applying, (_, next) => next);
    $state.on(object.restore, (current, { ids, instances, lastId }) => ({
      ids,
      instances,
      aliases: {},
      lastId: Math.max(current.lastId ?? 0, lastId ?? 0),
    }));
  }

  const $instances = $state.map(state => state.instances);
  const $aliases = $state.map(state => state.aliases);
  const $ids = $state.map(state => state.ids);

  const facts = $state.updates.filterMap(state => {
    const list = takeFacts(state);

    return list.length > 0 ? list : undefined;
  });
  const factOf = <Type extends Fact['type']>(type: Type) =>
    facts.filterMap(
      list =>
        list.find(fact => fact.type === type)?.payload as
          | Extract<Fact, { type: Type }>['payload']
          | undefined,
    );

  if (object) {
    // A replacement closes the old binding before opening the new one.
    queueRows(
      facts,
      batch => batch.find(f => f.type === 'deleted')?.rows,
      object.deleted,
    );
    queueRows(
      facts,
      batch => batch.find(f => f.type === 'created')?.rows,
      object.created,
    );
    queueRows(
      facts,
      batch => {
        const move = batch.find(f => f.type === 'renamed');
        return move && [move.payload];
      },
      object.renamed,
    );
  }
  const createdFact = (ids: string[], inputs: CreateParams<State>[]): Fact[] =>
    ids.length
      ? [{ type: 'created', payload: ids, ...(object ? { inputs } : {}) }]
      : [];
  const created = factOf('created');
  const deleted = factOf('deleted');
  const renamed = factOf('renamed');
  const missed = factOf('missed');
  const applied = factOf('applied') as Event<Applied<State>>;
  const implicit = config.autoCreate ? defaults : undefined;

  // Реакции модели на собственные факты (дерево, ссылка на себя).
  type Hook = (
    state: CollectionState<State>,
    payload: never,
  ) => CollectionState<State>;
  const hooks = {
    deleted: relationHooks<Hook>(),
    renamed: relationHooks<Hook>(),
  };

  // Доводит запись до конца: реакции на собственные факты выполняются сразу,
  // пока очередной шаг не перестанет порождать новые факты.
  const settle = (
    before: CollectionState<State>,
    after: CollectionState<State>,
  ): CollectionState<State> => {
    if (after === before) {
      return before;
    }

    let current = after;
    const queue = takeFacts(current);
    const seen: Fact<State>[] = [];

    while (queue.length > 0) {
      const fact = queue.shift()!;

      seen.push(fact);

      if (fact.type !== 'deleted' && fact.type !== 'renamed') {
        continue;
      }

      for (const hook of hooks[fact.type].active()) {
        const next = hook(current, fact.payload as never);

        if (next !== current) {
          queue.push(...takeFacts(next));
          current = next;
        }
      }
    }

    if (seen.length > 0) {
      const merged = mergeFacts(
        seen,
        current.instances,
        object ? before.instances : undefined,
      );

      for (const fact of merged) {
        if (fact.type === 'deleted' || fact.type === 'renamed') {
          factAt.set(fact.payload, now);
        }
      }

      factsOf.set(current, merged);
    }

    return current;
  };

  type Write<Payload> = (
    state: CollectionState<State>,
    payload: Payload,
  ) => CollectionState<State>;
  const write =
    <Payload>(reducer: Write<Payload>): Write<Payload> =>
    (state, payload) => {
      now += 1;
      return settle(state, reducer(state, payload));
    };
  const on = <Payload>(
    clock: Event<Payload>,
    reducer: Write<Payload>,
  ): void => {
    const reduce = write(reducer);
    if (object) {
      reduceTo($state, clock, reduce, object.applying, accepts);
    } else $state.on(clock, reduce);
  };

  // Поля, на которые опираются связи: для них запоминается момент записи.
  const tracked = new Set<string>();
  const stamp = (prev: State | undefined, next: State): void => {
    if (tracked.size === 0) {
      return;
    }

    const before = prev === undefined ? undefined : writtenAt.get(prev);
    const record: Record<string, number> = {};

    for (const field of tracked) {
      const unchanged =
        prev !== undefined &&
        (prev as Record<string, unknown>)[field] ===
          (next as Record<string, unknown>)[field];

      record[field] = unchanged ? (before?.[field] ?? 0) : now;
    }

    writtenAt.set(next, record);
  };

  const create = createEvent<CreateParams<State> | CreateParams<State>[]>({
    name: `${name}/create`,
  });
  const reduceCreate = (
    state: CollectionState<State>,
    params: CreateParams<State> | CreateParams<State>[],
  ) => {
    const items = toArray(params);

    if (items.length === 0) {
      return state;
    }

    const instances = { ...state.instances };
    const added: string[] = [];

    const inputs = object ? ([] as CreateParams<State>[]) : undefined;
    for (const item of items) {
      const { id, data } = item;
      if (object && Object.hasOwn(instances, id)) continue;
      inputs?.push(item);
      // Существующий id заменяется на своём месте.
      if (!Object.hasOwn(instances, id)) {
        added.push(id);
      }

      const instance = { ...defaults, ...data };

      setOwn(instances, id, instance);
      stamp(undefined, instance);
    }

    if (object && !added.length) return state;
    // Экземпляр, созданный с id алиаса, вытесняет алиас: настоящий id всегда важнее.
    return commit(
      state,
      {
        ids: added.length > 0 ? [...state.ids, ...added] : state.ids,
        instances,
        aliases: withoutAliases(state.aliases, alias =>
          items.some(item => item.id === alias),
        ),
      },
      createdFact(added, inputs ?? items),
    );
  };
  on(create, reduceCreate);

  const createId = config.createId ?? ((index: number) => `${name}-${index}`);
  const add = createEvent<Partial<State> | Partial<State>[] | void>({
    name: `${name}/add`,
  });
  // Выдаёт id и создаёт экземпляры; возвращает состояние и выданные id.
  const reduceAdd = (
    state: CollectionState<State>,
    items: (Partial<State> | undefined)[],
  ): [CollectionState<State>, string[]] => {
    if (items.length === 0) {
      return [state, []];
    }

    const { ids, lastId } = generateIds(
      items.length,
      state.lastId ?? 0,
      createId,
      id =>
        Object.hasOwn(state.instances, id) || Object.hasOwn(state.aliases, id),
      !!object,
    );
    const created = ids.map((id, index) => {
      const data = items[index];
      return data === undefined ? { id } : { id, data };
    });
    const next = reduceCreate(state, created);
    return [commit(next, { lastId }, takeFacts(next)), ids];
  };

  const toItems = (params: Partial<State> | Partial<State>[] | void) =>
    params === undefined ? [undefined] : toArray(params);
  on(add, (state, params) => reduceAdd(state, toItems(params))[0]);

  // Every allocation carries its own result, even when several calls share a tick.
  interface Adding {
    items: (Partial<State> | undefined)[];
    ids?: string[];
    error?: unknown;
  }
  const added = createEvent<Adding>({ name: `${name}/addFx.add` });

  on(added, (state, adding) => {
    try {
      const [next, ids] = reduceAdd(state, adding.items);
      adding.ids = ids;
      return next;
    } catch (error) {
      adding.error = error;
      return state;
    }
  });

  function issued(adding: Adding) {
    if ('error' in adding) throw adding.error;
    if (!adding.ids && accepts) throw abortError();
    if (!adding.ids) throw Error('Allocation did not run');
    return adding.ids;
  }

  function allocate(items: Adding['items']) {
    const adding: Adding = { items };
    // A nested launch would run the next addFx handler recursively. The
    // current graph drains synchronously before the promise reads the ids.
    launch({ target: added, params: adding, defer: true });
    return Promise.resolve(adding).then(issued);
  }
  const addFx = createEffect<
    Partial<State> | Partial<State>[] | void,
    string[]
  >({
    name: `${name}/addFx`,
    handler: params => {
      const adding: Adding = { items: toItems(params) };
      added(adding);
      return issued(adding);
    },
  });

  const upsert = createEvent<CreateParams<State> | CreateParams<State>[]>({
    name: `${name}/upsert`,
  });
  const reduceUpsert = (
    state: CollectionState<State>,
    params: CreateParams<State> | CreateParams<State>[],
  ) => {
    const items = toArray(params);

    if (items.length === 0) {
      return state;
    }

    const instances = { ...state.instances };
    const added: string[] = [];

    for (const { id: given, data } of items) {
      const id = resolveAlias(state.aliases, given);
      const exists = Object.hasOwn(instances, id);

      if (!exists) {
        added.push(id);
      }

      const prev = exists ? instances[id] : undefined;
      const instance = { ...(prev ?? defaults), ...data } as State;

      setOwn(instances, id, instance);
      stamp(prev, instance);
    }

    return commit(
      state,
      {
        ids: added.length > 0 ? [...state.ids, ...added] : state.ids,
        instances,
      },
      createdFact(added, items),
    );
  };
  on(upsert, reduceUpsert);

  const set = createEvent<CreateParams<State>[]>({ name: `${name}/set` });
  const reduceSet = (
    state: CollectionState<State>,
    items: CreateParams<State>[],
  ) => {
    const instances: Instances<State> = {};
    const ids: string[] = [];
    let changed = false;

    for (const { id, data } of items) {
      const prev = Object.hasOwn(state.instances, id)
        ? state.instances[id]
        : undefined;
      const next = { ...defaults, ...data };
      // Те же значения — тот же объект: подписчики экземпляра не перерисовываются.
      const instance =
        prev !== undefined && sameFields(prev, next) ? prev : next;

      // Повтор id в списке: остаётся последнее значение на первом месте.
      if (!Object.hasOwn(instances, id)) {
        ids.push(id);
      }

      setOwn(instances, id, instance);

      if (instance !== prev) {
        stamp(prev, instance);
        changed = true;
      }
    }

    const added = ids.filter(id => !Object.hasOwn(state.instances, id));
    const gone = state.ids.filter(id => !Object.hasOwn(instances, id));
    const goneAliases = Object.keys(state.aliases).filter(alias =>
      gone.includes(state.aliases[alias]!),
    );
    const sameOrder =
      ids.length === state.ids.length &&
      ids.every((id, index) => id === state.ids[index]);
    const facts: Fact[] = createdFact(added, items);

    if (gone.length > 0) {
      facts.push({ type: 'deleted', payload: [...gone, ...goneAliases] });
    }

    return commit(
      state,
      {
        ids: sameOrder ? state.ids : ids,
        instances: changed || gone.length > 0 ? instances : state.instances,
        // Алиас уходит вместе со своим экземпляром; настоящий id вытесняет алиас с тем же именем.
        aliases: withoutAliases(
          state.aliases,
          (alias, target) =>
            gone.includes(target) || Object.hasOwn(instances, alias),
        ),
      },
      facts,
    );
  };
  on(set, reduceSet);

  const update = createEvent<UpdateParams<State>>({ name: `${name}/update` });
  on(update, (state, { id, data }) =>
    applyTo(state, 'update', id, stamp, implicit, instance =>
      typeof data === 'function' ? data(instance) : { ...instance, ...data },
    ),
  );

  const remove = createEvent<Ids>({ name: `${name}/delete` });
  const reduceDelete = (state: CollectionState<State>, ids: Ids) =>
    removeFrom(
      state,
      toList(ids).map(id => resolveAlias(state.aliases, id)),
    );
  on(remove, reduceDelete);

  const rename = createEvent<RenameParams>({ name: `${name}/rename` });
  on(rename, (state, params) => {
    const from = resolveAlias(state.aliases, params.from);
    const { to } = params;

    if (!Object.hasOwn(state.instances, from)) {
      return commit(state, {}, [
        { type: 'missed', payload: { action: 'rename', ids: [from] } },
      ]);
    }

    // Перенос на собственный id (в том числе через алиас) ничего не меняет.
    if (from === to) {
      return state;
    }

    // Id занят другим экземпляром: тот удаляется по всем правилам — с фактом
    // `deleted`, каскадом и ссылками, — и только потом id переходит к этому.
    if (Object.hasOwn(state.instances, to)) {
      if (object) return state;
      const cleared = removeFrom(state, [to]);

      return withFacts(cleared, renameIn(cleared, from, to));
    }

    return renameIn(state, from, to);
  });

  function renameIn(
    state: CollectionState<State>,
    from: string,
    to: string,
  ): CollectionState<State> {
    const instances = { ...state.instances };
    setOwn(instances, to, state.instances[from]!);
    delete instances[from];

    // Экземпляр остаётся на своём месте в порядке id.
    const ids = state.ids
      .filter(id => id !== to)
      .map(id => (id === from ? to : id));

    // Алиасы переезжают за экземпляром; алиас с id `to` вытесняется настоящим id.
    let aliases = withoutAliases(state.aliases, alias => alias === to);

    for (const [alias, id] of Object.entries(aliases)) {
      if (id === from) {
        if (aliases === state.aliases) {
          aliases = { ...state.aliases };
        }

        setOwn(aliases, alias, to);
      }
    }

    return commit(state, { ids, instances, aliases }, [
      { type: 'renamed', payload: { from, to } },
    ]);
  }

  const move = createEvent<MoveParams>({ name: `${name}/move` });
  on(move, (state, params) => {
    const id = resolveAlias(state.aliases, params.id);
    const missing = (target: string) =>
      commit(state, {}, [
        { type: 'missed', payload: { action: 'move', ids: [target] } },
      ]);

    if (!Object.hasOwn(state.instances, id)) {
      return missing(id);
    }

    const rest = state.ids.filter(item => item !== id);
    let index: number;

    if ('to' in params) {
      index = Math.max(0, Math.min(rest.length, Math.trunc(params.to) || 0));
    } else {
      const anchor = resolveAlias(
        state.aliases,
        'before' in params ? params.before : params.after,
      );

      // Перед собой или после себя — уже на месте.
      if (anchor === id) {
        return state;
      }

      const position = rest.indexOf(anchor);

      if (position === -1) {
        return missing(anchor);
      }

      index = 'before' in params ? position : position + 1;
    }

    return state.ids[index] === id
      ? state
      : commit(state, {
          ids: [...rest.slice(0, index), id, ...rest.slice(index)],
        });
  });

  const clear = createEvent<void>({ name: `${name}/clear` });
  on(clear, state => {
    const gone = [...state.ids, ...Object.keys(state.aliases)];

    return gone.length === 0
      ? state
      : commit(state, { ids: [], instances: {}, aliases: {} }, [
          { type: 'deleted', payload: gone },
        ]);
  });

  const alias = createEvent<AliasParams | AliasParams[]>({
    name: `${name}/alias`,
  });
  on(alias, (state, params) => {
    let aliases = state.aliases;

    for (const { alias: given, id } of toArray(params)) {
      const target = resolveAlias(aliases, id);

      // Настоящий id нельзя перекрыть алиасом.
      if (
        !Object.hasOwn(state.instances, target) ||
        Object.hasOwn(state.instances, given) ||
        (Object.hasOwn(aliases, given) && aliases[given] === target)
      ) {
        continue;
      }

      if (aliases === state.aliases) {
        aliases = { ...state.aliases };
      }

      setOwn(aliases, given, target);
    }

    return commit(state, { aliases });
  });

  const unalias = createEvent<Ids>({ name: `${name}/unalias` });
  on(unalias, (state, ids) => {
    const removed = toList(ids).filter(item =>
      Object.hasOwn(state.aliases, item),
    );

    if (removed.length === 0) {
      return state;
    }

    // Снятый алиас больше не ведёт к экземпляру: связи узнают об этом из `deleted`,
    // как об удалённом id.
    return commit(
      state,
      {
        aliases: withoutAliases(state.aliases, item => removed.includes(item)),
      },
      [{ type: 'deleted', payload: removed }],
    );
  });

  const applyLink = <Payload>(
    state: CollectionState<State>,
    target: ModelLink<State, Payload>,
    payload: Payload,
  ): CollectionState<State> => {
    switch (target.to) {
      case 'create':
      case 'upsert':
      case 'set': {
        const params = target.fn(payload);

        if (params === undefined) {
          return state;
        }

        return target.to === 'create'
          ? reduceCreate(state, params)
          : target.to === 'upsert'
            ? reduceUpsert(state, params)
            : reduceSet(state, params);
      }

      case 'delete': {
        const ids = target.fn(payload);

        return ids === undefined ? state : reduceDelete(state, ids);
      }

      case 'deleteWhere': {
        const isDeleted = target.fn(payload);

        return removeFrom(
          state,
          state.ids.filter(id => isDeleted(state.instances[id]!, id)),
        );
      }

      case 'deleteSelected':
        return removeFrom(state, target.fn(payload)(state));

      case 'applySelected': {
        const { action, select, change } = target.fn(payload);

        return applyTo(state, action, select(state), stamp, undefined, change);
      }

      case 'patch': {
        const instances = target.fn(payload)(state.instances);

        if (instances !== state.instances) {
          for (const id of state.ids) {
            const prev = state.instances[id]!;
            const next = instances[id]!;

            // Правка от связи не считается новой записью поля: иначе следующий факт
            // того же такта принял бы поправленную ссылку за свежую и пропустил её.
            if (next !== prev) {
              const record = writtenAt.get(prev);

              if (record) {
                writtenAt.set(next, record);
              }
            }
          }
        }

        return commit(state, { instances });
      }
    }
  };

  const link = <Payload>(
    clock: Event<Payload>,
    target: ModelLink<State, Payload>,
    useClockDirectly = false,
  ): void => {
    // Повторный `.on` с тем же событием заменил бы прежний обработчик, а связей
    // на одно событие бывает несколько — каждой нужен свой юнит. Собственное событие
    // подключается напрямую: так оно доходит до стора за столько же шагов, сколько
    // команды модели, и порядок записей одного такта совпадает с порядком вызовов.
    on(
      useClockDirectly ? clock : clock.map(payload => payload),
      (state, payload) => applyLink(state, target, payload),
    );
  };

  const react = <Type extends 'deleted' | 'renamed'>(
    source: { readonly [K in Type]: Event<FactPayload[K]> },
    fact: Type,
    target: ModelLink<State, FactPayload[Type]>,
  ): void => {
    const own: Event<unknown> = fact === 'deleted' ? deleted : renamed;

    if ((source[fact] as Event<unknown>) === own) {
      hooks[fact].add((state, payload) =>
        applyLink(state, target, payload as FactPayload[Type]),
      );
    } else {
      link(relationClock(source[fact]), target, true);
    }
  };

  const events = {} as Record<
    string,
    EventCallable<{ id: Ids; payload?: unknown }>
  >;

  for (const [action, reducer] of Object.entries(reducers)) {
    const event = createEvent<{ id: Ids; payload?: unknown }>({
      name: `${name}/${action}`,
    });
    on(event, (state, { id, payload }) =>
      applyTo(state, action, id, stamp, implicit, instance =>
        (reducer as (state: State, payload: unknown) => State | null)(
          instance,
          payload,
        ),
      ),
    );
    events[action] = event;
  }

  return {
    name,
    defaults,
    $state,
    $instances,
    $ids,
    $aliases,
    alias,
    unalias,
    create,
    add,
    addFx,
    upsert,
    set,
    created,
    update,
    delete: remove,
    deleted,
    rename,
    renamed,
    move,
    clear,
    events: events as Collection<State, Payloads>['events'],
    missed,
    at: id => atOf({ $instances, $aliases, events: events as never }, id),
    applied,
    restore,
    seed: (
      instances: Instances<State>,
      aliases: Record<string, string> = {},
      lastId?: number,
    ) => {
      // A seed exposes the writable store to a new fork. A private model
      // already belongs to one instance, so only restore can initialize it.
      if (accepts) throw Error('Cannot seed a private object model');
      return [$state, collectionState(instances, aliases, lastId)];
    },
    [internal]: {
      applying: object?.applying,
      allocate,
      link,
      react,
      reducers,
      track: (field: string) => {
        tracked.add(field);
      },
    },
  };
}
