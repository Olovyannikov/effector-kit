import { combine, createEvent, type EventCallable, type Store } from 'effector';

import {
  type Instances,
  type Model,
  resolveAlias,
  setOwn,
  writtenAfter,
} from './model';

/** Часть модели, нужная связям: события экземпляров не участвуют, подходит любая модель с таким состоянием. */
export type ModelLike<State extends object> = Pick<
  Model<State, Record<never, unknown>>,
  | '$instances'
  | '$ids'
  | '$aliases'
  | 'create'
  | 'upsert'
  | 'delete'
  | 'deleted'
  | 'clear'
  | 'rename'
  | 'renamed'
  | 'update'
  | '~link'
  | '~react'
  | '~track'
>;

type AnyModel = ModelLike<any>;
type StateOf<M> = M extends ModelLike<infer State> ? State : never;

/** Ключи состояния, значение которых подходит под `Value`. */
type KeysOf<State, Value> = {
  [K in keyof State]-?: [State[K]] extends [Value] ? K : never;
}[keyof State] &
  string;

/**
 * Поля под ссылку: список или одна ссылка. Одиночное поле обязано допускать `null` —
 * им заменяется ссылка на удалённый экземпляр.
 */
type RefKeys<State, Item> = {
  [K in keyof State]-?: [State[K]] extends [readonly Item[]]
    ? K
    : null extends State[K]
      ? [State[K]] extends [Item | null]
        ? K
        : never
      : never;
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

  const refsOf = (refs: UnionRef<Models> | UnionRef<Models>[], kind: string) =>
    (Array.isArray(refs) ? refs : [refs])
      .filter(item => item.kind === kind)
      .map(item => item.id);

  // Модели подписаны на события объединения напрямую: вызовы подряд в одном такте не теряются.
  for (const [kind, member] of Object.entries(models)) {
    member['~link'](create, {
      to: 'create',
      fn: params => {
        const own = paramsOf(params, kind);

        return own.length > 0 ? own : undefined;
      },
    });

    member['~link'](upsert, {
      to: 'upsert',
      fn: params => {
        const own = paramsOf(params, kind);

        return own.length > 0 ? own : undefined;
      },
    });

    member['~link'](remove, {
      to: 'delete',
      fn: refs => {
        const own = refsOf(refs, kind);

        return own.length > 0 ? own : undefined;
      },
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
  /** Id дочерних экземпляров по настоящему id родителя, в порядке модели детей. */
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
    model.$ids,
    model.$instances,
    parent.$aliases,
    (ids, instances, aliases) => {
      const index: Record<string, string[]> = {};

      for (const id of ids) {
        const state = instances[id];
        const parentId = state === undefined ? undefined : parentOf(state);

        if (typeof parentId === 'string') {
          const real = resolveAlias(aliases, parentId);

          if (!Object.hasOwn(index, real)) {
            setOwn(index, real, []);
          }

          index[real]!.push(id);
        }
      }

      return index;
    },
  );

  // В `deleted` — настоящие id и их алиасы, так что ребёнок находится и по алиасу родителя.
  // В дереве удаление детей порождает новый факт, и ветка уходит уровень за уровнем;
  // когда удалять нечего, факта нет — каскад останавливается.
  model['~track'](key);

  model['~react'](parent, 'deleted', {
    to: 'deleteWhere',
    fn: ids => state => {
      const parentId = parentOf(state);

      return (
        typeof parentId === 'string' &&
        ids.includes(parentId) &&
        // Ребёнок, записанный уже после удаления, относится к новому родителю с тем же id.
        !writtenAfter(state, key, ids)
      );
    },
  });

  model['~react'](parent, 'renamed', {
    to: 'patch',
    fn: fact => instances => {
      const { from, to } = fact;
      let next = instances;

      for (const [id, state] of Object.entries(instances)) {
        if (parentOf(state) === from && !writtenAfter(state, key, fact)) {
          if (next === instances) {
            next = { ...instances };
          }

          setOwn<State>(next, id, { ...state, [key]: to });
        }
      }

      return next;
    },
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
  field: RefKeys<State, RefItem<Target>>;
  to: Target;
}

interface RefTarget {
  model: AnyModel;
  /** Id экземпляра этой модели в элементе ссылки; `undefined` — элемент не про неё. */
  read: (item: unknown) => string | undefined;
  /** Тот же элемент с новым id: остальные его поля сохраняются. */
  move: (item: unknown, to: string) => unknown;
}

function refTargets(target: AnyModel | Union<UnionModels>): RefTarget[] {
  if (!isUnion(target)) {
    return [
      {
        model: target,
        read: item => (typeof item === 'string' ? item : undefined),
        move: (_, to) => to,
      },
    ];
  }

  return Object.entries(target.models).map(([kind, member]) => ({
    model: member,
    read: item =>
      typeof item === 'object' &&
      item !== null &&
      (item as { kind?: unknown }).kind === kind
        ? (item as { id: string }).id
        : undefined,
    move: (item, to) => ({ ...(item as object), id: to }),
  }));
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
  from['~track'](field);

  const rewrite = (
    instances: Instances<State>,
    fact: object,
    change: (value: unknown) => unknown,
  ): Instances<State> => {
    let next = instances;

    for (const [id, state] of Object.entries(instances)) {
      // Ссылка, записанная уже после факта, указывает на новый экземпляр с тем же id.
      if (writtenAfter(state, field, fact)) {
        continue;
      }

      const current = (state as Record<string, unknown>)[field];
      const updated = change(current);

      if (updated !== current) {
        if (next === instances) {
          next = { ...instances };
        }

        setOwn<State>(next, id, { ...state, [field]: updated });
      }
    }

    return next;
  };

  for (const { model: target, read, move } of refTargets(
    config.to as AnyModel | Union<UnionModels>,
  )) {
    // В списке и алиасы удалённых экземпляров: ссылка через алиас тоже пропадает.
    from['~react'](target, 'deleted', {
      to: 'patch',
      fn: deleted => instances => {
        const isRemoved = (item: unknown) => {
          const id = read(item);

          return id !== undefined && deleted.includes(id);
        };

        return rewrite(instances, deleted, value => {
          if (Array.isArray(value)) {
            return value.some(isRemoved)
              ? value.filter(item => !isRemoved(item))
              : value;
          }

          return value !== null && isRemoved(value) ? null : value;
        });
      },
    });

    from['~react'](target, 'renamed', {
      to: 'patch',
      fn: fact => instances => {
        const { from: before, to } = fact;
        const replace = (item: unknown) =>
          read(item) === before ? move(item, to) : item;

        return rewrite(instances, fact, value => {
          if (Array.isArray(value)) {
            const replaced = value.map(replace);

            return replaced.some((item, index) => item !== value[index])
              ? replaced
              : value;
          }

          return value === null ? value : replace(value);
        });
      },
    });
  }
}
