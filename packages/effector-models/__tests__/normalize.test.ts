import { allSettled, createWatch, fork } from 'effector';
import { describe, expect, test } from 'vitest';

import { child, collection, collectionState, normalize, ref } from '../lib';

let counter = 0;
const uniq = (name: string) => `normalize-${name}-${counter++}`;

interface DishDto {
  name: string;
  price: number;
}

interface RestaurantDto {
  name: string;
  city: string;
  dishes: DishDto[];
}

function setup() {
  const Restaurants = collection({
    name: uniq('restaurants'),
    defaults: { name: '', city: '' },
  });
  const Dishes = collection({
    name: uniq('dishes'),
    defaults: { restaurant: '', name: '', price: 0 },
  });
  const dishes = child({
    parent: Restaurants,
    children: Dishes,
    key: 'restaurant',
  });
  const menu = normalize(Restaurants, {
    id: (restaurant: RestaurantDto) => restaurant.name,
    nested: {
      dishes: {
        relation: dishes,
        id: (dish, { parentId }) => `${parentId}/${dish.name}`,
      },
    },
  });
  const scope = fork();

  return { Restaurants, Dishes, dishes, menu, scope };
}

const document: RestaurantDto[] = [
  {
    name: 'Napoli',
    city: 'Rome',
    dishes: [
      { name: 'Margherita', price: 9 },
      { name: 'Tiramisu', price: 6 },
    ],
  },
  { name: 'Umami', city: 'Tokyo', dishes: [{ name: 'Ramen', price: 14 }] },
];

describe('normalize', () => {
  test('вложенный документ раскладывается по моделям; поле связи заполняется само', async () => {
    const { Restaurants, Dishes, dishes, menu, scope } = setup();

    await allSettled(menu.set, { scope, params: document });

    expect(scope.getState(Restaurants.$instances)).toEqual({
      Napoli: { name: 'Napoli', city: 'Rome' },
      Umami: { name: 'Umami', city: 'Tokyo' },
    });
    expect(scope.getState(Dishes.$instances)['Napoli/Tiramisu']).toEqual({
      restaurant: 'Napoli',
      name: 'Tiramisu',
      price: 6,
    });
    expect(scope.getState(dishes.$idsByParent)).toEqual({
      Napoli: ['Napoli/Margherita', 'Napoli/Tiramisu'],
      Umami: ['Umami/Ramen'],
    });
  });

  test('set: пропавшее удаляется, новое создаётся, неизменённое сохраняет ссылку', async () => {
    const { Restaurants, Dishes, menu, scope } = setup();
    await allSettled(menu.set, { scope, params: document });
    const before = scope.getState(Dishes.$instances);
    const facts: [string, string[]][] = [];
    createWatch({
      unit: Dishes.created,
      scope,
      fn: ids => facts.push(['created', ids]),
    });
    createWatch({
      unit: Dishes.deleted,
      scope,
      fn: ids => facts.push(['deleted', ids]),
    });

    await allSettled(menu.set, {
      scope,
      params: [
        {
          name: 'Napoli',
          city: 'Rome',
          dishes: [
            { name: 'Margherita', price: 9 },
            { name: 'Diavola', price: 12 },
          ],
        },
      ],
    });

    expect(scope.getState(Restaurants.$ids)).toEqual(['Napoli']);
    expect(scope.getState(Dishes.$ids)).toEqual([
      'Napoli/Margherita',
      'Napoli/Diavola',
    ]);
    expect(scope.getState(Dishes.$instances)['Napoli/Margherita']).toBe(
      before['Napoli/Margherita'],
    );
    expect(facts).toContainEqual(['created', ['Napoli/Diavola']]);
    expect(
      facts
        .filter(([type]) => type === 'deleted')
        .flatMap(([, ids]) => ids)
        .sort(),
    ).toEqual(['Napoli/Tiramisu', 'Umami/Ramen']);
  });

  test('set не трогает ссылки на оставшиеся экземпляры', async () => {
    const { Dishes, menu, scope } = setup();
    const Carts = collection({
      name: uniq('carts'),
      defaults: { items: [] as string[] },
    });
    ref({ from: Carts, field: 'items', to: Dishes });
    await allSettled(menu.set, { scope, params: document });
    await allSettled(Carts.create, {
      scope,
      params: {
        id: 'cart',
        data: { items: ['Napoli/Margherita', 'Umami/Ramen'] },
      },
    });

    await allSettled(menu.set, { scope, params: document.slice(0, 1) });

    expect(scope.getState(Carts.$instances).cart?.items).toEqual([
      'Napoli/Margherita',
    ]);
  });

  test('upsert дополняет и ничего не удаляет', async () => {
    const { Restaurants, Dishes, menu, scope } = setup();
    await allSettled(menu.set, { scope, params: document });

    await allSettled(menu.upsert, {
      scope,
      params: {
        name: 'Umami',
        city: 'Kyoto',
        dishes: [{ name: 'Gyoza', price: 7 }],
      },
    });

    expect(scope.getState(Restaurants.$instances).Umami?.city).toBe('Kyoto');
    expect(scope.getState(Dishes.$ids)).toEqual([
      'Napoli/Margherita',
      'Napoli/Tiramisu',
      'Umami/Ramen',
      'Umami/Gyoza',
    ]);
  });

  test('data задаёт данные экземпляра; пустой документ очищает модели', async () => {
    const Restaurants = collection({
      name: uniq('restaurants'),
      defaults: { title: '', dishCount: 0 },
    });
    const Dishes = collection({
      name: uniq('dishes'),
      defaults: { restaurant: '', title: '' },
    });
    const dishes = child({
      parent: Restaurants,
      children: Dishes,
      key: 'restaurant',
    });
    const menu = normalize(Restaurants, {
      id: (restaurant: RestaurantDto) => restaurant.name,
      data: restaurant => ({
        title: restaurant.name.toUpperCase(),
        dishCount: restaurant.dishes.length,
      }),
      nested: {
        dishes: {
          relation: dishes,
          id: (dish, { parentId, index }) => `${parentId}#${index}`,
          data: dish => ({ title: dish.name }),
        },
      },
    });
    const scope = fork();

    await allSettled(menu.set, { scope, params: document });

    expect(scope.getState(Restaurants.$instances).Napoli).toEqual({
      title: 'NAPOLI',
      dishCount: 2,
    });
    expect(scope.getState(Dishes.$instances)['Napoli#1']).toEqual({
      restaurant: 'Napoli',
      title: 'Tiramisu',
    });

    await allSettled(menu.set, { scope, params: [] });
    expect(scope.getState(Restaurants.$ids)).toEqual([]);
    expect(scope.getState(Dishes.$ids)).toEqual([]);
  });
});

describe('normalize: дерево', () => {
  interface TodoDto {
    title: string;
    subtasks?: TodoDto[];
  }

  function tree() {
    const Todos = collection({
      name: uniq('todos'),
      defaults: { parentId: null as string | null, title: '', done: false },
    });
    const todos = child({ parent: Todos, children: Todos, key: 'parentId' });
    const outline = normalize(Todos, {
      id: (_: TodoDto, { parentId, index }) =>
        parentId === null ? `t${index + 1}` : `${parentId}.${index + 1}`,
      nested: { subtasks: { relation: todos, recursive: true } },
    });

    return { Todos, todos, outline, scope: fork() };
  }

  const document: TodoDto[] = [
    { title: 'Trip' },
    {
      title: 'Work',
      subtasks: [
        { title: 'Report', subtasks: [{ title: 'Draft' }, { title: 'Send' }] },
        { title: 'Call' },
      ],
    },
  ];

  test('дерево любой глубины раскладывается в одну модель, в порядке обхода в глубину', async () => {
    const { Todos, todos, outline, scope } = tree();

    await allSettled(outline.set, { scope, params: document });

    expect(scope.getState(Todos.$ids)).toEqual([
      't1',
      't2',
      't2.1',
      't2.1.1',
      't2.1.2',
      't2.2',
    ]);
    expect(scope.getState(Todos.$instances)['t2.1.2']).toEqual({
      parentId: 't2.1',
      title: 'Send',
      done: false,
    });
    expect(scope.getState(todos.$idsByParent)).toEqual({
      t2: ['t2.1', 't2.2'],
      't2.1': ['t2.1.1', 't2.1.2'],
    });
  });

  test('повторный set с той же формой не меняет состояние', async () => {
    const { Todos, outline, scope } = tree();
    await allSettled(outline.set, { scope, params: document });
    const before = scope.getState(Todos.$state);

    await allSettled(outline.set, { scope, params: document });

    expect(scope.getState(Todos.$state)).toBe(before);
  });

  test('set сохраняет то, чего нет в документе, только у оставшихся экземпляров', async () => {
    const { Todos, outline, scope } = tree();
    await allSettled(outline.set, { scope, params: document });

    await allSettled(outline.set, { scope, params: document.slice(1) });

    // Вторая ветка стала первой: ключи считаются от позиции.
    expect(scope.getState(Todos.$ids)).toEqual([
      't1',
      't1.1',
      't1.1.1',
      't1.1.2',
      't1.2',
    ]);
    expect(scope.getState(Todos.$instances).t1?.title).toBe('Work');
  });

  test('состояние, собранное из документа, годится для fork({ values })', async () => {
    const { Todos, outline } = tree();
    const built = fork();
    await allSettled(outline.set, { scope: built, params: document });

    const scope = fork({
      values: [
        [Todos.$state, collectionState(built.getState(Todos.$instances))],
      ],
    });

    expect(scope.getState(Todos.$ids)).toHaveLength(6);
  });
});
