# Модели

Юниты Effector статичны: они создаются один раз, на уровне модуля. Спискам
карточек, вкладок, чатов или строк формы нужна одна и та же логика много раз,
и живёт она столько, сколько живут данные. `@effector-tools/models` даёт этой
логике место и построен вокруг одной цели: **вести себя как обычные юниты
Effector**.

**Модель** — это юниты Effector, объединённые по смыслу: сторы, события,
эффекты и `sample`, описанные один раз функцией и создаваемые во время работы.
У каждого экземпляра свои юниты, и живёт он под своим id. Снаружи экземпляра
видно только то, что функция вернула.

Если экземпляры — простые данные: тысячи строк, нормализованный ответ
бэкенда, — храните их в [коллекции](./collections): значения одной формы без
юнитов на экземпляр, со связями и линзами над ними.

Почему всё устроено именно так, объясняет страница [Как это
устроено](./design). Все экспорты с сигнатурами и граничными случаями — в
[справочнике по API](./api), типовые задачи — в [рецептах](./recipes). Если вы
переходите с [`@effector-kit/models`](https://github.com/movpushmov/effector-kit),
из которой вырос этот пакет, смотрите [руководство по переходу](./keyed-migration).

## Установка

```bash
pnpm add @effector-tools/models effector
# React bindings
pnpm add effector-react react
# Solid bindings
pnpm add effector-solid solid-js
# Vue bindings
pnpm add effector-vue vue
```

До версии 0.2.4 включительно пакет публиковался как `@olovyannikov/effector-models`; API
тот же, изменилось только имя.

## Описание модели {#setup}

`model` принимает функцию, которая описывает один экземпляр: внутри любые
юниты и логика, а снаружи — только то, что функция вернула, интерфейс.

```ts
import { model } from '@effector-tools/models';

const Submission = model(() => {
  const submit = createEvent<string>();
  const reset = createEvent();
  const $submitted = createStore(false);
  const submitFx = createEffect((by: string) => {});
  const unsubmitFx = createEffect(() => {});
  const $pending = combine(
    submitFx.pending,
    unsubmitFx.pending,
    (submitting, unsubmitting) => submitting || unsubmitting,
  );

  sample({ clock: submit, target: submitFx });
  sample({ clock: reset, target: unsubmitFx });
  $submitted.on(submitFx.done, () => true).on(unsubmitFx.done, () => false);

  // Интерфейс: больше снаружи ничего не видно.
  return { $submitted, $pending, submit, reset };
});
```

Функция — это описание: она выполняется, когда появляется экземпляр. Одно
описание работает и в одном экземпляре, и по id, и логика в обоих
случаях одна:

```ts
// Один экземпляр: обычные юниты, созданные здесь.
const submission = Submission.single('submission');
submission.submit('me');

// Экземпляры по id.
const Submissions = Submission.keyed('submissions');

Submissions.create(['a', 'b']);
Submissions.events.submit({ id: 'a', payload: 'me' }); // из статического графа
Submissions.instance('a').$pending; // юниты одного экземпляра
```

`model` возвращает модель с её экземплярами — `single` и `keyed` нужны, чтобы запустить
то же описание ещё раз, например внутри другого. Вторым аргументом идут
параметры:

| Параметр | Тип | Описание |
| --- | --- | --- |
| `name` | `string` | уникальное имя: из него строятся sid модели |
| `serialize` | `'ignore'` | не сериализовать экземпляры: их id и состояния. Для того, что живёт только пока работает приложение, — запусков эффекта, открытых диалогов |
| `destroyOnDelete` | `boolean` | уничтожать юниты экземпляра, когда его удаляют. По умолчанию `true` |

Экземплярам нужны sid, и берутся они из одного из двух мест:

```ts
// 1. Из имени, как у любой модели.
const Submissions = model(
  () => {
    // ...
  },
  { name: 'submissions' },
);

// 2. От плагина Effector, когда пакет указан в его `factories`.
const Submissions = model(() => {
  // ...
});
```

::: code-group

```json [Babel]
{ "plugins": [["effector/babel-plugin", { "factories": ["@effector-tools/models"] }]] }
```

```json [SWC (.swcrc)]
{
  "jsc": {
    "experimental": {
      "plugins": [["@effector/swc-plugin", { "factories": ["@effector-tools/models"] }]]
    }
  }
}
```

```js [Next.js]
// next.config.js
module.exports = {
  experimental: {
    swcPlugins: [['@effector/swc-plugin', { factories: ['@effector-tools/models'] }]],
  },
};
```

:::

Версия `@effector/swc-plugin` зависит от версии `@swc/core`: выберите её по
[таблице плагина](https://github.com/effector/swc-plugin#installation) и
закрепите обе. Пакет проверяется с `@swc/core` 1.16 и плагином 2.0, а также
с Babel-плагином effector 23.


Плагин (Babel или SWC) оборачивает каждый вызов `model` и даёт ему
собственный sid, как любой фабрике; сторы, созданные внутри функции, тоже
получают sid, поэтому состояние экземпляров сериализуется без `sid`,
написанного руками.

Экземплярам с `serialize: 'ignore'` не нужно ни то, ни другое. Иначе, без имени
и без плагина, экземпляров нет: чтение `create`, `$instances` и остального бросает
ошибку, которая это объясняет, а `single(name)` и `keyed(name)` работают
по-прежнему.

| Свойство модели | Тип | Поведение |
| --- | --- | --- |
| `$ids` | `Store<string[]>` | id в порядке создания экземпляров |
| `$instances` | `Store<Record<id, state>>` | состояния всех экземпляров по id; состояние — значения сторов интерфейса. Для списков, фильтров и сводных значений. Экземпляр, который не менялся, сохраняет ссылку. |
| `create` | `EventCallable<string \| readonly string[]>` | создаёт экземпляры с этими id; существующий пропускается |
| `delete` | `EventCallable<string \| readonly string[]>` | удаляет экземпляры из модели; каждый узнаёт об этом по `deleted` из своего описания, после чего его юниты уничтожаются |
| `deleted` | `Event<string[]>` | факт: id, которые были в модели и удалены |
| `instance(id)` | интерфейс | юниты одного экземпляра: их создаёт `create` или первое чтение id из `fork({ values })`, дальше они в кэше. После `delete` юниты уничтожаются, и следующее чтение создаёт новые |
| `events.<имя>` | `EventCallable<{ id, payload }>` | событие или эффект интерфейса с адресом, как у события экземпляра в [коллекции](./collections#collection): один id или несколько. Принимает и список вызовов, у каждого свой payload. Id, которого нет в модели, игнорируется |
| `emitted.<имя>` | `Event<{ id, payload }>` | событие интерфейса, когда оно срабатывает внутри экземпляров: [события экземпляров](#setup-emitted) |
| `at(id)` | `{ $state, events }` | один экземпляр по id из стора или по строке: [один экземпляр по id из стора](#setup-at) |
| `destroy(id)` | `(id) => void` | уничтожает юниты экземпляра вручную: при `destroyOnDelete: false` |

Функция получает то, что известно о её экземпляре:

```ts
const Timer = model(({ id, deleted }) => {
  const start = createEvent();
  const stopFx = createEffect(() => {});
  const $running = createStore(false).on(start, () => true);

  // Экземпляр сам останавливает свой процесс, когда его удаляют.
  sample({ clock: deleted, source: $running, filter: Boolean, target: stopFx });

  return { start, $running };
});
```

- `id` — id экземпляра в модели, у единственного экземпляра `null`
- `deleted` — экземпляр удаляют из модели: командой `delete` или потому,
  что завершился эффект, который им владеет. Здесь останавливают запросы, таймеры и
  подписки; откат сюда не кладут — событие срабатывает и при успехе
- `$active` — экземпляр есть в модели в текущем scope; им ограничивают
  подписку на событие снаружи, см. [Ограничения](#ограничения)

### Один экземпляр по id из стора {#setup-at}

Экран часто работает с одним экземпляром, id которого лежит в сторе: заказ
ресторана из маршрута, выбранная заметка. `at` даёт этот экземпляр как
отдельные юниты — его состояние и его события без id:

```ts
const currentOrder = Orders.at($restaurant);

currentOrder.$state; // Store<{ dishes, total } | null>

sample({ clock: dishChosen, target: currentOrder.events.dishAdded });
```

- id — стор `string | null` или строка-константа: `Bookings.at('current')`
- `$state` — `null`, пока id `null` или такого экземпляра нет
- событие уходит в экземпляр, чей id в сторе в момент вызова. При `null`
  вызов теряется; коллекция сообщает об отсутствующем id в `missed`, как для
  любого события экземпляра. Доходит каждый вызов, и несколько за один такт
- алиас работает вместо id, как в остальных командах коллекции
- `at` вызывают на уровне модуля, как `lens`; составной id собирает
  приложение — `combine($restaurant, $dish, dishId)`
- в компоненте тот же экземпляр читают через `useModel(Orders, id)`

`at` есть и у модели, и у [коллекции](./collections#collection).

### События экземпляров {#setup-emitted}

`events` несёт вызовы внутрь экземпляров. Обратный путь — `emitted`: на
каждое срабатывание события любого экземпляра `emitted.<имя>` получает id
этого экземпляра и payload. Это обычное событие для статического графа:

```ts
const Note = model(() => {
  const save = createEvent();
  const saveFx = createEffect(() => {});
  const saved = saveFx.done;

  sample({ clock: save, target: saveFx });

  return { save, saved };
});

const Notes = Note.keyed('notes');

sample({
  clock: Notes.emitted.saved,
  fn: ({ id }) => `Заметка ${id} сохранена`,
  target: notifyFx,
});
```

- здесь все события интерфейса, вызываемые и производные. Вызываемое
  событие приходит сюда, кто бы его ни вызвал: `events`, `instance(id)` или
  `sample` внутри экземпляра
- эффектов и сторов здесь нет. То, что должно быть слышно снаружи,
  возвращают событием: `saved: saveFx.doneData`; состояние читают из
  `$instances`
- одно срабатывание в экземпляре — одно срабатывание `emitted`, в том scope,
  где оно случилось. Событие, вызванное для нескольких id, срабатывает по
  разу на каждый
- экземпляры [`effect`](#setup-effect) и [`spawn`](#setup-spawn) сообщают
  под своими служебными id, как в `$ids`

### В компоненте {#setup-component}

`useModel` отдаёт один экземпляр: значения сторов его интерфейса и его
события и эффекты под теми же именами. Для id, которого нет в модели, он
возвращает `null`:

```tsx
import { useModel } from '@effector-tools/models/react';

function FileRow({ id }: { id: string }) {
  const file = useModel(Files, id);

  if (!file) return null;

  return (
    <li>
      {file.name}
      <button disabled={file.loading} onClick={() => file.start()}>
        Скачать
      </button>
    </li>
  );
}
```

- компонент подписан на свой экземпляр: запись в другой его не перерисовывает
- событие вызывается со своим payload и попадает в этот экземпляр; вызов
  эффекта ничего не возвращает
- `null` закрывает момент, когда id ещё в пропсах, а экземпляр уже удалён:
  рендер не читает и не создаёт для него юниты
- для `effector-solid` и `effector-vue` такой же хук есть в
  `@effector-tools/models/solid` и `/vue`: он возвращает accessor или
  `computed`, и id может быть реактивным

Хук читает `$instances`, поэтому в нём только сторы и вызываемые юниты
интерфейса. За остальным — производным событием, вложенной моделью —
обращаются к `Files.instance(id)`, а его юниты привязывают через `useUnit`,
когда компоненту нужна более узкая подписка. `instance(id)` только читает
юниты, которые для id сделал `create`, — рендер ничего не создаёт. Юниты id,
пришедшего из `fork({ values })`, создаются при первом чтении — один раз на
процесс, дальше из кэша. После `delete` юниты уничтожаются; чтение id создаёт
новые, поэтому компонент, который ещё держит id, не получает ошибку.

Каждый экземпляр работает сам по себе: два экземпляра могут одновременно
ждать свои эффекты, у каждого свой `$pending`.

### Эффект, который владеет экземпляром {#setup-effect}

Экземпляр может жить ровно столько, сколько работает эффект. `effect`
модели создаёт такой эффект: на каждый вызов поднимается свой экземпляр,
обработчик работает с ним, а когда эффект завершается — результатом или
ошибкой, — экземпляр удаляется, и его юниты уничтожаются.

```ts
const Confirmation = model(() => {
  const asked = createEvent<string>();
  const answered = createEvent<boolean>();
  const $question = createStore('').on(asked, (_, question) => question);

  return { question: $question, asked, answered };
});

const Confirmations = Confirmation.keyed('confirmations', {
  serialize: 'ignore',
});

const confirmFx = Confirmations.effect(async (run, question: string) => {
  run.api.asked(question);

  return run.once('answered'); // ждёт ответа снаружи
});
```

Пока эффект идёт, его экземпляр есть в `$ids` и `$instances`, как любой
другой. Эффект перестаёт быть чёрным ящиком с `pending`: у него есть
состояние, которое можно показать, и события, которыми ему можно ответить.

```ts
// Экран показывает открытые вопросы и отвечает через модель.
Confirmations.$instances; // { 'confirmations#1': { question: 'Delete “Groceries”?' } }
Confirmations.events.answered({ id, payload: true });

// Остальная логика видит обычный эффект.
sample({ clock: confirmFx.doneData, filter: Boolean, target: noteRemoved });
```

Обработчик получает `run`:

| Поле | Тип | Поведение |
| --- | --- | --- |
| `api.<имя>` | `(payload) => void \| Promise<Done>` | вызываемые события и эффекты экземпляра, привязанные к scope запуска: их вызывают и после `await` |
| `once(имя)` | `Promise<payload>` | следующее срабатывание события экземпляра |
| `signal` | `AbortSignal` | отменяется, когда экземпляр удаляют раньше, чем эффект завершился |
| `call(fn)` | `Promise<result>` | выполняет функцию в scope вызова в любой момент, в том числе после `await`: юниты других моделей, вложенные `effect` и `spawn` |

- несколько вызовов идут одновременно, у каждого свой экземпляр
- транзакция из нескольких шагов с отменой разобрана на странице
  [«Несколько моделей в одном действии»](./transactions#long-transaction):
  сама по себе она экземпляра не требует, а экземпляр добавляют, когда нужно
  показать её ход
- если экземпляр удалили снаружи — `Confirmations.delete(id)`, — ожидающий
  `once` завершается ошибкой с именем `AbortError`, и эффект падает, если
  обработчик её не перехватил
- `once` слышит только то, что сработало после его вызова
- юниты запуска уничтожаются в конце, поэтому память не растёт с числом
  вызовов; но поднять экземпляр стоит времени и памяти, так что это для
  процессов, а не для запроса, который вызывают в цикле

#### Свой ключ {#setup-effect-key}

По умолчанию id запуска делает модель, и он ничего не значит. Когда запуск
принадлежит чему-то — заказу ресторана, загрузке файла, — дайте ему этот
ключ: экземпляр живёт под ним и находится без поиска.

```ts
const placeOrderFx = Placements.effect(
  async (run, order: Order) => {
    // ...
  },
  { key: order => order.restaurant },
);

// Ход оформления текущего ресторана — по ключу.
const $progress = combine(
  Placements.$instances,
  $restaurant,
  (placements, restaurant) => placements[restaurant] ?? null,
);
```

- `key` получает параметры вызова и возвращает id экземпляра
- ключ, занятый в scope — экземпляром модели или другим запуском, — роняет
  эффект с ошибкой с именем `KeyTakenError`; экземпляр, который держит ключ,
  не трогается. Два одновременных вызова для одного ресторана — ошибка, а не
  две транзакции
- когда запуск завершился, ключ снова свободен
- один и тот же ключ в двух scope — два экземпляра: удаление в одном scope не
  останавливает запуск в другом

#### Как работает `effect` {#setup-effect-how}

`effect` возвращает обычный эффект Effector — с `done`, `fail` и `pending`,
пригодный для `sample`, подменяемый в `fork({ handlers })`. Отличие в том,
что происходит вокруг обработчика при каждом вызове:

1. **До обработчика.** Модель создаёт id, уникальный для вызова (или берёт
   заданный для него [ключ](#setup-effect-key)),
   создаёт с ним экземпляр и привязывает его юниты к scope вызова. С этого
   момента экземпляр есть в `$ids` и `$instances`.
2. **Обработчик работает** и получает экземпляр как `run`. `run.api` пишет в
   него без id, `run.once` ждёт его события, `run.call` вызывает всё
   остальное. Всё это работает и после `await`.
3. **После обработчика** — вернул он значение или бросил ошибку — экземпляр
   удаляется, и его юниты уничтожаются. Результат или ошибка идут дальше как
   `done` или `fail` эффекта.

Поэтому экземпляр существует ровно от начала вызова до его конца, а два
вызова одновременно — это два экземпляра.

Один и тот же процесс, записанный тремя способами, показывает, что `effect`
берёт на себя. Модель говорит, что у процесса видно снаружи:

```ts
// Что у идущего процесса видно снаружи.
const Checkouts = model(
  () => {
    const stepChanged = createEvent<Step>();
    const $step = createStore<Step>('reserving').on(
      stepChanged,
      (_, step) => step,
    );

    return { step: $step, stepChanged };
  },
  { serialize: 'ignore' },
);
```

Руками это эффект, который сам делает все три шага:

```ts
// 1. Руками: обычный эффект, который сам заводит и удаляет экземпляр.
let runs = 0;

const byHandFx = createEffect(async (cart: Cart) => {
  const id = `checkout-${(runs += 1)}`;
  // После первого `await` обработчик теряет scope, поэтому всё, что понадобится
  // позже, привязывается к нему заранее.
  const remove = scopeBind(Checkouts.delete, { safe: true });
  const stepChanged = scopeBind(Checkouts.events.stepChanged, { safe: true });
  const pay = scopeBind(payFx, { safe: true });

  Checkouts.create(id);

  try {
    await reserveFx(cart.item);
    stepChanged({ id, payload: 'paying' });

    return await pay(cart.total);
  } finally {
    remove(id);
  }
});
```

С `effect` остаётся только сам процесс:

```ts
// 2. `effect`: то же самое, но id, экземпляр и scope — забота модели.
const checkoutFx = Checkouts.effect(async (run, cart: Cart) => {
  await run.call(() => reserveFx(cart.item));
  run.api.stepChanged('paying');

  return run.call(() => payFx(cart.total));
});
```

А когда от процесса ничего не нужно показывать и отвечать ему не нужно,
экземпляр не нужен вовсе — хватит
[`createAsyncAction`](https://github.com/AlexeyDuybo/effector-action#createasyncaction)
из `effector-action` или обычного эффекта:

```ts
// 3. Без экземпляра: когда ход процесса показывать не нужно.
const plainFx = createAsyncAction({
  target: { reserveFx, payFx },
  fn: async (target, cart: Cart) => {
    await target.reserveFx(cart.item);

    return target.payFx(cart.total);
  },
});
```

| | Руками | `effect` | Без экземпляра |
| --- | --- | --- | --- |
| Id, `create` и `delete` | пишутся руками | делает модель | не нужны |
| Вызовы после `await` | `scopeBind` на каждый юнит, заранее | `run.api`, `run.call` | `target` |
| Состояние идущего вызова | в `$instances` | в `$instances` | только `pending` |
| Ответ снаружи | руками | `run.once` | нет |

Первые два ведут себя одинаково — тест в репозитории прогоняет оба через
один сценарий.

#### С Farfetched и effector-refetch {#setup-effect-queries}

Эффект, созданный через `effect`, — как и эффект, вызывающий `spawn`, —
обычный эффект, поэтому библиотеки удалённых операций принимают его как свой
сайд-эффект. И [Farfetched](https://ff.effector.dev), и
[effector-refetch](https://olovyannikov.github.io/effector-refetch/)
принимают `effect`:

```ts
import { createMutation as createFarfetchedMutation } from '@farfetched/core';
import { createMutation, createQuery, invalidate } from 'effector-refetch';

// Farfetched: мутация со статусом, повторами и всем остальным, что он умеет.
const checkoutMutation = createFarfetchedMutation({ effect: checkoutFx });

// effector-refetch: после оформления список заказов загружается заново.
const fetchOrdersFx = createEffect<void, string[]>();
const ordersQuery = createQuery({ effect: fetchOrdersFx });
const checkout = createMutation({ effect: checkoutFx });

invalidate({ on: checkout, refetch: ordersQuery });
```

Одно другому не мешает. Библиотека запросов даёт статус, повторы, кэш и
инвалидацию операции; экземпляр даёт состояние каждого идущего запуска и
события, которыми ему отвечают. Пока `checkoutMutation.$pending` равен
`true`, `Checkouts.$instances` показывает, на каком шаге оформление.

#### Запрос внутри модели {#setup-queries-inside}

Работает и наоборот: запрос можно создать внутри описания, и тогда у каждого
экземпляра он свой.

```ts
// Farfetched: у каждого экземпляра свой запрос — свои данные, статус и ошибка.
const Products = model(
  ({ id }) => {
    const detailsQuery = createFarfetchedQuery({
      // Имя даёт сторам запроса sid; id экземпляра к ним добавит модель.
      name: 'details',
      effect: attach({ effect: fetchDetailsFx, mapParams: () => id ?? '' }),
    });

    return {
      details: detailsQuery.$data,
      loading: detailsQuery.$pending,
      failed: detailsQuery.$failed,
      load: detailsQuery.start,
    };
  },
  { name: 'queries-products' },
);

// effector-refetch: то же с его запросом.
const Articles = model(
  ({ id }) => {
    const detailsQuery = createQuery({
      effect: attach({ effect: fetchDetailsFx, mapParams: () => id ?? '' }),
    });

    return {
      details: detailsQuery.$data,
      loading: detailsQuery.$pending,
      load: detailsQuery.start,
    };
  },
  { name: 'queries-articles' },
);
```

- `Products.events.load({ id })` запускает запрос одного экземпляра;
  `Products.$instances` хранит данные, статус и ошибку каждого
- ответы приходят независимо, а удалённый экземпляр забирает свой запрос с
  собой
- у сторов запроса Farfetched есть sid, а модель добавляет к ним id
  экземпляра: данные каждого экземпляра сериализуются и возвращаются из
  `fork({ values })` без запроса

Цена — память. Запрос — это много юнитов: экземпляр с запросом Farfetched
занимает около 0,8 МБ, с запросом effector-refetch — около 1,6 МБ, против
примерно 50 КБ у экземпляра с одним обычным эффектом. Запрос на экземпляр
подходит для нескольких экземпляров: открытые вкладки, панели, мастер. Для
списка держите один запрос на весь список и кладите его результат в
[коллекцию](./recipes#загрузить-список-с-сервера).

### Экземпляр на один вызов {#setup-spawn}

Процесс можно описать и внутри модели, а к вызову привязать только время его
жизни. `spawn.<имя>` вызывает эффект интерфейса на свежем экземпляре:
поднимает экземпляр, запускает эффект и, когда тот завершился, удаляет
экземпляр и уничтожает его юниты.

```ts
// Запрос как модель: что он делает и что о нём видно, описано в одном месте.
const Queries = model(
  () => {
    const $id = createStore<string | null>(null);
    const $attempt = createStore(0);
  
    const loadFx = attach({
      source: $attempt,
      effect: async (attempt, id: string) => ({
        title: await fetchTodoFx(id),
        attempt,
      }),
    });
  
    $id.on(loadFx, (_, id) => id);
    $attempt.on(loadFx, attempt => attempt + 1);
  
    return { id: $id, attempt: $attempt, loading: loadFx.pending, loadFx };
  },
  { name: 'queries' },
);

// Обычный эффект: экземпляр поднимается на время вызова.
const loadTodoFx = createEffect((id: string) => Queries.spawn.loadFx(id));
```

- в `spawn` есть каждый эффект интерфейса; он принимает параметры эффекта и
  возвращает его промис
- вызывайте его внутри обработчика эффекта, до первого `await`: так
  экземпляр попадает в scope этого эффекта
- пока вызов идёт, экземпляр есть в `$ids` и `$instances`:
  `Queries.$instances` — список запросов, которые идут сейчас, каждый со
  своим состоянием
- внешний эффект остаётся обычным: его подменяют в `fork({ handlers })`,
  оборачивают в `attach` и используют в `sample` как всегда
- [свой ключ](#setup-effect-key) передают при вызове:
  `Queries.spawn.loadFx(id, { key: id })`; занятый ключ — `KeyTakenError`

Обе формы вживую показывает пример
[«Экспорты»](./examples#экспорты-процесс-как-модель).

Отличие от [`effect`](#setup-effect) — в том, где записан процесс. С `effect`
это обработчик, вне модели, а модель только хранит состояние. Со `spawn` это
эффект самой модели.

### Модель без состояния {#setup-stateless}

Модель не обязана что-то хранить. Её интерфейс может состоять из одних
операций: снаружи вызывают событие и не знают, какие эффекты за ним стоят, в
каком порядке выполняются и что куда отправляется.

```ts
const Sharing = model(({ id }) => {
  const linkCopied = createEvent();
  const printed = createEvent();

  // Как выполняется операция, известно только здесь.
  const copyFx = attach({
    effect: copyTextFx,
    mapParams: () => `https://example.com/notes/${id}`,
  });
  const printFx = attach({ effect: openPrintFx, mapParams: () => id ?? '' });

  sample({ clock: linkCopied, target: copyFx });
  sample({ clock: printed, target: printFx });
  sample({ clock: copyFx.done, fn: () => 'copy', target: trackFx });
  sample({ clock: printFx.done, fn: () => 'print', target: trackFx });

  return { linkCopied, printed, shared: copyFx.done };
});
```

В интерфейсе две команды и один факт — и ни одного стора:

```ts
// Один экземпляр.
const sharing = Sharing.single('sharing');
sharing.linkCopied();

// По id: операция адресуется по id.
const Sharings = Sharing.keyed('sharings');
Sharings.events.linkCopied({ id: 'note-1' });
```

У такой модели нечего сериализовать, а в `$instances` её экземпляры — пустые
объекты: модель знает только их id.

### Вложенность {#setup-nesting}

Описание может запускать внутри другие описания — один экземпляр через
`single` или много по id через `keyed`. Логика каждого уровня остаётся на своём
уровне:

```ts
const Subtask = model(() => {
  const toggle = createEvent();
  const $done = createStore(false).on(toggle, done => !done);

  return { done: $done, toggle };
});

const Todo = model(({ deleted }) => {
  const subtaskAdded = createEvent<string>();
  const subtaskToggled = createEvent<string>();

  // У каждой задачи своя модель подзадач.
  const subtasks = Subtask.keyed('subtasks');

  sample({ clock: subtaskAdded, target: subtasks.create });
  sample({
    clock: subtaskToggled,
    fn: id => ({ id }),
    target: subtasks.events.toggle,
  });
  // Задачу удаляют — её подзадачи уходят вместе с ней.
  sample({ clock: deleted, source: subtasks.$ids, target: subtasks.delete });

  // Значение над вложенной моделью — логика уровня задачи.
  const $progress = subtasks.$instances.map(items => {
    const all = Object.values(items);

    return { done: all.filter(item => item.done).length, total: all.length };
  });

  return { progress: $progress, subtaskAdded, subtaskToggled, subtasks };
});

const Todos = Todo.keyed('todos');
```

- у каждого родителя своя вложенная модель: подзадачи разных задач с
  одинаковым id — разные экземпляры, в том числе после сериализации
- компонент добирается до вложенного экземпляра через родителя —
  `Todos.instance(id).subtasks.instance(subtaskId)` — и вызывает его юниты напрямую
- из статического графа вложенный экземпляр адресуют через событие родителя,
  как `subtaskToggled` выше: `events` вложенной модели принадлежат одному
  родителю
- удаление родителя само вложенные экземпляры не удаляет: передайте его
  дальше по `deleted`, как выше. Когда уничтожаются юниты родителя, вместе с ними
  уходят и юниты вложенных экземпляров
- вложенная модель — ещё один набор юнитов на каждого родителя:
  учитывайте его в памяти

### Ограничения

У каждого экземпляра свои юниты — это подход «юниты на экземпляр» из раздела
[Как это устроено](./design), со своей ценой.

- **Память растёт вместе с данными.** Экземпляр с одним стором и событием
  занимает около 25 КБ, с одним эффектом — около 50 КБ (эффект — самый
  тяжёлый юнит effector сам по себе), модель `Submission` из начала
  страницы — около 140 КБ ([замер](https://github.com/Olovyannikov/effector-kit/blob/main/scripts/bench/memory.mjs)). Это подходит
  для десятков и сотен экземпляров, не для тысяч: для них держите данные в
  [коллекции](./collections), а эффекты — на уровне модуля, с id в параметре.
- **Юниты общие для всех scope, состояние — нет.** Состояние экземпляра и
  список id живут в scope, как обычно. Поэтому при `delete` юниты
  экземпляра уничтожаются, только когда тот же экземпляр не создан больше ни в
  одном scope. Пока его держит другой scope:
  - событие снаружи, на которое подписалось описание, по-прежнему доходит до
    юнитов — и в том scope, где экземпляр удалили. Такую подписку
    ограничивают стором `$active`:

    ```ts
    model(({ $active }) => {
      sample({ clock: appFocused, filter: $active, target: refreshFx });
      // ...
    });
    ```

  - состояние удалённого экземпляра остаётся в его scope, и созданный снова
    с тем же id продолжит с него. Сбрасывайте по `deleted` то, что не
    должно пережить удаление никогда: `$count.reset(deleted)`.

  С одним scope — в обычном приложении в браузере — не бывает ни того, ни
  другого: удалённого экземпляра больше нет, а созданный снова начинает с
  начального состояния. Вызовы через `events` проверяют id сами.
- **Ушедший scope освобождает свои экземпляры.** Сервер не удаляет экземпляры
  запроса: его scope просто становится мусором. Когда сборщик мусора забирает
  scope, его экземпляры считаются удалёнными, и юниты, не нужные другим scope,
  уничтожаются. Это происходит, когда работает сборщик, а не сразу, поэтому
  память следует за запросами в работе, а не за всеми обслуженными.
- **Для сериализации нужны sid.** Сторы экземпляра сохраняются, когда у них
  есть sid — от плагина Effector или заданные руками; к ним добавляются имя
  модели и id. Без sid состояние экземпляров остаётся на сервере. Первая
  отрисовка на клиенте его ещё показывает — `$instances` модель сериализует
  сама, — но сторы экземпляра начинают с начальных значений, и первое же его
  изменение затирает ими остальные поля. В этот момент модель один раз
  предупреждает в консоли вне production и называет сторы; `serialize` на
  сервере тоже предупреждает о них. Это правило для любого стора Effector; плагин включён в примере
  [«Загрузки»](./examples#загрузки-работа-которую-можно-отменить).
- **Id, пришедший из `fork({ values })`, становится своим для scope при первом
  касании** — вызове через `events` или изменении экземпляра. До этого, если
  другой scope в том же процессе создаст и удалит тот же id, его юниты
  уничтожатся; гидрированный scope прочитает id снова и получит новые юниты
  со своим состоянием. Чтобы держать юниты с самого начала, вызовите `create`
  с этими id после `fork`: существующий id сохраняет состояние.
- **Состояние экземпляра попадает в `serialize` дважды**: в сторы экземпляра
  по их sid и в сводный стор модели, который `$instances` читает на клиенте до
  подключения экземпляров. Объём модели в ответе — примерно вдвое больше её
  данных.
- **Функция должна быть чистой.** Она вызывается по разу на экземпляр и ещё
  один раз, чтобы узнать форму интерфейса.

## Тесты и SSR

[Коллекция](./collections) живёт в одном обычном сторе с sid — `$state`, поэтому она
засевается и сериализуется как любой другой стор. `seed` собирает начальное
состояние из словаря экземпляров:

```ts
import { collection } from '@effector-tools/models';

const TodoList = collection({
  name: 'todos',
  defaults: { title: '', completed: false },
});

const scope = fork({
  values: [TodoList.seed({ a: { title: 'A', completed: false } })],
});

serialize(scope);
// { 'effector-models:todos': { ids: ['a'], instances: { a: { ... } }, aliases: {} } }
```

### Серверный рендеринг

Сервер создаёт scope на каждый запрос, рендерит и отправляет состояние вместе
с разметкой; клиент гидрирует по нему ту же разметку:

```tsx
// сервер
const scope = fork();

await allSettled(TodoList.create, {
  scope,
  params: [
    { id: 'a', data: { title: 'A' } },
    { id: 'b', data: { title: 'B', completed: true } },
  ],
});

const html = renderToString(
  <Provider value={scope}>
    <List />
  </Provider>,
);
const state = JSON.stringify(serialize(scope));

// клиент
const scope = fork({ values: JSON.parse(state) });

hydrateRoot(
  container,
  <Provider value={scope}>
    <List />
  </Provider>,
);
```

[Модель с интерфейсом](#setup) работает так же. Её экземпляры создаются в
scope запроса, а событие снаружи доходит только до экземпляров этого scope —
через `$active`:

```tsx
const appStarted = createEvent();
const loadFx = createEffect<string, string>();

const Files = model(
  ({ id, deleted, $active }) => {
    const loaded = createEvent<string>();
    const renamed = createEvent<string>();
    const $title = createStore('', { sid: 'title' })
      .on(loaded, (_, title) => title)
      .on(renamed, (_, title) => title);
    const fetchFx = createEffect(() => loadFx(id ?? ''));

    sample({ clock: fetchFx.doneData, target: loaded });
    sample({ clock: appStarted, filter: $active, target: fetchFx });
    $title.reset(deleted);

    return { title: $title, renamed };
  },
  { name: 'files' },
);

// сервер: один запрос
const scope = fork();

await allSettled(Files.create, { scope, params: ['a', 'b'] });
await allSettled(appStarted, { scope });
```

- **Сторам экземпляра нужны sid**, чтобы их состояние дошло до клиента. Здесь
  sid задан руками; плагин Effector с `factories` даёт его каждому стору
  описания. Без sid состояние теряется на клиенте при первом изменении
  экземпляра, и модель об этом предупреждает — см. [Ограничения](#ограничения).
- **Параллельные запросы друг друга не видят**: два запроса с `['a', 'b']` и
  `['b', 'c']` загружают и рисуют только свои экземпляры.
- **После запроса ничего убирать не нужно**: когда его scope становится
  мусором, его экземпляры считаются удалёнными, см.
  [Ограничения](#ограничения).

Код проверяется тестом
[`ssr.test.tsx`](https://github.com/Olovyannikov/effector-kit/blob/main/packages/effector-models/__tests__/ssr.test.tsx).

## Примеры

[Примеры](./examples) этого сайта — готовые приложения с тестами модели и
UI-тестом:

- [`apps/todo`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo) — `child`, `useCollection`
- [`apps/food`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/food) — коллекция для меню рядом с моделью заказа; оформление — транзакция с откатом
- [`apps/booking`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/booking) — `union`, `ref`, `useCollection` с объединением
- [`apps/tree-todo`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/tree-todo) — дерево: модель как `child` самой себя
- [`apps/notes`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/notes) — [модель](#setup): заметка, которая сама сохраняется и закрепляется
- [`apps/exports`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/exports) — процесс как модель: экземпляр, который живёт, пока идёт эффект (`spawn`, `effect`, `serialize: 'ignore'`)
