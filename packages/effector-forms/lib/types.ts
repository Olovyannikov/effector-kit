import type { Event, EventCallable, Store, StoreWritable } from 'effector';

import type { FieldsOf, ResetValues, ValuesIn } from './group';
import type {
  AsyncRules,
  FieldErrors,
  Rules,
  StandardSchema,
  Values,
} from './validation';

/** Отметки по полям: у поля без отметки ключа нет. */
export type Flags<V> = { [K in keyof V]?: true };

/** Асинхронная проверка поля: для какого значения, идёт ли ещё и чем закончилась. */
export interface AsyncCheck<Value> {
  value: Value;
  pending: boolean;
  error: string | undefined;
  /** Номер запуска: ответ принимается только от того запуска, что идёт сейчас. */
  run?: number | undefined;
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

export interface Target {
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
  /** Значения новой строки по путям полей. */
  readonly initial: FieldsOf<Row>;
}

export interface FormSnapshot<S> {
  ids: string[];
  instances: Record<string, S>;
  aliases: Record<string, string>;
}

export interface FormStorage<S> {
  readonly name: string;
  readonly defaults: S;
  readonly $instances: Store<Record<string, S>>;
  readonly $ids: Store<string[]>;
  readonly $state: Store<FormSnapshot<S>>;
  readonly delete: EventCallable<string | readonly string[]>;
  readonly clear: EventCallable<void>;
  readonly restore: EventCallable<FormSnapshot<S>>;
  readonly seed: (
    instances: Record<string, S>,
  ) => [StoreWritable<FormSnapshot<S>>, FormSnapshot<S>];
}

export interface Form<
  V extends Values,
  L extends ListsShape<L>,
  Output = FormValues<V, L>,
> {
  readonly name: string;
  /** Состояние форм по id. До первой записи используется initialState. */
  readonly $state: Store<Record<string, FormState<V, L>>>;
  /** @deprecated Для чтения используйте $state и $ids формы. */
  readonly model: FormStorage<FormState<V, L>>;
  /** Id экземпляров, в которые уже писали, в порядке появления. */
  readonly $ids: Store<string[]>;
  /** Забывает экземпляры: их состояние уходит, следующая запись начнёт с начального. */
  readonly delete: EventCallable<string | readonly string[]>;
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

  /** Значения формы целиком из её состояния. */
  readonly getValues: (state: FormState<V, L>) => FormValues<V, L>;
  readonly isValid: (state: FormState<V, L>) => boolean;
  readonly isDirty: (state: FormState<V, L>) => boolean;
  /** Идёт хотя бы одна асинхронная проверка. */
  readonly isValidating: (state: FormState<V, L>) => boolean;
}
