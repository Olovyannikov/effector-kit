/** Значения полей: объект «имя поля → значение». */
export type Values = object;

/** Ошибки полей: у поля без ошибки ключа нет. */
export type FieldErrors<V> = { [K in keyof V]?: string };

/**
 * Правило-функция: текст ошибки или пустое значение, если всё в порядке.
 * `values` — значения того же набора полей (формы или строки списка),
 * `form` — значения всей формы: для поля формы это то же самое, что `values`.
 */
export type Validator<Value, All, Root = All> = (
  value: Value,
  values: All,
  form: Root,
) => string | null | undefined | false;

interface StandardIssue {
  readonly message: string;
  readonly path?:
    | ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>
    | undefined;
}

type StandardResult<Output = unknown> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardIssue> };

/**
 * Схема по стандарту Standard Schema (https://standardschema.dev): zod 4, valibot, arktype
 * и другие. Асинхронные схемы не поддерживаются. `Output` — тип результата схемы:
 * у схемы всей формы он приходит в `submitted` как `output`.
 */
export interface StandardSchema<Input = unknown, Output = Input> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => StandardResult<Output> | PromiseLike<StandardResult<Output>>;
    readonly types?:
      | { readonly input: Input; readonly output: Output }
      | undefined;
  };
}

/** Правило поля: функция или схема. */
export type Rule<Value, All, Root = All> =
  | Validator<Value, All, Root>
  | StandardSchema;

/** Правила по полям: одно правило или список — срабатывает первое нарушенное. */
export type Rules<V, All = V, Root = All> = {
  [K in keyof V]?: Rule<V[K], All, Root> | readonly Rule<V[K], All, Root>[];
};

/**
 * Асинхронное правило: промис с текстом ошибки или пустым значением. Запускается, когда
 * поле прошло обычные правила; отклонённый промис становится текстом ошибки.
 */
export type AsyncValidator<Value, All, Root = All> = (
  value: Value,
  values: All,
  form: Root,
) => Promise<string | null | undefined | false | void>;

/** Асинхронные правила по полям: по одному на поле. */
export type AsyncRules<V, All = V, Root = All> = {
  [Field in keyof V]?: AsyncValidator<V[Field], All, Root>;
};

/** Ошибка схемы с путём, приведённым к строкам. */
export interface SchemaIssue {
  path: string[];
  message: string;
}

const ASYNC_SCHEMA = 'Async schemas are not supported';

// Исключение в правиле не должно молча обрывать запись: оно становится текстом ошибки.
export const messageOf = (error: unknown): string =>
  error instanceof Error && error.message !== ''
    ? error.message
    : 'Validation failed';

function issuesOf(
  schema: StandardSchema,
  value: unknown,
): ReadonlyArray<StandardIssue> {
  try {
    const result = schema['~standard'].validate(value);

    // Редьюсер синхронный: дождаться результата негде.
    if (typeof (result as PromiseLike<unknown>).then === 'function') {
      return [{ message: ASYNC_SCHEMA }];
    }

    return (result as StandardResult).issues ?? [];
  } catch (error) {
    return [{ message: messageOf(error) }];
  }
}

function runRule(
  rule: Rule<unknown, unknown, unknown>,
  value: unknown,
  values: unknown,
  form: unknown,
): string | undefined {
  // Схему отличает свойство `~standard`, а не тип: схема arktype — вызываемая функция.
  if ('~standard' in rule) {
    return issuesOf(rule, value)[0]?.message;
  }

  try {
    return rule(value, values, form) || undefined;
  } catch (error) {
    return messageOf(error);
  }
}

/** Первая ошибка поля по его правилам. */
export function fieldError(
  rules: Record<string, unknown> | undefined,
  field: string,
  value: unknown,
  values: unknown,
  form: unknown,
): string | undefined {
  const rule =
    rules !== undefined && Object.hasOwn(rules, field)
      ? rules[field]
      : undefined;

  if (rule === undefined) {
    return undefined;
  }

  const list = (Array.isArray(rule) ? rule : [rule]) as readonly Rule<
    unknown,
    unknown,
    unknown
  >[];

  for (const item of list) {
    const error = runRule(item, value, values, form);

    if (error !== undefined) {
      return error;
    }
  }

  return undefined;
}

/**
 * Результат схемы для значений, прошедших проверку: то, во что схема их превратила
 * (приведение типов, значения по умолчанию, обрезка пробелов). Без схемы — сами значения.
 */
export function schemaOutput(
  schema: StandardSchema<unknown, unknown> | undefined,
  values: unknown,
): unknown {
  if (schema === undefined) {
    return values;
  }

  try {
    const result = schema['~standard'].validate(values);

    return typeof (result as PromiseLike<unknown>).then === 'function' ||
      (result as StandardResult).issues !== undefined
      ? values
      : (result as { value: unknown }).value;
  } catch {
    return values;
  }
}

/** Ошибки схемы всей формы; путь — строками: `['items', '0', 'title']`. */
export function schemaIssues(
  schema: StandardSchema | undefined,
  values: unknown,
): SchemaIssue[] {
  if (schema === undefined) {
    return [];
  }

  return issuesOf(schema, values).map(issue => ({
    message: issue.message,
    path: (issue.path ?? []).map(segment =>
      String(
        typeof segment === 'object' && segment !== null ? segment.key : segment,
      ),
    ),
  }));
}

/** Готовое правило: значение должно быть заполнено. */
export function required(
  message = 'Required',
): Validator<unknown, unknown, unknown> {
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
