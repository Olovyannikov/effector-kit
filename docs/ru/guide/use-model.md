# useModel

`useModel` связывает модели с React. Он возвращает обычный объект:

- сторы становятся **значениями**
- события и эффекты становятся **хендлерами `onXxx`** (`toggled` →
  `onToggled`)
- `child` и `ref` становятся **массивом сущностей**
- вложенные обычные объекты разворачиваются рекурсивно
- `id` — идентификатор экземпляра

```bash
pnpm add @effector-kit/react effector-react react
```

## Список по линзе

```tsx
function PositiveCounters() {
  const counters = useModel(
    counterModel,
    counterModel.lens.where(item => item.count > 0),
  );

  return (
    <ul>
      {counters.map(counter => (
        <li key={counter.id}>
          <button onClick={() => counter.onIncremented()} type="button">
            {counter.count}
          </button>
        </li>
      ))}
    </ul>
  );
}
```

Линза, суженная через `first()`, `last()` или `single()`, даёт одну сущность
или `undefined`:

```tsx
const chat = useModel(chatModel, chatModel.lens.ids(chatId).single());

if (!chat) return null;
```

::: tip
Создавайте линзы вне компонентов (или мемоизируйте их): линза — это
объявление, а не значение, которое нужно пересобирать на каждом рендере.
:::

## Экземпляр, принадлежащий компоненту

Без линзы `useModel` создаёт экземпляр при монтировании компонента и удаляет
его при размонтировании.

```tsx
function CounterScreen() {
  const counter = useModel(counterModel, { data: { count: 10 } });

  return (
    <button onClick={() => counter.onIncremented()} type="button">
      {counter.count}
    </button>
  );
}
```

## Экземпляр по id

Передайте `id`, чтобы привязать компонент к конкретному экземпляру. Если его
нет, он будет создан.

```tsx
function Order({ restaurantId }: { restaurantId: string }) {
  const order = useModel(orderModel, {
    id: restaurantId,
    data: { restaurant: restaurantId },
    retain: true,
  });

  return <div>{order.lines.length} dishes</div>;
}
```

В качестве `id` можно передать [алиас](./models#aliases).

## Правила времени жизни

- Несколько хуков с одним `id` делят один экземпляр. Он удаляется, когда
  размонтируется последний из них.
- Экземпляр, который уже существовал к моменту монтирования хука, только
  одалживается: хук его не сбрасывает и не удаляет.
- `retain: true` — хук никогда не удаляет экземпляр. Используйте, когда время
  жизни определяется состоянием приложения, а не монтированием в React.
- `Suspense`, скрывающий уже смонтированное поддерево, не уничтожает
  экземпляр.
- Без `id` идентификатор выводится из `useId`, поэтому серверный и клиентский
  рендер совпадают.

## Опции

| Опция     | Описание                                                    |
| --------- | ----------------------------------------------------------- |
| `id`      | привязать к экземпляру с этим id (или алиасом)              |
| `data`    | начальные данные контракта для создаваемого экземпляра      |
| `retain`  | не удалять экземпляр при размонтировании                    |
| `mounted` | payload события `mounted` у [компонента](./component)       |
| `scope`   | использовать этот scope вместо scope из `Provider`          |

## Стабильность ссылок

Хендлеры сохраняют идентичность между рендерами, а сущность остаётся тем же
объектом, пока в ней ничего не изменилось. И то и другое безопасно для `memo`
и массивов зависимостей:

```tsx
useEffect(() => {
  chat.onOpened();
}, [chat.onOpened]);
```

## Типизация сущности

```tsx
import type { ReactModelEntity } from '@effector-kit/react';

interface Props {
  todo: ReactModelEntity<typeof todoModel>;
}
```
