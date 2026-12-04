import { useInstance } from '@effector-tools/models/react';
import { useUnit } from 'effector-react';
import { useCallback, useMemo } from 'react';

import {
  DEFAULT_FORM_ID,
  type Form,
  type FormState,
  type FormValues,
  type ListsShape,
} from './form';
import type { FieldsOf, ResetValues } from './group';
import type { Values } from './validation';

const shallowEqual = <T extends object>(next: T, prev: T): boolean => {
  const keys = Object.keys(next) as (keyof T)[];

  return (
    keys.length === Object.keys(prev).length &&
    keys.every(key => Object.is(next[key], prev[key]))
  );
};

// Экземпляр формы появляется при первой записи — до неё читается начальное состояние.
function useFormState<V extends Values, L extends ListsShape<L>, Selected>(
  form: Form<V, L, any>,
  id: string,
  select: (state: FormState<V, L>) => Selected,
  isEqual: (next: Selected, prev: Selected) => boolean,
): Selected {
  const selector = useCallback(
    (state: FormState<V, L> | undefined) => select(state ?? form.initialState),
    [form, select],
  );

  return useInstance(form.model, id, selector, isEqual);
}

export interface FormView<V extends Values, L extends ListsShape<L>> {
  /** Id экземпляра формы. */
  readonly id: string;
  readonly isValid: boolean;
  readonly isDirty: boolean;
  readonly submitCount: number;
  /** Ошибка всей формы — ошибка схемы, которая не относится ни к полю, ни к списку. */
  readonly error: string | undefined;
  /** Идёт хотя бы одна асинхронная проверка. */
  readonly isValidating: boolean;
  /** Форму отправили, и она ждёт асинхронных проверок. */
  readonly isSubmitting: boolean;
  readonly submit: () => void;
  readonly validate: () => void;
  /** Без аргументов — к начальному состоянию; с ними — загрузить новые начальные значения. */
  readonly reset: (params?: {
    values?: ResetValues<V>;
    lists?: { [K in keyof L]?: ResetValues<L[K]>[] };
  }) => void;
  /** Для `<form onSubmit>`: отменяет отправку браузером и отправляет форму. */
  readonly onSubmit: (event?: { preventDefault: () => void }) => void;
}

/**
 * Состояние формы в целом и её действия. Перерисовывает, только когда меняются
 * `isValid`, `isDirty`, `submitCount` или ошибка формы, — не на каждое нажатие клавиши.
 */
export function useForm<V extends Values, L extends ListsShape<L>>(
  form: Form<V, L, any>,
  id: string = DEFAULT_FORM_ID,
): FormView<V, L> {
  const select = useCallback(
    (state: FormState<V, L>) => ({
      isValid: form.isValid(state),
      isDirty: form.isDirty(state),
      submitCount: state.submitCount,
      error: state.formError,
      isValidating: form.isValidating(state),
      isSubmitting: state.awaiting,
    }),
    [form],
  );
  const flags = useFormState(form, id, select, shallowEqual);
  const bound = useUnit({
    submit: form.submit,
    validate: form.validate,
    reset: form.reset,
  });

  return useMemo(
    () => ({
      id,
      ...flags,
      submit: () => bound.submit({ id }),
      validate: () => bound.validate({ id }),
      reset: params => bound.reset({ id, ...params }),
      onSubmit: event => {
        event?.preventDefault();
        bound.submit({ id });
      },
    }),
    [id, flags, bound],
  );
}

export interface FieldView<Value> {
  readonly value: Value;
  readonly error: string | undefined;
  readonly touched: boolean;
  /** Значение отличается от начального. */
  readonly dirty: boolean;
  /** Идёт асинхронная проверка этого поля. */
  readonly validating: boolean;
  readonly change: (value: Value) => void;
  readonly blur: () => void;
}

// Собственное свойство: имя поля может совпасть с ключом `Object.prototype`.
const own = (record: object, key: string): unknown =>
  Object.hasOwn(record, key)
    ? (record as Record<string, unknown>)[key]
    : undefined;

const snapshotOf = (
  fields: {
    values: object;
    initial: object;
    errors: object;
    touched: object;
    async: object;
  },
  field: string,
): FieldSnapshot => ({
  validating:
    (own(fields.async, field) as { pending: boolean } | undefined)?.pending ===
    true,
  value: own(fields.values, field),
  error: own(fields.errors, field) as string | undefined,
  touched: own(fields.touched, field) === true,
  dirty: !Object.is(own(fields.values, field), own(fields.initial, field)),
});

interface FieldSnapshot {
  validating: boolean;
  value: unknown;
  error: string | undefined;
  touched: boolean;
  dirty: boolean;
}

/** Одно поле формы. Перерисовывает, только когда меняется это поле. */
export function useField<
  V extends Values,
  L extends ListsShape<L>,
  K extends keyof FieldsOf<V> & string,
>(
  form: Form<V, L, any>,
  field: K,
  id: string = DEFAULT_FORM_ID,
): FieldView<FieldsOf<V>[K]> {
  const select = useCallback(
    (state: FormState<V, L>): FieldSnapshot => snapshotOf(state, field),
    [field],
  );
  const snapshot = useFormState(form, id, select, shallowEqual);
  const bound = useUnit({
    change: form.change,
    blur: form.blur,
  }) as unknown as {
    change: (params: { id: string; field: string; value: unknown }) => void;
    blur: (params: { id: string; field: string }) => void;
  };

  return useMemo(
    () =>
      ({
        ...snapshot,
        change: (value: unknown) => bound.change({ id, field, value }),
        blur: () => bound.blur({ id, field }),
      }) as FieldView<FieldsOf<V>[K]>,
    [id, field, snapshot, bound],
  );
}

export interface ListView<Row extends Values> {
  /** Id строк в порядке отображения. */
  readonly rowIds: string[];
  /** Ошибка самого списка от схемы формы — например, «нужна хотя бы одна строка». */
  readonly error: string | undefined;
  readonly append: (values?: ResetValues<Row>) => void;
  readonly remove: (row: string) => void;
  readonly move: (row: string, to: number) => void;
}

/** Список строк формы. Перерисовывает, только когда меняется набор или порядок строк. */
export function useList<
  V extends Values,
  L extends ListsShape<L>,
  K extends keyof L & string,
>(
  form: Form<V, L, any>,
  list: K,
  id: string = DEFAULT_FORM_ID,
): ListView<L[K]> {
  const select = useCallback(
    (state: FormState<V, L>) => ({
      rowIds: state.lists[list].ids,
      error: state.lists[list].error,
    }),
    [list],
  );
  const { rowIds, error } = useFormState(form, id, select, shallowEqual);
  const { append, remove, move } = form.lists[list];
  const bound = useUnit({ append, remove, move });

  return useMemo(
    () => ({
      rowIds,
      error,
      append: values =>
        bound.append(values === undefined ? { id } : { id, values }),
      remove: row => bound.remove({ id, row }),
      move: (row, to) => bound.move({ id, row, to }),
    }),
    [id, rowIds, error, bound],
  );
}

/** Одно поле одной строки списка. Перерисовывает, только когда меняется это поле. */
export function useListField<
  V extends Values,
  L extends ListsShape<L>,
  K extends keyof L & string,
  F extends keyof FieldsOf<L[K]> & string,
>(
  form: Form<V, L, any>,
  list: K,
  row: string,
  field: F,
  id: string = DEFAULT_FORM_ID,
): FieldView<FieldsOf<L[K]>[F]> {
  const select = useCallback(
    (state: FormState<V, L>): FieldSnapshot => {
      const fields = state.lists[list].rows[row];

      // Строку уже удалили: компонент дочитывает начальное значение до размонтирования.
      if (fields === undefined) {
        return {
          value: form.lists[list].initial[field],
          error: undefined,
          touched: false,
          dirty: false,
          validating: false,
        };
      }

      return snapshotOf(fields, field);
    },
    [form, list, row, field],
  );
  const snapshot = useFormState(form, id, select, shallowEqual);
  const { change, blur } = form.lists[list];
  const bound = useUnit({ change, blur }) as unknown as {
    change: (params: {
      id: string;
      row: string;
      field: string;
      value: unknown;
    }) => void;
    blur: (params: { id: string; row: string; field: string }) => void;
  };

  return useMemo(
    () =>
      ({
        ...snapshot,
        change: (value: unknown) => bound.change({ id, row, field, value }),
        blur: () => bound.blur({ id, row, field }),
      }) as FieldView<FieldsOf<L[K]>[F]>,
    [id, row, field, snapshot, bound],
  );
}

// Значения формы собираются из состояния заново, поэтому сравниваются по содержимому:
// поля — по ссылке, списки — построчно. Значения строк сохраняют ссылки, пока не изменились.
const sameValues = (next: object, prev: object): boolean => {
  const keys = Object.keys(next);

  return (
    keys.length === Object.keys(prev).length &&
    keys.every(key => {
      const a = (next as Record<string, unknown>)[key];
      const b = (prev as Record<string, unknown>)[key];

      return (
        Object.is(a, b) ||
        (Array.isArray(a) &&
          Array.isArray(b) &&
          a.length === b.length &&
          a.every((item, index) => Object.is(item, b[index])))
      );
    })
  );
};

export interface RowView<Row extends Values> {
  /** Строка существует: после удаления хук дочитывает пустую строку. */
  readonly exists: boolean;
  /** Значения полей строки по путям: `values['document.type']`. */
  readonly values: FieldsOf<Row>;
  readonly errors: { readonly [Field in keyof FieldsOf<Row>]?: string };
  readonly touched: { readonly [Field in keyof FieldsOf<Row>]?: true };
  readonly change: <Field extends keyof FieldsOf<Row> & string>(
    field: Field,
    value: FieldsOf<Row>[Field],
  ) => void;
  readonly blur: (field: keyof FieldsOf<Row> & string) => void;
}

/**
 * Вся строка списка одним хуком — для карточки, которая показывает строку целиком.
 * Перерисовывает, когда меняется эта строка; остальные строки её не трогают.
 */
export function useListRow<
  V extends Values,
  L extends ListsShape<L>,
  K extends keyof L & string,
>(
  form: Form<V, L, any>,
  list: K,
  row: string,
  id: string = DEFAULT_FORM_ID,
): RowView<L[K]> {
  const select = useCallback(
    (state: FormState<V, L>) => state.lists[list].rows[row],
    [list, row],
  );
  const fields = useFormState(form, id, select, Object.is);
  const { change, blur } = form.lists[list];
  const bound = useUnit({ change, blur }) as unknown as {
    change: (params: {
      id: string;
      row: string;
      field: string;
      value: unknown;
    }) => void;
    blur: (params: { id: string; row: string; field: string }) => void;
  };

  return useMemo(
    () =>
      ({
        exists: fields !== undefined,
        values: fields?.values ?? form.lists[list].initial,
        errors: fields?.errors ?? {},
        touched: fields?.touched ?? {},
        change: (field: string, value: unknown) =>
          bound.change({ id, row, field, value }),
        blur: (field: string) => bound.blur({ id, row, field }),
      }) as RowView<L[K]>,
    [form, list, id, row, fields, bound],
  );
}

/** Значения формы целиком — для превью или отладки. Перерисовывает, только когда меняются значения. */
export function useFormValues<V extends Values, L extends ListsShape<L>>(
  form: Form<V, L, any>,
  id: string = DEFAULT_FORM_ID,
): FormValues<V, L> {
  return useFormState(form, id, form.getValues, sameValues);
}
