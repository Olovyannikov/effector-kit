import type { ListsShape } from '../model/types';
import type { FieldsOf, ResetValues } from '../model/group';
import type { Values } from '../model/validation';

// Общее для привязок к UI-библиотекам: типы представлений и чистые сравнения.

export const shallowEqual = <T extends object>(next: T, prev: T): boolean => {
  const keys = Object.keys(next) as (keyof T)[];

  return (
    keys.length === Object.keys(prev).length &&
    keys.every(key => Object.is(next[key], prev[key]))
  );
};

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

export const snapshotOf = (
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

export interface FieldSnapshot {
  validating: boolean;
  value: unknown;
  error: string | undefined;
  touched: boolean;
  dirty: boolean;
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

// Значения формы собираются из состояния заново, поэтому сравниваются по содержимому:
// поля — по ссылке, списки — построчно. Значения строк сохраняют ссылки, пока не изменились.
export const sameValues = (next: object, prev: object): boolean => {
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
