import { useStoreMap, useUnit } from 'effector-react';
import { useCallback, useMemo } from 'react';

import { own } from '../../model/state';
import {
  DEFAULT_FORM_ID,
  type Form,
  type FormState,
  type FormValues,
  type ListsShape,
} from '../../model/types';
import type { FieldsOf } from '../../model/group';
import type { Values } from '../../model/validation';
import {
  type FieldSnapshot,
  type FieldView,
  type FormView,
  type ListView,
  type RowView,
  sameValues,
  shallowEqual,
  snapshotOf,
} from '../view';

export type { FieldView, FormView, ListView, RowView } from '../view';

// Экземпляр формы появляется при первой записи — до неё читается начальное состояние.
function useFormState<V extends Values, L extends ListsShape<L>, Selected>(
  form: Form<V, L, any>,
  id: string,
  select: (state: FormState<V, L>) => Selected,
  isEqual: (next: Selected, prev: Selected) => boolean,
): Selected {
  // useStoreMap skips undefined. A removed row must still notify the view.
  const snapshot = useStoreMap({
    store: form.$state,
    keys: [id, select, form.initialState] as const,
    fn: (instances, [key, project, initial]) => ({
      value: project(own(instances, key) ?? initial),
    }),
    updateFilter: (next, prev) => !isEqual(next.value, prev.value),
  });
  return snapshot.value;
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
