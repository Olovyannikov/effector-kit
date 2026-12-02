# Child, ref, union

Три способа связать модели.

|         | Кто владеет экземплярами   | Типичное применение                 |
| ------- | -------------------------- | ----------------------------------- |
| `child` | экземпляр родителя         | строки списка, позиции заказа       |
| `ref`   | никто (только отслеживание) | выделение, прикреплённые сущности   |
| `union` | —                          | несколько моделей как одна коллекция |

## child {#child}

`child(model)` создаёт коллекцию, которая живёт **внутри** экземпляра
родителя. У каждого родителя своя изолированная коллекция.

```ts
import { child } from '@effector-kit/models';

const orderModel = model({
  contract: orderContract,
  fn: ({ restaurant }) => {
    const lines = child(orderLineModel);

    const dishAdded = createEvent<Dish>();
    const lineRemoved = createEvent<string>();

    sample({
      clock: dishAdded,
      source: lines.$instances,
      filter: (current, dish) => !(dish.id in current),
      fn: (_, dish) => ({
        id: dish.id,
        data: { name: dish.name, price: dish.price, amount: 1 },
      }),
      target: lines.create,
    });

    sample({ clock: lineRemoved, target: lines.delete });

    return { restaurant, lines, dishAdded, lineRemoved };
  },
});
```

- `lines.create`, `lines.delete` и `lines.$instances` работают в контексте
  текущего экземпляра родителя
- удаление родителя удаляет его детей
- дети доступны через линзу родителя:
  `orderModel.lens.ids('napoli').lines.first().increased.target()`

::: warning Рекурсии пока нет
Модель не может быть дочерней для самой себя. Деревья приходится
моделировать с фиксированной глубиной или через id и `ref` — либо на
[моделях с ключами](./keyed-models#child), где модель может быть ребёнком
самой себя.
:::

## ref {#ref}

`ref(model)` отслеживает экземпляры, которые живут в другом месте. Родитель
ими не владеет: он лишь помнит их id.

```ts
import { ref } from '@effector-kit/models';

const dashboardModel = model({
  contract: dashboardContract,
  fn: ({ name }) => {
    const selected = ref(counterModel);

    const tracked = createEvent<string>();
    const untracked = createEvent<string>();
    const selectedReset = createEvent<number>();

    sample({ clock: tracked, target: selected.add });
    sample({ clock: untracked, target: selected.remove });

    // Only the tracked instances are targeted.
    sample({
      clock: selectedReset,
      target: selected.lens.count.target(),
    });

    return { name, selected, tracked, untracked, selectedReset };
  },
});
```

| Юнит              | Описание                             |
| ----------------- | ------------------------------------ |
| `selected.add`    | начать отслеживать id                |
| `selected.remove` | перестать отслеживать id             |
| `selected.$ids`   | отслеживаемые id                     |
| `selected.lens`   | линза по отслеживаемым экземплярам   |

Когда отслеживаемый экземпляр удаляют через `model.delete`, ссылка его
забывает.

## union {#union}

`union({ ... })` группирует несколько моделей под ключами. Используется
через линзу или `ref`.

```ts
import { ref, union } from '@effector-kit/models';

const bookingModel = model({
  contract: bookingContract,
  fn: ({ route }) => {
    const passengers = ref(union({ adult: adultModel, child: childModel }));

    const adultAdded = createEvent<string>();
    const documentsCleared = createEvent();

    sample({ clock: adultAdded, target: passengers.add.adult });

    // One action, a different target for every variant.
    sample({
      clock: documentsCleared,
      fn: () => '',
      target: passengers.lens.match({
        adult: adult => adult.passport.target(),
        child: child => child.birthCertificate.target(),
      }),
    });

    return { route, passengers, adultAdded, documentsCleared };
  },
});
```

У ссылки на union `add` и `remove` — объекты с отдельным событием на каждый
ключ: `passengers.add.adult(id)`, `passengers.remove.child(id)`.

### Линза union

| Метод                           | Описание                                              |
| ------------------------------- | ----------------------------------------------------- |
| `match({...})`                  | направить действие в под-линзу своего варианта        |
| `only(...keys)`                 | оставить только часть вариантов                       |
| `where(fn)`                     | фильтр; в третьем аргументе есть `match` и `uniqueId` |
| `ids(...ids)`                   | фильтр по id, собранным через `lens.uniqueId(key, id)` |
| `first()`, `last()`, `single()` | сузить до одной сущности                              |
| `delete()`                      | удалить выбранные экземпляры всех вариантов           |

```ts
passengers.lens.only('adult').adult.passport.target();

passengers.lens.where((entity, _, ctx) =>
  ctx.match({
    adult: adult => adult.passport.length === 0,
    child: child => child.age < 2,
  }),
);
```
