import { collection } from '@effector-tools/models';
import { createEffect, sample } from 'effector';

import {
  flatten,
  isAbsent,
  nest,
  pathsOf,
  settleVariants,
  type Shape,
  shapeOf,
  type VariantGroup,
  variantFields,
  variantGroups,
} from './group';
import {
  fieldError,
  messageOf,
  schemaIssues,
  schemaOutput,
  type Values,
} from './validation';
import {
  type AnyAsyncRules,
  type AnyFields,
  type AnyForm,
  type AnyList,
  type AnyRules,
  asyncError,
  type Check,
  type CheckRequest,
  type Dict,
  emptyFields,
  type ErrorPatch,
  type Forced,
  hasKeys,
  isFieldsDirty,
  mergeDefined,
  namesOf,
  own,
  definedKeys,
  patchErrors,
  type Report,
  type RowsInput,
  sameIds,
  setTouched,
  setValue,
  setValues,
  touchAll,
  withEntry,
  withFields,
  withList,
  withRow,
} from './state';
import {
  DEFAULT_FORM_ID,
  type Form,
  type FormConfig,
  type FormValues,
  type ListsShape,
  type Target,
  type ValidateOn,
} from './types';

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
  // Поля всех вариантов — тоже поля формы, даже если начальный вариант другой.
  const fieldNames = namesOf(
    flatInitial,
    { ...rules, ...asyncRules },
    variantFields(formVariants),
  );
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
    rowNames[list] = namesOf(
      rowInitial[list],
      {
        ...listConfigs[list]!.validate,
        ...listConfigs[list]!.validateAsync,
      },
      variantFields(rowVariants[list]),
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

  const placeOf = (
    state: AnyForm,
    { list, row }: { list?: string; row?: string },
  ): AnyFields | undefined =>
    list === undefined || row === undefined
      ? state
      : state.lists[list]?.rows[row];

  // Счётчик запусков асинхронных проверок, общий для формы.
  let runs = 0;

  // Отправка ждёт, пока форма без ошибок, но проверены ещё не все поля.
  const settle = (state: AnyForm): AnyForm => {
    const awaiting =
      isValid(state) &&
      (isValidating(state) || missingChecks(state).length > 0);

    return awaiting === state.awaiting ? state : { ...state, awaiting };
  };

  const forms = collection({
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
          mode === 'change' ? { fields: definedKeys(values) } : undefined,
        ),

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
                  // Номер уникален для всей формы: после `delete` или `reset` ответ
                  // прежнего запуска не совпадёт с новым, даже при том же значении.
                  run: (runs += 1),
                },
              },
            })),
          state,
        ),

      asyncFinished: (state, check: Check & { error: string | undefined }) => {
        const next = withPlace(state, check, fields => {
          const record = own(fields.async, check.field);

          // Результат опоздал: поле уже изменили, форму сбросили или экземпляр
          // удалили и создали снова.
          return record === undefined ||
            !record.pending ||
            record.run !== check.run ||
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
            ? { list, row, fields: definedKeys(values) }
            : undefined,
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
          ? changes.flatMap(({ id, prev, next }) => {
              const all = getValues(prev);

              return missingChecks(prev).map(check => ({
                ...check,
                run: placeOf(next, check)?.async[check.field]?.run,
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
      fn: ({ params: { id, list, row, field, value, run }, result }) => ({
        id,
        payload: {
          ...(list === undefined || row === undefined ? {} : { list, row }),
          field,
          value,
          run,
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
    $ids: forms.$ids,
    delete: forms.delete,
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
    getValues,
    isValid,
    isDirty,
    isValidating,
  } as unknown as Form<V, L, Output>;
}
