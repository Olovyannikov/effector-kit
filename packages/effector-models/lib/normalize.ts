import { createEvent, type EventCallable } from 'effector';

import { orderCommands } from './runtime/graph';
import { internal, type CreateParams } from './model';
import {
  rowsOf,
  type Child,
  type CollectionLike,
  type DataModel,
  type ModelChild,
} from './relations';

/** Где находится элемент вложенного документа. */
export interface NormalizeContext {
  /** Id родителя; `null` у элементов верхнего уровня. */
  parentId: string | null;
  /** Позиция среди соседей. */
  index: number;
}

type ItemOf<List> = List extends readonly (infer Item)[] ? Item : never;

/** Ключи элемента, под которыми лежат вложенные списки. */
type ListKeys<Input> = {
  [Name in keyof Input]-?: NonNullable<Input[Name]> extends readonly unknown[]
    ? Name
    : never;
}[keyof Input];

/** Где находится элемент вложенного списка: родитель у него есть всегда. */
export interface NestedContext extends NormalizeContext {
  parentId: string;
}

/** Как элементы одного уровня документа становятся экземплярами. */
export interface NormalizeSpec<
  Input,
  State = any,
  Context extends NormalizeContext = NormalizeContext,
> {
  /** Id экземпляра. Имя, уникальное только внутри родителя, дополняется его id. */
  id: (item: Input, context: Context) => string;
  /** Данные экземпляра; по умолчанию — сам элемент без вложенных списков. */
  data?: (item: Input, context: Context) => Partial<State>;
  /** Вложенные списки: ключ элемента → куда и как их раскладывать. */
  nested?: {
    [Name in ListKeys<Input>]?: NestedSpec<ItemOf<NonNullable<Input[Name]>>>;
  };
}

/**
 * Вложенный список: экземпляры уходят в дочернюю модель связи, а поле с id родителя
 * заполняется само. `recursive` — у детей то же устройство, что у этого уровня (дерево).
 */
export type NestedSpec<Input> =
  | ({ relation: Child<any>; recursive?: false } & NormalizeSpec<
      Input,
      any,
      NestedContext
    >)
  | { relation: Child<any>; recursive: true };

export interface Normalizer<Input> {
  /**
   * Заменяет содержимое всех затронутых моделей документом — как `model.set`:
   * пропавшее удаляется, новое создаётся, неизменённое сохраняет ссылку.
   */
  readonly set: EventCallable<Input[]>;
  /** Дополняет модели документом — как `model.upsert`: ничего не удаляет. */
  readonly upsert: EventCallable<Input | Input[]>;
}

export interface ModelSpec<
  Input,
  State,
  Context extends NormalizeContext = NormalizeContext,
> {
  id: (item: Input, context: Context) => string;
  data?: (item: Input, context: Context) => Partial<State>;
  nested?: {
    [Key in ListKeys<Input>]?: ModelNested<ItemOf<NonNullable<Input[Key]>>>;
  };
}
export type ModelNested<Input> =
  | (Input extends { id: string } ? ModelChild<any> : never)
  | { relation: ModelChild<any>; recursive: true }
  | ({ relation: ModelChild<any>; recursive?: false } & ModelSpec<
      Input,
      any,
      NestedContext
    >);

type Relations = Record<string, ModelChild<any>>;
type DocumentRow<S> = { id: string } & Partial<Omit<S, 'id'>>;
type Document<S, R extends Relations> = DocumentRow<S> & {
  [K in keyof R]?: R[K] extends ModelChild<infer Row>
    ? readonly DocumentRow<Row>[]
    : never;
};

type AnyModel = CollectionLike<any>;
type Level = {
  target: AnyModel;
  id?: (item: unknown, context: NormalizeContext) => string;
  data?: (item: unknown, context: NormalizeContext) => object;
  nested: Map<string, { key: string; level: Level }>;
};

/**
 * Раскладывает вложенный документ — ответ бэкенда, где дети лежат внутри родителей, —
 * по моделям одним событием.
 *
 * ```ts
 * const menu = normalize(Restaurants, {
 *   id: (restaurant: RestaurantDto) => restaurant.name,
 *   nested: {
 *     dishes: {
 *       relation: dishes, // child({ parent: Restaurants, children: Dishes, field: 'restaurant' })
 *       id: (dish, { parentId }) => `${parentId}/${dish.name}`,
 *     },
 *   },
 * });
 *
 * sample({ clock: loadRestaurantsFx.doneData, target: menu.set });
 * ```
 *
 * Поле связи с id родителя заполняется само. Данные экземпляра по умолчанию — элемент
 * без вложенных списков.
 */
export function normalize<Input, State extends object>(
  model: DataModel<State>,
  spec: ModelSpec<Input, State>,
): Normalizer<Input>;
export function normalize<
  State extends object,
  R extends Relations = Record<never, never>,
>(
  model: DataModel<State>,
  spec: { nested?: R; id?: never; data?: never },
): Normalizer<Document<State, R>>;
export function normalize<Input>(
  model: DataModel<any>,
  spec: ModelSpec<any, any, any> | { nested?: Relations },
): Normalizer<Input> {
  return normalizeRows<Input>(rowsOf(model), spec, 'object');
}

export function normalizeRows<Input>(
  root: AnyModel,
  spec:
    | NormalizeSpec<any, any, any>
    | ModelSpec<any, any, any>
    | { nested?: Relations },
  mode: 'collection' | 'object' = 'collection',
): Normalizer<Input> {
  const models = new Set<AnyModel>();

  // Resolve the public relation handles once. Recursive children reuse
  // the mappers and nested relations of their parent level.
  function prepare(target: AnyModel, config: typeof spec): Level {
    models.add(target);
    const level: Level = { target, nested: new Map() };
    if ('id' in config) level.id = config.id;
    if ('data' in config) level.data = config.data;
    for (const [name, nested] of Object.entries(config.nested ?? {})) {
      if (!nested) continue;
      const handle = 'relation' in nested ? nested.relation : nested;
      const relation =
        internal in handle ? (handle[internal] as Child<any>) : handle;
      const child = relation.children;
      const recursive = 'recursive' in nested && nested.recursive;
      if (recursive) models.add(child);
      level.nested.set(name, {
        key: relation.key,
        level: recursive
          ? { ...level, target: child }
          : prepare(child, 'id' in nested ? nested : {}),
      });
    }
    return level;
  }
  const plan = prepare(root, spec);

  function collect(input: readonly unknown[]) {
    const groups = new Map<AnyModel, CreateParams<object>[]>();
    for (const target of models) groups.set(target, []);
    function walk(
      list: readonly unknown[],
      level: Level,
      parent: { id: string; key: string } | null,
    ) {
      list.forEach((value, index) => {
        const item = value as Record<string, unknown>;
        const context = { parentId: parent?.id ?? null, index };
        const id = level.id ? level.id(item, context) : item.id;
        if (typeof id !== 'string') throw new TypeError('Expected a string id');
        const data: Record<string, unknown> = level.data
          ? { ...level.data(item, context) }
          : Object.fromEntries(
              Object.entries(item).filter(
                ([key]) =>
                  !level.nested.has(key) &&
                  (key !== 'id' || level.id !== undefined),
              ),
            );
        if (parent) data[parent.key] = parent.id;
        groups.get(level.target)!.push({ id, data });
        for (const [name, child] of level.nested) {
          const children = item[name];
          if (Array.isArray(children))
            walk(children, child.level, { id, key: child.key });
        }
      });
    }
    walk(input, plan, null);
    return groups;
  }

  // Traverse each document once, even when it feeds several models.
  const set = createEvent<Input[]>();
  const upsert = createEvent<Input | Input[]>();
  const replace = set.map(collect);
  const merge = upsert.map(input =>
    collect(Array.isArray(input) ? input : [input]),
  );
  for (const target of models) {
    target[internal].link(
      replace,
      { to: 'set', fn: groups => groups.get(target)! },
      true,
    );
    target[internal].link(
      merge,
      { to: 'upsert', fn: groups => groups.get(target)! },
      true,
    );
  }
  return mode === 'object'
    ? orderCommands({ set, upsert }, ...models)
    : { set, upsert };
}
