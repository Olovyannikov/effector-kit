# Несколько моделей в одном действии

::: tip Коротко
В `@effector-tools/models` нет `transaction`, и она не планируется:
[`perform`](https://effector.dev/ru/api/effector/perform/) из ядра Effector
уже даёт то, что дала бы она для одного синхронного действия, а транзакция,
которая идёт во времени, записывается как [процесс](#long-transaction). На
странице — задача, оба решения и почему отдельный примитив рассмотрели и
отбросили.
:::

## Задача

Одно действие пользователя часто меняет сразу несколько моделей, а потом
подтверждается сервером. Карточку доски перетащили в другую колонку: у
карточки новая колонка, старая колонка потеряла карточку, новая её получила.
Интерфейс должен поменяться сразу и вернуться к прежнему, если сервер
отказал.

### Через `sample`

```ts
interface Move {
  card: string;
  from: string;
  to: string;
}

const without = (card: string) => (column: Column) => ({
  ...column,
  cardIds: column.cardIds.filter(id => id !== card),
});
const withCard = (card: string) => (column: Column) => ({
  ...column,
  cardIds: [...column.cardIds, card],
});

// Запись: три изменения в двух моделях.
sample({
  clock: cardMoved,
  fn: ({ card, to }) => ({ id: card, data: { columnId: to } }),
  target: Cards.update,
});
sample({
  clock: cardMoved,
  fn: ({ card, from }) => ({ id: from, data: without(card) }),
  target: Columns.update,
});
sample({
  clock: cardMoved,
  fn: ({ card, to }) => ({ id: to, data: withCard(card) }),
  target: Columns.update,
});
sample({ clock: cardMoved, target: moveCardFx });

// Откат: те же три изменения в обратную сторону.
sample({
  clock: moveCardFx.fail,
  fn: ({ params: { card, from } }) => ({ id: card, data: { columnId: from } }),
  target: Cards.update,
});
sample({
  clock: moveCardFx.fail,
  fn: ({ params: { card, to } }) => ({ id: to, data: without(card) }),
  target: Columns.update,
});
sample({
  clock: moveCardFx.fail,
  fn: ({ params: { card, from } }) => ({ id: from, data: withCard(card) }),
  target: Columns.update,
});
```

Это работает, и тест в репозитории выполняет ровно этот код. Чем он
неудобен:

- **Откат неточен.** Он зеркалит запись, поэтому карточка возвращается в
  свою колонку, но не на своё место: была первой, вернулась последней.
- **Запись может примениться частично.** Если карточки уже нет,
  `Cards.update` сообщает `missed`, а обе колонки всё равно меняются: колонка
  теперь ссылается на карточку, которой нет.
- **Семь `sample` на одно действие**, а запись и откат приходится держать
  согласованными вручную.

## Через `perform`

`perform` (Effector 23.5.0 и новее) описывает одно синхронное действие
функцией: она читает `source`, принимает решение и вызывает юниты из
`target`. Вызовы собираются и применяются вместе, когда функция завершилась,
— или не применяются вовсе, если она вышла раньше или бросила исключение.

```ts
interface Request extends Move {
  /** Списки колонок до переноса — для отката. */
  before: { from: string[]; to: string[] };
}

const moveCardFx = createEffect<Request, void>(/* ... */);

// Запись: всё или ничего. Чего-то нет — действие не делает ничего.
const cardMoved = perform({
  source: { cards: Cards.$instances, columns: Columns.$instances },
  target: { card: Cards.update, columns: Columns.upsert, moveCardFx },
  action: (target, { cards, columns }, { card, from, to }: Move) => {
    const source = columns[from];
    const destination = columns[to];

    if (!cards[card] || !source || !destination) return;

    target.card({ id: card, data: { columnId: to } });
    target.columns([
      { id: from, data: { cardIds: source.cardIds.filter(id => id !== card) } },
      { id: to, data: { cardIds: [...destination.cardIds, card] } },
    ]);
    target.moveCardFx({
      card,
      from,
      to,
      before: { from: source.cardIds, to: destination.cardIds },
    });
  },
});

// Откат: прежние списки возвращаются как были.
perform({
  clock: moveCardFx.fail,
  source: { cards: Cards.$instances, columns: Columns.$instances },
  target: { card: Cards.update, columns: Columns.upsert },
  action: (target, { cards, columns }, { params }) => {
    const { card, from, to, before } = params;

    if (cards[card]) target.card({ id: card, data: { columnId: from } });

    target.columns(
      [
        { id: from, data: { cardIds: before.from } },
        { id: to, data: { cardIds: before.to } },
      ].filter(({ id }) => columns[id] !== undefined),
    );
  },
});
```

Те же два теста выполняют этот код, и обоих недостатков нет:

- **Всё или ничего.** Действие проверяет нужное по `source` и выходит до
  первого вызова. Ничего не пишется, запрос не уходит.
- **Точный откат.** Запрос несёт списки, какими они были, поэтому карточка
  возвращается на своё место.
- **Два юнита вместо семи.** Запись — одна функция, откат — другая, обе
  читаются сверху вниз.

О чём помнить:

- **Цель вызывается один раз за действие.** Поэтому две колонки — это один
  вызов `upsert` со списком, а не два вызова `update`.
- **Откат возвращает значение целиком.** Если список колонки кто-то поменял,
  пока шёл запрос, это изменение пропадёт. Чтобы его не терять, передайте
  рядом с `before` то, что действие записало, и возвращайте поле, только
  если в нём всё ещё это значение, — так поступает
  [`task`](./keyed-models#задачи) для `optimistic`.
- **`action` синхронный.** Асинхронный шаг — эффект в `target`, а то, что
  идёт после него, — ещё один `perform` на его `done` или `fail`, как выше.

Когда сценарий — цепочка из нескольких запросов с решением после каждого,
[`createAsyncAction`](https://github.com/AlexeyDuybo/effector-action#createasyncaction)
из `effector-action` позволяет записать его одной `async`-функцией с
`try`/`catch`. Это отдельный пакет, и его цели тоже принимают один вызов за
такт.

## Долгая транзакция {#long-transaction}

`perform` покрывает одно синхронное действие. Транзакция, которая идёт во
времени — несколько запросов, ветвление, решение после каждого шага,
транзакция внутри транзакции, — это процесс, а процесс записывают как
[эффект, который владеет экземпляром](./keyed-models#setup-effect).

Оформление заказа: проверить остатки, параллельно зарезервировать каждый
товар, оплатить и записать заказ. Если любой шаг не удался, всё сделанное до
него отменяется в обратном порядке.

Оплата — самостоятельная транзакция, с двумя запросами и своей отменой:

```ts
const Payments = model(
  () => {
    const stepChanged = createEvent<'authorizing' | 'capturing'>();
    const $step = createStore<'authorizing' | 'capturing'>('authorizing').on(
      stepChanged,
      (_, step) => step,
    );

    return { step: $step, stepChanged };
  },
  { serialize: 'ignore' },
);

const payFx = Payments.effect(async (run, amount: number) => {
  const authorization = await run.call(() => authorizeFx(amount));

  try {
    run.api.stepChanged('capturing');
    await run.call(() => captureFx(authorization));

    return authorization;
  } catch (error) {
    // Оплата отменяет собственный шаг и сообщает о неудаче наверх.
    await run.call(() => voidFx(authorization));

    throw error;
  }
});
```

Оформление вызывает её как один из своих шагов:

```ts
type Step = 'reserving' | 'paying' | 'placing' | 'rolling back';

const Checkouts = model(
  () => {
    const stepChanged = createEvent<Step>();
    // Временное состояние: существует, только пока транзакция идёт.
    const $step = createStore<Step>('reserving').on(
      stepChanged,
      (_, step) => step,
    );

    return { step: $step, stepChanged };
  },
  { serialize: 'ignore' },
);

interface Cart {
  items: string[];
  total: number;
}

const checkoutFx = Checkouts.effect(async (run, cart: Cart) => {
  // Что отменить, если следующий шаг не удастся.
  const undo: (() => Promise<unknown>)[] = [];

  try {
    // Проверка до первых изменений: читается состояние другой модели.
    const stock = await run.read(Stock.$instances);

    if (cart.items.some(item => (stock[item]?.left ?? 0) < 1)) {
      throw new Error('Out of stock');
    }

    // Разветвлённый шаг: товары резервируются параллельно.
    const reservations = await Promise.allSettled(
      cart.items.map(async item => {
        await run.call(() => reserveFx(item));
        undo.push(() => run.call(() => releaseFx(item)));

        // Изменение в модели данных — тоже шаг транзакции со своей отменой.
        await run.call(() =>
          Stock.update({
            id: item,
            data: state => ({ ...state, reserved: state.reserved + 1 }),
          }),
        );
        undo.push(() =>
          run.call(() =>
            Stock.update({
              id: item,
              data: state => ({ ...state, reserved: state.reserved - 1 }),
            }),
          ),
        );
      }),
    );

    if (reservations.some(result => result.status === 'rejected')) {
      throw new Error('Reservation failed');
    }

    // Вложенная транзакция: у неё свой экземпляр и своя отмена.
    run.api.stepChanged('paying');

    const payment = await run.call(() => payFx(cart.total));

    run.api.stepChanged('placing');
    await run.call(() =>
      Orders.create({ id: payment, data: { items: cart.items, payment } }),
    );

    return payment;
  } catch (error) {
    run.api.stepChanged('rolling back');

    for (const step of undo.reverse()) {
      await step();
    }

    throw error;
  }
});
```

Что здесь даёт экземпляр:

- **Временное состояние.** `$step` существует, только пока транзакция идёт,
  и экран показывает его из `Checkouts.$instances`. То, что никому не нужно
  видеть, — обычная переменная обработчика, как `undo`. Когда эффект
  завершился, экземпляра и его юнитов нет; с `serialize: 'ignore'` в снимок от
  него ничего не попадает.
- **Вызовы в scope запуска.** `run.call` выполняет функцию в scope эффекта в
  любой момент, в том числе после `await`: запросы, события других моделей,
  вложенная транзакция. `run.read` читает любой стор.
- **Вложенность.** `payFx` — обычный эффект со своим экземпляром. Пока он
  идёт, видны обе транзакции — каждая в своей коллекции, каждая со своим
  состоянием. Сбой вложенной приходит во внешнюю исключением уже после того,
  как вложенная отменила собственные шаги.
- **Остальное приложение видит один эффект.** `checkoutFx.done` и
  `checkoutFx.fail` используются в `sample` как обычно.

Чего это не даёт: это паттерн «сага», а не изоляция. Другой код может менять
те же модели, пока транзакция идёт, а отмена, которая сама не удалась,
оставит состояние откатанным наполовину — обрабатывайте это в обработчике
так, как требует задача.

## Почему не примитив `transaction`

Сначала была набросана отдельная функция:

```ts
const cardMove = transaction({
  models: { cards: Cards, columns: Columns },
  write: ({ cards, columns }, { card, from, to }: Move) => {
    cards.update(card, { columnId: to });
    columns.update(from, without(card));
    columns.update(to, withCard(card));
  },
  effect: moveCardFx,
});
```

Она проверяла бы записи до применения и откатывала их по полям. В сравнении
с `perform`:

| | `perform` | `transaction` |
| --- | --- | --- |
| Всё или ничего на старте | да: ранний выход или исключение | да |
| Откат | пишется руками, около десяти строк | автоматический, по полям |
| Где живёт | ядро Effector | ещё один API этого пакета |
| С чем работает | с любыми юнитами | только с моделями |
| Удаление с каскадом по связям | пишется руками | тоже не восстановить |

Единственный выигрыш — автоматический откат, а стоит он нового понятия со
своими правилами: черновики, конфликты, что несёт ошибка. Этого мало. Если
откат по полям понадобится в нескольких приложениях, небольшой помощник,
который строит такой откат, — лучший кандидат, чем примитив.

## Нужна ли оптимистичная запись вообще

Часто нет.

- **Изменение живёт в одном экземпляре.** Храните порядок карточек в одном
  экземпляре доски — и хватит [`task`](./keyed-models#задачи) с `optimistic`.
- **Источник правды — сервер.** Для денег, остатков и всего, где показать
  неверное значение хуже, чем показать индикатор, записывайте ответ сервера
  через `set` или `upsert`, когда запрос завершён.
- **Откат может быть грубым.** Если «карточка вернулась в конец колонки»
  приемлемо, первый вариант — уже решение.
