import {
  combine,
  createEvent,
  type Event,
  type EventCallable,
  merge,
  sample,
  type Store,
} from 'effector';

import { type Instances, type Model, resolveAlias } from './model';

/** Часть модели, нужная связям: события экземпляров не участвуют, подходит любая модель с таким состоянием. */
export type ModelLike<State extends object> = Pick<
  Model<State, Record<never, unknown>>,
  | '$instances'
  | '$aliases'
  | 'create'
  | 'upsert'
  | 'delete'
  | 'deleted'
  | 'clear'
  | 'rename'
  | 'renamed'
  | 'update'
>;

type AnyModel = ModelLike<any>;
type StateOf<M> = M extends ModelLike<infer State> ? State : never;

/** Ключи состояния, значение которых подходит под `Value`. */
type KeysOf<State, Value> = {
  [K in keyof State]-?: [State[K]] extends [Value] ? K : never;
}[keyof State] &
  string;

// --- union -------------------------------------------------------------------

export type UnionModels = Record<string, AnyModel>;

/** Ссылка на экземпляр одной из моделей объединения. */
export type UnionRef<Models extends UnionModels> = {
  [K in keyof Models & string]: { kind: K; id: string };
}[keyof Models & string];

export type UnionInstances<Models extends UnionModels> = {
  [K in keyof Models]: Instances<StateOf<Models[K]>>;
};

/** Параметры создания экземпляра одной из моделей объединения. */
export type UnionCreateParams<Models extends UnionModels> = {
  [K in keyof Models & string]: {
    kind: K;
    id: string;
    data?: Partial<StateOf<Models[K]>>;
  };
}[keyof Models & string];

export interface Union<Models extends UnionModels> {
  readonly '~kind': 'union';
  readonly models: Models;
  /** Экземпляры всех моделей по ключам объединения. */
  readonly $instances: Store<UnionInstances<Models>>;
  /** Алиасы всех моделей по ключам объединения: в ссылке `{ kind, id }` id может быть алиасом. */
  readonly $aliases: Store<{ [K in keyof Models]: Record<string, string> }>;
  /** Создаёт экземпляры: каждый уходит в `create` своей модели. */
  readonly create: EventCallable<
    UnionCreateParams<Models> | UnionCreateParams<Models>[]
  >;
  /** Дополняет или создаёт экземпляры: каждый уходит в `upsert` своей модели. */
  readonly upsert: EventCallable<
    UnionCreateParams<Models> | UnionCreateParams<Models>[]
  >;
  /** Удаляет экземпляры по ссылкам: каждая уходит в свою модель. */
  readonly delete: EventCallable<UnionRef<Models> | UnionRef<Models>[]>;
}

/** Несколько моделей как одна коллекция: экземпляр адресуется парой `{ kind, id }`. */
export function union<Models extends UnionModels>(
  models: Models,
): Union<Models> {
  const stores = {} as Record<string, Store<Instances<object>>>;

  const aliasStores = {} as Record<string, Store<Record<string, string>>>;

  for (const [kind, member] of Object.entries(models)) {
    stores[kind] = member.$instances;
    aliasStores[kind] = member.$aliases;
  }

  const $aliases = combine(aliasStores) as unknown as Union<Models>['$aliases'];

  const $instances = combine(stores) as unknown as Store<
    UnionInstances<Models>
  >;
  const remove = createEvent<UnionRef<Models> | UnionRef<Models>[]>();
  const create = createEvent<
    UnionCreateParams<Models> | UnionCreateParams<Models>[]
  >();
  const upsert = createEvent<
    UnionCreateParams<Models> | UnionCreateParams<Models>[]
  >();

  const paramsOf = (
    params: UnionCreateParams<Models> | UnionCreateParams<Models>[],
    kind: string,
  ) =>
    (Array.isArray(params) ? params : [params])
      .filter(item => item.kind === kind)
      .map(({ id, data }) => (data === undefined ? { id } : { id, data }));

  for (const [kind, member] of Object.entries(models)) {
    sample({
      clock: create,
      filter: params => paramsOf(params, kind).length > 0,
      fn: params => paramsOf(params, kind),
      target: member.create,
    });

    sample({
      clock: upsert,
      filter: params => paramsOf(params, kind).length > 0,
      fn: params => paramsOf(params, kind),
      target: member.upsert,
    });

    sample({
      clock: remove,
      filter: refs =>
        (Array.isArray(refs) ? refs : [refs]).some(ref => ref.kind === kind),
      fn: refs =>
        (Array.isArray(refs) ? refs : [refs])
          .filter(ref => ref.kind === kind)
          .map(ref => ref.id),
      target: member.delete,
    });
  }

  return {
    '~kind': 'union',
    models,
    $instances,
    $aliases,
    create,
    upsert,
    delete: remove,
  };
}

function isUnion(
  value: AnyModel | Union<UnionModels>,
): value is Union<UnionModels> {
  return '~kind' in value && value['~kind'] === 'union';
}

// --- child -------------------------------------------------------------------

export interface ChildConfig<Parent extends object, State extends object> {
  parent: ModelLike<Parent>;
  model: ModelLike<State>;
  /** Поле дочернего экземпляра с id (или алиасом) родителя; `null` — у ребёнка нет родителя (корень дерева). */
  key: KeysOf<State, string | null>;
}

export interface Child<State extends object = object> {
  /** Модель дочерних экземпляров. */
  readonly model: ModelLike<State>;
  /** Алиасы родителя: по ним хуки находят детей, когда родитель задан алиасом. */
  readonly parent: { readonly $aliases: Store<Record<string, string>> };
  /** Id дочерних экземпляров по настоящему id родителя, в порядке создания. */
  readonly $idsByParent: Store<Record<string, string[]>>;
}

/**
 * Дочерние экземпляры принадлежат родителю: хранят его id в поле `key`
 * и удаляются вместе с ним. Переименование родителя переносит детей.
 */
export function child<Parent extends object, State extends object>(
  config: ChildConfig<Parent, State>,
): Child<State> {
  const { parent, model, key } = config;
  const parentOf = (state: State): unknown =>
    (state as Record<string, unknown>)[key];

  // Ребёнок может хранить алиас родителя — в индексе он лежит под настоящим id.
  const $idsByParent = combine(
    model.$instances,
    parent.$aliases,
    (instances, aliases) => {
      const index: Record<string, string[]> = {};

      for (const [id, state] of Object.entries(instances)) {
        const parentId = parentOf(state);

        if (typeof parentId === 'string') {
          (index[resolveAlias(aliases, parentId)] ??= []).push(id);
        }
      }

      return index;
    },
  );

  const childrenOf = (
    instances: Instances<State>,
    match: (parentId: string) => boolean,
  ): string[] =>
    Object.entries(instances)
      .filter(([, state]) => {
        const parentId = parentOf(state);

        return typeof parentId === 'string' && match(parentId);
      })
      .map(([id]) => id);

  // Модель может быть дочерней для самой себя — так получается дерево.
  const isTree =
    (parent.$instances as unknown) === (model.$instances as unknown);

  const descendantsOf = (
    instances: Instances<State>,
    ids: readonly string[],
  ): string[] => {
    const found = new Set<string>();
    let level = new Set(ids);

    // В дереве удаляется вся ветка; у обычной связи ровно один уровень:
    // id ребёнка может совпасть с id другого родителя, и идти глубже нельзя.
    while (level.size > 0) {
      const next = new Set<string>();

      for (const id of childrenOf(instances, parentId => level.has(parentId))) {
        if (!found.has(id)) {
          found.add(id);
          next.add(id);
        }
      }

      level = isTree ? next : new Set();
    }

    return [...found];
  };

  // В `deleted` — настоящие id и их алиасы, так что ребёнок находится и по алиасу родителя.
  // Пустые списки отсекаются: в дереве `model.delete` — это и есть `parent.delete`,
  // без фильтра каскад запускал бы сам себя бесконечно.
  sample({
    clock: parent.deleted,
    source: model.$instances,
    filter: (instances, ids) => descendantsOf(instances, ids).length > 0,
    fn: (instances, ids) => descendantsOf(instances, ids),
    target: model.delete,
  });

  if (!isTree) {
    sample({
      clock: parent.clear,
      source: model.$instances,
      filter: instances => childrenOf(instances, () => true).length > 0,
      fn: instances => childrenOf(instances, () => true),
      target: model.delete,
    });
  }

  sample({
    clock: parent.renamed,
    source: model.$instances,
    filter: (instances, { from }) =>
      childrenOf(instances, parentId => parentId === from).length > 0,
    fn: (instances, { from, to }) => ({
      id: childrenOf(instances, parentId => parentId === from),
      data: { [key]: to } as Partial<State>,
    }),
    target: model.update,
  });

  return { model, parent: { $aliases: parent.$aliases }, $idsByParent };
}

// --- ref ---------------------------------------------------------------------

type RefItem<Target> =
  Target extends Union<infer Models> ? UnionRef<Models> : string;

export interface RefConfig<
  State extends object,
  Target extends AnyModel | Union<any>,
> {
  from: ModelLike<State>;
  /** Поле со ссылкой: одна (`item | null`) или список. */
  field: KeysOf<State, RefItem<Target> | null | readonly RefItem<Target>[]>;
  to: Target;
}

interface TargetSignals {
  /** Ссылки, подходящие под предикат, должны исчезнуть. */
  removed: Event<(item: unknown) => boolean>;
  /** Ссылки заменяются: возвращается та же ссылка, если менять нечего. */
  replaced: Event<(item: unknown) => unknown>;
}

function modelSignals(
  target: AnyModel,
  wrap: (id: string) => unknown,
  read: (item: unknown) => string | undefined,
): TargetSignals {
  return {
    removed: merge([
      // В списке и алиасы удалённых экземпляров: ссылка через алиас тоже пропадает.
      target.deleted.map(deleted => (item: unknown) => {
        const id = read(item);

        return id !== undefined && deleted.includes(id);
      }),
      target.clear.map(() => (item: unknown) => read(item) !== undefined),
    ]),
    replaced: target.renamed.map(
      ({ from, to }) =>
        (item: unknown) =>
          read(item) === from ? wrap(to) : item,
    ),
  };
}

function targetSignals(target: AnyModel | Union<UnionModels>): TargetSignals {
  if (!isUnion(target)) {
    return modelSignals(
      target,
      id => id,
      item => (typeof item === 'string' ? item : undefined),
    );
  }

  const members = Object.entries(target.models).map(([kind, member]) =>
    modelSignals(
      member,
      id => ({ kind, id }),
      item =>
        typeof item === 'object' &&
        item !== null &&
        (item as { kind?: unknown }).kind === kind
          ? (item as { id: string }).id
          : undefined,
    ),
  );

  return {
    removed: merge(members.map(member => member.removed)),
    replaced: merge(members.map(member => member.replaced)),
  };
}

/**
 * Ссылка на экземпляры, которые живут в другой модели (или объединении).
 * Поле остаётся обычными данными; связь лишь поддерживает его целостность:
 * удалённые экземпляры пропадают из ссылок, переименованные — переносятся.
 */
export function ref<State extends object, Target extends AnyModel | Union<any>>(
  config: RefConfig<State, Target>,
): void {
  const { from, field } = config;
  const signals = targetSignals(config.to as AnyModel | Union<UnionModels>);

  const rewrite = (
    instances: Instances<State>,
    change: (value: unknown) => unknown,
  ): Instances<State> => {
    let next = instances;

    for (const [id, state] of Object.entries(instances)) {
      const current = (state as Record<string, unknown>)[field];
      const updated = change(current);

      if (updated !== current) {
        if (next === instances) {
          next = { ...instances };
        }

        next[id] = { ...state, [field]: updated };
      }
    }

    return next;
  };

  sample({
    clock: signals.removed,
    source: from.$instances,
    fn: (instances, isRemoved) =>
      rewrite(instances, value => {
        if (Array.isArray(value)) {
          return value.some(isRemoved)
            ? value.filter(item => !isRemoved(item))
            : value;
        }

        return value !== null && isRemoved(value) ? null : value;
      }),
    target: from.$instances,
  });

  sample({
    clock: signals.replaced,
    source: from.$instances,
    fn: (instances, replace) =>
      rewrite(instances, value => {
        if (Array.isArray(value)) {
          const replaced = value.map(replace);

          return replaced.some((item, index) => item !== value[index])
            ? replaced
            : value;
        }

        return value === null ? value : replace(value);
      }),
    target: from.$instances,
  });
}
