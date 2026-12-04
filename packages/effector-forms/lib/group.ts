declare const groupBrand: unique symbol;

/**
 * Группа полей: вложенный объект, у каждого поля которого свои ошибка, `touched` и правила.
 * Поле группы адресуется путём — `'address.city'`.
 */
export type Group<Fields extends object> = Fields & {
  readonly [groupBrand]: Fields;
};

type Branded = { readonly [groupBrand]: unknown };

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

type FlatGroup<Fields, Prefix extends string> = {
  [Name in keyof Fields & string]: Fields[Name] extends {
    readonly [groupBrand]: infer Inner;
  }
    ? FlatGroup<Inner, `${Prefix}${Name}.`>
    : { [Path in `${Prefix}${Name}`]: Fields[Name] };
}[keyof Fields & string];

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
export type ResetValues<V> = {
  [Name in keyof V]?: V[Name] extends { readonly [groupBrand]: infer Inner }
    ? ResetValues<Inner>
    : V[Name];
};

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
export function group<Fields extends object>(fields: Fields): Group<Fields> {
  groups.add(fields);

  return fields as Group<Fields>;
}

type Dict = Record<string, unknown>;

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
    shape[name] =
      typeof value === 'object' && value !== null && groups.has(value)
        ? shapeOf(value as Dict)
        : null;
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

  const containers = (node: Shape): Dict => {
    const result: Dict = {};

    for (const [name, inner] of Object.entries(node)) {
      if (inner !== null) {
        result[name] = containers(inner);
      }
    }

    return result;
  };
  const values = containers(shape);

  for (const [name, value] of Object.entries(flat)) {
    const path = own(paths, name);

    if (path === undefined) {
      values[name] = value;
      continue;
    }

    let target = values;

    for (const segment of path.slice(0, -1)) {
      target = target[segment] as Dict;
    }

    target[path.at(-1)!] = value;
  }

  nested.set(flat, values);

  return values;
}
