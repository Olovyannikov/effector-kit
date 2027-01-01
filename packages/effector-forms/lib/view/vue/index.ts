import { useUnit } from 'effector-vue/composition';
import {
  computed,
  type ComputedRef,
  type MaybeRefOrGetter,
  toValue,
} from 'vue';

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
  id: MaybeRefOrGetter<string>,
  select: (state: FormState<V, L>) => Selected,
  isEqual: (next: Selected, prev: Selected) => boolean,
): ComputedRef<Selected> {
  const instances = useUnit(form.$state);
  return computed<Selected>(previous => {
    const next = select(own(instances.value, toValue(id)) ?? form.initialState);
    return previous !== undefined && isEqual(next, previous) ? previous : next;
  });
}

// Представление: значения читаются свойствами и отслеживаются при чтении, как у `props`.
const viewOf = <Snapshot extends object, Actions extends object>(
  keys: readonly (keyof Snapshot & string)[],
  snapshot: ComputedRef<Snapshot>,
  actions: Actions,
): Snapshot & Actions => {
  const view = { ...actions };

  for (const key of keys) {
    Object.defineProperty(view, key, {
      get: () => snapshot.value[key],
      enumerable: true,
    });
  }

  return view as Snapshot & Actions;
};

const fieldKeys = ['value', 'error', 'touched', 'dirty', 'validating'] as const;

/**
 * Состояние формы в целом и её действия. Свойства меняются, только когда меняются
 * `isValid`, `isDirty`, `submitCount` или ошибка формы, — не на каждое нажатие клавиши.
 */
export function useForm<V extends Values, L extends ListsShape<L>>(
  form: Form<V, L, any>,
  id: MaybeRefOrGetter<string> = DEFAULT_FORM_ID,
): FormView<V, L> {
  const flags = useFormState(
    form,
    id,
    state => ({
      isValid: form.isValid(state),
      isDirty: form.isDirty(state),
      submitCount: state.submitCount,
      error: state.formError,
      isValidating: form.isValidating(state),
      isSubmitting: state.awaiting,
    }),
    shallowEqual,
  );
  const bound = useUnit({
    submit: form.submit,
    validate: form.validate,
    reset: form.reset,
  });
  const actions: Pick<
    FormView<V, L>,
    'submit' | 'validate' | 'reset' | 'onSubmit'
  > = {
    submit: () => {
      bound.submit({ id: toValue(id) });
    },
    validate: () => {
      bound.validate({ id: toValue(id) });
    },
    reset: params => {
      bound.reset({ id: toValue(id), ...params });
    },
    onSubmit: event => {
      event?.preventDefault();
      bound.submit({ id: toValue(id) });
    },
  };
  const view = viewOf(
    [
      'isValid',
      'isDirty',
      'submitCount',
      'error',
      'isValidating',
      'isSubmitting',
    ],
    flags,
    actions,
  );

  Object.defineProperty(view, 'id', {
    get: () => toValue(id),
    enumerable: true,
  });

  return view as FormView<V, L>;
}

/** Одно поле формы. Свойства меняются, только когда меняется это поле. */
export function useField<
  V extends Values,
  L extends ListsShape<L>,
  K extends keyof FieldsOf<V> & string,
>(
  form: Form<V, L, any>,
  field: K,
  id: MaybeRefOrGetter<string> = DEFAULT_FORM_ID,
): FieldView<FieldsOf<V>[K]> {
  const snapshot = useFormState(
    form,
    id,
    (state): FieldSnapshot => snapshotOf(state, field),
    shallowEqual,
  );
  const bound = useUnit({
    change: form.change,
    blur: form.blur,
  }) as unknown as {
    change: (params: { id: string; field: string; value: unknown }) => void;
    blur: (params: { id: string; field: string }) => void;
  };

  return viewOf(fieldKeys, snapshot, {
    change: (value: unknown) => bound.change({ id: toValue(id), field, value }),
    blur: () => bound.blur({ id: toValue(id), field }),
  }) as FieldView<FieldsOf<V>[K]>;
}

/** Список строк формы. Свойства меняются, только когда меняется набор или порядок строк. */
export function useList<
  V extends Values,
  L extends ListsShape<L>,
  K extends keyof L & string,
>(
  form: Form<V, L, any>,
  list: K,
  id: MaybeRefOrGetter<string> = DEFAULT_FORM_ID,
): ListView<L[K]> {
  const snapshot = useFormState(
    form,
    id,
    state => ({
      rowIds: state.lists[list].ids,
      error: state.lists[list].error,
    }),
    shallowEqual,
  );
  const { append, remove, move } = form.lists[list];
  const bound = useUnit({ append, remove, move });
  const actions: Pick<ListView<L[K]>, 'append' | 'remove' | 'move'> = {
    append: values => {
      bound.append(
        values === undefined
          ? { id: toValue(id) }
          : { id: toValue(id), values },
      );
    },
    remove: row => {
      bound.remove({ id: toValue(id), row });
    },
    move: (row, to) => {
      bound.move({ id: toValue(id), row, to });
    },
  };

  return viewOf(['rowIds', 'error'], snapshot, actions) as ListView<L[K]>;
}

/** Одно поле одной строки списка. Свойства меняются, только когда меняется это поле. */
export function useListField<
  V extends Values,
  L extends ListsShape<L>,
  K extends keyof L & string,
  F extends keyof FieldsOf<L[K]> & string,
>(
  form: Form<V, L, any>,
  list: K,
  row: MaybeRefOrGetter<string>,
  field: F,
  id: MaybeRefOrGetter<string> = DEFAULT_FORM_ID,
): FieldView<FieldsOf<L[K]>[F]> {
  const snapshot = useFormState(
    form,
    id,
    (state): FieldSnapshot => {
      const fields = state.lists[list].rows[toValue(row)];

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
    shallowEqual,
  );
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

  return viewOf(fieldKeys, snapshot, {
    change: (value: unknown) =>
      bound.change({ id: toValue(id), row: toValue(row), field, value }),
    blur: () => bound.blur({ id: toValue(id), row: toValue(row), field }),
  }) as FieldView<FieldsOf<L[K]>[F]>;
}

/**
 * Вся строка списка — для карточки, которая показывает строку целиком.
 * Свойства меняются, когда меняется эта строка; остальные строки её не трогают.
 */
export function useListRow<
  V extends Values,
  L extends ListsShape<L>,
  K extends keyof L & string,
>(
  form: Form<V, L, any>,
  list: K,
  row: MaybeRefOrGetter<string>,
  id: MaybeRefOrGetter<string> = DEFAULT_FORM_ID,
): RowView<L[K]> {
  const fields = useFormState(
    form,
    id,
    state => state.lists[list].rows[toValue(row)],
    Object.is,
  );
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

  return {
    get exists() {
      return fields.value !== undefined;
    },
    get values() {
      return fields.value?.values ?? form.lists[list].initial;
    },
    get errors() {
      return fields.value?.errors ?? {};
    },
    get touched() {
      return fields.value?.touched ?? {};
    },
    change: (field: string, value: unknown) =>
      bound.change({ id: toValue(id), row: toValue(row), field, value }),
    blur: (field: string) =>
      bound.blur({ id: toValue(id), row: toValue(row), field }),
  } as RowView<L[K]>;
}

/** Значения формы целиком — для превью или отладки. Меняется, только когда меняются значения. */
export function useFormValues<V extends Values, L extends ListsShape<L>>(
  form: Form<V, L, any>,
  id: MaybeRefOrGetter<string> = DEFAULT_FORM_ID,
): ComputedRef<FormValues<V, L>> {
  return useFormState(form, id, form.getValues, sameValues);
}
