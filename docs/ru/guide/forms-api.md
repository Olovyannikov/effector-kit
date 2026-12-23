# Справочник по API: формы

Все экспорты `@effector-tools/forms` по порядку: сигнатура, параметры,
результат и граничные случаи. Для знакомства сначала прочитайте
[обзор](./forms); эта страница — чтобы быстро найти нужное.

| Точка входа | Экспорты |
| --- | --- |
| `@effector-tools/forms` | [`form`](#form), [`group`](#group), [`variants`](#variants), [`required`](#required), [`DEFAULT_FORM_ID`](#default-form-id) |
| `@effector-tools/forms/react` | [`useForm`](#useform), [`useField`](#usefield), [`useList`](#uselist), [`useListField`](#uselistfield), [`useListRow`](#uselistrow), [`useFormValues`](#useformvalues) |
| `@effector-tools/forms/solid` | те же хуки для [Solid](#solid) и тип `MaybeAccessor` |
| `@effector-tools/forms/vue` | те же хуки для [Vue](#vue) |

## form {#form}

```ts
function form<V extends object, L = {}, Output = FormValues<V, L>>(
  config: FormConfig<V, L, Output>,
): Form<V, L, Output>;
```

Описывает форму: её поля, списки строк и правила. `V` — тип полей, он
выводится из `initial`; `L` сопоставляет имени списка значения одной строки
и выводится из `lists`.

```ts
const order = form({
  name: 'order',
  initial: { customer: '', email: '' },
  validate: { customer: required('Enter a name') },
  lists: {
    items: {
      initial: { title: '', qty: 1 },
      validate: { title: required('Name the item') },
    },
  },
  validateOn: 'blur',
});
```

### Конфигурация

| Параметр | Тип | Описание |
| --- | --- | --- |
| `name` | `string` | обязательное уникальное имя: sid состояния — `effector-models:form:<name>` |
| `initial` | `V` | начальные значения полей. Вложенный объект, помеченный [`group`](#group), — группа полей |
| `validate` | `Rules<V, FormValues<V, L>>` | правила по полям: одно [правило](#rules) или список |
| `validateAsync` | `AsyncRules<V, FormValues<V, L>>` | [асинхронные правила](#async-rules) по полям: по одному на поле |
| `lists` | `{ [имя]: { initial, validate?, validateAsync? } }` | списки строк: значения новой строки и правила её полей. Имя списка не должно совпадать с именем поля |
| `schema` | `StandardSchema` | схема всей формы; её ошибки раскладываются по пути, её результат приходит в `submitted` как `output` |
| `validateOn` | `'submit' \| 'blur' \| 'change'` | когда поле проверяется впервые. По умолчанию `'submit'` |

После первой проверки поле перепроверяется при каждом изменении формы.

### Юниты

Каждый юнит принимает необязательный `id` — id экземпляра формы. Без него
юнит работает с экземпляром [`DEFAULT_FORM_ID`](#default-form-id). Экземпляр
появляется при первой записи, создавать его не нужно.

| Юнит | Payload | Поведение |
| --- | --- | --- |
| `change` | `{ field, value, id? }` | записывает значение поля. Ошибка, поставленная этому полю вручную, снимается |
| `patch` | `{ values, id? }` | записывает несколько полей одной записью: `values` — объект по путям полей, `undefined` оставляет поле как есть. Правила видят все новые значения сразу; переключатель группы [`variants`](#variants) пишется первым, поэтому поля нового варианта можно передать в той же записи |
| `blur` | `{ field, id? }` | отмечает поле как тронутое |
| `setErrors` | `{ errors, id? }` | ставит ошибки по полям; `null` снимает ошибку, поставленную так, а не найденную правилами. Такая ошибка держится, пока значение поля не изменится или форму не проверят целиком |
| `validate` | `{ id? }` или ничего | проверяет форму целиком; `touched` и `submitCount` не меняет |
| `reset` | `{ values?, lists?, id? }` или ничего | с `values` или `lists` — загружает новые начальные значения, форма остаётся нетронутой. Без них — возвращает к значениям, загруженным в последний раз. `reset({ values: {} })` возвращает к `initial` из конфигурации. Ошибки, `touched` и `submitCount` сбрасываются |
| `submit` | `{ id? }` или ничего | отмечает всё как тронутое, проверяет форму целиком и увеличивает `submitCount`; дальше срабатывает `submitted` или `rejected` — сразу или после асинхронных проверок, которых форма ждёт |

| Факт | Payload | Когда срабатывает |
| --- | --- | --- |
| `submitted` | `{ id, values, output }` | форму отправили, и она прошла проверку. `values` — поля вместе со строками списков в виде массивов, как их ввели. `output` — то, во что их превратила `schema` формы; без схемы это `values` |
| `rejected` | `{ id, state }` | форму пытались отправить с ошибками |

Оба факта срабатывают на каждую отправку: две формы, отправленные в одном
такте, дают два факта.

### Списки

В `form.lists.<имя>` лежат юниты одного списка. Строка адресуется по id —
`r1`, `r2`, … — его выдаёт форма и никогда не использует повторно.

| Юнит | Payload | Поведение |
| --- | --- | --- |
| `append` | `{ values?, count?, id? }` или ничего | добавляет строку в конец; `values` дополняют `initial` списка. `count` добавляет несколько одинаковых строк сразу |
| `remove` | `{ row, id? }` | удаляет строку; `row` может быть массивом строк |
| `move` | `{ row, to, id? }` | переставляет строку на позицию `to` |
| `change` | `{ row, field, value, id? }` | записывает значение поля строки |
| `patch` | `{ row, values, id? }` | записывает несколько полей строки одной записью |
| `blur` | `{ row, field, id? }` | отмечает поле строки как тронутое |
| `setErrors` | `{ row, errors, id? }` | ставит или снимает (`null`) ошибки полей строки |
| `initial` | — | не юнит: значения новой строки из конфигурации, по путям полей |

### Состояние

В версии для разработки читайте состояние из `form.$state` по id.
До первого изменения используйте `form.initialState`. В Forms 0.4.2
этот стор доступен как `form.model.$instances`. Старый путь чтения сохранён
для перехода. Если вы использовали псевдонимы коллекции, перед обновлением
замените их на id экземпляров. `form.model` больше не предоставляет полный API `Collection`.
Для записи используйте события формы, например `change`, `patch` и `reset`.

```ts
const $order = order.$state.map(
  instances => instances[DEFAULT_FORM_ID] ?? order.initialState,
);

const $canSubmit = $order.map(order.isValid);
const $values = $order.map(order.getValues);
```

| Свойство | Тип | Описание |
| --- | --- | --- |
| `name` | `string` | имя из конфигурации |
| `$ids` | `Store<string[]>` | id экземпляров, в которые уже писали, в порядке появления |
| `delete` | `EventCallable<string \| readonly string[]>` | забывает экземпляры: их состояние уходит, следующая запись начнёт с `initialState` |
| `$state` | `Store<Record<string, FormState<V, L>>>` | состояние экземпляров по id |
| `model` | `FormStorage<FormState<V, L>>` | устаревший доступ к снимку и операциям `seed`, `restore`, `clear` |
| `initialState` | `FormState<V, L>` | состояние экземпляра, в который ещё ничего не записали |
| `getValues` | `(state) => FormValues<V, L>` | все значения: поля и строки списков в виде массивов |
| `isValid` | `(state) => boolean` | ошибок нет: ни у полей, ни у строк, ни у списков, ни у формы |
| `isDirty` | `(state) => boolean` | значение отличается от начального либо изменился набор или порядок строк |
| `isValidating` | `(state) => boolean` | идёт хотя бы одна асинхронная проверка |

`FormState` — состояние одного экземпляра:

| Поле | Тип | Описание |
| --- | --- | --- |
| `values` | `FieldsOf<V>` | текущие значения полей. Поля [группы](#group) лежат по путям: `values['address.city']` |
| `initial` | `FieldsOf<V>` | значения, с которыми сравнивает `isDirty` |
| `errors` | `{ [поле]?: string }` | у поля без ошибки ключа нет |
| `touched` | `{ [поле]?: true }` | поля, которых коснулся пользователь |
| `checked` | `{ [поле]?: true }` | поля, которые уже проверялись |
| `manual` | `{ [поле]?: true }` | поля, ошибка которых поставлена через `setErrors` |
| `async` | `{ [поле]?: { value, pending, error } }` | асинхронные проверки: значение, для которого проверку запустили, идёт ли она и чем закончилась |
| `lists` | `{ [имя]: ListState<Row> }` | списки строк |
| `submitCount` | `number` | сколько раз форму отправляли |
| `formError` | `string \| undefined` | ошибка схемы, которая не относится ни к полю, ни к списку |
| `awaiting` | `boolean` | форму отправили, обычные правила она прошла и ждёт асинхронных проверок |

`ListState` — состояние одного списка:

| Поле | Тип | Описание |
| --- | --- | --- |
| `ids` | `string[]` | id строк в порядке отображения |
| `rows` | `Record<string, FieldsState<Row>>` | строки: `values`, `initial`, `errors`, `touched`, `checked`, `manual`, `async`, как у формы |
| `error` | `string \| undefined` | ошибка самого списка от схемы формы |
| `nextId` | `number` | счётчик для id новых строк; `reset` его не сбрасывает |
| `initialIds`, `initialRows` | `string[]`, `Record<string, Row>` | строки на момент последнего `reset`: с ними сравнивает `isDirty`, к ним возвращает `reset()` |

## Правила {#rules}

Правило — функция или схема.

```ts
type Validator<Value, All, Root = All> = (
  value: Value,
  values: All,
  form: Root,
) => string | null | undefined | false;

type Rule<Value, All, Root = All> = Validator<Value, All, Root> | StandardSchema;
```

| Аргумент | Для поля формы | Для поля строки |
| --- | --- | --- |
| `value` | значение поля | значение поля |
| `values` | все значения формы | значения строки |
| `form` | то же, что `values` | все значения формы |

- Функция возвращает текст ошибки; `null`, `undefined`, `false` и пустая
  строка означают «ошибки нет».
- У поля одно правило или список; срабатывает первое нарушенное.
- Исключение в правиле не ломает форму: текст исключения становится ошибкой.
- Любой объект со свойством `~standard` считается схемой
  [Standard Schema](https://standardschema.dev): zod 4, valibot, arktype.
  Ошибкой становится её первое замечание. Форма хранит значения такими,
  какими их ввели; результат схемы всей формы приходит в `submitted` как
  `output`. Асинхронные схемы не поддерживаются и дают ошибку с таким
  сообщением.

Замечания `schema` всей формы раскладываются по пути:

| Путь замечания | Куда попадает ошибка |
| --- | --- |
| `['customer']`, `['tags', 0]` | в поле `customer`, `tags` |
| `['items', 0, 'title']` | в поле строки |
| `['items']` | в список: `ListState.error` |
| пути нет или он неизвестен | в форму: `FormState.formError` |

## Асинхронные правила {#async-rules}

```ts
type AsyncValidator<Value, All, Root = All> = (
  value: Value,
  values: All,
  form: Root,
) => Promise<string | null | undefined | false | void>;
```

Аргументы те же, что у обычного правила. На поле одно правило — в
`validateAsync` формы или списка.

- Правило запускается, когда поле уже проверялось (см. `validateOn`), ошибки
  у него нет и для текущего значения нет результата.
- Результат хранится в `async[поле]` вместе со значением. Изменение поля его
  убирает; ответ для другого значения игнорируется.
- Строка в ответе — ошибка; всё остальное значит «ошибки нет». Отклонённый
  промис становится ошибкой с текстом исключения.
- Обычные правила и схема идут первыми: их ошибка скрывает результат
  асинхронной проверки.
- `submit` формы, прошедшей обычные правила, ждёт проверок, которых не
  хватает или которые ещё идут. Изменение формы во время ожидания отменяет
  отправку: не срабатывает ни `submitted`, ни `rejected`.
- Запросы не откладываются и не отменяются.

## required {#required}

```ts
function required(message?: string): Validator<unknown, unknown, unknown>;
```

Готовое правило: значение должно быть заполнено. Пустыми считаются
`undefined`, `null`, `false`, строка из пробелов и пустой массив. Сообщение
по умолчанию — `'Required'`.

## group {#group}

```ts
function group<Fields extends object>(fields: Fields): Group<Fields>;
```

Помечает вложенный объект в `initial` как группу полей. Поле группы названо
путём — `'address.city'` — в `validate`, `validateAsync`, `change`, `blur`,
`setErrors` и `useField`.

```ts
const order = form({
  name: 'order',
  initial: { customer: '', address: group({ city: '', zip: '' }) },
  validate: { 'address.city': required('Enter a city') },
});
```

- Группы вкладываются на любую глубину; путь проверяется типами.
- Значения вложены там, где форма их отдаёт, — в `submitted`, `getValues`,
  `useFormValues`, во втором аргументе правила — и в том, что принимает
  `reset`. Состояние хранит поля плоско, по путям.
- Замечание `schema` попадает в поле, названное самым длинным началом его
  пути: `['address', 'city']` — в `'address.city'`.
- Объект без пометки — одно значение одного поля.
- Имя списка не должно совпадать с именами групп, как и с именами полей.
- У строк списка тоже есть группы: пометьте их в `initial` списка. Поля
  строки названы путями в юнитах списка и в `useListField`, а второй
  аргумент правила строки — вложенная строка.

## variants {#variants}

```ts
function variants<Key extends string, Cases>(
  key: Key,
  cases: Cases,
  initial?: keyof Cases,
): Variants<Key, Cases>;
```

[Группа](#group), набор полей которой зависит от значения одного из них —
переключателя `key`. `cases` сопоставляет значению переключателя поля этого
варианта с их начальными значениями.

```ts
document: variants('type', {
  passport: { number: '' },
  foreign: { number: '', citizenship: null as string | null },
});
```

- Поля названы путями, как в группе: `'document.type'`,
  `'document.citizenship'`. Имена — поля всех вариантов.
- Запись в переключатель начинает группу заново: поля прежнего варианта
  убираются вместе с ошибками и отметками, поля нового получают начальные
  значения. Значение, которое не является вариантом, игнорируется.
- Поля, которого нет в текущем варианте, нет и в состоянии: его правила —
  обычные и асинхронные — не запускаются, `change` и `setErrors` для него
  ничего не делают, а `useField` читает `undefined`.
- Если группа уже проверялась, поля нового варианта проверяются сразу:
  смена типа не прячет ошибки до следующей правки.
- В значениях лежит только текущий вариант; их тип — объединение вариантов,
  у каждого своё значение переключателя.
- `reset` и `append` принимают любой вариант и дополняют непереданное его
  начальными значениями.
- Начальный вариант — первый ключ `cases` или `initial`.
- Внутри вариантов групп быть не может.

## DEFAULT_FORM_ID {#default-form-id}

```ts
const DEFAULT_FORM_ID = 'default';
```

Id экземпляра, с которым работают юниты и хуки, когда `id` не передан.

## React

Импортируются из `@effector-tools/forms/react`. Каждый хук принимает
необязательный последний аргумент `id` — id экземпляра формы.

### useForm {#useform}

```ts
function useForm(form, id?): FormView;
```

Состояние формы в целом и её действия. Перерисовывает, только когда меняются
`isValid`, `isDirty`, `isValidating`, `isSubmitting`, `submitCount` или
`error`, — не на каждое нажатие клавиши.

| Поле | Тип | Описание |
| --- | --- | --- |
| `id` | `string` | id экземпляра |
| `isValid` | `boolean` | ошибок нет |
| `isDirty` | `boolean` | форма отличается от начального состояния |
| `submitCount` | `number` | сколько раз форму отправляли |
| `error` | `string \| undefined` | ошибка всей формы |
| `isValidating` | `boolean` | идёт хотя бы одна асинхронная проверка |
| `isSubmitting` | `boolean` | форму отправили, и она ждёт асинхронных проверок |
| `submit` | `() => void` | отправляет форму |
| `validate` | `() => void` | проверяет форму целиком |
| `reset` | `(params?: { values?, lists? }) => void` | как `form.reset` |
| `onSubmit` | `(event?) => void` | для `<form onSubmit>`: вызывает `preventDefault` и отправляет форму |

### useField {#usefield}

```ts
function useField(form, field, id?): FieldView<Value>;
```

Одно поле формы. Перерисовывает, только когда меняется это поле.

| Поле | Тип | Описание |
| --- | --- | --- |
| `value` | `Value` | текущее значение |
| `error` | `string \| undefined` | ошибка поля |
| `touched` | `boolean` | пользователь коснулся поля |
| `dirty` | `boolean` | значение отличается от начального |
| `validating` | `boolean` | идёт асинхронная проверка этого поля |
| `change` | `(value: Value) => void` | записывает значение |
| `blur` | `() => void` | отмечает поле как тронутое |

### useList {#uselist}

```ts
function useList(form, list, id?): ListView<Row>;
```

Список строк. Перерисовывает, только когда меняется набор или порядок строк.

| Поле | Тип | Описание |
| --- | --- | --- |
| `rowIds` | `string[]` | id строк в порядке отображения; годятся как ключи React |
| `error` | `string \| undefined` | ошибка самого списка |
| `append` | `(values?: ResetValues<Row>) => void` | добавляет строку в конец |
| `remove` | `(row: string) => void` | удаляет строку |
| `move` | `(row: string, to: number) => void` | переставляет строку на позицию `to` |

### useListField {#uselistfield}

```ts
function useListField(form, list, row, field, id?): FieldView<Value>;
```

Одно поле одной строки. Возвращает то же, что [`useField`](#usefield), и
перерисовывает, только когда меняется это поле этой строки.

### useListRow {#uselistrow}

```ts
function useListRow(form, list, row, id?): RowView<Row>;
```

Вся строка одним хуком — для карточки, которая показывает все поля строки.
Перерисовывает, когда меняется эта строка; остальные строки её не трогают.

| Поле | Тип | Описание |
| --- | --- | --- |
| `exists` | `boolean` | строка существует; после удаления хук читает пустую строку |
| `values` | `FieldsOf<Row>` | значения по путям полей: `values['document.type']` |
| `errors` | `{ [поле]?: string }` | ошибки по путям полей |
| `touched` | `{ [поле]?: true }` | поля, которых коснулся пользователь |
| `change` | `(field, value) => void` | записывает значение поля; поле и тип значения проверяются |
| `blur` | `(field) => void` | отмечает поле как тронутое |

### useFormValues {#useformvalues}

```ts
function useFormValues(form, id?): FormValues<V, L>;
```

Все значения формы — для превью или отладки. Перерисовывает, когда меняется
любое значение.

## Solid

::: warning Экспериментально
Привязки покрыты тестами, но ни одно приложение-пример их пока не
использует. Их API может поменяться в минорной версии.
:::

Импортируются из `@effector-tools/forms/solid`. Хуки работают со scope из
`Provider` пакета `effector-solid` (Solid 1.x). Набор хуков, их аргументы и
поля результатов те же, что [в React](#react); отличия:

| | React | Solid |
| --- | --- | --- |
| `id` формы, `row` | значение | значение или функция, которая его читает |
| `useForm`, `useField`, `useList`, `useListField`, `useListRow` | объект, новый при каждом изменении | один объект; его свойства отслеживаются при чтении, как у `props` |
| `useFormValues` | значения | функция чтения |
| действия | привязаны к id и строке рендера | читают их в момент вызова |

## Vue

::: warning Экспериментально
Привязки покрыты тестами, но ни одно приложение-пример их пока не
использует. Их API может поменяться в минорной версии.
:::

Импортируются из `@effector-tools/forms/vue`. Хуки работают со scope,
переданным в `EffectorScopePlugin` из `effector-vue/composition` (Vue 3.4 и
новее). Набор хуков, их аргументы и поля результатов те же, что
[в React](#react); отличия:

| | React | Vue |
| --- | --- | --- |
| `id` формы, `row` | значение | значение, ref или функция |
| `useForm`, `useField`, `useList`, `useListField`, `useListRow` | объект, новый при каждом изменении | один обычный объект; его свойства отслеживаются при чтении |
| `useFormValues` | значения | `ComputedRef` |
| действия | привязаны к id и строке рендера | читают их в момент вызова |

## Типы

| Тип | Описание |
| --- | --- |
| `Form<V, L, Output>` | результат `form` |
| `FormConfig<V, L, Output>` | аргумент `form` |
| `ListConfig<Row, Root>` | описание одного списка: `{ initial, validate?, validateAsync? }` |
| `FormList<Row>` | юниты одного списка: `form.lists.<имя>` |
| `FormState<V, L>` | состояние одного экземпляра формы |
| `FieldsState<V>` | состояние набора полей: формы или одной строки |
| `ListState<Row>` | состояние одного списка |
| `FormValues<V, L>` | поля вместе со строками списков в виде массивов |
| `ValuesOf<F>` | значения формы по её описанию: `ValuesOf<typeof order>` |
| `OutputOf<F>` | то, что форма отправляет как `output`: результат её схемы, а без схемы — её значения |
| `ListsShape<L>` | ограничение на списки: имя списка → значения строки |
| `ValidateOn` | `'submit' \| 'blur' \| 'change'` |
| `Validator<Value, All, Root>` | правило-функция |
| `Rule<Value, All, Root>` | функция или схема |
| `Rules<V, All, Root>` | правила по полям: одно или список |
| `AsyncValidator<Value, All, Root>` | асинхронное правило |
| `AsyncRules<V, All, Root>` | асинхронные правила по полям |
| `AsyncCheck<Value>` | `{ value: Value; pending: boolean; error: string \| undefined; run?: number }` |
| `StandardSchema<Input, Output>` | часть Standard Schema, которой пользуется форма |
| `FieldErrors<V>` | `{ [поле]?: string }` |
| `Flags<V>` | `{ [поле]?: true }` |
| `Values` | `object`: значения набора полей |
| `Group<Fields>` | результат `group` |
| `Variants<Key, Cases>` | результат `variants` |
| `FieldsOf<V>` | поля формы по путям: `{ customer: string; 'address.city': string }`. Без групп — сам `V` |
| `ValuesIn<V>` | значения полей, вложенные: `V` без пометок групп |
| `ResetValues<V>` | то, что `reset` принимает как `values`: любая часть значений, группы — тоже частично |
| `FormView`, `FieldView`, `ListView`, `RowView` | результаты хуков; экспортируются из `/react`, `/solid` и `/vue` |

`ValuesOf` даёт тип, который эффект получает из `submitted`:

```ts
const placeOrderFx = createEffect(async (values: ValuesOf<typeof order>) => {
  // ...
});

sample({
  clock: order.submitted,
  fn: ({ values }) => values,
  target: placeOrderFx,
});
```
