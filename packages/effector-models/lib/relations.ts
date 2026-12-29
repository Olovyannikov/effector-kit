import { trackMembers } from './runtime/lifetime';
import { combine, createEvent, type EventCallable, type Store } from 'effector';
import {
  relationHooks,
  declareRelation,
  commandClock,
  interfaceAccess,
  ownInterface,
  orderCommand,
  prepareChildren,
  projectionFactory,
  reconcile,
} from './effector/graph';

import {
  type Instances,
  type Writer,
  internal,
  resolveAlias,
  setOwn,
  writtenAfter,
} from './model';

/** Часть модели, нужная связям: события экземпляров не участвуют, подходит любая модель с таким состоянием. */
export type CollectionLike<State extends object> = Pick<
  Writer<State>,
  | '$instances'
  | '$ids'
  | '$aliases'
  | 'delete'
  | 'deleted'
  | 'clear'
  | 'rename'
  | 'renamed'
  | typeof internal
>;

type AnyModel = CollectionLike<any>;

/** Тип экземпляра модели: `StateOf<typeof Todos>`. */
export type StateOf<M> = M extends { $instances: Store<Instances<infer State>> }
  ? State
  : M extends { instances: { $state: Store<Instances<infer S>> } }
    ? S
    : never;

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

export type UnionModels = Record<
  string,
  AnyModel & { readonly update: EventCallable<any> }
>;
export type ModelMembers = Record<string, DataModel<any>>;
type Members = Record<
  string,
  { $instances: Store<Instances<any>> } | ModelMembers[string]
>;

export interface ModelUnion<M extends ModelMembers> {
  readonly '~kind': 'union';
  readonly models: Readonly<M>;
  readonly instances: {
    readonly $state: Store<UnionInstances<M>>;
    readonly delete: EventCallable<UnionRef<M> | readonly UnionRef<M>[]>;
  };
}

type ValidKinds<M> = {
  [K in keyof M]: 'kind' extends keyof M[K] | keyof StateOf<M[K]>
    ? never
    : unknown;
};

/** Ссылка на экземпляр одной из моделей объединения. */
export type UnionRef<Models extends Members> = {
  [K in keyof Models & string]: { kind: K; id: string };
}[keyof Models & string];

export type UnionInstances<Models extends Members> = {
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

export function rowsOf<S extends object>(model: DataModel<S>): Writer<S> {
  return model.instances[internal] as Writer<S>;
}

function storage(model: AnyModel | DataModel<any>): AnyModel {
  return 'instances' in model ? rowsOf(model) : model;
}

type Address = { kind: string; id: string };
function idsOfKind(
  refs: Address | readonly Address[],
  kind: string,
): string[] | undefined {
  const list: readonly Address[] = 'kind' in refs ? [refs] : refs;
  const ids = list.filter(ref => ref.kind === kind).map(ref => ref.id);
  return ids.length ? ids : undefined;
}

/** Несколько моделей с общим адресом `{ kind, id }`. */
export function union<M extends ModelMembers>(
  models: M & ValidKinds<M>,
): ModelUnion<M>;
export function union(models: ModelMembers): ModelUnion<ModelMembers> {
  models = Object.freeze({ ...models });
  const stores: Record<string, Store<Instances<object>>> = {};
  const remove = createEvent<Address | readonly Address[]>();
  const access = interfaceAccess(Object.values(models));
  const accepted = commandClock(remove, [], access);
  for (const [kind, member] of Object.entries(models)) {
    if (!member.instances || !(internal in member.instances))
      throw new TypeError('Expected object models in union');
    const rows = rowsOf(member);
    if (Object.hasOwn(rows.defaults, 'kind') || Object.hasOwn(member, 'kind'))
      throw new TypeError('Union member conflicts with kind: ' + kind);
    setOwn(stores, kind, rows.$instances);
    const matching = accepted.filterMap(refs => idsOfKind(refs, kind));
    rows[internal].link(matching, { to: 'delete', fn: ids => ids }, true);
  }
  const kinds = Object.keys(stores);
  const inRegion = projectionFactory('relation', access);
  const $state = inRegion(() =>
    combine(Object.values(stores), states =>
      Object.fromEntries(kinds.map((kind, index) => [kind, states[index]!])),
    ),
  );
  trackMembers($state, stores, inRegion);
  return ownInterface(
    {
      '~kind': 'union' as const,
      models,
      instances: { $state, delete: orderCommand(remove) },
    },
    access,
  );
}

export function collectionUnion<Models extends UnionModels>(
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

  // Модели подписаны на события объединения напрямую: вызовы подряд в одном такте не теряются.
  for (const [kind, member] of Object.entries(models)) {
    member[internal].link(create, {
      to: 'create',
      fn: params => {
        const own = paramsOf(params, kind);

        return own.length > 0 ? own : undefined;
      },
    });

    member[internal].link(upsert, {
      to: 'upsert',
      fn: params => {
        const own = paramsOf(params, kind);

        return own.length > 0 ? own : undefined;
      },
    });

    member[internal].link(remove, {
      to: 'delete',
      fn: refs => idsOfKind(refs, kind),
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
  value: RefDestination,
): value is Union<UnionModels> | ModelUnion<ModelMembers> {
  return '~kind' in value && value['~kind'] === 'union';
}

// Keep unchanged id lists stable across updates and interleaved scopes.
function stableGroups(previous: Referrers, index: Referrers): Referrers {
  const groups = Object.entries(index);
  let unchanged = groups.length === Object.keys(previous).length;
  for (const [key, list] of groups) {
    const known = Object.hasOwn(previous, key) ? previous[key] : undefined;
    if (
      known &&
      known.length === list.length &&
      list.every((id, i) => id === known[i])
    ) {
      setOwn(index, key, known);
    } else unchanged = false;
  }
  return unchanged ? previous : index;
}

// --- child -------------------------------------------------------------------

export interface ChildConfig<Parent extends object, State extends object> {
  parent: CollectionLike<Parent>;
  children: CollectionLike<State>;
  /** Поле дочернего экземпляра с id (или алиасом) родителя; `null` — у ребёнка нет родителя (корень дерева). */
  key: KeysOf<State, string | null>;
}

export interface Child<State extends object = object> {
  /** Коллекция дочерних экземпляров. */
  readonly children: CollectionLike<State>;
  /** Поле дочернего экземпляра с id родителя. */
  readonly key: string;
  /** Алиасы родителя: по ним хуки находят детей, когда родитель задан алиасом. */
  readonly parent: { readonly $aliases: Store<Record<string, string>> };
  /** Id дочерних экземпляров по настоящему id родителя, в порядке модели детей. */
  readonly $idsByParent: Store<Record<string, string[]>>;
}

export type DataModel<S extends object> = {
  readonly instances: {
    readonly [internal]: { readonly defaults: S };
    readonly $state: Store<Instances<S>>;
  };
};
export type ModelChildConfig<P extends object, S extends object> = {
  parent: DataModel<P>;
  children: DataModel<S>;
  field: KeysOf<S, string | null>;
};
export type ModelChild<S extends object> = {
  readonly $idsByParent: Store<Record<string, string[]>>;
  readonly [internal]: {
    readonly children: { readonly $instances: Store<Instances<S>> };
  };
};

/**
 * Дочерние экземпляры принадлежат родителю: хранят его id в поле `field`
 * и удаляются вместе с ним. Переименование родителя переносит детей.
 */
type Rule = {
  field: string;
  kind: 'child' | 'ref';
  targets: Map<string | undefined, AnyModel>;
};
const rules = new WeakMap<AnyModel, ReturnType<typeof relationHooks<Rule>>>();
function claim(from: AnyModel, rule: Rule) {
  let registry = rules.get(from);
  if (!registry) {
    registry = relationHooks<Rule>(true);
    rules.set(from, registry);
  }
  for (const current of registry.active()) {
    if (current.field !== rule.field) continue;
    if (
      current.kind !== rule.kind ||
      current.targets.size !== rule.targets.size ||
      [...rule.targets].some(
        ([key, value]) => current.targets.get(key) !== value,
      )
    )
      throw Error('Conflicting relation for field ' + rule.field);
  }
  registry.add(rule);
}

export function child<Parent extends object, State extends object>(
  config: ModelChildConfig<Parent, State>,
): ModelChild<State> {
  return declareRelation([config.parent, config.children], () => {
    claim(rowsOf(config.children), {
      field: config.field,
      kind: 'child',
      targets: new Map([[undefined, rowsOf(config.parent)]]),
    });
    const relation = collectionChild({
      parent: rowsOf(config.parent),
      children: rowsOf(config.children),
      key: config.field,
    });
    return { $idsByParent: relation.$idsByParent, [internal]: relation };
  });
}

export function collectionChild<Parent extends object, State extends object>(
  config: ChildConfig<Parent, State>,
): Child<State> {
  const { parent, children, key } = config;
  const parentOf = (state: State): unknown =>
    (state as Record<string, unknown>)[key];

  // Ребёнок может хранить алиас родителя — в индексе он лежит под настоящим id.
  const inRegion = projectionFactory('relation');
  const $idsByParent = reconcile(
    inRegion(() =>
      combine(
        children.$ids,
        children.$instances,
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
      ),
    ),
    stableGroups,
  );

  // В `deleted` — настоящие id и их алиасы, так что ребёнок находится и по алиасу родителя.
  // В дереве удаление детей порождает новый факт, и ветка уходит уровень за уровнем;
  // когда удалять нечего, факта нет — каскад останавливается.
  children[internal].track(key);
  const from = parent[internal].applying;
  const to = children[internal].applying;
  if (from && to) prepareChildren(from, to);

  children[internal].react(parent, 'deleted', {
    to: 'deleteWhere',
    fn: ids => {
      const removed = new Set(ids);
      return state => {
        const parentId = parentOf(state);

        return (
          typeof parentId === 'string' &&
          removed.has(parentId) &&
          // Ребёнок, записанный уже после удаления, относится к новому родителю с тем же id.
          !writtenAfter(state, key, ids)
        );
      };
    },
  });

  children[internal].react(parent, 'renamed', {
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

  return { children, key, parent: { $aliases: parent.$aliases }, $idsByParent };
}

// --- ref ---------------------------------------------------------------------

type RefDestination =
  | AnyModel
  | Union<UnionModels>
  | DataModel<any>
  | ModelUnion<ModelMembers>;
type RefItem<Target> = Target extends {
  readonly '~kind': 'union';
  models: infer M extends Members;
}
  ? UnionRef<M>
  : string;

export interface RefConfig<
  State extends object,
  Target extends AnyModel | Union<any>,
> {
  from: CollectionLike<State>;
  /** Поле со ссылкой: одна (`item | null`) или список. */
  field: RefKeys<State, RefItem<Target>>;
  to: Target;
}

/** Кто ссылается: id экземпляров `from` по настоящему id цели. */
export type Referrers = Record<string, string[]>;

export interface Ref<Target> {
  /** Цель ссылки — модель или объединение. */
  readonly to: Target;
  /**
   * Обратный индекс: id экземпляров, которые ссылаются на цель, в порядке модели `from`.
   * Для модели — по настоящему id цели, для объединения — по ключу модели и затем по id.
   * Стор создаётся при первом обращении.
   */
  readonly $idsByTarget: Store<
    Target extends {
      readonly '~kind': 'union';
      models: infer Models extends Members;
    }
      ? { [K in keyof Models]: Referrers }
      : Referrers
  >;
}

interface RefTarget {
  /** Ключ модели в объединении; `undefined` — цель одна. */
  kind: string | undefined;
  model: AnyModel;
  /** Id экземпляра этой модели в элементе ссылки; `undefined` — элемент не про неё. */
  read: (item: unknown) => string | undefined;
  /** Тот же элемент с новым id: остальные его поля сохраняются. */
  move: (item: unknown, to: string) => unknown;
}

function refTargets(target: RefDestination): RefTarget[] {
  if (!isUnion(target)) {
    return [
      {
        kind: undefined,
        model: storage(target),
        read: item => (typeof item === 'string' ? item : undefined),
        move: (_, to) => to,
      },
    ];
  }

  return Object.entries(target.models).map(([kind, member]) => ({
    kind,
    model: storage(member),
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
export type ModelRefConfig<
  State extends object,
  Target extends DataModel<any> | ModelUnion<any>,
> = {
  from: DataModel<State>;
  field: RefKeys<State, RefItem<Target>>;
  to: Target;
};
export function ref<
  State extends object,
  Target extends DataModel<any> | ModelUnion<any>,
>({ from, field, to }: ModelRefConfig<State, Target>): Ref<Target> {
  return declareRelation([from, to], () => {
    claim(rowsOf(from), {
      field,
      kind: 'ref',
      targets: new Map(
        refTargets(to).map(target => [target.kind, target.model]),
      ),
    });
    return connectRef(rowsOf(from), field, to);
  });
}

export function collectionRef<
  State extends object,
  Target extends AnyModel | Union<any>,
>({ from, field, to }: RefConfig<State, Target>): Ref<Target> {
  return connectRef(from, field, to);
}

function connectRef<State extends object, Target extends RefDestination>(
  from: CollectionLike<State>,
  field: string,
  to: Target,
): Ref<Target> {
  const targets = refTargets(to);
  from[internal].track(field);

  const inRegion = projectionFactory('relation');
  const createIndex = () => {
    const $groups = combine(
      [
        from.$ids,
        from.$instances,
        ...targets.map(target => target.model.$aliases),
      ] as const,
      ([ids, instances, ...aliases]) => {
        const byKind: Referrers[] = targets.map(() => ({}));

        for (const id of ids) {
          const state = instances[id];
          const value =
            state === undefined
              ? null
              : (state as Record<string, unknown>)[field];
          const items = Array.isArray(value)
            ? value
            : value === null || value === undefined
              ? []
              : [value];

          for (const item of items) {
            targets.forEach((target, position) => {
              const given = target.read(item);

              if (given === undefined) {
                return;
              }

              // Ссылка может хранить алиас цели — в индексе она лежит под настоящим id.
              const real = resolveAlias(aliases[position]!, given);
              const index = byKind[position]!;

              if (!Object.hasOwn(index, real)) {
                setOwn<string[]>(index, real, []);
              }

              // Одна цель дважды в одном списке — один ссылающийся.
              if (index[real]!.at(-1) !== id) {
                index[real]!.push(id);
              }
            });
          }
        }

        return byKind;
      },
    );
    const $stable = reconcile($groups, (previous, next) => {
      const groups = next.map((index, i) => stableGroups(previous[i]!, index));
      return groups.every((index, i) => index === previous[i])
        ? previous
        : groups;
    });
    if (targets.length === 1 && targets[0]!.kind === undefined)
      return $stable.map(groups => groups[0]!);
    return $stable.map(groups =>
      Object.fromEntries(
        targets.map((target, i) => [target.kind!, groups[i]!]),
      ),
    );
  };

  let $idsByTarget: ReturnType<typeof createIndex> | undefined;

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

  for (const { model: target, read, move } of targets) {
    // В списке и алиасы удалённых экземпляров: ссылка через алиас тоже пропадает.
    from[internal].react(target, 'deleted', {
      to: 'patch',
      fn: deleted => instances => {
        const removed = new Set(deleted);
        const isRemoved = (item: unknown) => {
          const id = read(item);

          return id !== undefined && removed.has(id);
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

    from[internal].react(target, 'renamed', {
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

  return {
    to: to,
    get $idsByTarget() {
      $idsByTarget ??= inRegion(createIndex);

      return $idsByTarget as unknown as Ref<Target>['$idsByTarget'];
    },
  };
}
