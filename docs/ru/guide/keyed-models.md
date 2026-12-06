# Модели с ключами

Юниты Effector статичны: они создаются один раз, на уровне модуля. Спискам
карточек, вкладок, чатов или строк формы одна и та же логика нужна много раз,
а время её жизни определяется данными. `@effector-tools/models` даёт
такой логике место и спроектирован ради одной цели: **вести себя как обычные
юниты Effector**.

Модель — это коллекция экземпляров, адресуемых по id. Каждый экземпляр —
обычные иммутабельные данные, а события экземпляра — чистые редьюсеры. Нет ни
контекста рантайма, ни патчинга внутренностей Effector — только сторы,
события и `sample`.

|                                  | `@effector-kit/models`                    | `@effector-tools/models`                 |
| -------------------------------- | ----------------------------------------- | ----------------------------------------------- |
| Логика экземпляра                | произвольный граф внутри `fn`             | чистые редьюсеры                                |
| Данные экземпляра                | изменяемый объект, идентичность — контекст | иммутабельны, нетронутые экземпляры сохраняют ссылку |
| Рантайм                          | патчит внутренности Effector              | только публичный API Effector                   |
| `fork({ values })` / `serialize` | для экземпляров не поддерживается         | один стор `$state` с sid                        |
| React                            | подписка на весь граф модели              | подписка на один экземпляр                      |
| Сайд-эффекты                     | внутри модели                             | снаружи, как обычно в Effector                  |

[`@effector-kit/models`](https://github.com/movpushmov/effector-kit) — библиотека, из которой вырос этот пакет.
Если вы переходите с неё, смотрите
[руководство по переходу](./keyed-migration).

Модель можно описать и функцией — как единицу с интерфейсом и собственным
графом, с эффектами внутри: см. [Модель с интерфейсом](#setup). Эта форма
экспериментальная, и у каждого экземпляра в ней свои юниты.

Почему всё устроено именно так — идеи, на которых стоит библиотека, и
компромиссы — рассказано в статье [Как это устроено](./design). Все экспорты
с сигнатурами и граничными случаями перечислены в
[справочнике по API](./api), а типовые задачи разобраны в
[рецептах](./recipes).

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

## Когда подходит {#when}

Модель — для **данных, количество которых определяют сами данные**: строки,
карточки, чаты, узлы дерева. Фабрики она не заменяет: это решения разных
задач.

| Задача | Что использовать |
| --- | --- |
| Коллекция: экземпляры появляются и исчезают, пока приложение работает | модель |
| Синхронная логика экземпляра: переключить, переименовать, вычислить поле | [события экземпляра](#модель) — чистые редьюсеры |
| Запрос или другой эффект на экземпляр, несколько параллельно | [задача](#задачи) |
| Единица логики со своим графом — сторы, эффекты, `sample`, — число которых известно при загрузке модулей | фабрика: обычная функция или [`@withease/factories`](https://withease.effector.dev/factories/) |
| Такой же граф на каждый элемент коллекции | [модель с интерфейсом](#setup) — экспериментально, для десятков и сотен элементов |

Фабрика описывает кусок графа один раз и естественно вкладывается:

```ts
const createSubmission = () => {
  const submit = createEvent<string>();
  const reset = createEvent<string>();
  const $submitted = createStore(false);
  const submitFx = createEffect((id: string) => {});
  const unsubmitFx = createEffect((id: string) => {});

  sample({ clock: submit, target: submitFx });
  sample({ clock: reset, target: unsubmitFx });
  $submitted.on(submitFx.done, () => true).on(unsubmitFx.done, () => false);

  return { $submitted, submit, reset };
};
```

Для коллекции та же логика пишется один раз, вне экземпляров, и адресуется
по id. Состояние — поле, эффекты — задачи, а запуски разных экземпляров не
ждут друг друга:

```ts
const Items = model({ name: 'items', defaults: { submitted: false } });

const submitting = task(Items, { effect: submitFx, map: ({ id }) => id });
const unsubmitting = task(Items, { effect: unsubmitFx, map: ({ id }) => id });

sample({ clock: submit, fn: id => ({ id }), target: submitting.start });
sample({ clock: reset, fn: id => ({ id }), target: unsubmitting.start });
sample({
  clock: submitting.done,
  fn: ({ id }) => ({ id, data: { submitted: true } }),
  target: Items.update,
});
sample({
  clock: unsubmitting.done,
  fn: ({ id }) => ({ id, data: { submitted: false } }),
  target: Items.update,
});
```

Что теряется по сравнению с фабрикой:

- логика экземпляра — не один замкнутый кусок: редьюсеры в модели, `sample`
  и задачи рядом с ней, на уровне модуля
- вложенность — это вложенность данных ([`child`](#child)), а не логики:
  когда верхний уровень становится коллекцией, логика всех уровней под ним
  тоже пишется на уровне модуля
- экземпляр не может владеть процессом — таймером, подпиской, автоматом с
  эффектами; см. [Как это устроено](./design#границы-применимости)

Если логика элемента — в основном такой граф, опишите его как
[модель с интерфейсом](#setup): тогда у каждого экземпляра свои юниты.

## Модель с интерфейсом {#setup}

::: warning Экспериментально
API может поменяться в минорной версии. Прежде чем использовать его для
большой коллекции или с серверным рендерингом, прочитайте ограничения ниже.
:::

Модель — это не только состояние. Получив функцию, `model` описывает единицу
с интерфейсом: внутри любые юниты и логика, а снаружи — только то, что
функция вернула.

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
описание работает и в одном экземпляре, и в коллекции, и логика в обоих
случаях одна:

```ts
// Один экземпляр: обычные юниты, созданные здесь.
const submission = Submission.single('submission');
submission.submit('me');

// Коллекция по id.
const Submissions = Submission.keyed('submissions');

Submissions.create(['a', 'b']);
Submissions.events.submit({ id: 'a', payload: 'me' }); // из статического графа
Submissions.instance('a').$pending; // юниты одного экземпляра
```

`model` возвращает саму коллекцию — `single` и `keyed` нужны, чтобы запустить
то же описание ещё раз, например внутри другого. Вторым аргументом идут
параметры:

| Параметр | Тип | Описание |
| --- | --- | --- |
| `name` | `string` | уникальное имя: из него строятся sid коллекции |
| `serialize` | `'ignore'` | не сериализовать коллекцию: её id и состояния её экземпляров. Для того, что живёт только пока работает приложение, — запусков эффекта, открытых диалогов |
| `destroyOnDelete` | `boolean` | уничтожать юниты экземпляра, когда его удаляют. По умолчанию `true` |

Коллекции нужны sid, и берутся они из одного из двух мест:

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

```json
{ "plugins": [["effector/babel-plugin", { "factories": ["@effector-tools/models"] }]] }
```

Плагин (Babel или SWC) оборачивает каждый вызов `model` и даёт ему
собственный sid, как любой фабрике; сторы, созданные внутри функции, тоже
получают sid, поэтому состояние экземпляров сериализуется без `sid`,
написанного руками.

Коллекции с `serialize: 'ignore'` не нужно ни то, ни другое. Иначе, без имени
и без плагина, коллекции нет: чтение `create`, `$instances` и остального бросает
ошибку, которая это объясняет, а `single(name)` и `keyed(name)` работают
по-прежнему.

| Свойство коллекции | Тип | Поведение |
| --- | --- | --- |
| `$ids` | `Store<string[]>` | id в порядке создания экземпляров |
| `$instances` | `Store<Record<id, state>>` | состояния всех экземпляров по id; состояние — значения сторов интерфейса. Для списков, фильтров и сводных значений. Экземпляр, который не менялся, сохраняет ссылку. |
| `create` | `EventCallable<string \| string[]>` | создаёт экземпляры с этими id; существующий пропускается |
| `delete` | `EventCallable<string \| string[]>` | удаляет экземпляры из коллекции; каждый узнаёт об этом по `deleted` из своего описания, после чего его юниты уничтожаются |
| `deleted` | `Event<string[]>` | факт: id, которые были в коллекции и удалены |
| `instance(id)` | интерфейс | юниты одного экземпляра: их создаёт `create` или первое чтение id из `fork({ values })`, дальше они в кэше. Для id, юниты которого уничтожены, бросает ошибку |
| `events.<имя>` | `EventCallable<{ id, payload }>` | событие или эффект интерфейса с адресом, как у события экземпляра в коллекции данных: один id или несколько. Принимает и список вызовов, у каждого свой payload. Id, которого нет в коллекции, игнорируется |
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

- `id` — id экземпляра в коллекции, у единственного экземпляра `null`
- `deleted` — экземпляр удаляют из коллекции: командой `delete` или потому,
  что завершился эффект, который им владеет. Здесь останавливают запросы, таймеры и
  подписки; откат сюда не кладут — событие срабатывает и при успехе
- `$active` — экземпляр есть в коллекции текущего scope; им ограничивают
  подписку на событие снаружи, см. [Ограничения](#ограничения)

В компоненте юниты экземпляра читают одним `useUnit`, а событиям дают имена
`on*`:

```tsx
function FileRow({ id }: { id: string }) {
  const file = Files.instance(id);
  const { name, loading, onStart, onCancel } = useUnit({
    name: file.name,
    loading: file.loading,
    onStart: file.start,
    onCancel: file.cancel,
  });
  // ...
}
```

`instance(id)` здесь только читает юниты, которые для id сделал `create`, —
рендер ничего не создаёт. Юниты id, пришедшего из `fork({ values })`,
создаются при первом чтении — один раз на процесс, дальше из кэша. Для id,
юниты которого уже уничтожены, `instance` бросает ошибку: экземпляр сначала
создают снова.

Каждый экземпляр работает сам по себе: два экземпляра могут одновременно
ждать свои эффекты, у каждого свой `$pending`.

### Эффект, который владеет экземпляром {#setup-effect}

Экземпляр может жить ровно столько, сколько работает эффект. `effect`
коллекции создаёт такой эффект: на каждый вызов поднимается свой экземпляр,
обработчик работает с ним, а когда эффект завершается — результатом или
ошибкой, — экземпляр удаляется, и его юниты уничтожаются.

```ts
const Confirmation = model(() => {
  const asked = createEvent<string>();
  const answered = createEvent<boolean>();
  const $question = createStore('').on(asked, (_, question) => question);

  return { question: $question, asked, answered };
});

const Confirmations = Confirmation.keyed('confirmations');

const confirmFx = Confirmations.effect(async (run, question: string) => {
  run.api.asked(question);

  return run.once('answered'); // ждёт ответа снаружи
});
```

Пока эффект идёт, его экземпляр есть в `$ids` и `$instances`, как любой
другой. Эффект перестаёт быть чёрным ящиком с `pending`: у него есть
состояние, которое можно показать, и события, которыми ему можно ответить.

```ts
// Экран показывает открытые вопросы и отвечает через коллекцию.
Confirmations.$instances; // { 'confirmations#1': { question: 'Delete “Groceries”?' } }
Confirmations.events.answered({ id, payload: true });

// Остальная логика видит обычный эффект.
sample({ clock: confirmFx.doneData, filter: Boolean, target: noteRemoved });
```

Обработчик получает `run`:

| Поле | Тип | Поведение |
| --- | --- | --- |
| `events.<имя>` | `EventCallable<{ id, payload }>` | событие или эффект интерфейса с адресом, как у события экземпляра в коллекции данных: один id или несколько. Принимает и список вызовов, у каждого свой payload. Id, которого нет в коллекции, игнорируется |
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

#### Как работает `effect` {#setup-effect-how}

`effect` возвращает обычный эффект Effector — с `done`, `fail` и `pending`,
пригодный для `sample`, подменяемый в `fork({ handlers })`. Отличие в том,
что происходит вокруг обработчика при каждом вызове:

1. **До обработчика.** Коллекция создаёт id, уникальный для вызова,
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
// 2. `effect`: то же самое, но id, экземпляр и scope — забота коллекции.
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
| Id, `create` и `delete` | пишутся руками | делает коллекция | не нужны |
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
      // Имя даёт сторам запроса sid; id экземпляра к ним добавит коллекция.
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
- у сторов запроса Farfetched есть sid, а коллекция добавляет к ним id
  экземпляра: данные каждого экземпляра сериализуются и возвращаются из
  `fork({ values })` без запроса

Цена — память. Запрос — это много юнитов: экземпляр с запросом Farfetched
занимает около 0,8 МБ, с запросом effector-refetch — около 1,6 МБ, против
примерно 70 КБ у экземпляра с одним обычным эффектом. Запрос на экземпляр
подходит для нескольких экземпляров: открытые вкладки, панели, мастер. Для
списка держите один запрос на весь список и кладите его результат в
[коллекцию данных](./recipes#загрузить-список-с-сервера).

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

// Коллекция: операция адресуется по id.
const Sharings = Sharing.keyed('sharings');
Sharings.events.linkCopied({ id: 'note-1' });
```

У такой модели нечего сериализовать, а в `$instances` её экземпляры — пустые
объекты: коллекция знает только их id.

### Вложенность {#setup-nesting}

Описание может запускать внутри другие описания — один экземпляр через
`single` или коллекцию через `keyed`. Логика каждого уровня остаётся на своём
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

  // У каждой задачи своя коллекция подзадач.
  const subtasks = Subtask.keyed('subtasks');

  sample({ clock: subtaskAdded, target: subtasks.create });
  sample({
    clock: subtaskToggled,
    fn: id => ({ id }),
    target: subtasks.events.toggle,
  });
  // Задачу удаляют — её подзадачи уходят вместе с ней.
  sample({ clock: deleted, source: subtasks.$ids, target: subtasks.delete });

  // Значение над вложенной коллекцией — логика уровня задачи.
  const $progress = subtasks.$instances.map(items => {
    const all = Object.values(items);

    return { done: all.filter(item => item.done).length, total: all.length };
  });

  return { progress: $progress, subtaskAdded, subtaskToggled, subtasks };
});

const Todos = Todo.keyed('todos');
```

- у каждого родителя своя вложенная коллекция: подзадачи разных задач с
  одинаковым id — разные экземпляры, в том числе после сериализации
- компонент добирается до вложенного экземпляра через родителя —
  `Todos.instance(id).subtasks.instance(subtaskId)` — и вызывает его юниты напрямую
- из статического графа вложенный экземпляр адресуют через событие родителя,
  как `subtaskToggled` выше: `api` вложенной коллекции принадлежит одному
  родителю
- удаление родителя само вложенные экземпляры не удаляет: передайте его
  дальше по `deleted`, как выше. Когда уничтожаются юниты родителя, вместе с ними
  уходят и юниты вложенных экземпляров
- вложенная коллекция — ещё один набор юнитов на каждого родителя:
  учитывайте его в памяти

### Ограничения

У каждого экземпляра свои юниты — это подход «юниты на экземпляр» из раздела
[Как это устроено](./design), со своей ценой.

- **Память растёт вместе с данными.** Стор с событием занимает около 12 КБ,
  эффект — около 50 КБ; модель выше — около 150 КБ на экземпляр. Это подходит
  для десятков и сотен экземпляров, не для тысяч: для них держите данные в
  [коллекции данных](#модель), а эффекты — в [задачах](#задачи).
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
  коллекции и id. Без sid состояние экземпляров остаётся на сервере, и при
  гидрации они рисуются из начальных значений. Это правило для любого стора
  Effector; плагин включён в примере
  [«Загрузки»](./examples#загрузки-работа-которую-можно-отменить).
- **Id, пришедший из `fork({ values })`, не считается созданным** в этом
  scope: если тот же экземпляр создаст и удалит другой scope, юниты уничтожатся
  для обоих.
- **Функция должна быть чистой.** Она вызывается по разу на экземпляр и ещё
  один раз, чтобы узнать форму интерфейса.

## Модель

```ts
import { model } from '@effector-tools/models';

interface Todo {
  title: string;
  completed: boolean;
}

export const Todos = model({
  name: 'todos', // unique: the sid of the state is `effector-models:todos`
  defaults: { title: '', completed: false } as Todo,
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    renamed: (todo, title: string) =>
      todo.title === title ? todo : { ...todo, title },
  },
});
```

Редьюсер, вернувший тот же объект, означает «ничего не изменилось»: стор не
обновляется, перерисовки нет. Редьюсер, вернувший `null`, удаляет экземпляр:

```ts
const Lines = model({
  name: 'lines',
  defaults: { title: '', amount: 1 },
  // id для `add`: line-1, line-2, …; они не повторяются
  createId: index => `line-${index}`,
  events: {
    // на одну меньше; последняя забирает строку с собой
    reduced: line =>
      line.amount > 1 ? { ...line, amount: line.amount - 1 } : null,
  },
});

Lines.add({ title: 'Tea' }); // id выдаёт сама модель
```

| Юнит            | Payload                       | Поведение                                        |
| --------------- | ----------------------------- | ------------------------------------------------ |
| `$state` | — | `{ ids, instances, aliases }`: единственный изменяемый стор, с sid |
| `$instances` | — | `Record<id, State>`, выводится из `$state` |
| `$ids` | — | `string[]` в порядке модели; обновляется, только когда меняется набор или порядок |
| `create`        | `{ id, data? }` или массив    | создаёт с defaults, существующий id заменяется   |
| `create` | `EventCallable<string \| string[]>` | создаёт экземпляры с этими id; существующий пропускается |
| `upsert`        | `{ id, data? }` или массив    | дополняет существующий экземпляр или создаёт     |
| `set` | массив `{ id, data? }` | заменяет коллекцию: удаляет пропавшие, создаёт новые, заменяет остальные |
| `update`        | `{ id, data }`                | только существующие экземпляры                   |
| `delete`        | `id` или `id[]`               |                                                  |
| `rename`        | `{ from, to }`                | переносит экземпляр на новый id одним шагом      |
| `move` | `{ id, to }`, `{ id, before }` или `{ id, after }` | переставляет экземпляр в порядке модели |
| `clear` | — | удаляет всё; id приходят в `deleted` |
| `events.<name>` | `{ id, payload }`             | синхронно применяет редьюсер                     |
| `missed`        | `{ action, ids }`             | записи, адресованные отсутствующим экземплярам   |
| `applied` | `{ action, changes }` | факт: событие экземпляра или `update` изменили экземпляры; в `changes` — `{ id, prev, next }` |
| `created` | `string[]` | факт: id экземпляров, которых до записи не было |
| `deleted` | `string[]` | факт: настоящие id удалённых экземпляров, затем их алиасы |
| `renamed` | `{ from, to }` | факт: экземпляр перенесён, `from` — настоящий id |
| `$aliases` | — | `Record<alias, id>`; см. [алиасы](#алиасы) |
| `alias` | `{ alias, id }` или массив | добавляет алиасы существующим экземплярам |
| `unalias` | `alias` или `alias[]` | убирает алиасы, экземпляры остаются |

Записи синхронны: `sample` на том же такте уже видит результат. Каждая
запись — редьюсер стора `$state`, поэтому команды, запущенные подряд в одном
такте, применяются в том порядке, в каком Effector их доставляет, и ни одна не
теряется.

С `autoCreate: true` экземпляр создаётся при первой записи: `update` и события
экземпляра, адресованные отсутствующему id, применяются к `defaults`, а не
уходят в `missed`. Это удобно, когда экземпляр один или появляется сам собой.

Чтобы положить в модель свежие данные с сервера, используйте `set`. Он
сравнивает список с тем, что уже есть: пропавшие экземпляры удаляются, новые
создаются, остальные заменяются. В отличие от `clear` и следом `create`, в
`deleted` попадает только то, что действительно исчезло, поэтому ссылки на
оставшиеся экземпляры сохраняются, а экземпляр, значения которого не
поменялись, сохраняет ссылку и ничего не перерисовывает.

```ts
sample({
  clock: loadTodosFx.doneData,
  fn: todos => todos.map(({ id, ...data }) => ({ id, data })),
  target: Todos.set,
});

// Факт, а не команда: срабатывает на `create`, `upsert`, `set` и `autoCreate`.
sample({ clock: Todos.created, target: analyticsFx });
```

Порядок в `$ids` — порядок создания, пока вы его не поменяете. `move` ставит
экземпляр на позицию или рядом с другим — этого достаточно для
drag-and-drop. Чтобы показать экземпляры в вычисляемом порядке, не трогая
модель, отсортируйте [линзу](#линзы):

```ts
Todos.move({ id: 'c', to: 0 });
Todos.move({ id: 'c', before: 'a' });
Todos.move({ id: 'c', after: 'b' });

const byTitle = lens(Todos).sortBy((a, b) => a.title.localeCompare(b.title));
byTitle.$ids; // Store<string[]>
```

Выборка удаляется через `sample` или, короче, [линзой](#линзы):

```ts
sample({
  clock: completedCleared,
  source: Todos.$instances,
  fn: todos =>
    Object.entries(todos)
      .filter(([, todo]) => todo.completed)
      .map(([id]) => id),
  target: Todos.delete,
});
```

## Связи

Ссылка — это обычное поле с id. Связь лишь поддерживает такие поля в
согласованном состоянии.

Связь реагирует на данные такими, какими они были в момент факта. Если один
`sample` удаляет список и тут же создаёт его заново с новыми карточками —
например, при перезагрузке данных с сервера, — каскад уберёт старые карточки и
оставит новые, хотя выполняется после обеих команд. То же со ссылками:
ссылка, записанная после удаления цели, указывает на новый экземпляр с тем же
id и сохраняется.

Один случай приблизительный: список ссылок, перезаписанный после факта,
сохраняется целиком, даже если в новом списке остался удалённый id.

### child

Дети хранят id родителя и удаляются вместе с ним.

```ts
import { child, model } from '@effector-tools/models';

export const Subtasks = model({
  name: 'subtasks',
  defaults: { todoId: '', title: '', completed: false },
  events: {
    toggled: subtask => ({ ...subtask, completed: !subtask.completed }),
  },
});

export const subtasks = child({
  parent: Todos,
  model: Subtasks,
  key: 'todoId',
});

subtasks.$idsByParent; // Store<Record<todoId, subtaskId[]>>
```

- `parent.delete` и `parent.clear` удаляют детей
- `parent.rename` переносит детей на новый id родителя

Модель может быть дочерней для самой себя — получается дерево произвольной
глубины. У корня ключ равен `null`, а удаление узла удаляет всю его ветку:

```ts
const Nodes = model({
  name: 'nodes',
  defaults: { parentId: null as string | null, title: '' },
});

const nodes = child({ parent: Nodes, model: Nodes, key: 'parentId' });
```

### ref

Поле, указывающее на экземпляры другой модели: один id (`string | null`) или
список (`string[]`).

```ts
import { ref } from '@effector-tools/models';

const Dashboards = model({
  name: 'dashboards',
  defaults: { selected: [] as string[], pinned: null as string | null },
});

ref({ from: Dashboards, field: 'selected', to: Counters });
ref({ from: Dashboards, field: 'pinned', to: Counters });
```

Удалённый экземпляр пропадает из списков, одиночная ссылка становится `null`;
переименованный экземпляр переименовывается и в ссылках.

Результат `ref` отвечает на обратный вопрос — кто ссылается на экземпляр:

```ts
const selected = ref({ from: Dashboards, field: 'selected', to: Counters });

selected.$idsByTarget; // Store<Record<counterId, dashboardId[]>>
```

### union

Несколько моделей как одна коллекция. Экземпляр адресуется парой
`{ kind, id }`.

```ts
import { ref, union } from '@effector-tools/models';

const passengers = union({ adult: Adults, kid: Kids });

passengers.$instances; // Store<{ adult: Record<id, Adult>; kid: Record<id, Kid> }>
passengers.create({ kind: 'adult', id: 'p2', data: { name: 'Ann' } }); // routed to Adults.create
passengers.delete({ kind: 'kid', id: 'p1' });

type Passenger = { kind: 'adult'; id: string } | { kind: 'kid'; id: string };

const Bookings = model({
  name: 'bookings',
  defaults: { passengers: [] as Passenger[] },
});

ref({ from: Bookings, field: 'passengers', to: passengers });
```

## Линзы

Линза описывает выборку экземпляров; её сторы и события берутся из неё.
Когда линзы стоит использовать, рассказано в [учебнике](./lenses).

```ts
import { lens } from '@effector-tools/models';

const completed = lens(Todos).where(todo => todo.completed);

sample({ clock: completedCleared, target: completed.delete });
sample({ clock: allToggled, target: lens(Todos).field('completed').set });
```

| Шаг | Что выбирает |
| --- | --- |
| `lens(Model)` | все экземпляры, в порядке модели |
| `.where((state, id) => boolean)` | те, для которых условие истинно |
| `.where(source, (state, source, id) => boolean)` | то же; условие видит ещё стор или объект со сторами |
| `.only(ids)` | те, чьи id перечислены |
| `.sortBy((a, b) => number)` | те же экземпляры в порядке функции сравнения |
| `.first()` / `.last()` | первый или последний из выбранных |

| Свойство | Тип | Поведение |
| --- | --- | --- |
| `$ids` | `Store<string[]>` | обновляется, только когда меняется набор или порядок |
| `$items` | `Store<State[]>` | обновляется, только когда меняется один из выбранных |
| `$count` | `Store<number>` | |
| `update` | `EventCallable<Partial<State> \| (state) => State>` | для каждого выбранного экземпляра |
| `delete` | `EventCallable<void>` | удаляет выбранные |
| `events.<имя>` | `EventCallable<payload>` | событие экземпляра для каждого выбранного |
| `field(key).$values` | `Store<Value[]>` | поле у выбранных |
| `field(key).set` | `EventCallable<Value>` | записывает поле каждого выбранного |
| `field(key).over` | `EventCallable<(value) => Value>` | применяет к нему функцию |

Выборка вычисляется в момент записи, внутри редьюсера модели. Сторы и события
создаются при первом обращении, поэтому линзы объявляются на уровне модуля.
Линза с источником читает его так же, как `sample` с `source`.

## Вычисляемые значения

То, что выводится для каждого экземпляра, — цена, зависящая от другой
модели, ошибки строки, счётчики по ветке — это вычисляемое значение. Оно
объявляется один раз, а компонент получает его вместе с экземпляром:

```ts
import { computed } from '@effector-tools/models';

// Цена строки заказа лежит в меню: источник — другая модель.
const rows = computed(OrderLines, Dishes.$instances, (line, menu) => ({
  total: (menu[line.dish]?.price ?? 0) * line.amount,
}));
```

```tsx
const line = useModel(OrderLines, id, { row: rows });

line.row?.total;
```

Пересчитываются только изменившиеся экземпляры, а результат с теми же
полями сохраняет ссылку. Последний аргумент функции, `get`, читает значение
другого экземпляра — так записывается величина по ветке дерева. Подробнее —
в [справочнике по API](./api#computed).

## Задачи

Сохранить заметку, оформить заказ, догрузить подробности строки — работа,
которая относится к одному экземпляру. `task` запускает эффект для экземпляра
и следит за запуском:

```ts
import { task } from '@effector-tools/models';

const submission = task(Orders, {
  effect: submitOrderFx,
  map: ({ id, state }) => ({ restaurant: id, order: state }),
});

sample({ clock: orderSubmitted, fn: id => ({ id }), target: submission.start });
sample({ clock: submission.done, fn: ({ id }) => id, target: Orders.delete });
```

- у экземпляра не больше одного запуска: повторный `start`, пока работа идёт,
  ничего не делает; остальные экземпляры работают независимо
- `useTaskPending(submission, id)` сообщает компоненту, занят ли его экземпляр

### Пока запуск идёт {#task-abort}

Удаление экземпляра снимает его запуск: результат не доходит ни до `done`,
ни до `failed`. Сам запрос при этом продолжается — задача его не отменяет и
до ответа ничего в экземпляр не пишет. Процесс, который нужно отменять,
который сообщает о прогрессе или пишет оптимистично и откатывается, — это
[модель с интерфейсом](#setup): см. примеры
[«Загрузки»](./examples#загрузки-работа-которую-можно-отменить) и
[«Заметки»](./examples#заметки-оптимистичное-создание).

Запрос, который что-то меняет на сервере, — оформление заказа, платёж —
лучше не отменять вовсе. Отмена на клиенте его не отменяет: сервер мог уже
принять заказ, ответа клиент не услышит, а повторное оформление создаст
второй заказ. Вместо этого экземпляр закрывают для изменений, пока его
запуск в пути:

```ts
// Заказ, который оформляется, закрыт для изменений.
const $isOrderLocked = combine(
  submission.$pending,
  $restaurantName,
  (pending, restaurant) => Object.hasOwn(pending, restaurant),
);
```

Так устроен пример [«Заказ еды»](./examples#заказ-еды): в заказ, который
оформляется, блюдо добавить нельзя — на сервер ушло то же, что видит
пользователь.

Полное описание — в [справочнике](./api#task).

## Алиасы

Один экземпляр доступен под несколькими id — например, под id из маршрута и
под id с сервера. Экземпляр по-прежнему хранится один раз; алиасы живут в
модели, в `$aliases`, и следуют за жизнью экземпляров.

```ts
Chats.alias({ alias: 'route-id', id: 'server-id' });
Chats.$aliases; // Store<Record<alias, id>>

// Везде, где принимается id, принимается и алиас.
Chats.events.renamed({ id: 'route-id', payload: 'Новое название' });
Chats.update({ id: 'route-id', data: { title: 'Новое название' } });
Chats.delete('route-id');

Chats.unalias('route-id'); // экземпляр остаётся
```

```tsx
const chat = useModel(Chats, routeId);
chat.events.renamed('New title');
const messageIds = useChildIds(messages, routeId);
```

- `update`, `upsert`, `delete`, `rename`, события экземпляров и все хуки
  понимают алиасы; `create` — нет: экземпляр, созданный с id алиаса,
  вытесняет алиас, настоящий id всегда важнее
- удаление и очистка экземпляров убирают их алиасы, `rename` переносит их
- алиас на несуществующий экземпляр или с id существующего не создаётся
- связи видят сквозь алиасы: ребёнок или ссылка могут хранить алиас цели —
  каскад и очистка ссылок всё равно сработают
- `unalias` не трогает ссылки, в которых записан алиас, — по возможности
  храните в данных настоящие id; их дают `useResolvedId(model, id)` и
  `resolveAlias(aliases, id)`

Чтобы реагировать на изменения, подписывайтесь на факты, а не на команды:
в `model.deleted` — настоящие id удалённых экземпляров и следом их алиасы,
в `model.renamed` — `{ from, to }` с настоящим `from`.

Используйте `rename`, когда экземпляр просто переезжает на новый id, и
алиасы — когда должны работать оба id.

## React

`useModel` собирает всё, что компоненту нужно про один экземпляр:

```tsx
import {
  childrenOf,
  useInstanceIds,
  useModel,
} from '@effector-tools/models/react';

function TodoItem({ id }: { id: string }) {
  // Один хук на один экземпляр: состояние, события, запись и его дети.
  const todo = useModel(Todos, id, {
    subtaskIds: subtasks,
    done: childrenOf(subtasks, countCompleted),
  });

  if (!todo.state) return null;

  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={todo.state.completed}
          onChange={() => todo.events.toggled()}
        />
        {todo.state.title} ({todo.done}/{todo.subtaskIds.length})
      </label>
      <button onClick={() => todo.remove()}>×</button>
    </li>
  );
}

function TodoList() {
  return useInstanceIds(Todos).map(id => <TodoItem key={id} id={id} />);
}
```

| Поле | Значение |
| --- | --- |
| `state` | экземпляр или `undefined` |
| `exists` | существует ли экземпляр |
| `id` | настоящий id, в том числе если передан алиас |
| `events.<имя>(payload)` | события экземпляра, привязанные к id и scope |
| `update(data)` | патч или функция, как в `model.update` |
| `remove()` | удаляет экземпляр |
| ваши ключи | связь даёт id детей, `childrenOf(relation)` — самих детей, `childrenOf(relation, selector, isEqual?)` — выбранное из них значение |

Компонент перерисовывается, когда меняется экземпляр или запрошенное
значение; агрегат — только когда меняется его результат. Действия сохраняют
ссылки, пока id тот же. Набор ключей должен быть постоянным между рендерами,
а селектор в `childrenOf` — стабильным, чтобы не переподписываться.

Для [объединения](#union) вместо id передаётся ссылка. Результат сужается по
`kind` — состояние и события принадлежат модели этого вида — и равен
`undefined`, если такого экземпляра нет:

```tsx
const passenger = useModel(passengers, { kind: 'kid', id });

if (passenger?.kind === 'kid') {
  passenger.state.age;
  passenger.events.aged(7);
  passenger.remove();
}
```

Хуки ниже — части, из которых собран `useModel`. Используйте их, когда
компоненту нужно что-то одно: например, `useInstance` с селектором, чтобы
подписаться на единственное поле.

| Хук                                | Возвращает                                              |
| ---------------------------------- | ------------------------------------------------------- |
| `useInstance(model, id)`           | экземпляр или `undefined`                               |
| `useInstance(model, id, selector)` | выбранное значение; перерисовка только при его смене    |
| `useInstanceIds(model)`            | id; перерисовка при смене их набора или порядка         |
| `useChildIds(relation, parentId)`  | id детей одного родителя                                |
| `useChildren(relation, parentId, selector?)` | сами дети или агрегат по ним |
| `useUnionInstance(union, ref)`     | `{ kind, id, state }` или `undefined`                   |
| `useReferrerIds(ref, targetId)` | id экземпляров, которые ссылаются на цель связи `ref` |
| `useComputed(computed, id)` | вычисляемое значение одного экземпляра |
| `useResolvedId(model, id)` | настоящий id по id, который может быть алиасом |

## Solid

::: warning Экспериментально
Привязки покрыты тестами, но ни одно приложение-пример их пока не
использует. Их API может поменяться в минорной версии.
:::

Те же хуки для Solid — из `@effector-tools/models/solid`. Они работают со
scope из `Provider` пакета `effector-solid`.

```tsx
import { For, Show } from 'solid-js';
import {
  childrenOf,
  useInstanceIds,
  useModel,
} from '@effector-tools/models/solid';

function TodoItem(props: { id: string }) {
  const todo = useModel(Todos, () => props.id, {
    subtaskIds: subtasks,
    done: childrenOf(subtasks, countCompleted),
  });

  return (
    <Show when={todo.state}>
      {state => (
        <li>
          <label>
            <input
              type="checkbox"
              checked={state().completed}
              onChange={() => todo.events.toggled()}
            />
            {state().title} ({todo.done}/{todo.subtaskIds.length})
          </label>
          <button onClick={() => todo.remove()}>×</button>
        </li>
      )}
    </Show>
  );
}

function TodoList() {
  const ids = useInstanceIds(Todos);

  return <For each={ids()}>{id => <TodoItem id={id} />}</For>;
}
```

Имена и аргументы те же, что в React. Отличия следуют из устройства Solid —
компонент выполняется один раз:

- Id, id родителя и ссылку можно передать функцией: `() => props.id`.
  Результат следует за ней. Обычное значение читается один раз.
- `useModel(model, id, related?)` возвращает объект, свойства которого
  читаются как свойства `props`: `todo.state`, `todo.done`. Каждое
  отслеживается отдельно; деструктуризация эту связь разрывает.
- Остальные хуки — и `useModel(union, ref)` — возвращают функцию чтения:
  `useInstance(Todos, id)()`.
- Действия читают id в момент вызова, поэтому всегда уходят текущему
  экземпляру.

`effector-solid` 0.23 работает только с Solid 1.x — и эти привязки тоже.

## Vue

::: warning Экспериментально
Привязки покрыты тестами, но ни одно приложение-пример их пока не
использует. Их API может поменяться в минорной версии.
:::

Те же хуки для Vue 3 — из `@effector-tools/models/vue`. Они работают со
scope, переданным в `EffectorScopePlugin` из `effector-vue/composition`.

```vue
<script setup lang="ts">
import { childrenOf, useModel } from '@effector-tools/models/vue';

const props = defineProps<{ id: string }>();
const todo = useModel(Todos, () => props.id, {
  subtaskIds: subtasks,
  done: childrenOf(subtasks, countCompleted),
});
</script>

<template>
  <li v-if="todo.state">
    <label>
      <input
        type="checkbox"
        :checked="todo.state.completed"
        @change="todo.events.toggled()"
      />
      {{ todo.state.title }} ({{ todo.done }}/{{ todo.subtaskIds.length }})
    </label>
    <button @click="todo.remove()">×</button>
  </li>
</template>
```

```vue
<script setup lang="ts">
import { useInstanceIds } from '@effector-tools/models/vue';

const ids = useInstanceIds(Todos);
</script>

<template>
  <TodoItem v-for="id in ids" :key="id" :id="id" />
</template>
```

Имена и аргументы те же, что в React. Отличия:

- Id, id родителя и ссылку можно передать ref-ом или функцией:
  `() => props.id`. Результат следует за ней.
- `useModel(model, id, related?)` возвращает обычный объект, свойства
  которого читаются как свойства `props` — в шаблоне и в `computed`:
  `todo.state`, `todo.done`. Каждое отслеживается отдельно;
  деструктуризация эту связь разрывает. Объект — не `reactive`: состояние
  остаётся тем самым объектом, который хранит стор.
- Остальные хуки — и `useModel(union, ref)` — возвращают `ComputedRef`.
- Действия читают id в момент вызова.

## Тесты и SSR

Вся модель живёт в одном обычном сторе с sid — `$state`, поэтому она
засевается и сериализуется как любой другой стор. `modelState` собирает его
значение из словаря экземпляров:

```ts
import { modelState } from '@effector-tools/models';

const scope = fork({
  values: [[Todos.$state, modelState({ a: { title: 'A', completed: false } })]],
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

await allSettled(Todos.create, {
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
  описания. Без sid клиент рисует экземпляр из начальных значений.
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

- [`apps/todo`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo) — `child`, `useModel`
- [`apps/food`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/food) — вложенные данные с бэкенда, `set`, линза с источником, `autoCreate`
- [`apps/booking`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/booking) — `union`, `ref`, `useModel` с объединением
- [`apps/tree-todo`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/tree-todo) — дерево: модель как `child` самой себя
- [`apps/notes`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/notes) — [модель с интерфейсом](#setup): заметка, которая сама сохраняется и закрепляется
- [`apps/exports`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/exports) — процесс как модель: экземпляр, который живёт, пока идёт эффект (`spawn`, `effect`, `serialize: 'ignore'`)
