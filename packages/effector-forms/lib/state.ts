// Внутреннее устройство состояния формы и операции над набором полей.
// Ничего из этого файла наружу пакета не экспортируется.

import { isAbsent, type VariantGroup } from './group';
import type { AsyncCheck } from './types';

// Внутри все формы устроены одинаково, типы полей нужны только снаружи.
export type Dict = Record<string, unknown>;
export type Marks = Record<string, true>;

export interface AnyFields {
  values: Dict;
  initial: Dict;
  errors: Record<string, string>;
  manual: Marks;
  touched: Marks;
  checked: Marks;
  async: Record<string, AsyncCheck<unknown>>;
}

export interface AnyList {
  ids: string[];
  rows: Record<string, AnyFields>;
  nextId: number;
  initialIds: string[];
  initialRows: Record<string, Dict>;
  error: string | undefined;
}

export interface AnyForm extends AnyFields {
  lists: Record<string, AnyList>;
  submitCount: number;
  formError: string | undefined;
  awaiting: boolean;
}

// Запрос асинхронной проверки одного поля.
export interface Check {
  list?: string;
  row?: string;
  field: string;
  value: unknown;
  run?: number | undefined;
}

export interface CheckRequest extends Check {
  id: string;
  values: unknown;
  form: unknown;
}

export type AnyRules = Record<string, unknown> | undefined;
export type AnyAsyncRules = Record<
  string,
  (value: unknown, values: unknown, form: unknown) => Promise<unknown>
>;
export type ErrorPatch = Record<string, string | null | undefined>;
export type RowsInput = Partial<Dict>[] | undefined;

// Всё, что нашла проверка формы целиком.
export interface Report {
  fields: Record<string, string | undefined>;
  rows: Record<string, Record<string, Record<string, string | undefined>>>;
  lists: Record<string, string | undefined>;
  form: string | undefined;
}

// Что считать проверенным принудительно: поля, которые меняют в режиме `change`.
export interface Forced {
  list?: string;
  row?: string;
  fields: readonly string[];
}

export const hasKeys = (value: object): boolean =>
  Object.keys(value).length > 0;

// Собственное свойство: имя поля или списка может совпасть с ключом `Object.prototype`.
export const own = <Value>(
  record: Record<string, Value>,
  key: string,
): Value | undefined => (Object.hasOwn(record, key) ? record[key] : undefined);

export const sameIds = (next: string[], prev: string[]): boolean =>
  next.length === prev.length && next.every((id, index) => id === prev[index]);

// Ставит или снимает запись по ключу; объект сохраняет ссылку, если ничего не поменялось.
export function withEntry<Value>(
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
export function mergeDefined(
  base: Dict,
  patch: Partial<Dict> | undefined,
): Dict {
  const next = { ...base };

  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value !== undefined) {
      next[key] = value;
    }
  }

  return next;
}

// Ошибка завершённой асинхронной проверки, если она относится к текущему значению поля.
export const asyncError = (
  fields: AnyFields,
  field: string,
): string | undefined => {
  const check = own(fields.async, field);

  return check !== undefined &&
    !check.pending &&
    Object.is(check.value, own(fields.values, field))
    ? check.error
    : undefined;
};

export const emptyFields = (values: Dict): AnyFields => ({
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
export const namesOf = (
  initial: Dict,
  rules: AnyRules,
  extra: readonly string[] = [],
): string[] => [
  ...new Set([...Object.keys(initial), ...Object.keys(rules ?? {}), ...extra]),
];

export const isFieldsDirty = (fields: AnyFields, names: string[]): boolean =>
  names.some(
    field => !Object.is(own(fields.values, field), own(fields.initial, field)),
  );

export const touchAll = (fields: AnyFields, names: string[]): AnyFields => ({
  ...fields,
  touched: Object.fromEntries(names.map(field => [field, true as const])),
});

// Изменение значения: ручная ошибка поля снимается вместе со старым значением.
export const setValue = (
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
export const setValues = (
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

export const setTouched = (fields: AnyFields, field: string): AnyFields =>
  fields.touched[field] === true
    ? fields
    : { ...fields, touched: { ...fields.touched, [field]: true } };

/** Ключи патча, которые что-то меняют: `undefined` поле не трогает. */
export const definedKeys = (values: Record<string, unknown>): string[] =>
  Object.keys(values).filter(key => values[key] !== undefined);

export const patchErrors = (
  fields: AnyFields,
  names: string[],
  patch: ErrorPatch,
  variantList: VariantGroup[],
): AnyFields => {
  let { errors, manual } = fields;

  for (const [field, error] of Object.entries(patch)) {
    // Ошибку неизвестного поля ничто не снимет — форма осталась бы невалидной навсегда.
    if (!names.includes(field) || isAbsent(fields.values, field, variantList)) {
      continue;
    }

    // `null` снимает только ошибку, поставленную вручную: ошибку правил снимает
    // исправленное значение, а не `setErrors`.
    if (!error && own(manual, field) !== true) {
      continue;
    }

    errors = withEntry(errors, field, error || undefined);
    manual = withEntry(manual, field, error ? true : undefined);
  }

  return errors === fields.errors && manual === fields.manual
    ? fields
    : { ...fields, errors, manual };
};

export const withFields = (
  state: AnyForm,
  change: (fields: AnyFields) => AnyFields,
): AnyForm => {
  const next = change(state);

  return next === state ? state : { ...state, ...next };
};

export const withList = (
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

export const withRow = (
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
