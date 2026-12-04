# Формы

`@effector-tools/forms` — библиотека форм поверх
[моделей с ключами](./keyed-models). Форма — это модель, состояние формы —
один иммутабельный объект, а каждое действие — чистый редьюсер. Валидация
синхронная, поэтому `sample` на том же такте уже видит ошибки.

<Demo app="form" title="Форма заказа · @effector-tools/forms" :height="640" open-label="Открыть" source-label="Исходники" />

Впервые с пакетом? Начните с [учебника](./forms-tutorial): там эта форма
собирается по шагам. Все экспорты с сигнатурами перечислены в
[справочнике по API](./forms-api).

## Установка

```bash
pnpm add @effector-tools/forms @effector-tools/models effector
# биндинги для React
pnpm add effector-react react
# биндинги для Solid
pnpm add effector-solid solid-js
# биндинги для Vue
pnpm add effector-vue vue
```

До версии 0.3.0 включительно пакет публиковался как `@olovyannikov/effector-forms`.

## Форма

Форма описывается один раз, на уровне модуля: начальные значения и правила.

```ts
import { form, required } from '@effector-tools/forms';

export const order = form({
  name: 'order', // уникально: из имени строится sid состояния
  initial: { customer: '', email: '', comment: '' },
  validate: {
    customer: required('Enter a name'),
    email: [
      required('Enter an email'),
      value => (/^\S+@\S+\.\S+$/.test(value) ? null : 'This is not an email'),
    ],
  },
  validateOn: 'blur',
});
```

Поля типизированы по `initial`: `order.change({ field: 'email', value: 1 })`
— ошибка типов.

```ts
order.change({ field: 'customer', value: 'Ann' });
order.blur({ field: 'email' });
order.submit();

// Срабатывает, только если форма прошла проверку.
sample({
  clock: order.submitted,
  fn: ({ values }) => values,
  target: placeOrderFx,
});

// Ошибка с сервера попадает в поле как любая другая.
sample({
  clock: placeOrderFx.failData,
  fn: error => ({ errors: { email: error.message } }),
  target: order.setErrors,
});
```

| Юнит | Payload | Поведение |
| --- | --- | --- |
| `change` | `{ field, value }` | записывает значение; проверяет согласно `validateOn` |
| `patch` | `{ values }` | записывает несколько полей одной записью — для полей, которые меняются вместе |
| `blur` | `{ field }` | помечает поле как тронутое |
| `setErrors` | `{ errors }` | ставит ошибки, `null` снимает; такая ошибка держится, пока поле не изменится или форму не проверят целиком |
| `validate` | — | проверяет форму целиком, не меняя `touched` |
| `reset` | `{ values?, lists? }` | с аргументами — загружает новые начальные значения; без них — возвращает к загруженным в последний раз |
| `submit` | — | помечает всё тронутым и проверяет форму |
| `submitted` | `{ id, values, output }` | факт: форма отправлена и прошла проверку; `output` — результат схемы формы |
| `rejected` | `{ id, state }` | факт: форму отправили с ошибками |

`submitted` и `rejected` срабатывают на каждую отправку: две формы,
отправленные в одном такте, дают два факта.

## Валидация

Правило — функция, которая возвращает текст ошибки или ничего, если значение
в порядке. У поля одно правило или список; срабатывает первое нарушенное.
Любая схема, реализующая [Standard Schema](https://standardschema.dev), тоже
правило — без адаптеров и без зависимости от библиотеки.

```ts
const signup = form({
  name: 'signup',
  initial: { nick: '', password: '', repeat: '' },
  validate: {
    // функция
    password: value => (value.length >= 8 ? null : 'At least 8 characters'),
    // вторым аргументом приходят все значения формы
    repeat: (value, values) =>
      value === values.password ? null : 'Passwords differ',
    // схема: zod 4, valibot, arktype — всё, что реализует Standard Schema
    nick: z.string().min(3, 'At least 3 characters'),
  },
});
```

`validateOn` определяет, когда поле проверяется впервые:

| Значение | Первая проверка |
| --- | --- |
| `'submit'` (по умолчанию) | при отправке |
| `'blur'` | когда поле теряет фокус |
| `'change'` | когда поле меняется |

После первой проверки поле перепроверяется при каждом изменении формы, а не
только своего значения. Поэтому правило, которое читает другое поле, не
отстаёт: исправили `password` — ошибка у `repeat` пропала.

Правило, которое бросает исключение, форму не ломает: текст исключения
становится ошибкой поля.

Схема всей формы передаётся в `schema`. Её ошибки раскладываются по пути —
в самое близкое известное место:

| Путь ошибки | Куда попадает |
| --- | --- |
| `['customer']`, `['tags', 0]` | в поле `customer`, `tags` |
| `['items', 0, 'title']` | в поле строки |
| `['items']` | в список: `useList(form, 'items').error` |
| без пути или неизвестный | в форму: `useForm(form).error` |

Ни одна ошибка не теряется: форма с любой из них невалидна и приходит в
`rejected`. Ошибки списка и формы появляются с первой отправки или
`validate()` и дальше следят за каждым изменением.

```ts
const order = form({
  name: 'order',
  initial: { customer: '' },
  lists: { items: { initial: { title: '' } } },
  schema: z.object({
    customer: z.string().min(1, 'Enter a name'),
    items: z.array(z.object({ title: z.string().min(1, 'Name the item') })),
  }),
});
```

Схема может и менять значения: обрезать пробелы, превратить строку в число,
подставить значение по умолчанию. Форма хранит введённое — в полях остаётся
текст, который набрал пользователь, — а `submitted` несёт и то и другое:
`values`, как их ввели, и `output` — результат схемы формы.

```ts
const signup = form({
  name: 'signup',
  initial: { email: '', age: '' },
  schema: z.object({
    email: z.string().trim().toLowerCase().pipe(z.email('This is not an email')),
    age: z.coerce.number().min(18, 'Adults only'),
  }),
});

// output: { email: string; age: number }
sample({
  clock: signup.submitted,
  fn: ({ output }) => output,
  target: signUpFx,
});
```

Тип `output` берётся из схемы; по имени его даёт `OutputOf<typeof signup>`.
Без схемы `output` совпадает с `values`. Результат даёт только схема всей
формы: схема, использованная как правило одного поля, только проверяет.

Асинхронные схемы не поддерживаются: поле (или форма, если это `schema`)
покажет ошибку с этим сообщением.

### Асинхронные правила

Проверка, которой нужен сервер, — «этот email уже занят» — описывается в
`validateAsync`. Правило возвращает промис с текстом ошибки или с пустым
значением, если всё в порядке:

```ts
const checkEmailFx = createEffect(async (email: string) => {
  const { taken } = await api.checkEmail(email);

  return taken ? 'This email is already taken' : null;
});

const signup = form({
  name: 'signup',
  initial: { email: '' },
  validate: { email: required('Enter an email') },
  validateAsync: { email: value => checkEmailFx(value) },
  validateOn: 'blur',
});
```

- Асинхронное правило запускается, когда поле прошло обычные правила и
  схему, в момент, который задаёт `validateOn`: для заведомо неверного
  значения запроса не будет.
- Результат относится к значению, для которого его запросили. Когда поле
  меняется, прежний результат отбрасывается, а опоздавший ответ игнорируется.
- Уже проверенное значение повторно не проверяется.
- Отклонённый промис становится ошибкой поля.
- У строк списка свой `validateAsync`, с теми же аргументами, что у их
  обычных правил.

`submit` ждёт проверок: если форма прошла обычные правила, `submitted` или
`rejected` сработает, когда закончится последняя проверка. Правка формы во
время ожидания отменяет отправку.

```tsx
const email = useField(signup, 'email');
const { isValidating, isSubmitting } = useForm(signup);

email.validating; // это поле проверяется
isValidating; // проверяется хотя бы одно поле
isSubmitting; // форму отправили, и она ждёт проверок
```

`isValid` не знает о проверках, которые ещё идут, — чтобы отключить кнопку,
сочетайте его с `isValidating`. Форма не откладывает и не отменяет запросы:
используйте `validateOn: 'blur'` или делайте это в своём эффекте.

## React

```tsx
import { useField, useForm } from '@effector-tools/forms/react';

function EmailField() {
  const { value, error, change, blur } = useField(order, 'email');

  return (
    <label>
      Email
      <input
        value={value}
        onChange={event => change(event.target.value)}
        onBlur={blur}
      />
      {error && <span role="alert">{error}</span>}
    </label>
  );
}

function OrderForm() {
  const { onSubmit, isDirty, reset } = useForm(order);

  return (
    <form noValidate onSubmit={onSubmit}>
      <EmailField />
      <button type="button" disabled={!isDirty} onClick={() => reset()}>
        Reset
      </button>
      <button type="submit">Place order</button>
    </form>
  );
}
```

| Хук | Возвращает | Перерисовывает, когда |
| --- | --- | --- |
| `useField(form, field)` | `value`, `error`, `touched`, `dirty`, `validating`, `change`, `blur` | меняется это поле |
| `useForm(form)` | `isValid`, `isDirty`, `isValidating`, `isSubmitting`, `submitCount`, `error`, `submit`, `reset`, `validate`, `onSubmit` | меняется один из флагов |
| `useList(form, list)` | `rowIds`, `error`, `append`, `remove`, `move` | меняется набор или порядок строк |
| `useListField(form, list, row, field)` | то же, что `useField` | меняется это поле этой строки |
| `useListRow(form, list, row)` | `values`, `errors`, `touched` по путям полей, `change`, `blur` | меняется эта строка |
| `useFormValues(form)` | все значения | меняется любое значение |

Ввод в одно поле перерисовывает только это поле: ни форму, ни остальные поля.

## Solid

Те же хуки для Solid — из `@effector-tools/forms/solid`, поверх
`effector-solid` (Solid 1.x).

```tsx
import { useField, useForm } from '@effector-tools/forms/solid';

function EmailField() {
  const email = useField(order, 'email');

  return (
    <label>
      Email
      <input
        value={email.value}
        onInput={event => email.change(event.currentTarget.value)}
        onBlur={email.blur}
      />
      <Show when={email.error}>
        <span role="alert">{email.error}</span>
      </Show>
    </label>
  );
}

function OrderForm() {
  const view = useForm(order);

  return (
    <form noValidate onSubmit={view.onSubmit}>
      <EmailField />
      <button type="button" disabled={!view.isDirty} onClick={() => view.reset()}>
        Reset
      </button>
      <button type="submit">Place order</button>
    </form>
  );
}
```

Имена, аргументы и поля результатов те же, что в React. Отличия следуют из
устройства Solid — компонент выполняется один раз:

- Результаты читаются как `props`: `email.value`, `view.isDirty`. Каждое
  свойство отслеживается при чтении; деструктуризация эту связь разрывает.
- `useFormValues` возвращает функцию чтения: `useFormValues(order)()`.
- Id формы и id строки можно передать функциями:
  `useListField(order, 'items', () => props.row, 'title')`. Действия читают
  их в момент вызова.

## Vue

Те же хуки для Vue 3 — из `@effector-tools/forms/vue`, поверх
`effector-vue/composition`.

```vue
<script setup lang="ts">
import { useField, useForm } from '@effector-tools/forms/vue';

const email = useField(order, 'email');
const view = useForm(order);
</script>

<template>
  <form novalidate @submit="view.onSubmit">
    <label>
      Email
      <input
        :value="email.value"
        @input="email.change(($event.target as HTMLInputElement).value)"
        @blur="email.blur"
      />
      <span v-if="email.error" role="alert">{{ email.error }}</span>
    </label>
    <button type="button" :disabled="!view.isDirty" @click="view.reset()">
      Reset
    </button>
    <button type="submit">Place order</button>
  </form>
</template>
```

Имена, аргументы и поля результатов те же, что в React. Отличия:

- Результаты — обычные объекты, которые читаются как `props`:
  `email.value`, `view.isDirty`. Каждое свойство отслеживается при чтении;
  деструктуризация эту связь разрывает. `email` — не ref: `email.value` и в
  шаблоне означает значение поля.
- `useFormValues` возвращает `ComputedRef`.
- Id формы и id строки можно передать ref-ом или функцией:
  `useListField(order, 'items', () => props.row, 'title')`. Действия читают
  их в момент вызова.

## Списки

Список — это набор строк со своими полями и правилами: позиции заказа,
телефоны контакта.

```ts
const order = form({
  name: 'order',
  initial: { customer: '' },
  lists: {
    items: {
      initial: { title: '', qty: 1 },
      validate: { title: required('Name the item') },
    },
  },
});

order.lists.items.append({ values: { title: 'Tea' } });
order.lists.items.change({ row: 'r1', field: 'qty', value: 2 });
order.lists.items.move({ row: 'r1', to: 0 });
order.lists.items.remove({ row: 'r1' });
```

Правило строки получает три аргумента: значение, значения строки и значения
всей формы. Имя списка не должно совпадать с именами полей.

Id строк (`r1`, `r2`, …) выдаёт форма, и они не переиспользуются, в том числе
после `reset`, поэтому годятся как ключи в React. В значениях формы строки лежат массивом:
`{ customer, items: [{ title, qty }] }`.

```tsx
import { useList, useListField } from '@effector-tools/forms/react';

function Items() {
  const items = useList(order, 'items');

  return (
    <>
      {items.rowIds.map(row => (
        <Item key={row} row={row} onRemove={() => items.remove(row)} />
      ))}
      <button type="button" onClick={() => items.append()}>
        Add item
      </button>
    </>
  );
}

function Item({ row, onRemove }: { row: string; onRemove: () => void }) {
  const title = useListField(order, 'items', row, 'title');

  return (
    <div>
      <input
        value={title.value}
        onChange={event => title.change(event.target.value)}
        onBlur={title.blur}
      />
      <button type="button" onClick={onRemove}>×</button>
    </div>
  );
}
```

Чтобы загрузить сохранённые данные, передайте их в `reset`: форма останется
«чистой». Последующий `reset()` без аргументов возвращает к этим данным,
включая строки; чтобы очистить форму полностью, передайте пустые значения:
`reset({ values: {} })`.

```ts
order.reset({
  values: { customer: 'Ann' },
  lists: { items: [{ title: 'Tea', qty: 2 }] },
});
```

## Группы

Поля, которые относятся друг к другу, — адрес, паспорт — в значениях
образуют вложенный объект. Пометьте его в `initial` функцией `group`; каждое
поле группы адресуется путём:

```ts
import { form, group, required } from '@effector-tools/forms';

const order = form({
  name: 'order',
  initial: {
    customer: '',
    address: group({ city: '', zip: '' }),
  },
  validate: {
    'address.city': required('Enter a city'),
    // правило видит всю форму, тоже вложенной
    'address.zip': (value, values) =>
      values.address.city === 'Moscow' && value.length !== 6
        ? 'Six digits'
        : null,
  },
});

order.change({ field: 'address.zip', value: '101000' });
order.submitted; // values: { customer, address: { city, zip } }
```

```tsx
const city = useField(order, 'address.city');
```

- Путь проверяется типами: `'address.street'` — ошибка, а у значения тип
  этого поля.
- У каждого поля группы своя ошибка, `touched`, `dirty`, правила — обычные и
  асинхронные — и своя подписка в React.
- Группы вкладываются на любую глубину: `'address.geo.lat'`.
- Замечание схемы формы с путём `['address', 'city']` попадает в это поле.
- `reset` принимает вложенные значения, в том числе часть группы:
  `reset({ values: { address: { zip: '101000' } } })`.
- Объект без пометки остаётся одним значением одного поля — диапазон дат,
  координаты.

У строк списка группы объявляются так же — в `initial` списка, — и их поля
тоже адресуются путём:

```ts
const order = form({
  name: 'order',
  initial: {},
  lists: {
    passengers: {
      initial: { name: '', document: group({ type: 'passport', number: '' }) },
      validate: { 'document.number': required('Enter the number') },
    },
  },
});

order.lists.passengers.change({ row, field: 'document.number', value: '42' });
```

```tsx
const number = useListField(order, 'passengers', row, 'document.number');
```

### Варианты

Группа, набор полей которой зависит от одного из них, — документ, у
которого для каждого типа свои поля, — объявляется через `variants`. Первый
аргумент называет переключатель, второй перечисляет поля каждого варианта:

```ts
import { form, required, variants } from '@effector-tools/forms';

const order = form({
  name: 'order',
  initial: {},
  lists: {
    passengers: {
      initial: {
        name: '',
        document: variants('type', {
          passport: { number: '' },
          foreign: { number: '', citizenship: null as string | null },
        }),
      },
      validate: {
        'document.number': required('Enter the number'),
        // запускается, только пока документ иностранный
        'document.citizenship': required('Choose a citizenship'),
      },
    },
  },
});

// другой тип: документ начинается заново с полями этого типа
order.lists.passengers.change({ row, field: 'document.type', value: 'foreign' });
```

- Смена переключателя начинает группу заново: поля прежнего варианта уходят
  вместе с ошибками, поля нового получают начальные значения.
- Правила поля, которого нет в текущем варианте, не запускаются; в такое
  поле нельзя записать значение или поставить ему ошибку.
- В значениях лежит только текущий вариант, а их тип — объединение,
  различимое по переключателю: `{ type: 'passport'; number } | { type:
  'foreign'; number; citizenship }`.
- `reset` и `append` принимают любой вариант; поля, которые не переданы,
  получают начальные значения этого варианта.
- Начальный вариант — первый; третий аргумент `variants` называет другой.

Вложенными значения становятся на выходе: в `submitted`, `getValues` и
`useFormValues`. Состояние формы хранит поля по путям —
`state.values['address.city']`, `state.errors['address.city']`.

### Части группы

Правила группы — «без отметки о службе нет даты её начала» — можно описать
отдельно от формы, как [часть](./keyed-models#части), и проверить без неё:

```ts
import { part } from '@effector-tools/models';

const address = part({
  defaults: { city: '', zip: '' },
  events: {
    cityChanged: (address, city: string) =>
      address.city === city ? address : { city, zip: '' },
  },
});

const order = form({
  name: 'order',
  initial: { customer: '', address: group(address) },
});

order.parts.address.events.cityChanged({ payload: 'Lisbon' });
```

`group(part)` берёт поля из `defaults` части, а её вложенные части становятся
вложенными группами. Редьюсер получает значение группы; все поля, которые он
поменял, записываются сразу — правила не видят одно без другого. Группа
строки адресуется строкой:
`order.lists.passengers.parts.document.events.notServedChanged({ row, payload })`.

У группы с [вариантами](#варианты) часть передаётся третьим аргументом —
`variants('type', cases, { part: document })`, — и её редьюсер получает
значение текущего варианта.

## Несколько экземпляров

У одного описания формы может быть много независимых экземпляров: форма
редактирования для каждой карточки, форма в каждом открытом диалоге. Каждый
юнит и каждый хук принимает необязательный `id`; без него они работают с
экземпляром `'default'`.

```ts
// По форме на редактируемую карточку: id карточки — это id экземпляра.
order.reset({ id: cardId, values: { customer: card.customer } });
order.change({ id: cardId, field: 'customer', value: 'Ann' });
order.submit({ id: cardId });

order.submitted; // Event<{ id: string; values }>
order.model.delete(cardId); // забыть экземпляр
```

```tsx
const customer = useField(order, 'customer', cardId);
```

Экземпляр появляется при первой записи, создавать его не нужно. `form.model`
— обычная [модель](./keyed-models): её состояние сериализуется и
гидрируется как любое другое.

## Тесты

Форма тестируется без React: запускайте события в scope и читайте состояние.

```ts
import { allSettled, fork } from 'effector';

test('an invalid form is not sent', async () => {
  const sent: unknown[] = [];
  const scope = fork({
    handlers: [[placeOrderFx, (values: unknown) => sent.push(values)]],
  });

  await allSettled(order.submit, { scope, params: {} });

  const state = scope.getState(order.model.$instances).default;

  expect(state?.errors).toEqual({ customer: 'Enter a name' });
  expect(sent).toEqual([]);
});
```

Для событий без payload `allSettled` требует `params` — передавайте `{}`.

## Пример

[`apps/form`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/form)
— форма заказа с начала этой страницы: правила, строки, ошибка с сервера,
тесты. Она работает на [странице примеров](./forms-examples).

[`apps/tickets`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/tickets)
— пассажиры заказа: строки как карточки через `useListRow`, документ —
группа с `variants`.
