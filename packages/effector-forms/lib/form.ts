import { type Model, model } from '@effector-tools/models';
import { createEffect, type Event, type EventCallable, sample } from 'effector';

import {
  type FieldsOf,
  flatten,
  type GroupParts,
  isAbsent,
  nest,
  type PartAction,
  partActions,
  partTree,
  pathsOf,
  type ResetValues,
  settleVariants,
  type Shape,
  shapeOf,
  type VariantGroup,
  variantGroups,
  type ValuesIn,
} from './group';
import {
  type AsyncRules,
  type FieldErrors,
  fieldError,
  messageOf,
  type Rules,
  schemaIssues,
  schemaOutput,
  type StandardSchema,
  type Values,
} from './validation';

/** Отметки по полям: у поля без отметки ключа нет. */
export type Flags<V> = { [K in keyof V]?: true };

/** Асинхронная проверка поля: для какого значения, идёт ли ещё и чем закончилась. */
export interface AsyncCheck<Value> {
  value: Value;
  pending: boolean;
  error: string | undefined;
}

/** Состояние набора полей: самой формы или одной строки списка. */
export interface FieldsState<V> {
  values: V;
  /** Значения, с которыми сравнивается `dirty`. */
  initial: V;
  errors: FieldErrors<V>;
  /**
   * Поля, ошибка которых поставлена вручную (`setErrors`): она держится, пока значение
   * поля не изменится или форму не проверят целиком.
   */
  manual: Flags<V>;
  /** Поля, которых коснулся пользователь. */
  touched: Flags<V>;
  /** Поля, которые уже проверялись: дальше они перепроверяются при изменениях формы. */
  checked: Flags<V>;
  /**
   * Асинхронные проверки полей. Запись относится к значению, для которого проверку
   * запустили: изменение поля её убирает, а опоздавший результат отбрасывается.
   */
  async: { [Field in keyof V]?: AsyncCheck<V[Field]> };
}

/** Список строк формы: у каждой строки свои поля. */
export interface ListState<Row> {
  /** Id строк в порядке отображения. */
  ids: string[];
  rows: Record<string, FieldsState<FieldsOf<Row>>>;
  /** Счётчик для id новых строк; при `reset` не сбрасывается. */
  nextId: number;
  /** Id строк на момент последнего `reset` — с ними сравнивается `dirty`. */
  initialIds: string[];
  /** Значения этих строк: к ним возвращает `reset` без аргументов. */
  initialRows: Record<string, FieldsOf<Row>>;
  /** Ошибка самого списка от схемы формы — например, «нужна хотя бы одна строка». */
  error: string | undefined;
}

/**
 * Списки формы: имя списка → значения одной строки. Ограничение записано через сам тип
 * (`L extends ListsShape<L>`), чтобы списки можно было описать и через `interface`.
 */
export type ListsShape<L = Record<string, Values>> = {
  [K in keyof L]: Values;
};

export interface FormState<
  V extends Values,
  L extends ListsShape<L>,
> extends FieldsState<FieldsOf<V>> {
  lists: { [K in keyof L]: ListState<L[K]> };
  /** Сколько раз форму пытались отправить. */
  submitCount: number;
  /** Ошибка всей формы: ошибка схемы, которая не относится ни к полю, ни к списку. */
  formError: string | undefined;
  /**
   * Форму отправили, обычные правила она прошла и ждёт асинхронных проверок:
   * `submitted` или `rejected` сработает, когда они закончатся. Правка формы отменяет ожидание.
   */
  awaiting: boolean;
}

/** Значения формы целиком: поля и списки строк. */
export type FormValues<
  V extends Values,
  L extends ListsShape<L>,
> = ValuesIn<V> & {
  [K in keyof L]: ValuesIn<L[K]>[];
};

/**
 * Когда поле проверяется впервые:
 * - `submit` — при отправке;
 * - `blur` — когда поле теряет фокус;
 * - `change` — при изменении.
 *
 * После первой проверки поле перепроверяется при каждом изменении формы —
 * так правила, зависящие от других полей, не отстают от значений.
 */
export type ValidateOn = 'submit' | 'blur' | 'change';

export interface ListConfig<Row extends Values, Root = unknown> {
  /** Значения новой строки. */
  initial: Row;
  /** Правила полей строки: `(value, row, form)`. */
  validate?: Rules<FieldsOf<Row>, ValuesIn<Row>, Root>;
  /** Асинхронные правила полей строки: `(value, row, form) => Promise`. */
  validateAsync?: AsyncRules<FieldsOf<Row>, ValuesIn<Row>, Root>;
}

export interface FormConfig<
  V extends Values,
  L extends ListsShape<L>,
  Output = FormValues<V, L>,
> {
  /** Уникальное имя: из него строится sid состояния формы. */
  name: string;
  initial: V;
  /**
   * Правила полей: `(value, values)`, где `values` — все значения формы.
   * Поле группы названо путём: `'address.city'`.
   */
  validate?: Rules<FieldsOf<V>, FormValues<V, L>>;
  /**
   * Асинхронные правила: `(value, values) => Promise` с текстом ошибки. Поле проверяется,
   * когда прошло обычные правила; результат относится к значению, для которого его запросили.
   */
  validateAsync?: AsyncRules<FieldsOf<V>, FormValues<V, L>>;
  /** Списки строк. Имя списка не должно совпадать с именем поля. */
  lists?: { [K in keyof L]: ListConfig<L[K], FormValues<V, L>> };
  /**
   * Схема всей формы. Её ошибки раскладываются по пути: в поле, в поле строки,
   * в сам список или — если путь никуда не ведёт — в ошибку всей формы.
   * Результат схемы — значения после её преобразований — приходит в `submitted` как `output`.
   */
  schema?: StandardSchema<unknown, Output>;
  validateOn?: ValidateOn;
}

/** Экземпляр формы по умолчанию — для форм, которые существуют в одном экземпляре. */
export const DEFAULT_FORM_ID = 'default';

/** Значения формы по её описанию: `ValuesOf<typeof order>`. */
export type ValuesOf<F> =
  F extends Form<infer V, infer L, any> ? FormValues<V, L> : never;

/**
 * То, что форма отправляет: результат схемы формы, а без схемы — её значения.
 * `OutputOf<typeof order>` — тип поля `output` в `submitted`.
 */
export type OutputOf<F> =
  F extends Form<any, any, infer Output> ? Output : never;

interface Target {
  /** Id экземпляра формы; по умолчанию `DEFAULT_FORM_ID`. */
  id?: string;
}

type FieldChange<V> = {
  [K in keyof V & string]: { field: K; value: V[K] };
}[keyof V & string];

type ValuesPatch<V> = { [Name in keyof V]?: V[Name] | undefined };

type ErrorsPatch<V> = { [K in keyof V]?: string | null };

type ListsValues<L extends ListsShape<L>> = {
  [K in keyof L]?: ResetValues<L[K]>[];
};

export interface FormList<Row extends Values> {
  /** Добавляет строку в конец; значения дополняют `initial` списка. */
  /**
   * Добавляет строку в конец; значения дополняют `initial` списка.
   * `count` — сколько одинаковых строк добавить, по умолчанию одну.
   */
  readonly append: EventCallable<
    (Target & { values?: ResetValues<Row>; count?: number }) | void
  >;
  /** Удаляет строку или несколько строк. */
  readonly remove: EventCallable<Target & { row: string | readonly string[] }>;
  /** Переставляет строку на позицию `to`. */
  readonly move: EventCallable<Target & { row: string; to: number }>;
  readonly change: EventCallable<
    Target & { row: string } & FieldChange<FieldsOf<Row>>
  >;
  /**
   * Меняет несколько полей строки одной записью: проверка видит их все сразу.
   * Поля задаются путями, как в `change`; `undefined` поле не трогает.
   */
  readonly patch: EventCallable<
    Target & { row: string; values: ValuesPatch<FieldsOf<Row>> }
  >;
  readonly blur: EventCallable<
    Target & { row: string; field: keyof FieldsOf<Row> & string }
  >;
  readonly setErrors: EventCallable<
    Target & { row: string; errors: ErrorsPatch<FieldsOf<Row>> }
  >;
  /**
   * События частей по группам строки: `parts.document.events.<имя>({ row, payload })`.
   * Редьюсер части получает значение группы; проверка видит все его изменения сразу.
   */
  readonly parts: GroupParts<Row, Target & { row: string }>;
  /** Значения новой строки по путям полей. */
  readonly initial: FieldsOf<Row>;
}

export interface Form<
  V extends Values,
  L extends ListsShape<L>,
  Output = FormValues<V, L>,
> {
  readonly name: string;
  /**
   * Модель, в которой живут экземпляры формы: `model.delete(id)` убирает экземпляр,
   * `serialize` и `fork` работают как с любой моделью. Писать в неё напрямую не стоит:
   * такая запись идёт в обход проверки.
   */
  readonly model: Model<FormState<V, L>, Record<never, unknown>>;
  /** Состояние экземпляра, в который ещё ничего не записали. */
  readonly initialState: FormState<V, L>;

  readonly change: EventCallable<Target & FieldChange<FieldsOf<V>>>;
  /**
   * Меняет несколько полей одной записью: проверка видит их все сразу.
   * Поля задаются путями, как в `change`; `undefined` поле не трогает.
   */
  readonly patch: EventCallable<Target & { values: ValuesPatch<FieldsOf<V>> }>;
  readonly blur: EventCallable<Target & { field: keyof FieldsOf<V> & string }>;
  /**
   * Ставит или снимает (`null`) ошибки — например, пришедшие с сервера. Такая ошибка
   * держится, пока значение поля не изменится или форму не проверят целиком.
   */
  readonly setErrors: EventCallable<
    Target & { errors: ErrorsPatch<FieldsOf<V>> }
  >;
  /** Проверяет форму целиком, не меняя `touched` и счётчик отправок. */
  readonly validate: EventCallable<Target | void>;
  /**
   * Возвращает форму к начальному состоянию. `values` и `lists` задают новые начальные
   * значения — так в форму загружают сохранённые данные.
   */
  readonly reset: EventCallable<
    (Target & { values?: ResetValues<V>; lists?: ListsValues<L> }) | void
  >;
  /** Проверяет форму целиком; дальше срабатывает `submitted` или `rejected`. */
  readonly submit: EventCallable<Target | void>;

  /**
   * Форма отправлена и прошла проверку. `values` — значения, как их ввели;
   * `output` — результат схемы формы (без схемы — те же значения).
   */
  readonly submitted: Event<{
    id: string;
    values: FormValues<V, L>;
    output: Output;
  }>;
  /** Форму пытались отправить с ошибками. */
  readonly rejected: Event<{ id: string; state: FormState<V, L> }>;

  readonly lists: { [K in keyof L]: FormList<L[K]> };
  /**
   * События частей по группам формы: `parts.address.events.<имя>({ payload })`.
   * Редьюсер части получает значение группы; проверка видит все его изменения сразу.
   */
  readonly parts: GroupParts<V, Target>;

  /** Значения формы целиком из её состояния. */
  readonly getValues: (state: FormState<V, L>) => FormValues<V, L>;
  readonly isValid: (state: FormState<V, L>) => boolean;
  readonly isDirty: (state: FormState<V, L>) => boolean;
  /** Идёт хотя бы одна асинхронная проверка. */
  readonly isValidating: (state: FormState<V, L>) => boolean;
}

// Внутри все формы устроены одинаково, типы полей нужны только снаружи.
type Dict = Record<string, unknown>;
type Marks = Record<string, true>;

interface AnyFields {
  values: Dict;
  initial: Dict;
  errors: Record<string, string>;
  manual: Marks;
  touched: Marks;
  checked: Marks;
  async: Record<string, AsyncCheck<unknown>>;
}

interface AnyList {
  ids: string[];
  rows: Record<string, AnyFields>;
  nextId: number;
  initialIds: string[];
  initialRows: Record<string, Dict>;
  error: string | undefined;
}

interface AnyForm extends AnyFields {
  lists: Record<string, AnyList>;
  submitCount: number;
  formError: string | undefined;
  awaiting: boolean;
}

// Запрос асинхронной проверки одного поля.
interface Check {
  list?: string;
  row?: string;
  field: string;
  value: unknown;
}

interface CheckRequest extends Check {
  id: string;
  values: unknown;
  form: unknown;
}

type AnyRules = Record<string, unknown> | undefined;
type AnyAsyncRules = Record<
  string,
  (value: unknown, values: unknown, form: unknown) => Promise<unknown>
>;
type ErrorPatch = Record<string, string | null | undefined>;
type RowsInput = Partial<Dict>[] | undefined;

// Всё, что нашла проверка формы целиком.
interface Report {
  fields: Record<string, string | undefined>;
  rows: Record<string, Record<string, Record<string, string | undefined>>>;
  lists: Record<string, string | undefined>;
  form: string | undefined;
}

// Что считать проверенным принудительно: поля, которые меняют в режиме `change`.
interface Forced {
  list?: string;
  row?: string;
  fields: readonly string[];
}

const hasKeys = (value: object): boolean => Object.keys(value).length > 0;

// Собственное свойство: имя поля или списка может совпасть с ключом `Object.prototype`.
const own = <Value>(
  record: Record<string, Value>,
  key: string,
): Value | undefined => (Object.hasOwn(record, key) ? record[key] : undefined);

const sameIds = (next: string[], prev: string[]): boolean =>
  next.length === prev.length && next.every((id, index) => id === prev[index]);

// Ставит или снимает запись по ключу; объект сохраняет ссылку, если ничего не поменялось.
function withEntry<Value>(
  record: Record<string, Value>,
  key: string,
  value: Value | undefined,
): Record<string, Value> {
  if (
    value === undefined ? !Object.hasOwn(record, key) : record[key] === value
  ) {
    return record;
  }

  const next = { ...record };

  if (value === undefined) {
    delete next[key];
  } else {
    next[key] = value;
  }

  return next;
}

// Значения поверх начальных; `undefined` не затирает начальное значение.
function mergeDefined(base: Dict, patch: Partial<Dict> | undefined): Dict {
  const next = { ...base };

  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value !== undefined) {
      next[key] = value;
    }
  }

  return next;
}

// Ошибка завершённой асинхронной проверки, если она относится к текущему значению поля.
const asyncError = (fields: AnyFields, field: string): string | undefined => {
  const check = own(fields.async, field);

  return check !== undefined &&
    !check.pending &&
    Object.is(check.value, own(fields.values, field))
    ? check.error
    : undefined;
};

const emptyFields = (values: Dict): AnyFields => ({
  values,
  initial: values,
  errors: {},
  manual: {},
  touched: {},
  checked: {},
  async: {},
});

// Имена полей: из начальных значений и из правил — у необязательного поля
// ключа в значениях может не быть (в том числе после сериализации в JSON).
const namesOf = (initial: Dict, rules: AnyRules): string[] => [
  ...new Set([...Object.keys(initial), ...Object.keys(rules ?? {})]),
];

export function form<
  V extends Values,
  L extends ListsShape<L> = Record<never, Values>,
  Output = FormValues<V, L>,
>(config: FormConfig<V, L, Output>): Form<V, L, Output> {
  const mode: ValidateOn = config.validateOn ?? 'submit';
  const rules = config.validate as AnyRules;
  const asyncRules = (config.validateAsync ?? {}) as AnyAsyncRules;
  // Группы хранятся плоско, по путям: `'address.city'`. Всё, что работает с полями
  // (ошибки, отметки, правила), видит обычные имена; вложенными значения становятся на выходе.
  const shape = shapeOf(config.initial as Dict);
  const paths = pathsOf(shape);
  const flatInitial = flatten(config.initial as Dict, shape);
  // Группы с вариантами: какие поля есть сейчас, решает значение переключателя.
  const formVariants = variantGroups(config.initial as Dict);
  const fieldNames = namesOf(flatInitial, {
    ...rules,
    ...asyncRules,
  });
  const listConfigs = (config.lists ?? {}) as Record<
    string,
    {
      initial: Dict;
      validate?: Record<string, unknown>;
      validateAsync?: AnyAsyncRules;
    }
  >;
  const listNames = Object.keys(listConfigs);
  const rowNames: Record<string, string[]> = {};
  const rowShape: Record<string, Shape> = {};
  const rowPaths: Record<string, Record<string, string[]>> = {};
  const rowInitial: Record<string, Dict> = {};
  // Значения строки для правил и для выдачи наружу — вложенные.
  const nestRow = (list: string, values: Dict): Dict =>
    nest(values, rowShape[list]!, rowPaths[list]!);
  const rowVariants: Record<string, VariantGroup[]> = {};
  // Логика групп: события частей, привязанных к группам формы и строк.
  const formParts = partActions(config.initial as Dict);
  const rowParts: Record<string, Record<string, PartAction>> = {};
  // Что событие части поменяло в полях: значения по путям, только изменившиеся.
  const partPatch = (
    values: Dict,
    nestedValues: Dict,
    groupShape: Shape,
    { path, reducer }: PartAction,
    payload: unknown,
  ): Dict => {
    const current = path.reduce<unknown>(
      (value, name) => (value as Dict)[name],
      nestedValues,
    );
    const next = reducer(current, payload);

    if (next === current) {
      return {};
    }

    const wrapped = path.reduceRight<unknown>(
      (value, name) => ({ [name]: value }),
      next,
    );

    return Object.fromEntries(
      Object.entries(flatten(wrapped as Dict, groupShape)).filter(
        ([field, value]) => !Object.is(values[field], value),
      ),
    );
  };
  const flatRow = (list: string, values: Partial<Dict> | undefined): Dict =>
    settleVariants(
      mergeDefined(rowInitial[list]!, flatten(values, rowShape[list]!)),
      rowVariants[list]!,
    );

  for (const list of listNames) {
    // Значения формы — один объект: список и поле с одним именем затёрли бы друг друга.
    if (fieldNames.includes(list) || Object.hasOwn(shape, list)) {
      throw new Error(
        `Form "${config.name}": the list "${list}" has the same name as a field`,
      );
    }

    // Группы в строках устроены так же, как в самой форме: плоско, по путям.
    rowShape[list] = shapeOf(listConfigs[list]!.initial);
    rowPaths[list] = pathsOf(rowShape[list]);
    rowInitial[list] = flatten(listConfigs[list]!.initial, rowShape[list]);
    rowVariants[list] = variantGroups(listConfigs[list]!.initial);
    rowParts[list] = partActions(listConfigs[list]!.initial);
    rowNames[list] = namesOf(rowInitial[list], {
      ...listConfigs[list]!.validate,
      ...listConfigs[list]!.validateAsync,
    });
  }

  // Строки списка; счётчик id продолжается с прежнего — id строк не повторяются.
  const listOf = (list: string, rows: RowsInput, nextId: number): AnyList => {
    const state: AnyList = {
      ids: [],
      rows: {},
      nextId,
      initialIds: [],
      initialRows: {},
      error: undefined,
    };

    for (const values of rows ?? []) {
      const id = `r${state.nextId}`;

      state.nextId += 1;
      state.ids.push(id);
      state.rows[id] = emptyFields(flatRow(list, values));
    }

    state.initialIds = [...state.ids];
    state.initialRows = Object.fromEntries(
      state.ids.map(id => [id, state.rows[id]!.values]),
    );

    return state;
  };

  const stateOf = (
    values?: Partial<Dict>,
    lists: Record<string, RowsInput> = {},
    prev?: AnyForm,
  ): AnyForm => ({
    ...emptyFields(
      settleVariants(
        mergeDefined(flatInitial, flatten(values, shape)),
        formVariants,
      ),
    ),
    lists: Object.fromEntries(
      listNames.map(list => [
        list,
        listOf(list, own(lists, list), prev?.lists[list]?.nextId ?? 1),
      ]),
    ),
    submitCount: 0,
    formError: undefined,
    awaiting: false,
  });

  const initialState = stateOf();

  const getValues = (state: AnyForm): Dict => {
    const values: Dict = { ...nest(state.values, shape, paths) };

    for (const list of listNames) {
      const { ids, rows } = state.lists[list]!;

      values[list] = ids.map(id => nestRow(list, rows[id]!.values));
    }

    return values;
  };

  // Поле, к которому относится путь замечания схемы: самое длинное начало пути, названное
  // полем. `['address', 'city']` — поле группы, `['tags', 0]` — поле `tags`.
  const nameAt = (path: string[], names: string[]): string | undefined => {
    for (let length = path.length; length > 0; length -= 1) {
      const name = path.slice(0, length).join('.');

      if (names.includes(name)) {
        return name;
      }
    }

    return undefined;
  };
  const fieldAt = (path: string[]): string | undefined =>
    nameAt(path, fieldNames);

  // Проверка формы целиком: правила полей и строк, затем схема формы.
  const inspect = (state: AnyForm): Report => {
    const all = getValues(state);
    const report: Report = {
      fields: {},
      rows: {},
      lists: Object.create(null) as Report['lists'],
      form: undefined,
    };

    for (const field of fieldNames) {
      // Поля, которого нет в текущем варианте группы, для правил не существует.
      report.fields[field] = isAbsent(state.values, field, formVariants)
        ? undefined
        : fieldError(rules, field, own(state.values, field), all, all);
    }

    for (const list of listNames) {
      const current = state.lists[list]!;

      report.rows[list] = {};

      for (const id of current.ids) {
        const row = current.rows[id]!;
        const found: Record<string, string | undefined> = {};

        const nested = nestRow(list, row.values);

        for (const field of rowNames[list]!) {
          found[field] = isAbsent(row.values, field, rowVariants[list]!)
            ? undefined
            : fieldError(
                listConfigs[list]!.validate,
                field,
                own(row.values, field),
                nested,
                all,
              );
        }

        report.rows[list]![id] = found;
      }
    }

    // Ошибка схемы относится к самому близкому известному месту: полю, полю строки,
    // списку. Что не нашло места — ошибка всей формы: потерять её нельзя,
    // иначе форма с ошибкой уйдёт в `submitted`.
    for (const { path, message } of schemaIssues(config.schema, all)) {
      const [head, index] = path;

      if (head !== undefined && listNames.includes(head)) {
        const rowId =
          index === undefined
            ? undefined
            : /^\d+$/.test(index)
              ? state.lists[head]!.ids[Number(index)]
              : undefined;
        const found =
          rowId === undefined ? undefined : report.rows[head]![rowId];

        const field =
          found === undefined
            ? undefined
            : nameAt(path.slice(2), rowNames[head]!);

        if (found !== undefined && field !== undefined) {
          found[field] ??= message;
        } else {
          report.lists[head] ??= message;
        }
      } else if (fieldAt(path) !== undefined) {
        report.fields[fieldAt(path)!] ??= message;
      } else {
        report.form ??= message;
      }
    }

    // Результат асинхронной проверки действует, пока значение поля то же. Обычные
    // правила и схема важнее: их ошибку можно исправить, не дожидаясь сервера.
    for (const field of fieldNames) {
      report.fields[field] ??= asyncError(state, field);
    }

    for (const list of listNames) {
      const current = state.lists[list]!;

      for (const id of current.ids) {
        for (const field of rowNames[list]!) {
          report.rows[list]![id]![field] ??= asyncError(
            current.rows[id]!,
            field,
          );
        }
      }
    }

    return report;
  };

  // Поле уже проверялось — значит, его нужно перепроверять при изменениях формы.
  const isActiveField = (
    state: AnyForm,
    fields: AnyFields,
    field: string,
  ): boolean =>
    state.submitCount > 0 ||
    fields.checked[field] === true ||
    Object.hasOwn(fields.errors, field) ||
    (mode !== 'submit' && fields.touched[field] === true);

  // Записывает найденные ошибки в набор полей. `isChecked` — какие поля проверять;
  // ошибка, поставленная вручную, уступает только найденной ошибке.
  const applyTo = (
    fields: AnyFields,
    names: string[],
    found: Record<string, string | undefined>,
    isChecked: (field: string) => boolean,
    keepManual: boolean,
  ): AnyFields => {
    let { errors, manual, checked } = fields;

    for (const field of names) {
      if (!isChecked(field)) {
        continue;
      }

      checked = withEntry<true>(checked, field, true);

      // Ручная ошибка держится, пока поле не изменят или форму не проверят целиком.
      if (keepManual && manual[field] === true) {
        continue;
      }

      errors = withEntry(errors, field, found[field]);
      manual = withEntry<true>(manual, field, undefined);
    }

    return errors === fields.errors &&
      manual === fields.manual &&
      checked === fields.checked
      ? fields
      : { ...fields, errors, manual, checked };
  };

  // Проверка целиком (`submit`, `validate`): результат заменяет все ошибки, включая ручные.
  const validateAll = (state: AnyForm): AnyForm => {
    const report = inspect(state);
    let lists = state.lists;

    for (const list of listNames) {
      const current = state.lists[list]!;
      let rows = current.rows;

      for (const id of current.ids) {
        const row = current.rows[id]!;
        const next = applyTo(
          row,
          rowNames[list]!,
          report.rows[list]![id]!,
          () => true,
          false,
        );

        if (next !== row) {
          rows = rows === current.rows ? { ...rows } : rows;
          rows[id] = next;
        }
      }

      const error = report.lists[list];

      if (rows !== current.rows || error !== current.error) {
        lists = lists === state.lists ? { ...lists } : lists;
        lists[list] = { ...current, rows, error };
      }
    }

    const fields = applyTo(state, fieldNames, report.fields, () => true, false);

    // Повторная проверка без изменений возвращает то же состояние.
    return fields === state &&
      lists === state.lists &&
      report.form === state.formError
      ? state
      : { ...state, ...fields, lists, formError: report.form };
  };

  // Есть ли в форме хоть что-то, что уже проверялось.
  const hasActive = (state: AnyForm): boolean => {
    const active = (fields: AnyFields): boolean =>
      hasKeys(fields.errors) ||
      hasKeys(fields.checked) ||
      (mode !== 'submit' && hasKeys(fields.touched));

    return (
      state.submitCount > 0 ||
      state.formError !== undefined ||
      active(state) ||
      listNames.some(list => {
        const current = state.lists[list]!;

        return (
          current.error !== undefined ||
          current.ids.some(id => active(current.rows[id]!))
        );
      })
    );
  };

  // Перепроверка после изменения: только то, что уже проверялось. Проверяется всё такое
  // разом, а не одно изменённое поле, — правила, зависящие от других полей, не отстают.
  const revalidate = (state: AnyForm, forced?: Forced): AnyForm => {
    if (forced === undefined && !hasActive(state)) {
      return state;
    }

    const report = inspect(state);
    // Ошибки списка и формы появляются с первой отправки или проверки целиком —
    // не от первого же нажатия клавиши в любом поле.
    const wholeForm = state.submitCount > 0;
    let lists = state.lists;

    for (const list of listNames) {
      const current = lists[list]!;
      let rows = current.rows;

      for (const id of current.ids) {
        const row = current.rows[id]!;
        const next = applyTo(
          row,
          rowNames[list]!,
          report.rows[list]![id]!,
          field =>
            isActiveField(state, row, field) ||
            (forced?.list === list &&
              forced.row === id &&
              forced.fields.includes(field)),
          true,
        );

        if (next !== row) {
          rows = rows === current.rows ? { ...rows } : rows;
          rows[id] = next;
        }
      }

      const error =
        wholeForm || current.error !== undefined
          ? report.lists[list]
          : current.error;

      if (rows !== current.rows || error !== current.error) {
        lists = lists === state.lists ? { ...lists } : lists;
        lists[list] = { ...current, rows, error };
      }
    }

    const fields = applyTo(
      state,
      fieldNames,
      report.fields,
      field =>
        isActiveField(state, state, field) ||
        (forced !== undefined &&
          forced.list === undefined &&
          forced.fields.includes(field)),
      true,
    );
    const formError =
      wholeForm || state.formError !== undefined
        ? report.form
        : state.formError;

    return fields === state &&
      lists === state.lists &&
      formError === state.formError
      ? state
      : { ...state, ...fields, lists, formError };
  };

  const isValid = (state: AnyForm): boolean =>
    state.formError === undefined &&
    !hasKeys(state.errors) &&
    listNames.every(list => {
      const current = state.lists[list]!;

      return (
        current.error === undefined &&
        Object.values(current.rows).every(row => !hasKeys(row.errors))
      );
    });

  const isFieldsDirty = (fields: AnyFields, names: string[]): boolean =>
    names.some(
      field =>
        !Object.is(own(fields.values, field), own(fields.initial, field)),
    );

  const isDirty = (state: AnyForm): boolean =>
    isFieldsDirty(state, fieldNames) ||
    listNames.some(list => {
      const current = state.lists[list]!;

      return (
        !sameIds(current.ids, current.initialIds) ||
        Object.values(current.rows).some(row =>
          isFieldsDirty(row, rowNames[list]!),
        )
      );
    });

  const touchAll = (fields: AnyFields, names: string[]): AnyFields => ({
    ...fields,
    touched: Object.fromEntries(names.map(field => [field, true as const])),
  });

  // Изменение значения: ручная ошибка поля снимается вместе со старым значением.
  const setValue = (
    fields: AnyFields,
    field: string,
    value: unknown,
    variantList: VariantGroup[],
  ): AnyFields => {
    if (
      (Object.hasOwn(fields.values, field) &&
        Object.is(fields.values[field], value)) ||
      // Поля нет в текущем варианте группы: писать некуда.
      isAbsent(fields.values, field, variantList)
    ) {
      return fields;
    }

    const switched = variantList.find(item => item.discriminator === field);

    // Смена переключателя начинает группу заново: поля прежнего варианта уходят
    // вместе с ошибками и отметками, поля нового получают начальные значения.
    if (switched !== undefined) {
      if (typeof value !== 'string' || !Object.hasOwn(switched.cases, value)) {
        return fields;
      }

      const names = [field, ...switched.fields];
      const without = <Value>(record: Record<string, Value>) =>
        Object.fromEntries(
          Object.entries(record).filter(([name]) => !names.includes(name)),
        );

      return {
        ...fields,
        values: {
          ...without(fields.values),
          [field]: value,
          ...switched.cases[value],
        },
        errors: without(fields.errors),
        manual: without(fields.manual),
        touched: without(fields.touched),
        // Группа уже проверялась — значит, проверяются и поля нового варианта:
        // иначе смена типа спрятала бы ошибки до следующей правки.
        checked: names.some(name => fields.checked[name] === true)
          ? {
              ...without(fields.checked),
              [field]: true as const,
              ...Object.fromEntries(
                Object.keys(switched.cases[value]!).map(name => [
                  name,
                  true as const,
                ]),
              ),
            }
          : without(fields.checked),
        async: without(fields.async),
      };
    }

    const wasManual = fields.manual[field] === true;

    return {
      ...fields,
      values: { ...fields.values, [field]: value },
      errors: wasManual
        ? withEntry(fields.errors, field, undefined)
        : fields.errors,
      manual: withEntry<true>(fields.manual, field, undefined),
      // Проверка относилась к прежнему значению.
      async: withEntry(fields.async, field, undefined),
    };
  };

  // Несколько значений одной записью. Переключатели групп пишутся первыми:
  // так в той же записи можно заполнить поля нового варианта.
  const setValues = (
    fields: AnyFields,
    names: string[],
    values: Dict,
    variantList: VariantGroup[],
  ): AnyFields => {
    const isSwitch = (field: string) =>
      variantList.some(item => item.discriminator === field);
    const entries = Object.entries(values).filter(
      ([field, value]) =>
        value !== undefined &&
        // Поля вариантов группы известны, даже когда выбран другой вариант.
        (names.includes(field) ||
          variantList.some(item => item.fields.includes(field))),
    );

    return [
      ...entries.filter(([field]) => isSwitch(field)),
      ...entries.filter(([field]) => !isSwitch(field)),
    ].reduce(
      (current, [field, value]) => setValue(current, field, value, variantList),
      fields,
    );
  };

  const setTouched = (fields: AnyFields, field: string): AnyFields =>
    fields.touched[field] === true
      ? fields
      : { ...fields, touched: { ...fields.touched, [field]: true } };

  const patchErrors = (
    fields: AnyFields,
    names: string[],
    patch: ErrorPatch,
    variantList: VariantGroup[],
  ): AnyFields => {
    let { errors, manual } = fields;

    for (const [field, error] of Object.entries(patch)) {
      // Ошибку неизвестного поля ничто не снимет — форма осталась бы невалидной навсегда.
      if (
        !names.includes(field) ||
        isAbsent(fields.values, field, variantList)
      ) {
        continue;
      }

      errors = withEntry(errors, field, error || undefined);
      manual = withEntry(manual, field, error ? true : undefined);
    }

    return errors === fields.errors && manual === fields.manual
      ? fields
      : { ...fields, errors, manual };
  };

  const withFields = (
    state: AnyForm,
    change: (fields: AnyFields) => AnyFields,
  ): AnyForm => {
    const next = change(state);

    return next === state ? state : { ...state, ...next };
  };

  const withList = (
    state: AnyForm,
    list: string,
    change: (current: AnyList) => AnyList,
  ): AnyForm => {
    const current = Object.hasOwn(state.lists, list)
      ? state.lists[list]
      : undefined;

    if (current === undefined) {
      return state;
    }

    const updated = change(current);

    return updated === current
      ? state
      : { ...state, lists: { ...state.lists, [list]: updated } };
  };

  const withRow = (
    state: AnyForm,
    list: string,
    row: string,
    change: (fields: AnyFields) => AnyFields,
  ): AnyForm =>
    withList(state, list, current => {
      const fields = Object.hasOwn(current.rows, row)
        ? current.rows[row]
        : undefined;

      if (fields === undefined) {
        return current;
      }

      const updated = change(fields);

      return updated === fields
        ? current
        : { ...current, rows: { ...current.rows, [row]: updated } };
    });

  // Запись, после которой перепроверяется всё уже проверявшееся.
  // Правка формы отменяет отправку, которая ждала асинхронных проверок.
  const then = (state: AnyForm, next: AnyForm, forced?: Forced): AnyForm =>
    next === state
      ? state
      : revalidate(next.awaiting ? { ...next, awaiting: false } : next, forced);

  // Каких асинхронных проверок не хватает: поле уже проверялось, ошибок у него нет,
  // а для текущего значения проверку ещё не запускали.
  const missingIn = (
    state: AnyForm,
    fields: AnyFields,
    names: string[],
    asyncOf: AnyAsyncRules | undefined,
    place: { list?: string; row?: string },
    variantList: VariantGroup[],
  ): Check[] =>
    names
      .filter(
        field =>
          asyncOf !== undefined &&
          Object.hasOwn(asyncOf, field) &&
          !Object.hasOwn(fields.async, field) &&
          !Object.hasOwn(fields.errors, field) &&
          !isAbsent(fields.values, field, variantList) &&
          isActiveField(state, fields, field),
      )
      .map(field => ({ ...place, field, value: own(fields.values, field) }));

  const missingChecks = (state: AnyForm): Check[] => [
    ...missingIn(state, state, fieldNames, asyncRules, {}, formVariants),
    ...listNames.flatMap(list =>
      state.lists[list]!.ids.flatMap(row =>
        missingIn(
          state,
          state.lists[list]!.rows[row]!,
          rowNames[list]!,
          listConfigs[list]!.validateAsync,
          { list, row },
          rowVariants[list]!,
        ),
      ),
    ),
  ];

  const isValidating = (state: AnyForm): boolean => {
    const pending = (fields: AnyFields) =>
      Object.values(fields.async).some(check => check.pending);

    return (
      pending(state) ||
      listNames.some(list =>
        Object.values(state.lists[list]!.rows).some(pending),
      )
    );
  };

  // Набор полей, к которому относится проверка: сама форма или строка списка.
  const withPlace = (
    state: AnyForm,
    { list, row }: { list?: string; row?: string },
    change: (fields: AnyFields) => AnyFields,
  ): AnyForm =>
    list === undefined || row === undefined
      ? withFields(state, change)
      : withRow(state, list, row, change);

  // Отправка ждёт, пока форма без ошибок, но проверены ещё не все поля.
  const settle = (state: AnyForm): AnyForm => {
    const awaiting =
      isValid(state) &&
      (isValidating(state) || missingChecks(state).length > 0);

    return awaiting === state.awaiting ? state : { ...state, awaiting };
  };

  const forms = model({
    name: `form:${config.name}`,
    defaults: initialState,
    // Экземпляр формы появляется при первой записи: создавать его заранее не нужно.
    autoCreate: true,
    events: {
      changed: (state, { field, value }: { field: string; value: unknown }) =>
        then(
          state,
          withFields(state, fields =>
            setValue(fields, field, value, formVariants),
          ),
          mode === 'change' ? { fields: [field] } : undefined,
        ),

      patched: (state, { values }: { values: Dict }) =>
        then(
          state,
          withFields(state, fields =>
            setValues(fields, fieldNames, values, formVariants),
          ),
          mode === 'change' ? { fields: Object.keys(values) } : undefined,
        ),

      partApplied: (
        state,
        { action, payload }: { action: string; payload?: unknown },
      ) => {
        const values = partPatch(
          state.values,
          nest(state.values, shape, paths),
          shape,
          formParts[action]!,
          payload,
        );

        return Object.keys(values).length === 0
          ? state
          : then(
              state,
              withFields(state, fields =>
                setValues(fields, fieldNames, values, formVariants),
              ),
              mode === 'change' ? { fields: Object.keys(values) } : undefined,
            );
      },

      blurred: (state, { field }: { field: string }) =>
        then(
          state,
          withFields(state, fields => setTouched(fields, field)),
        ),

      errorsSet: (state, { errors }: { errors: ErrorPatch }) =>
        withFields(state, fields =>
          patchErrors(fields, fieldNames, errors, formVariants),
        ),

      validated: state => validateAll(state),

      // Отмечает проверки, которых не хватает, как запущенные: пока запись есть,
      // повторно проверка не запускается. Сами запросы строятся по факту этой записи.
      asyncStarted: state =>
        missingChecks(state).reduce(
          (current, check) =>
            withPlace(current, check, fields => ({
              ...fields,
              async: {
                ...fields.async,
                [check.field]: {
                  value: check.value,
                  pending: true,
                  error: undefined,
                },
              },
            })),
          state,
        ),

      asyncFinished: (state, check: Check & { error: string | undefined }) => {
        const next = withPlace(state, check, fields => {
          const record = own(fields.async, check.field);

          // Результат опоздал: поле уже изменили или форму сбросили.
          return record === undefined ||
            !record.pending ||
            !Object.is(record.value, check.value)
            ? fields
            : {
                ...fields,
                async: {
                  ...fields.async,
                  [check.field]: {
                    ...record,
                    pending: false,
                    error: check.error,
                  },
                },
              };
        });

        if (next === state) {
          return state;
        }

        const checked = revalidate(next, {
          ...(check.list === undefined ? {} : { list: check.list }),
          ...(check.row === undefined ? {} : { row: check.row }),
          fields: [check.field],
        });

        return checked.awaiting ? settle(checked) : checked;
      },

      reset: (
        state,
        params: {
          values?: Partial<Dict>;
          lists?: Record<string, RowsInput>;
        },
      ) => {
        if (params.values !== undefined || params.lists !== undefined) {
          return stateOf(params.values, params.lists, state);
        }

        // Без аргументов — к значениям, с которыми форму сбросили в последний раз:
        // загруженные данные остаются, правки пользователя уходят.
        const untouched =
          state.initial === initialState.initial &&
          listNames.every(list => {
            const current = state.lists[list]!;

            return current.nextId === 1 && current.initialIds.length === 0;
          });

        // Форма, в которую ничего не загружали, возвращается к самому начальному состоянию.
        if (untouched) {
          return initialState;
        }

        return {
          ...emptyFields(state.initial),
          lists: Object.fromEntries(
            listNames.map(list => {
              const current = state.lists[list]!;

              return [
                list,
                {
                  ...current,
                  ids: [...current.initialIds],
                  rows: Object.fromEntries(
                    current.initialIds.map(id => [
                      id,
                      emptyFields(current.initialRows[id]!),
                    ]),
                  ),
                  error: undefined,
                },
              ];
            }),
          ),
          submitCount: 0,
          formError: undefined,
          awaiting: false,
        };
      },

      submitted: state =>
        settle(
          validateAll({
            ...state,
            ...touchAll(state, fieldNames),
            lists: Object.fromEntries(
              listNames.map(list => {
                const current = state.lists[list]!;

                return [
                  list,
                  {
                    ...current,
                    rows: Object.fromEntries(
                      current.ids.map(id => [
                        id,
                        touchAll(current.rows[id]!, rowNames[list]!),
                      ]),
                    ),
                  },
                ];
              }),
            ),
            submitCount: state.submitCount + 1,
          }),
        ),

      rowAppended: (
        state,
        {
          list,
          values,
          count = 1,
        }: { list: string; values?: Partial<Dict>; count?: number },
      ) =>
        then(
          state,
          withList(state, list, current => {
            const amount = Number.isFinite(count)
              ? Math.max(0, Math.trunc(count))
              : 0;

            if (amount === 0) {
              return current;
            }

            const ids = Array.from(
              { length: amount },
              (_, index) => `r${current.nextId + index}`,
            );
            const rows = { ...current.rows };

            for (const id of ids) {
              rows[id] = emptyFields(flatRow(list, values));
            }

            return {
              ...current,
              ids: [...current.ids, ...ids],
              rows,
              nextId: current.nextId + amount,
            };
          }),
        ),

      rowRemoved: (
        state,
        { list, row }: { list: string; row: string | readonly string[] },
      ) =>
        then(
          state,
          withList(state, list, current => {
            const gone = (typeof row === 'string' ? [row] : row).filter(id =>
              Object.hasOwn(current.rows, id),
            );

            if (gone.length === 0) {
              return current;
            }

            const rows = { ...current.rows };

            for (const id of gone) {
              delete rows[id];
            }

            return {
              ...current,
              ids: current.ids.filter(id => !gone.includes(id)),
              rows,
            };
          }),
        ),

      rowMoved: (
        state,
        { list, row, to }: { list: string; row: string; to: number },
      ) =>
        then(
          state,
          withList(state, list, current => {
            const from = current.ids.indexOf(row);

            if (from === -1 || !Number.isFinite(to)) {
              return current;
            }

            const target = Math.max(
              0,
              Math.min(current.ids.length - 1, Math.trunc(to)),
            );

            if (from === target) {
              return current;
            }

            const ids = current.ids.filter(id => id !== row);

            ids.splice(target, 0, row);

            return { ...current, ids };
          }),
        ),

      rowChanged: (
        state,
        {
          list,
          row,
          field,
          value,
        }: { list: string; row: string; field: string; value: unknown },
      ) =>
        then(
          state,
          withRow(state, list, row, fields =>
            setValue(fields, field, value, rowVariants[list] ?? []),
          ),
          mode === 'change' ? { list, row, fields: [field] } : undefined,
        ),

      rowPatched: (
        state,
        { list, row, values }: { list: string; row: string; values: Dict },
      ) =>
        then(
          state,
          withRow(state, list, row, fields =>
            setValues(
              fields,
              rowNames[list] ?? [],
              values,
              rowVariants[list] ?? [],
            ),
          ),
          mode === 'change'
            ? { list, row, fields: Object.keys(values) }
            : undefined,
        ),

      rowPartApplied: (
        state,
        {
          list,
          row,
          action,
          payload,
        }: { list: string; row: string; action: string; payload?: unknown },
      ) => {
        const rows = state.lists[list]?.rows ?? {};
        const fields = Object.hasOwn(rows, row) ? rows[row] : undefined;

        if (fields === undefined) {
          return state;
        }

        const values = partPatch(
          fields.values,
          nestRow(list, fields.values),
          rowShape[list]!,
          rowParts[list]![action]!,
          payload,
        );

        return Object.keys(values).length === 0
          ? state
          : then(
              state,
              withRow(state, list, row, current =>
                setValues(
                  current,
                  rowNames[list] ?? [],
                  values,
                  rowVariants[list] ?? [],
                ),
              ),
              mode === 'change'
                ? { list, row, fields: Object.keys(values) }
                : undefined,
            );
      },

      rowBlurred: (
        state,
        { list, row, field }: { list: string; row: string; field: string },
      ) =>
        then(
          state,
          withRow(state, list, row, fields => setTouched(fields, field)),
        ),

      rowErrorsSet: (
        state,
        {
          list,
          row,
          errors,
        }: { list: string; row: string; errors: ErrorPatch },
      ) =>
        withRow(state, list, row, fields =>
          patchErrors(
            fields,
            rowNames[list] ?? [],
            errors,
            rowVariants[list] ?? [],
          ),
        ),
    },
  });

  // События формы — те же события экземпляра, но id формы необязателен.
  // `prepend` не склеивает вызовы одного такта, в отличие от `sample`.
  const idOf = (params: Target | void): string => params?.id ?? DEFAULT_FORM_ID;
  const { events } = forms;

  const change = events.changed.prepend(
    ({ id, ...payload }: Target & { field: string; value: unknown }) => ({
      id: id ?? DEFAULT_FORM_ID,
      payload,
    }),
  );
  const patch = events.patched.prepend(
    ({ id, values }: Target & { values: Dict }) => ({
      id: id ?? DEFAULT_FORM_ID,
      payload: { values },
    }),
  );
  const blur = events.blurred.prepend(
    ({ id, ...payload }: Target & { field: string }) => ({
      id: id ?? DEFAULT_FORM_ID,
      payload,
    }),
  );
  const setErrors = events.errorsSet.prepend(
    ({ id, ...payload }: Target & { errors: ErrorPatch }) => ({
      id: id ?? DEFAULT_FORM_ID,
      payload,
    }),
  );
  const validate = events.validated.prepend((params: Target | void) => ({
    id: idOf(params),
  }));
  const submit = events.submitted.prepend((params: Target | void) => ({
    id: idOf(params),
  }));
  const reset = events.reset.prepend(
    (
      params:
        | (Target & {
            values?: Partial<Dict>;
            lists?: Record<string, RowsInput>;
          })
        | void,
    ) => {
      const { id, ...payload } = params ?? {};

      return { id: id ?? DEFAULT_FORM_ID, payload };
    },
  );

  // Исход отправки — факт модели: он срабатывает на каждую отправку, даже если
  // в одном такте отправили несколько экземпляров.
  // Отправка, которая ждёт асинхронных проверок, завершается вместе с последней из них.
  const submissions = forms.applied.filterMap(({ action, changes }) => {
    const change = changes[0];

    if (change === undefined) {
      return undefined;
    }

    if (action === 'submitted') {
      return change.next.awaiting ? undefined : change;
    }

    return action === 'asyncFinished' &&
      change.prev.awaiting &&
      !change.next.awaiting
      ? change
      : undefined;
  });
  const outcomeOf = (id: string, values: Dict) => ({
    id,
    values,
    output: schemaOutput(config.schema, values),
  });
  const submitted = submissions.filterMap(({ id, next }) =>
    isValid(next) ? outcomeOf(id, getValues(next)) : undefined,
  );
  const rejected = submissions.filterMap(({ id, next }) =>
    isValid(next) ? undefined : { id, state: next },
  );

  // Асинхронные проверки. Чего не хватает, определяется по состоянию после каждой записи.
  const checkFx = createEffect(
    async ({ list, field, value, values, form: all }: CheckRequest) => {
      const rule = (
        list === undefined ? asyncRules : listConfigs[list]!.validateAsync!
      )[field]!;

      try {
        const error = await rule(value, values, all);

        return typeof error === 'string' && error !== '' ? error : undefined;
      } catch (error) {
        return messageOf(error);
      }
    },
  );
  // Каждая проверка — отдельный вызов эффекта: результат поля не ждёт остальных.
  const runChecksFx = createEffect((checks: CheckRequest[]) => {
    for (const check of checks) {
      void checkFx(check);
    }
  });

  if (
    hasKeys(asyncRules) ||
    listNames.some(list => hasKeys(listConfigs[list]!.validateAsync ?? {}))
  ) {
    // Экземпляры, которым не хватает проверок, отмечают их запущенными...
    sample({
      clock: forms.applied,
      source: forms.$instances,
      filter: instances =>
        Object.values(instances).some(state => missingChecks(state).length > 0),
      fn: instances => ({
        id: Object.keys(instances).filter(
          id => missingChecks(instances[id]!).length > 0,
        ),
      }),
      target: events.asyncStarted,
    });

    // ...а запросы строятся по факту этой записи: ровно те проверки, что были отмечены.
    sample({
      clock: forms.applied.filterMap(({ action, changes }) =>
        action === 'asyncStarted'
          ? changes.flatMap(({ id, prev }) => {
              const all = getValues(prev);

              return missingChecks(prev).map(check => ({
                ...check,
                id,
                values:
                  check.list === undefined || check.row === undefined
                    ? all
                    : nestRow(
                        check.list,
                        prev.lists[check.list]!.rows[check.row]!.values,
                      ),
                form: all,
              }));
            })
          : undefined,
      ),
      target: runChecksFx,
    });

    sample({
      clock: checkFx.done,
      fn: ({ params: { id, list, row, field, value }, result }) => ({
        id,
        payload: {
          ...(list === undefined || row === undefined ? {} : { list, row }),
          field,
          value,
          error: result,
        },
      }),
      target: events.asyncFinished,
    });
  }

  const lists: Record<string, unknown> = {};

  for (const list of listNames) {
    lists[list] = {
      initial: rowInitial[list]!,
      append: events.rowAppended.prepend(
        (
          params: (Target & { values?: Partial<Dict>; count?: number }) | void,
        ) => ({
          id: idOf(params),
          payload: {
            list,
            ...(params?.values === undefined ? {} : { values: params.values }),
            ...(params?.count === undefined ? {} : { count: params.count }),
          },
        }),
      ),
      parts: partTree(listConfigs[list]!.initial, action =>
        events.rowPartApplied.prepend(
          ({
            id,
            row,
            payload,
          }: Target & { row: string; payload?: unknown }) => ({
            id: id ?? DEFAULT_FORM_ID,
            payload: { list, row, action, payload },
          }),
        ),
      ),
      remove: events.rowRemoved.prepend(
        ({ id, row }: Target & { row: string | readonly string[] }) => ({
          id: id ?? DEFAULT_FORM_ID,
          payload: { list, row },
        }),
      ),
      move: events.rowMoved.prepend(
        ({ id, row, to }: Target & { row: string; to: number }) => ({
          id: id ?? DEFAULT_FORM_ID,
          payload: { list, row, to },
        }),
      ),
      change: events.rowChanged.prepend(
        ({
          id,
          row,
          field,
          value,
        }: Target & { row: string; field: string; value: unknown }) => ({
          id: id ?? DEFAULT_FORM_ID,
          payload: { list, row, field, value },
        }),
      ),
      patch: events.rowPatched.prepend(
        ({ id, row, values }: Target & { row: string; values: Dict }) => ({
          id: id ?? DEFAULT_FORM_ID,
          payload: { list, row, values },
        }),
      ),
      blur: events.rowBlurred.prepend(
        ({ id, row, field }: Target & { row: string; field: string }) => ({
          id: id ?? DEFAULT_FORM_ID,
          payload: { list, row, field },
        }),
      ),
      setErrors: events.rowErrorsSet.prepend(
        ({
          id,
          row,
          errors,
        }: Target & { row: string; errors: ErrorPatch }) => ({
          id: id ?? DEFAULT_FORM_ID,
          payload: { list, row, errors },
        }),
      ),
    };
  }

  // Снаружи форма типизирована по своим полям, внутри — единообразно.
  return {
    name: config.name,
    model: forms,
    initialState,
    change,
    patch,
    blur,
    setErrors,
    validate,
    reset,
    submit,
    submitted,
    rejected,
    lists,
    parts: partTree(config.initial as Dict, action =>
      events.partApplied.prepend(
        ({ id, payload }: Target & { payload?: unknown }) => ({
          id: id ?? DEFAULT_FORM_ID,
          payload: { action, payload },
        }),
      ),
    ),
    getValues,
    isValid,
    isDirty,
    isValidating,
  } as unknown as Form<V, L, Output>;
}
