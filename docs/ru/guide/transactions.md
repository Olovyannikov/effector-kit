# Несколько моделей в одном действии

::: tip Как выбрать действие
Для синхронного изменения нескольких коллекций в Effector 23.5+ подходит [`perform`](#через-perform). Для цепочки запросов см. [`createAsyncAction`](#long-transaction). Если у каждого запуска должно быть своё состояние на экране, создайте временный экземпляр модели через [`spawn`](./models#setup-effect).
:::

## Задача

Одно действие пользователя часто меняет сразу несколько коллекций, а потом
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

// Запись: три изменения в двух коллекциях.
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

## Через `perform` {#через-perform}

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
  если в нём всё ещё это значение.
- **`action` синхронный.** Асинхронный шаг — эффект в `target`, а то, что
  идёт после него, — ещё один `perform` на его `done` или `fail`, как выше.

Когда сценарий — цепочка из нескольких запросов с решением после каждого,
[`createAsyncAction`](https://github.com/AlexeyDuybo/effector-action#createasyncaction)
из `effector-action` позволяет записать его одной `async`-функцией с
`try`/`catch`. Это отдельный пакет, и его цели тоже принимают один вызов за
такт.

## Долгая транзакция {#long-transaction}

`perform` покрывает одно синхронное действие. Транзакцию, которая идёт во
времени — несколько запросов, решение после каждого шага, транзакция внутри
транзакции, — пишут на
[`createAsyncAction`](https://github.com/AlexeyDuybo/effector-action#createasyncaction)
из `effector-action`. Как и `perform`, он объявляет, что читает и что
вызывает, а вызовы работают и после `await`.

Оформление заказа: проверить остатки, зарезервировать каждый товар, оплатить
и записать заказ. Если любой шаг не удался, всё сделанное до него отменяется
в обратном порядке. Оплата — самостоятельная транзакция, с двумя запросами и
своей отменой; оформление вызывает её как одну из своих целей.

```ts
const reserved =
  (by: number) => (state: { left: number; reserved: number }) => ({
    ...state,
    reserved: state.reserved + by,
  });

// Вложенная транзакция: два запроса и своя отмена. Тип указан вручную: у эффекта
// действия ошибка имеет тип `unknown`, и без этого цель теряет тип результата.
const payFx = createAsyncAction({
  target: { authorizeFx, captureFx, voidFx },
  fn: async (target, amount: number) => {
    const authorization = await target.authorizeFx(amount);

    try {
      await target.captureFx(authorization);

      return authorization;
    } catch (error) {
      // Оплата отменяет собственный шаг и сообщает о неудаче наверх.
      await target.voidFx(authorization);

      throw error;
    }
  },
}) as Effect<number, string>;

const checkoutFx = createAsyncAction({
  source: { stock: Stock.$instances },
  target: {
    reserveFx,
    releaseFx,
    payFx,
    stockUpdated: Stock.update,
    orderCreated: Orders.create,
  },
  fn: async (target, getSource, cart: Cart) => {
    // Что отменить, если следующий шаг не удастся.
    const undo: (() => Promise<void>)[] = [];

    try {
      // Проверка до первых изменений.
      const { stock } = await getSource();

      if (cart.items.some(item => (stock[item]?.left ?? 0) < 1)) {
        throw new Error('Out of stock');
      }

      for (const item of cart.items) {
        await target.reserveFx(item);
        // Изменение в модели данных — тоже шаг транзакции со своей отменой.
        target.stockUpdated({ id: item, data: reserved(+1) });
        undo.push(async () => {
          await target.releaseFx(item);
          target.stockUpdated({ id: item, data: reserved(-1) });
        });
      }

      // Вложенная транзакция — обычный эффект среди целей.
      const payment = await target.payFx(cart.total);

      target.orderCreated({
        id: payment,
        data: { items: cart.items, payment },
      });

      return payment;
    } catch (error) {
      // Откатывается каждый шаг, даже если какой-то из них упал.
      for (const step of undo.reverse()) {
        try {
          await step();
        } catch (undoError) {
          console.error(undoError);
        }
      }

      throw error;
    }
  },
});
```

Самой транзакции модель не нужна: то, что нужно отменить, — обычная
переменная обработчика, а остальное приложение видит один эффект —
`checkoutFx.done`, `checkoutFx.fail`, `checkoutFx.pending`.

Цель вызывается один раз за такт, поэтому товары резервируются по очереди;
несколько запросов сразу — это один эффект, принимающий список.

### Показать ход транзакции

Когда транзакция всегда одна, её шаг — обычный стор среди целей:

```ts
target: { $step, reserveFx, payFx },
// ...
target.$step('paying');
```

Когда транзакций несколько одновременно и у каждой есть состояние, которое
нужно показать, состояние принадлежит экземпляру.
[Эффект, который владеет экземпляром](./models#setup-effect), поднимает
его на время транзакции и убирает в конце
([как это работает](./models#setup-effect-how)):

```ts
import { model, spawn } from '@effector-tools/models'

type Step = 'reserving' | 'paying' | 'rolling back';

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

// Эффект владеет экземпляром: поднимает его на время транзакции и убирает в конце.
const visibleCheckoutFx = spawn(Checkouts, async (run, cart: Cart) => {
  const undo: (() => Promise<unknown>)[] = [];

  try {
    // Здесь товары можно резервировать параллельно.
    const reservations = await Promise.allSettled(
      cart.items.map(async item => {
        await run.instance.call(() => reserveFx(item));
        undo.push(() => run.instance.call(() => releaseFx(item)));
      }),
    );

    if (reservations.some(result => result.status === 'rejected')) {
      throw new Error('Reservation failed');
    }

    run.stepChanged('paying');

    return await run.instance.call(() => payFx(cart.total));
  } catch (error) {
    run.stepChanged('rolling back');

    // Откатывается каждый шаг, даже если какой-то из них упал.
    for (const step of undo.reverse()) {
      try {
        await step();
      } catch (undoError) {
        console.error(undoError);
      }
    }

    throw error;
  }
});
```

- `Checkouts.instances.$state` — список транзакций, которые идут сейчас, каждая со
  своим шагом; когда транзакция закончилась, её экземпляра и юнитов нет, а с
  `serialize: 'ignore'` в снимок от неё ничего не попадает
- `run.stepChanged` меняет шаг. Внешние эффекты вызывают через `run.instance.call`,
  который сохраняет scope после `await`
- вложенный `payFx` — тот же эффект, что выше: два способа сочетаются
- ограничения «один вызов за такт» здесь нет, поэтому товары резервируются
  параллельно

Так оформляется заказ в примере [«Заказ еды»](./examples#заказ-еды):
оплата там — вложенная транзакция со своим экземпляром.

Оба способа — паттерн «сага», а не изоляция. Другой код может менять те же
модели, пока транзакция идёт, а отмена, которая сама не удалась, оставит
состояние откатанным наполовину — обрабатывайте это в обработчике так, как
требует задача.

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
  экземпляре доски: [модель](./models#setup) пишет и откатывает внутри
  него, как в примере [заметок](./examples#заметки-оптимистичное-создание).
- **Источник правды — сервер.** Для денег, остатков и всего, где показать
  неверное значение хуже, чем показать индикатор, записывайте ответ сервера
  через `set` или `upsert`, когда запрос завершён.
- **Откат может быть грубым.** Если «карточка вернулась в конец колонки»
  приемлемо, первый вариант — уже решение.
