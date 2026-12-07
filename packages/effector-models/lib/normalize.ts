import { createEvent, type EventCallable } from 'effector';

import { internal, type CreateParams } from './model';
import type { Child, CollectionLike } from './relations';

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

type AnySpec = NormalizeSpec<any, any, any>;
type AnyModel = CollectionLike<any>;

/**
 * Раскладывает вложенный документ — ответ бэкенда, где дети лежат внутри родителей, —
 * по моделям одним событием.
 *
 * ```ts
 * const menu = normalize(Restaurants, {
 *   id: (restaurant: RestaurantDto) => restaurant.name,
 *   nested: {
 *     dishes: {
 *       relation: dishes, // child({ parent: Restaurants, children: Dishes, key: 'restaurant' })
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
  collection: CollectionLike<State>,
  spec: NormalizeSpec<Input, State>,
): Normalizer<Input> {
  const models = new Set<AnyModel>();

  // Какие модели затрагивает документ: корневая и дочерние модели всех связей.
  const visit = (target: AnyModel, level: AnySpec): void => {
    models.add(target);

    for (const inner of Object.values(level.nested ?? {})) {
      const nested = inner as NestedSpec<unknown>;

      if (nested.recursive) {
        models.add(nested.relation.children);
      } else {
        visit(nested.relation.children, nested);
      }
    }
  };

  visit(collection, spec);

  const collect = (input: Input[]): Map<AnyModel, CreateParams<object>[]> => {
    const items = new Map<AnyModel, CreateParams<object>[]>();

    for (const target of models) {
      items.set(target, []);
    }

    const walk = (
      list: readonly unknown[],
      target: AnyModel,
      level: AnySpec,
      parent: { id: string; key: string } | null,
    ): void => {
      const nestedKeys = Object.keys(level.nested ?? {});

      list.forEach((item, index) => {
        const context: NormalizeContext = {
          parentId: parent?.id ?? null,
          index,
        };
        const id = level.id(item, context);
        const data: Record<string, unknown> = level.data
          ? { ...level.data(item, context) }
          : Object.fromEntries(
              Object.entries(item as object).filter(
                ([name]) => !nestedKeys.includes(name),
              ),
            );

        if (parent !== null) {
          data[parent.key] = parent.id;
        }

        // Документ обходится в глубину: родитель, затем его дети.
        items.get(target)!.push({ id, data });

        for (const name of nestedKeys) {
          const nested = (level.nested as Record<string, NestedSpec<unknown>>)[
            name
          ]!;
          const children = (item as Record<string, unknown>)[name];

          if (Array.isArray(children)) {
            walk(
              children,
              nested.relation.children,
              nested.recursive ? level : nested,
              { id, key: nested.relation.key },
            );
          }
        }
      });
    };

    walk(input, collection, spec, null);

    return items;
  };

  const set = createEvent<Input[]>();
  const upsert = createEvent<Input | Input[]>();

  // У каждой модели своя запись по тому же событию. Дерево — одна модель на всех
  // уровнях: её экземпляры собраны в один список, иначе `set` уровня стёр бы соседний.
  for (const target of models) {
    target[internal].link(set, {
      to: 'set',
      fn: input => collect(input).get(target)!,
    });
    target[internal].link(upsert, {
      to: 'upsert',
      fn: input => {
        const own = collect(Array.isArray(input) ? input : [input]).get(
          target,
        )!;

        return own.length > 0 ? own : undefined;
      },
    });
  }

  return { set, upsert };
}
