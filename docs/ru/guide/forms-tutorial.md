# Учебник: форма заказа

На этой странице форма заказа собирается по шагам: поля, правила, отправка на
сервер, ошибка, которая приходит в ответ, и список позиций. Результат
работает ниже, его код лежит в [`apps/form`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/form).

<Demo app="form" title="Форма заказа · @effector-tools/forms" :height="640" open-label="Открыть" source-label="Исходники" />

## 1. Форма

Форма описывается один раз, на уровне модуля. `initial` задаёт поля и их
типы, `name` должно быть уникальным: под ним хранится состояние.

```ts
// order.ts
import { form } from '@effector-tools/forms';

export const order = form({
  name: 'order',
  initial: { customer: '', email: '', comment: '' },
});
```

Ничего создавать или монтировать не нужно. Состояние появляется при первой
записи и живёт в scope, как любой стор Effector.

## 2. Поля

`useField` даёт всё, что нужно одному полю ввода. Компонент подписан на своё
поле: ввод имени не перерисовывает ни форму, ни остальные поля.

```tsx
import { useField } from '@effector-tools/forms/react';
import { order } from './order';

interface Props {
  field: 'customer' | 'email' | 'comment';
  label: string;
}

export function TextField({ field, label }: Props) {
  const { value, error, change, blur } = useField(order, field);

  return (
    <label>
      {label}
      <input
        value={value}
        aria-invalid={error !== undefined}
        onChange={event => change(event.target.value)}
        onBlur={blur}
      />
      {error && <span role="alert">{error}</span>}
    </label>
  );
}
```

`field` сверяется с формой: `useField(order, 'phone')` — ошибка типов, а у
`value` тип поля.

## 3. Правила

Правило — чистая функция, которая возвращает текст ошибки или ничего, если
значение в порядке. У поля одно правило или список; срабатывает первое
нарушенное. `required` — готовое правило.

```ts
import { form, required } from '@effector-tools/forms';

export const order = form({
  name: 'order',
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

`validateOn: 'blur'` — привычное поведение формы: ошибка появляется, когда
пользователь уходит из поля, и дальше следит за каждым нажатием. Другие
режимы — `'submit'` (по умолчанию) и `'change'`; подробнее в разделе
[Валидация](./forms#валидация).

Правилом может быть и схема zod, valibot или любой другой библиотеки со
[Standard Schema](https://standardschema.dev) — её ставят на место функции.

## 4. Отправка

`order.submit()` проверяет форму целиком. Если она в порядке, срабатывает
`submitted` со значениями; иначе — `rejected`, и ошибки показываются. Сама
отправка — обычный эффект.

```ts
import { type ValuesOf } from '@effector-tools/forms';
import { createEffect, sample } from 'effector';

export type OrderValues = ValuesOf<typeof order>;

export const placeOrderFx = createEffect(async (values: OrderValues) => {
  const response = await api.placeOrder(values);

  return { emailError: response.emailError ?? null };
});

// `submitted` срабатывает, только если форма прошла проверку.
sample({
  clock: order.submitted,
  fn: ({ values }) => values,
  target: placeOrderFx,
});
```

В React `useForm` даёт обработчик для `<form>` и флаги формы. Он
перерисовывает, когда меняется флаг, а не на каждое нажатие клавиши.

```tsx
import { useForm } from '@effector-tools/forms/react';
import { useUnit } from 'effector-react';

export function OrderForm() {
  const { onSubmit, isDirty, reset } = useForm(order);
  const placing = useUnit(placeOrderFx.pending);

  return (
    <form noValidate onSubmit={onSubmit}>
      <TextField field="customer" label="Name" />
      <TextField field="email" label="Email" />
      <TextField field="comment" label="Comment" />

      <button type="button" disabled={!isDirty} onClick={() => reset()}>
        Reset
      </button>
      <button type="submit" disabled={placing}>
        Place order
      </button>
    </form>
  );
}
```

## 5. Ошибка с сервера

Некоторые проверки может сделать только сервер: адрес занят, промокод истёк.
Такую ошибку кладут в поле через `setErrors` — она показывается как любая
другая и держится, пока пользователь не изменит поле.

```ts
// Сервер отклонил адрес: ошибка попадает в поле.
sample({
  clock: placeOrderFx.doneData,
  filter: ({ emailError }) => emailError !== null,
  fn: ({ emailError }) => ({ errors: { email: emailError } }),
  target: order.setErrors,
});

// Заказ принят: форма возвращается к начальному состоянию.
sample({
  clock: placeOrderFx.doneData,
  filter: ({ emailError }) => emailError === null,
  fn: () => ({}),
  target: order.reset,
});
```

## 6. Проверка на сервере во время заполнения

Ошибка после отправки приходит поздно: пользователь уже заполнил всю форму.
Занят ли адрес, можно узнать раньше — асинхронным правилом. Оно возвращает
промис с текстом ошибки:

```ts
export const checkEmailFx = createEffect(async (email: string) => {
  const { taken } = await api.checkEmail(email);

  return taken ? 'This address already has an order' : null;
});

export const order = form({
  // ...
  validateAsync: { email: value => checkEmailFx(value) },
});
```

Правило запускается, когда поле прошло обычные правила — для `ann@` запроса
не будет, — а его результат относится к значению, для которого его
запросили: ответ, пришедший после того, как пользователь ввёл что-то другое,
игнорируется.

`submit` ждёт проверки. Если пользователь нажал кнопку, пока адрес
проверяется, `submitted` сработает, когда придёт ответ, и только если всё в
порядке. Поле и форма сообщают, что происходит:

```tsx
const { value, error, validating, change, blur } = useField(order, field);

{validating ? <span>Checking…</span> : error && <span role="alert">{error}</span>}
```

```tsx
const { onSubmit, isSubmitting } = useForm(order);

<button type="submit" disabled={placing || isSubmitting}>
  {isSubmitting ? 'Checking…' : 'Place order'}
</button>
```

Ошибка из шага 5 остаётся: при оформлении заказа последнее слово за
сервером.

## 7. Список позиций

В заказе есть позиции, и их число заранее не известно. Список — это набор
строк со своими полями и правилами.

```ts
export const order = form({
  name: 'order',
  initial: { customer: '', email: '', comment: '' },
  validate: {
    /* ... */
  },
  lists: {
    items: {
      initial: { title: '', qty: 1 },
      validate: {
        title: required('Name the item'),
        qty: value => (value >= 1 ? null : 'At least one'),
      },
    },
  },
  validateOn: 'blur',
});
```

`useList` даёт id строк и действия над ними, `useListField` — одно поле одной
строки. Id строк выдаёт форма, и они не повторяются, поэтому годятся как
ключи.

```tsx
import { useList, useListField } from '@effector-tools/forms/react';

function Items() {
  const items = useList(order, 'items');

  return (
    <>
      {items.rowIds.map(row => (
        <ItemRow key={row} row={row} onRemove={() => items.remove(row)} />
      ))}
      <button type="button" onClick={() => items.append()}>
        Add item
      </button>
    </>
  );
}

function ItemRow({ row, onRemove }: { row: string; onRemove: () => void }) {
  const title = useListField(order, 'items', row, 'title');
  const qty = useListField(order, 'items', row, 'qty');

  return (
    <div>
      <input
        value={title.value}
        onChange={event => title.change(event.target.value)}
        onBlur={title.blur}
      />
      <input
        type="number"
        value={qty.value}
        onChange={event => qty.change(event.target.valueAsNumber)}
        onBlur={qty.blur}
      />
      <button type="button" onClick={onRemove}>
        ×
      </button>
      {title.error && <span role="alert">{title.error}</span>}
    </div>
  );
}
```

В значениях формы теперь есть строки:
`{ customer, email, comment, items: [{ title, qty }] }`. `submit` проверяет
их вместе с полями.

## 8. Сохранённые данные

Чтобы редактировать сохранённый заказ, передайте его в `reset`. Значения
становятся новыми начальными, поэтому форма не считается изменённой, пока
пользователь что-нибудь не поменяет, а последующий `reset()` возвращает к
ним, а не к пустой форме.

```ts
sample({
  clock: loadOrderFx.doneData,
  fn: saved => ({
    values: { customer: saved.customer, email: saved.email },
    lists: { items: saved.items },
  }),
  target: order.reset,
});
```

## 9. Тесты

Форма тестируется без React и без браузера: запускайте события в scope,
подменяйте эффект и читайте, что было отправлено.

```ts
import { allSettled, fork } from 'effector';
import { expect, test } from 'vitest';

test('a valid form is sent with its rows', async () => {
  const sent: OrderValues[] = [];
  const scope = fork({
    handlers: [
      // проверка адреса тоже подменяется: тест не делает запросов
      [checkEmailFx, () => null],
      [
        placeOrderFx,
        (values: OrderValues) => {
          sent.push(values);

          return { emailError: null };
        },
      ],
    ],
  });

  await allSettled(order.change, {
    scope,
    params: { field: 'customer', value: 'Ann' },
  });
  await allSettled(order.change, {
    scope,
    params: { field: 'email', value: 'ann@example.com' },
  });
  await allSettled(order.lists.items.append, {
    scope,
    params: { values: { title: 'Tea', qty: 2 } },
  });
  await allSettled(order.submit, { scope, params: {} });

  expect(sent).toEqual([
    {
      customer: 'Ann',
      email: 'ann@example.com',
      comment: '',
      items: [{ title: 'Tea', qty: 2 }],
    },
  ]);
});
```

## Что дальше

- [Формы](./forms) — справочник: все юниты, режимы валидации, схема всей
  формы, несколько экземпляров одной формы
- [`apps/form`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/form) — эта форма со стилями и тестами
