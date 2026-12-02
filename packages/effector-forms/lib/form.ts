import { type Model, model } from '@olovyannikov/effector-models';
import type { Event, EventCallable } from 'effector';

import {
  type FieldErrors,
  fieldError,
  type Rules,
  schemaErrors,
  type StandardSchema,
  type Values,
} from './validation';

/** Поля, которых коснулся пользователь. */
export type Touched<V> = { [K in keyof V]?: true };

/** Состояние набора полей: самой формы или одной строки списка. */
export interface FieldsState<V> {
  values: V;
  /** Значения, с которыми сравнивается `dirty`. */
  initial: V;
  errors: FieldErrors<V>;
  touched: Touched<V>;
}

/** Список строк формы: у каждой строки свои поля. */
export interface ListState<Row> {
  /** Id строк в порядке отображения. */
  ids: string[];
  rows: Record<string, FieldsState<Row>>;
  /** Счётчик для id новых строк. */
  nextId: number;
  /** Строки добавляли, удаляли или переставляли. */
  changed: boolean;
}

/** Списки формы: имя списка → значения одной строки. */
export type ListsShape = Record<string, Values>;

export interface FormState<V, L extends ListsShape> extends FieldsState<V> {
  lists: { [K in keyof L]: ListState<L[K]> };
  /** Сколько раз форму пытались отправить. */
  submitCount: number;
}

/** Значения формы целиком: поля и списки строк. */
export type FormValues<V, L extends ListsShape> = V & {
  [K in keyof L]: L[K][];
};

/**
 * Когда поле проверяется впервые:
 * - `submit` — при отправке, после неё — при каждом изменении;
 * - `blur` — когда поле теряет фокус, после этого — при каждом изменении;
 * - `change` — при каждом изменении.
 *
 * Поле с ошибкой перепроверяется при изменении в любом режиме.
 */
export type ValidateOn = 'submit' | 'blur' | 'change';

export interface ListConfig<Row extends Values> {
  /** Значения новой строки. */
  initial: Row;
  validate?: Rules<Row>;
}

export interface FormConfig<V extends Values, L extends ListsShape> {
  /** Уникальное имя: из него строится sid состояния формы. */
  name: string;
  initial: V;
  /** Правила полей; вторым аргументом функция получает все значения формы. */
  validate?: Rules<V, FormValues<V, L>>;
  lists?: { [K in keyof L]: ListConfig<L[K]> };
  /** Схема всей формы: её ошибки раскладываются по полям по пути. */
  schema?: StandardSchema;
  validateOn?: ValidateOn;
}

/** Значения формы по её описанию: `ValuesOf<typeof order>`. */
export type ValuesOf<F> =
  F extends Form<infer V, infer L> ? FormValues<V, L> : never;

/** Экземпляр формы по умолчанию — для форм, которые существуют в одном экземпляре. */
export const DEFAULT_FORM_ID = 'default';

interface Target {
  /** Id экземпляра формы; по умолчанию `DEFAULT_FORM_ID`. */
  id?: string;
}

type FieldChange<V> = {
  [K in keyof V & string]: { field: K; value: V[K] };
}[keyof V & string];

type ErrorsPatch<V> = { [K in keyof V]?: string | null };

type ListsValues<L extends ListsShape> = { [K in keyof L]?: Partial<L[K]>[] };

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

export interface Form<V extends Values, L extends ListsShape> {
  readonly name: string;
  /**
   * Модель, в которой живут экземпляры формы: `model.delete(id)` убирает экземпляр,
   * `useModel`, `serialize` и `fork` работают как с любой моделью.
   */
  readonly model: Model<FormState<V, L>, Record<never, unknown>>;
  /** Состояние экземпляра, в который ещё ничего не записали. */
  readonly initialState: FormState<V, L>;

  readonly change: EventCallable<Target & FieldChange<V>>;
  readonly blur: EventCallable<Target & { field: keyof V & string }>;
  /** Ставит или снимает (`null`) ошибки — например, пришедшие с сервера. */
  readonly setErrors: EventCallable<Target & { errors: ErrorsPatch<V> }>;
  /** Проверяет все поля, не меняя `touched` и счётчик отправок. */
  readonly validate: EventCallable<Target | void>;
  /**
   * Возвращает форму к начальному состоянию. `values` и `lists` задают новые начальные
   * значения — так в форму загружают сохранённые данные.
   */
  readonly reset: EventCallable<
    (Target & { values?: Partial<V>; lists?: ListsValues<L> }) | void
  >;
  /** Проверяет форму; дальше срабатывает `submitted` или `rejected`. */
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
type AnyFields = FieldsState<Values>;
type AnyList = ListState<Values>;
type AnyForm = FormState<Values, ListsShape>;
type AnyRules = Rules<Values, unknown>;

const hasKeys = (value: object): boolean => Object.keys(value).length > 0;

// Ставит или снимает ошибку поля; объект сохраняет ссылку, если ничего не поменялось.
function withError(
  errors: FieldErrors<Values>,
  field: string,
  error: string | undefined,
): FieldErrors<Values> {
  if (errors[field] === error) {
    return errors;
  }

  const next = { ...errors };

  if (error === undefined) {
    delete next[field];
  } else {
    next[field] = error;
  }

  return next;
}

function patchErrors(
  errors: FieldErrors<Values>,
  patch: Record<string, string | null | undefined>,
): FieldErrors<Values> {
  let next = errors;

  for (const [field, error] of Object.entries(patch)) {
    next = withError(next, field, error ?? undefined);
  }

  return next;
}

const emptyFields = (values: Values): AnyFields => ({
  values,
  initial: values,
  errors: {},
  touched: {},
});

const isFieldsDirty = (fields: AnyFields): boolean =>
  Object.keys(fields.values).some(
    field => fields.values[field] !== fields.initial[field],
  );

export function form<
  V extends Values,
  L extends ListsShape = Record<never, Values>,
>(config: FormConfig<V, L>): Form<V, L> {
  const mode: ValidateOn = config.validateOn ?? 'submit';
  const rules = config.validate as AnyRules | undefined;
  const listConfigs = (config.lists ?? {}) as Record<
    string,
    ListConfig<Values>
  >;
  const listNames = Object.keys(listConfigs);

  const listOf = (rows: Partial<Values>[], list: string): AnyList => {
    const state: AnyList = { ids: [], rows: {}, nextId: 1, changed: false };

    for (const values of rows) {
      const id = `r${state.nextId}`;

      state.nextId += 1;
      state.ids.push(id);
      state.rows[id] = emptyFields({
        ...listConfigs[list]!.initial,
        ...values,
      });
    }

    return state;
  };

  const stateOf = (
    values: Partial<Values> = {},
    lists: Record<string, Partial<Values>[] | undefined> = {},
  ): AnyForm => ({
    ...emptyFields({ ...config.initial, ...values }),
    lists: Object.fromEntries(
      listNames.map(list => [list, listOf(lists[list] ?? [], list)]),
    ),
    submitCount: 0,
  });

  const initialState = stateOf();

  const getValues = (state: AnyForm): Values => {
    const values: Values = { ...state.values };

    for (const list of listNames) {
      const { ids, rows } = state.lists[list]!;

      values[list] = ids.map(id => rows[id]!.values);
    }

    return values;
  };

  // Ошибка одного поля: сначала его правила, затем схема всей формы.
  const errorOf = (
    state: AnyForm,
    path: string,
    fieldRules: AnyRules | undefined,
    field: string,
    value: unknown,
    scope: unknown,
  ): string | undefined =>
    fieldError(fieldRules, field, value, scope) ??
    schemaErrors(config.schema, getValues(state)).get(path);

  const validateAll = (state: AnyForm): AnyForm => {
    const all = getValues(state);
    const bySchema = schemaErrors(config.schema, all);
    const fieldsErrors = (
      fields: AnyFields,
      fieldRules: AnyRules | undefined,
      prefix: string,
      scope: unknown,
    ): FieldErrors<Values> => {
      let errors = fields.errors;

      for (const field of Object.keys(fields.values)) {
        errors = withError(
          errors,
          field,
          fieldError(fieldRules, field, fields.values[field], scope) ??
            bySchema.get(`${prefix}${field}`),
        );
      }

      return errors;
    };

    const lists: Record<string, AnyList> = {};

    for (const list of listNames) {
      const current = state.lists[list]!;
      const rows: Record<string, AnyFields> = {};

      current.ids.forEach((id, index) => {
        const row = current.rows[id]!;

        rows[id] = {
          ...row,
          errors: fieldsErrors(
            row,
            listConfigs[list]!.validate as AnyRules | undefined,
            `${list}.${index}.`,
            row.values,
          ),
        };
      });
      lists[list] = { ...current, rows };
    }

    return { ...state, errors: fieldsErrors(state, rules, '', all), lists };
  };

  const isValid = (state: AnyForm): boolean =>
    !hasKeys(state.errors) &&
    listNames.every(list =>
      Object.values(state.lists[list]!.rows).every(row => !hasKeys(row.errors)),
    );

  const isDirty = (state: AnyForm): boolean =>
    isFieldsDirty(state) ||
    listNames.some(list => {
      const current = state.lists[list]!;

      return current.changed || Object.values(current.rows).some(isFieldsDirty);
    });

  // Нужно ли проверять поле при изменении.
  const validatesOnChange = (
    state: AnyForm,
    fields: AnyFields,
    field: string,
  ): boolean =>
    mode === 'change' ||
    state.submitCount > 0 ||
    fields.errors[field] !== undefined ||
    (mode === 'blur' && fields.touched[field] === true);

  const validatesOnBlur = (state: AnyForm): boolean =>
    mode !== 'submit' || state.submitCount > 0;

  const touchAll = (fields: AnyFields): AnyFields => ({
    ...fields,
    touched: Object.fromEntries(
      Object.keys(fields.values).map(field => [field, true as const]),
    ),
  });

  // Изменение строки списка: функция получает строку и её номер.
  const withRow = (
    state: AnyForm,
    list: string,
    row: string,
    change: (fields: AnyFields, index: number, next: AnyForm) => AnyFields,
  ): AnyForm => {
    const current = state.lists[list];
    const fields = current?.rows[row];

    if (current === undefined || fields === undefined) {
      return state;
    }

    const updated = change(fields, current.ids.indexOf(row), state);

    return updated === fields
      ? state
      : {
          ...state,
          lists: {
            ...state.lists,
            [list]: { ...current, rows: { ...current.rows, [row]: updated } },
          },
        };
  };

  const withList = (
    state: AnyForm,
    list: string,
    change: (current: AnyList) => AnyList,
  ): AnyForm => {
    const current = state.lists[list];

    if (current === undefined) {
      return state;
    }

    const updated = change(current);

    return updated === current
      ? state
      : { ...state, lists: { ...state.lists, [list]: updated } };
  };

  const forms = model({
    name: `form:${config.name}`,
    defaults: initialState,
    // Экземпляр формы появляется при первой записи: создавать его заранее не нужно.
    autoCreate: true,
    events: {
      changed: (state, { field, value }: { field: string; value: unknown }) => {
        if (state.values[field] === value) {
          return state;
        }

        const next = { ...state, values: { ...state.values, [field]: value } };

        return validatesOnChange(state, state, field)
          ? {
              ...next,
              errors: withError(
                state.errors,
                field,
                errorOf(next, field, rules, field, value, getValues(next)),
              ),
            }
          : next;
      },

      blurred: (state, { field }: { field: string }) => {
        const touched =
          state.touched[field] === true
            ? state.touched
            : { ...state.touched, [field]: true as const };
        const errors = validatesOnBlur(state)
          ? withError(
              state.errors,
              field,
              errorOf(
                state,
                field,
                rules,
                field,
                state.values[field],
                getValues(state),
              ),
            )
          : state.errors;

        return touched === state.touched && errors === state.errors
          ? state
          : { ...state, touched, errors };
      },

      errorsSet: (
        state,
        { errors }: { errors: Record<string, string | null | undefined> },
      ) => {
        const next = patchErrors(state.errors, errors);

        return next === state.errors ? state : { ...state, errors: next };
      },

      validated: state => validateAll(state),

      reset: (
        _,
        params: {
          values?: Partial<Values>;
          lists?: Record<string, Partial<Values>[] | undefined>;
        },
      ) =>
        params.values === undefined && params.lists === undefined
          ? initialState
          : stateOf(params.values, params.lists),

      submitted: state => {
        const touched: AnyForm = {
          ...touchAll(state),
          lists: Object.fromEntries(
            listNames.map(list => {
              const current = state.lists[list]!;

              return [
                list,
                {
                  ...current,
                  rows: Object.fromEntries(
                    current.ids.map(id => [id, touchAll(current.rows[id]!)]),
                  ),
                },
              ];
            }),
          ),
          submitCount: state.submitCount + 1,
        };

        return validateAll(touched);
      },

      rowAppended: (
        state,
        { list, values }: { list: string; values?: Partial<Values> },
      ) =>
        withList(state, list, current => {
          const id = `r${current.nextId}`;

          return {
            ids: [...current.ids, id],
            rows: {
              ...current.rows,
              [id]: emptyFields({ ...listConfigs[list]!.initial, ...values }),
            },
            nextId: current.nextId + 1,
            changed: true,
          };
        }),

      rowRemoved: (state, { list, row }: { list: string; row: string }) =>
        withList(state, list, current => {
          if (current.rows[row] === undefined) {
            return current;
          }

          const rows = { ...current.rows };

          delete rows[row];

          return {
            ...current,
            ids: current.ids.filter(id => id !== row),
            rows,
            changed: true,
          };
        }),

      rowMoved: (
        state,
        { list, row, to }: { list: string; row: string; to: number },
      ) =>
        withList(state, list, current => {
          const from = current.ids.indexOf(row);
          const target = Math.max(0, Math.min(current.ids.length - 1, to));

          if (from === -1 || from === target) {
            return current;
          }

          const ids = current.ids.filter(id => id !== row);

          ids.splice(target, 0, row);

          return { ...current, ids, changed: true };
        }),

      rowChanged: (
        state,
        {
          list,
          row,
          field,
          value,
        }: { list: string; row: string; field: string; value: unknown },
      ) => {
        const next = withRow(state, list, row, fields =>
          fields.values[field] === value
            ? fields
            : { ...fields, values: { ...fields.values, [field]: value } },
        );

        if (next === state) {
          return state;
        }

        return withRow(next, list, row, (fields, index) =>
          validatesOnChange(state, state.lists[list]!.rows[row]!, field)
            ? {
                ...fields,
                errors: withError(
                  fields.errors,
                  field,
                  errorOf(
                    next,
                    `${list}.${index}.${field}`,
                    listConfigs[list]!.validate as AnyRules | undefined,
                    field,
                    value,
                    fields.values,
                  ),
                ),
              }
            : fields,
        );
      },

      rowBlurred: (
        state,
        { list, row, field }: { list: string; row: string; field: string },
      ) =>
        withRow(state, list, row, (fields, index) => {
          const touched =
            fields.touched[field] === true
              ? fields.touched
              : { ...fields.touched, [field]: true as const };
          const errors = validatesOnBlur(state)
            ? withError(
                fields.errors,
                field,
                errorOf(
                  state,
                  `${list}.${index}.${field}`,
                  listConfigs[list]!.validate as AnyRules | undefined,
                  field,
                  fields.values[field],
                  fields.values,
                ),
              )
            : fields.errors;

          return touched === fields.touched && errors === fields.errors
            ? fields
            : { ...fields, touched, errors };
        }),

      rowErrorsSet: (
        state,
        {
          list,
          row,
          errors,
        }: {
          list: string;
          row: string;
          errors: Record<string, string | null | undefined>;
        },
      ) =>
        withRow(state, list, row, fields => {
          const next = patchErrors(fields.errors, errors);

          return next === fields.errors ? fields : { ...fields, errors: next };
        }),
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
    ({
      id,
      ...payload
    }: Target & { errors: Record<string, string | null | undefined> }) => ({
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
            values?: Partial<Values>;
            lists?: Record<string, Partial<Values>[] | undefined>;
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

  const lists: Record<string, FormList<Values>> = {};

  for (const list of listNames) {
    lists[list] = {
      initial: listConfigs[list]!.initial,
      append: events.rowAppended.prepend(
        (params: (Target & { values?: Partial<Values> }) | void) => ({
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
        }: Target & {
          row: string;
          errors: Record<string, string | null | undefined>;
        }) => ({
          id: id ?? DEFAULT_FORM_ID,
          payload: { list, row, errors },
        }),
      ),
    } as unknown as FormList<Values>;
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
