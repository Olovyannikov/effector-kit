import type { Part } from '@effector-tools/models';
import type { EventCallable } from 'effector';

declare const groupBrand: unique symbol;
declare const partBrand: unique symbol;

/**
 * Группа полей: вложенный объект, у каждого поля которого свои ошибка, `touched` и правила.
 * Поле группы адресуется путём — `'address.city'`.
 */
export type Group<Fields extends object> = Fields & {
  readonly [groupBrand]: Fields;
};

type Branded = { readonly [groupBrand]: unknown };

/** Группа с логикой: события её части по типам их payload. */
type WithPart<Payloads> = { readonly [partBrand]: Payloads };

/** Поля группы по описанию части: вложенные части — вложенные группы. */
export type PartFields<State, Parts> = {
  [Name in keyof State]: Name extends keyof Parts
    ? PartGroup<NonNullable<Parts[Name]>>
    : State[Name];
};

/** Группа, построенная из части: поля — её `defaults`, логика — её события. */
export type PartGroup<P> =
  P extends Part<infer State, infer Payloads, infer Parts>
    ? Group<PartFields<State, Parts>> & WithPart<Payloads>
    : never;

type PartPayload<Payload> = unknown extends Payload
  ? { payload?: undefined }
  : [Payload] extends [void | undefined]
    ? { payload?: undefined }
    : { payload: Payload };

type Simple<Type> = { [Name in keyof Type]: Type[Name] };

/**
 * События частей по группам: `parts.document.events.notServedChanged`. Событие получает
 * адрес (`Where` — id формы, для списка ещё и строка) и payload редьюсера части.
 */
export type GroupParts<V, Where> = {
  readonly [Name in GroupKeys<V>]: {
    readonly events: V[Name] extends WithPart<infer Payloads>
      ? {
          readonly [Action in keyof Payloads]: EventCallable<
            Simple<Where & PartPayload<Payloads[Action]>>
          >;
        }
      : Record<never, never>;
    readonly parts: V[Name] extends { readonly [groupBrand]: infer Inner }
      ? GroupParts<Inner, Where>
      : never;
  };
};

/** Ключи, под которыми в `initial` лежат группы. */
type GroupKeys<V> = {
  [Name in keyof V]-?: V[Name] extends Branded ? Name : never;
}[keyof V];

/** Значения формы: то же, что `initial`, без пометок групп. */
export type ValuesIn<V> = [GroupKeys<V>] extends [never]
  ? V
  : {
      [Name in keyof V]: V[Name] extends { readonly [groupBrand]: infer Inner }
        ? ValuesIn<Inner>
        : V[Name];
    };

type UnionToIntersection<Union> = (
  Union extends unknown ? (value: Union) => void : never
) extends (value: infer Intersection) => void
  ? Intersection
  : never;

// Группа с вариантами — объединение наборов полей: ключи и значения берутся по всем вариантам.
type KeysOfUnion<Union> = Union extends unknown ? keyof Union : never;
type ValueAt<Union, Name extends PropertyKey> = Union extends unknown
  ? Name extends keyof Union
    ? Union[Name]
    : never
  : never;

type FlatGroup<Fields, Prefix extends string> = {
  [Name in KeysOfUnion<Fields> & string]: ValueAt<Fields, Name> extends {
    readonly [groupBrand]: infer Inner;
  }
    ? FlatGroup<Inner, `${Prefix}${Name}.`>
    : { [Path in `${Prefix}${Name}`]: ValueAt<Fields, Name> };
}[KeysOfUnion<Fields> & string];

type Simplify<Type> = { [Name in keyof Type]: Type[Name] };

/**
 * Поля формы по путям: `{ customer: string; 'address.city': string }`. Так поля названы
 * в правилах, событиях, хуках и в состоянии формы. Без групп — сам `initial`.
 */
export type FieldsOf<V> = [GroupKeys<V>] extends [never]
  ? V
  : Simplify<
      Omit<V, GroupKeys<V>> &
        UnionToIntersection<
          {
            [Name in GroupKeys<V> & string]: V[Name] extends {
              readonly [groupBrand]: infer Inner;
            }
              ? FlatGroup<Inner, `${Name}.`>
              : never;
          }[GroupKeys<V> & string]
        >
    >;

/** Значения для `reset`: любая часть значений формы, группы — тоже частично. */
export type ResetValues<V> = V extends unknown
  ? {
      [Name in keyof V]?: V[Name] extends { readonly [groupBrand]: infer Inner }
        ? ResetValues<Inner>
        : V[Name];
    }
  : never;

/**
 * Группа, набор полей которой зависит от значения одного её поля — переключателя.
 * Значение такой группы — объединение вариантов, различимое по переключателю.
 */
export type Variants<Key extends string, Cases> = Group<
  VariantValues<Key, Cases>
>;

/** Значение группы с вариантами: объединение вариантов, различимое по переключателю. */
export type VariantValues<Key extends string, Cases> = {
  [Kind in keyof Cases & string]: Simplify<
    { [Name in Key]: Kind } & Cases[Kind]
  >;
}[keyof Cases & string];

// Какие объекты из `initial` — группы. Сам объект остаётся обычным: пометка снаружи.
const groups = new WeakSet<object>();

/**
 * Помечает вложенный объект в `initial` как группу полей:
 *
 * ```ts
 * form({
 *   name: 'order',
 *   initial: { customer: '', address: group({ city: '', zip: '' }) },
 *   validate: { 'address.city': required('Enter a city') },
 * });
 * ```
 *
 * Объект без пометки остаётся одним значением поля — диапазон дат, координаты.
 */
export function group<Fields extends object>(
  fields: Fields,
): Fields extends Part<any, any, any> ? PartGroup<Fields> : Group<Fields>;
export function group(fields: object): unknown {
  if (!isPart(fields)) {
    groups.add(fields);

    return fields;
  }

  // Группа из части: поля — её значение по умолчанию, вложенные части — вложенные группы.
  const values: Dict = { ...fields.defaults };

  for (const [name, inner] of Object.entries(fields.parts)) {
    if (inner !== undefined) {
      values[name] = group(inner as AnyPart);
    }
  }

  groups.add(values);
  groupParts.set(values, fields);

  return values;
}

type Dict = Record<string, unknown>;

interface AnyPart {
  defaults: Dict;
  events: Record<string, (state: any, payload: any) => unknown>;
  parts: Record<string, unknown>;
  '~kind': 'part';
}

const isPart = (value: object): value is AnyPart =>
  (value as { '~kind'?: unknown })['~kind'] === 'part';

// Логика групп: чьи события применяются к значению группы.
const groupParts = new WeakMap<object, AnyPart>();

/** Событие части в координатах формы. */
export interface PartAction {
  /** Путь группы: `['document']`. */
  path: string[];
  reducer: (state: any, payload: any) => unknown;
}

/** События частей по именам действий: `'document.notServedChanged'`. */
export function partActions(
  initial: Dict,
  path: string[] = [],
  found: Record<string, PartAction> = {},
): Record<string, PartAction> {
  for (const [name, value] of Object.entries(initial)) {
    if (typeof value !== 'object' || value === null || !groups.has(value)) {
      continue;
    }

    const at = [...path, name];

    for (const [action, reducer] of Object.entries(
      groupParts.get(value)?.events ?? {},
    )) {
      found[`${at.join('.')}.${action}`] = { path: at, reducer };
    }

    // У группы с вариантами вложенных групп нет.
    if (!variantInfo.has(value)) {
      partActions(value as Dict, at, found);
    }
  }

  return found;
}

/** Дерево событий частей: для каждого действия `make` создаёт событие. */
export function partTree(
  initial: Dict,
  make: (action: string) => unknown,
  path: string[] = [],
): Dict {
  const tree: Dict = {};

  for (const [name, value] of Object.entries(initial)) {
    if (typeof value !== 'object' || value === null || !groups.has(value)) {
      continue;
    }

    const at = [...path, name];

    tree[name] = {
      events: Object.fromEntries(
        Object.keys(groupParts.get(value)?.events ?? {}).map(action => [
          action,
          make(`${at.join('.')}.${action}`),
        ]),
      ),
      parts: variantInfo.has(value) ? {} : partTree(value as Dict, make, at),
    };
  }

  return tree;
}

interface VariantInfo {
  key: string;
  cases: Record<string, Dict>;
}

// Какие группы — с вариантами, и как они устроены.
const variantInfo = new WeakMap<object, VariantInfo>();

/**
 * Группа полей, набор которых зависит от переключателя:
 *
 * ```ts
 * document: variants('type', {
 *   passport: { number: '' },
 *   'foreign-id': { number: '', citizenship: null as string | null },
 * })
 * ```
 *
 * Поля адресуются путём, как у обычной группы: `'document.type'`, `'document.citizenship'`.
 * Смена переключателя начинает группу заново — с полями нового варианта. Правила полей,
 * которых в текущем варианте нет, не запускаются, а в значениях лежит только текущий вариант.
 * Начальный вариант — третий аргумент, по умолчанию первый из описанных.
 * Логику группы задаёт часть: `variants('type', cases, { part: document })` — её события
 * получают значение текущего варианта.
 */
export function variants<
  const Key extends string,
  Cases extends Record<string, object>,
>(key: Key, cases: Cases, initial?: keyof Cases & string): Variants<Key, Cases>;
export function variants<
  const Key extends string,
  Cases extends Record<string, object>,
  Payloads extends Record<string, unknown>,
>(
  key: Key,
  cases: Cases,
  options: {
    initial?: keyof Cases & string;
    part: Part<VariantValues<Key, Cases>, Payloads, any>;
  },
): Variants<Key, Cases> & WithPart<Payloads>;
export function variants(
  key: string,
  cases: Record<string, Dict>,
  options?: string | { initial?: string; part: AnyPart },
): unknown {
  const initial =
    (typeof options === 'string' ? options : options?.initial) ??
    Object.keys(cases)[0]!;
  const fields = { [key]: initial, ...cases[initial] };

  groups.add(fields);
  variantInfo.set(fields, { key, cases });

  if (typeof options === 'object') {
    groupParts.set(fields, options.part);
  }

  return fields;
}

/** Группа с вариантами в координатах формы: все имена — пути полей. */
export interface VariantGroup {
  /** Путь поля-переключателя. */
  discriminator: string;
  initialKind: string;
  /** Поля каждого варианта с начальными значениями, без переключателя. */
  cases: Record<string, Dict>;
  /** Все поля всех вариантов, без переключателя. */
  fields: string[];
}

export function variantGroups(initial: Dict, prefix = ''): VariantGroup[] {
  const found: VariantGroup[] = [];

  for (const [name, value] of Object.entries(initial)) {
    if (typeof value !== 'object' || value === null || !groups.has(value)) {
      continue;
    }

    const info = variantInfo.get(value);

    if (info === undefined) {
      found.push(...variantGroups(value as Dict, `${prefix}${name}.`));
      continue;
    }

    const path = `${prefix}${name}.`;
    const cases: Record<string, Dict> = {};

    for (const [kind, fields] of Object.entries(info.cases)) {
      cases[kind] = Object.fromEntries(
        Object.entries(fields).map(([field, start]) => [path + field, start]),
      );
    }

    found.push({
      discriminator: path + info.key,
      initialKind: String((value as Dict)[info.key]),
      cases,
      fields: [...new Set(Object.values(cases).flatMap(Object.keys))],
    });
  }

  return found;
}

const kindOf = (values: Dict, group: VariantGroup): string => {
  const kind = values[group.discriminator];

  return typeof kind === 'string' && Object.hasOwn(group.cases, kind)
    ? kind
    : group.initialKind;
};

/** Поле относится к группе с вариантами, но в её текущем варианте его нет. */
export function isAbsent(
  values: Dict,
  field: string,
  variantList: VariantGroup[],
): boolean {
  return variantList.some(
    group =>
      group.fields.includes(field) &&
      !Object.hasOwn(group.cases[kindOf(values, group)]!, field),
  );
}

/**
 * Приводит значения к текущим вариантам групп: лишние поля убираются, недостающие
 * получают начальные значения. Если всё на месте, возвращаются те же значения.
 */
export function settleVariants(
  values: Dict,
  variantList: VariantGroup[],
): Dict {
  let next = values;
  const write = (): Dict => (next === values ? (next = { ...values }) : next);

  for (const group of variantList) {
    const kind = kindOf(values, group);
    const fields = group.cases[kind]!;

    if (values[group.discriminator] !== kind) {
      write()[group.discriminator] = kind;
    }

    for (const field of group.fields) {
      if (Object.hasOwn(fields, field)) {
        if (!Object.hasOwn(next, field)) {
          write()[field] = fields[field];
        }
      } else if (Object.hasOwn(next, field)) {
        delete write()[field];
      }
    }
  }

  return next;
}

/** Устройство полей формы: группа — вложенное описание, поле — `null`. */
export interface Shape {
  [name: string]: Shape | null;
}

const own = <Value>(
  record: Record<string, Value>,
  key: string,
): Value | undefined => (Object.hasOwn(record, key) ? record[key] : undefined);

export function shapeOf(initial: Dict): Shape {
  const shape: Shape = {};

  for (const [name, value] of Object.entries(initial)) {
    if (typeof value !== 'object' || value === null || !groups.has(value)) {
      shape[name] = null;
      continue;
    }

    const info = variantInfo.get(value);

    // У группы с вариантами полями считаются поля всех вариантов.
    shape[name] =
      info === undefined
        ? shapeOf(value as Dict)
        : Object.fromEntries(
            [info.key, ...Object.values(info.cases).flatMap(Object.keys)].map(
              field => [field, null],
            ),
          );
  }

  return shape;
}

/** Вложенные значения → значения по путям. Раскрываются только группы из описания. */
export function flatten(
  values: Partial<Dict> | undefined,
  shape: Shape,
  prefix = '',
): Dict {
  const flat: Dict = {};

  for (const [name, value] of Object.entries(values ?? {})) {
    const inner = own(shape, name);

    if (inner === null || inner === undefined) {
      flat[prefix + name] = value;
    } else if (typeof value === 'object' && value !== null) {
      Object.assign(flat, flatten(value as Dict, inner, `${prefix}${name}.`));
    }
  }

  return flat;
}

/** Пути полей групп: `'address.city'` → `['address', 'city']`. */
export function pathsOf(
  shape: Shape,
  prefix: string[] = [],
  paths: Record<string, string[]> = {},
): Record<string, string[]> {
  for (const [name, inner] of Object.entries(shape)) {
    if (inner !== null) {
      pathsOf(inner, [...prefix, name], paths);
    } else if (prefix.length > 0) {
      paths[[...prefix, name].join('.')] = [...prefix, name];
    }
  }

  return paths;
}

// Вложенный вид одних и тех же значений — один и тот же объект: подписчики
// не видят изменения там, где его нет.
const nested = new WeakMap<object, Dict>();

/**
 * Значения по путям → вложенные значения. Группа есть в результате, даже если пуста.
 * Без групп возвращаются сами значения; результат нельзя изменять.
 */
export function nest(
  flat: Dict,
  shape: Shape,
  paths: Record<string, string[]>,
): Dict {
  if (Object.keys(paths).length === 0) {
    return flat;
  }

  const known = nested.get(flat);

  if (known !== undefined) {
    return known;
  }

  // Ключи идут в порядке описания формы — так значения читаются в превью и в запросе.
  const build = (node: Shape, prefix: string): Dict => {
    const result: Dict = {};

    for (const [name, inner] of Object.entries(node)) {
      if (inner !== null) {
        result[name] = build(inner, `${prefix}${name}.`);
      } else if (Object.hasOwn(flat, prefix + name)) {
        result[name] = flat[prefix + name];
      }
    }

    return result;
  };
  const values = build(shape, '');

  // Поле без начального значения известно только по правилу: в описании его нет.
  for (const [name, value] of Object.entries(flat)) {
    if (own(paths, name) === undefined && !Object.hasOwn(values, name)) {
      values[name] = value;
    }
  }

  nested.set(flat, values);

  return values;
}
