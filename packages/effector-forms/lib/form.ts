import { type Model, model } from '@olovyannikov/effector-models';
import type { Event, EventCallable } from 'effector';

import {
  type FieldErrors,
  fieldError,
  type Rules,
  schemaIssues,
  type StandardSchema,
  type Values,
} from './validation';

/** Отметки по полям: у поля без отметки ключа нет. */
export type Flags<V> = { [K in keyof V]?: true };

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
}

/** Список строк формы: у каждой строки свои поля. */
export interface ListState<Row> {
  /** Id строк в порядке отображения. */
  ids: string[];
  rows: Record<string, FieldsState<Row>>;
  /** Счётчик для id новых строк; при `reset` не сбрасывается. */
  nextId: number;
  /** Id строк на момент последнего `reset` — с ними сравнивается `dirty`. */
  initialIds: string[];
  /** Значения этих строк: к ним возвращает `reset` без аргументов. */
  initialRows: Record<string, Row>;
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
> extends FieldsState<V> {
  lists: { [K in keyof L]: ListState<L[K]> };
  /** Сколько раз форму пытались отправить. */
  submitCount: number;
  /** Ошибка всей формы: ошибка схемы, которая не относится ни к полю, ни к списку. */
  formError: string | undefined;
}

/** Значения формы целиком: поля и списки строк. */
export type FormValues<V extends Values, L extends ListsShape<L>> = V & {
  [K in keyof L]: L[K][];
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
  validate?: Rules<Row, Row, Root>;
}

export interface FormConfig<V extends Values, L extends ListsShape<L>> {
  /** Уникальное имя: из него строится sid состояния формы. */
  name: string;
  initial: V;
  /** Правила полей: `(value, values)`, где `values` — все значения формы. */
  validate?: Rules<V, FormValues<V, L>>;
  /** Списки строк. Имя списка не должно совпадать с именем поля. */
  lists?: { [K in keyof L]: ListConfig<L[K], FormValues<V, L>> };
  /**
   * Схема всей формы. Её ошибки раскладываются по пути: в поле, в поле строки,
   * в сам список или — если путь никуда не ведёт — в ошибку всей формы.
   */
  schema?: StandardSchema;
  validateOn?: ValidateOn;
}

/** Экземпляр формы по умолчанию — для форм, которые существуют в одном экземпляре. */
export const DEFAULT_FORM_ID = 'default';

/** Значения формы по её описанию: `ValuesOf<typeof order>`. */
export type ValuesOf<F> =
  F extends Form<infer V, infer L> ? FormValues<V, L> : never;

interface Target {
  /** Id экземпляра формы; по умолчанию `DEFAULT_FORM_ID`. */
  id?: string;
}

type FieldChange<V> = {
  [K in keyof V & string]: { field: K; value: V[K] };
}[keyof V & string];

type ErrorsPatch<V> = { [K in keyof V]?: string | null };

type ListsValues<L extends ListsShape<L>> = {
  [K in keyof L]?: Partial<L[K]>[];
};

export interface FormList<Row extends Values> {
  /** Добавляет строку в конец; значения дополняют `initial` списка. */
  readonly append: EventCallable<(Target & { values?: Partial<Row> }) | void>;
  readonly remove: EventCallable<Target & { row: string }>;
  /** Переставляет строку на позицию `to`. */
  readonly move: EventCallable<Target & { row: string; to: number }>;
  readonly change: EventCallable<Target & { row: string } & FieldChange<Row>>;
  readonly blur: EventCallable<
    Target & { row: string; field: keyof Row & string }
  >;
  readonly setErrors: EventCallable<
    Target & { row: string; errors: ErrorsPatch<Row> }
  >;
  readonly initial: Row;
}

export interface Form<V extends Values, L extends ListsShape<L>> {
  readonly name: string;
  /**
   * Модель, в которой живут экземпляры формы: `model.delete(id)` убирает экземпляр,
   * `serialize` и `fork` работают как с любой моделью. Писать в неё напрямую не стоит:
   * такая запись идёт в обход проверки.
   */
  readonly model: Model<FormState<V, L>, Record<never, unknown>>;
  /** Состояние экземпляра, в который ещё ничего не записали. */
  readonly initialState: FormState<V, L>;

  readonly change: EventCallable<Target & FieldChange<V>>;
  readonly blur: EventCallable<Target & { field: keyof V & string }>;
  /**
   * Ставит или снимает (`null`) ошибки — например, пришедшие с сервера. Такая ошибка
   * держится, пока значение поля не изменится или форму не проверят целиком.
   */
  readonly setErrors: EventCallable<Target & { errors: ErrorsPatch<V> }>;
  /** Проверяет форму целиком, не меняя `touched` и счётчик отправок. */
  readonly validate: EventCallable<Target | void>;
  /**
   * Возвращает форму к начальному состоянию. `values` и `lists` задают новые начальные
   * значения — так в форму загружают сохранённые данные.
   */
  readonly reset: EventCallable<
    (Target & { values?: Partial<V>; lists?: ListsValues<L> }) | void
  >;
  /** Проверяет форму целиком; дальше срабатывает `submitted` или `rejected`. */
  readonly submit: EventCallable<Target | void>;

  /** Форма отправлена и прошла проверку. */
  readonly submitted: Event<{ id: string; values: FormValues<V, L> }>;
  /** Форму пытались отправить с ошибками. */
  readonly rejected: Event<{ id: string; state: FormState<V, L> }>;

  readonly lists: { [K in keyof L]: FormList<L[K]> };

  /** Значения формы целиком из её состояния. */
  readonly getValues: (state: FormState<V, L>) => FormValues<V, L>;
  readonly isValid: (state: FormState<V, L>) => boolean;
  readonly isDirty: (state: FormState<V, L>) => boolean;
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
}

type AnyRules = Record<string, unknown> | undefined;
type ErrorPatch = Record<string, string | null | undefined>;
type RowsInput = Partial<Dict>[] | undefined;

// Всё, что нашла проверка формы целиком.
interface Report {
  fields: Record<string, string | undefined>;
  rows: Record<string, Record<string, Record<string, string | undefined>>>;
  lists: Record<string, string | undefined>;
  form: string | undefined;
}

// Что считать проверенным принудительно: поле, которое меняют в режиме `change`.
interface Forced {
  list?: string;
  row?: string;
  field: string;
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

const emptyFields = (values: Dict): AnyFields => ({
  values,
  initial: values,
  errors: {},
  manual: {},
  touched: {},
  checked: {},
});

// Имена полей: из начальных значений и из правил — у необязательного поля
// ключа в значениях может не быть (в том числе после сериализации в JSON).
const namesOf = (initial: Dict, rules: AnyRules): string[] => [
  ...new Set([...Object.keys(initial), ...Object.keys(rules ?? {})]),
];

export function form<
  V extends Values,
  L extends ListsShape<L> = Record<never, Values>,
>(config: FormConfig<V, L>): Form<V, L> {
  const mode: ValidateOn = config.validateOn ?? 'submit';
  const rules = config.validate as AnyRules;
  const fieldNames = namesOf(config.initial as Dict, rules);
  const listConfigs = (config.lists ?? {}) as Record<
    string,
    { initial: Dict; validate?: Record<string, unknown> }
  >;
  const listNames = Object.keys(listConfigs);
  const rowNames: Record<string, string[]> = {};

  for (const list of listNames) {
    // Значения формы — один объект: список и поле с одним именем затёрли бы друг друга.
    if (fieldNames.includes(list)) {
      throw new Error(
        `Form "${config.name}": the list "${list}" has the same name as a field`,
      );
    }

    rowNames[list] = namesOf(
      listConfigs[list]!.initial,
      listConfigs[list]!.validate,
    );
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
      state.rows[id] = emptyFields(
        mergeDefined(listConfigs[list]!.initial, values),
      );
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
    ...emptyFields(mergeDefined(config.initial as Dict, values)),
    lists: Object.fromEntries(
      listNames.map(list => [
        list,
        listOf(list, own(lists, list), prev?.lists[list]?.nextId ?? 1),
      ]),
    ),
    submitCount: 0,
    formError: undefined,
  });

  const initialState = stateOf();

  const getValues = (state: AnyForm): Dict => {
    const values: Dict = { ...state.values };

    for (const list of listNames) {
      const { ids, rows } = state.lists[list]!;

      values[list] = ids.map(id => rows[id]!.values);
    }

    return values;
  };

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
      report.fields[field] = fieldError(
        rules,
        field,
        own(state.values, field),
        all,
        all,
      );
    }

    for (const list of listNames) {
      const current = state.lists[list]!;

      report.rows[list] = {};

      for (const id of current.ids) {
        const row = current.rows[id]!;
        const found: Record<string, string | undefined> = {};

        for (const field of rowNames[list]!) {
          found[field] = fieldError(
            listConfigs[list]!.validate,
            field,
            own(row.values, field),
            row.values,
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
      const [head, index, field] = path;

      if (head !== undefined && listNames.includes(head)) {
        const rowId =
          index === undefined
            ? undefined
            : /^\d+$/.test(index)
              ? state.lists[head]!.ids[Number(index)]
              : undefined;
        const found =
          rowId === undefined ? undefined : report.rows[head]![rowId];

        if (
          found !== undefined &&
          field !== undefined &&
          rowNames[head]!.includes(field)
        ) {
          found[field] ??= message;
        } else {
          report.lists[head] ??= message;
        }
      } else if (head !== undefined && fieldNames.includes(head)) {
        report.fields[head] ??= message;
      } else {
        report.form ??= message;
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
              forced.field === field),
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
          forced.field === field),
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
  ): AnyFields => {
    if (
      Object.hasOwn(fields.values, field) &&
      Object.is(fields.values[field], value)
    ) {
      return fields;
    }

    const wasManual = fields.manual[field] === true;

    return {
      ...fields,
      values: { ...fields.values, [field]: value },
      errors: wasManual
        ? withEntry(fields.errors, field, undefined)
        : fields.errors,
      manual: withEntry<true>(fields.manual, field, undefined),
    };
  };

  const setTouched = (fields: AnyFields, field: string): AnyFields =>
    fields.touched[field] === true
      ? fields
      : { ...fields, touched: { ...fields.touched, [field]: true } };

  const patchErrors = (
    fields: AnyFields,
    names: string[],
    patch: ErrorPatch,
  ): AnyFields => {
    let { errors, manual } = fields;

    for (const [field, error] of Object.entries(patch)) {
      // Ошибку неизвестного поля ничто не снимет — форма осталась бы невалидной навсегда.
      if (!names.includes(field)) {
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
  const then = (state: AnyForm, next: AnyForm, forced?: Forced): AnyForm =>
    next === state ? state : revalidate(next, forced);

  const forms = model({
    name: `form:${config.name}`,
    defaults: initialState,
    // Экземпляр формы появляется при первой записи: создавать его заранее не нужно.
    autoCreate: true,
    events: {
      changed: (state, { field, value }: { field: string; value: unknown }) =>
        then(
          state,
          withFields(state, fields => setValue(fields, field, value)),
          mode === 'change' ? { field } : undefined,
        ),

      blurred: (state, { field }: { field: string }) =>
        then(
          state,
          withFields(state, fields => setTouched(fields, field)),
        ),

      errorsSet: (state, { errors }: { errors: ErrorPatch }) =>
        withFields(state, fields => patchErrors(fields, fieldNames, errors)),

      validated: state => validateAll(state),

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
        };
      },

      submitted: state =>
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

      rowAppended: (
        state,
        { list, values }: { list: string; values?: Partial<Dict> },
      ) =>
        then(
          state,
          withList(state, list, current => {
            const id = `r${current.nextId}`;

            return {
              ...current,
              ids: [...current.ids, id],
              rows: {
                ...current.rows,
                [id]: emptyFields(
                  mergeDefined(listConfigs[list]!.initial, values),
                ),
              },
              nextId: current.nextId + 1,
            };
          }),
        ),

      rowRemoved: (state, { list, row }: { list: string; row: string }) =>
        then(
          state,
          withList(state, list, current => {
            if (!Object.hasOwn(current.rows, row)) {
              return current;
            }

            const rows = { ...current.rows };

            delete rows[row];

            return {
              ...current,
              ids: current.ids.filter(id => id !== row),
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
          withRow(state, list, row, fields => setValue(fields, field, value)),
          mode === 'change' ? { list, row, field } : undefined,
        ),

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
          patchErrors(fields, rowNames[list] ?? [], errors),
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
  const submissions = forms.applied.filterMap(({ action, changes }) =>
    action === 'submitted' ? changes[0] : undefined,
  );
  const submitted = submissions.filterMap(({ id, next }) =>
    isValid(next) ? { id, values: getValues(next) } : undefined,
  );
  const rejected = submissions.filterMap(({ id, next }) =>
    isValid(next) ? undefined : { id, state: next },
  );

  const lists: Record<string, unknown> = {};

  for (const list of listNames) {
    lists[list] = {
      initial: listConfigs[list]!.initial,
      append: events.rowAppended.prepend(
        (params: (Target & { values?: Partial<Dict> }) | void) => ({
          id: idOf(params),
          payload:
            params?.values === undefined
              ? { list }
              : { list, values: params.values },
        }),
      ),
      remove: events.rowRemoved.prepend(
        ({ id, row }: Target & { row: string }) => ({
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
    blur,
    setErrors,
    validate,
    reset,
    submit,
    submitted,
    rejected,
    lists,
    getValues,
    isValid,
    isDirty,
  } as unknown as Form<V, L>;
}
