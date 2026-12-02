/** Значения полей: обычный объект «имя поля → значение». */
export type Values = Record<string, unknown>;

/** Ошибки полей: у поля без ошибки ключа нет. */
export type FieldErrors<V> = { [K in keyof V]?: string };

/**
 * Правило-функция: текст ошибки или пустое значение, если всё в порядке.
 * Вторым аргументом приходят все значения — для правил, зависящих от других полей.
 */
export type Validator<Value, All> = (
  value: Value,
  values: All,
) => string | null | undefined | false;

interface StandardIssue {
  readonly message: string;
  readonly path?:
    | ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>
    | undefined;
}

type StandardResult =
  | { readonly value: unknown; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardIssue> };

/**
 * Схема по стандарту Standard Schema (https://standardschema.dev): zod 4, valibot, arktype
 * и другие. Используется только проверка; асинхронные схемы не поддерживаются.
 */
export interface StandardSchema {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => StandardResult | Promise<StandardResult>;
  };
}

/** Правило поля: функция или схема. */
export type Rule<Value, All> = Validator<Value, All> | StandardSchema;

/** Правила по полям: одно правило или список — срабатывает первое нарушенное. */
export type Rules<V, All = V> = {
  [K in keyof V]?: Rule<V[K], All> | readonly Rule<V[K], All>[];
};

const ASYNC_SCHEMA = 'Async schemas are not supported';

function issuesOf(
  schema: StandardSchema,
  value: unknown,
): ReadonlyArray<StandardIssue> {
  const result = schema['~standard'].validate(value);

  // Редьюсер синхронный: дождаться результата негде. Ошибка видна сразу в поле.
  if (result instanceof Promise) {
    return [{ message: ASYNC_SCHEMA }];
  }

  return result.issues ?? [];
}

function runRule(
  rule: Rule<unknown, unknown>,
  value: unknown,
  values: unknown,
): string | undefined {
  if (typeof rule === 'function') {
    return rule(value, values) || undefined;
  }

  return issuesOf(rule, value)[0]?.message;
}

/** Первая ошибка поля по его правилам. */
export function fieldError(
  rules: Rules<Values, unknown> | undefined,
  field: string,
  value: unknown,
  values: unknown,
): string | undefined {
  const rule = rules?.[field];

  if (rule === undefined) {
    return undefined;
  }

  const list = (Array.isArray(rule) ? rule : [rule]) as readonly Rule<
    unknown,
    unknown
  >[];

  for (const item of list) {
    const error = runRule(item, value, values);

    if (error !== undefined) {
      return error;
    }
  }

  return undefined;
}

/**
 * Ошибки схемы всей формы по путям: `name` для поля, `items.0.title` для поля строки списка.
 * Ошибка без пути относится ко всей форме и лежит под пустым ключом.
 */
export function schemaErrors(
  schema: StandardSchema | undefined,
  values: unknown,
): Map<string, string> {
  const errors = new Map<string, string>();

  if (schema === undefined) {
    return errors;
  }

  for (const issue of issuesOf(schema, values)) {
    const path = (issue.path ?? [])
      .map(segment =>
        String(
          typeof segment === 'object' && segment !== null
            ? segment.key
            : segment,
        ),
      )
      .join('.');

    if (!errors.has(path)) {
      errors.set(path, issue.message);
    }
  }

  return errors;
}

/** Готовое правило: значение должно быть заполнено. */
export function required(message = 'Required'): Validator<unknown, unknown> {
  return value => {
    const empty =
      value === undefined ||
      value === null ||
      value === false ||
      (typeof value === 'string' && value.trim() === '') ||
      (Array.isArray(value) && value.length === 0);

    return empty ? message : null;
  };
}
