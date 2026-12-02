import { createEvent, sample } from 'effector';
import { child, model } from '@olovyannikov/effector-models';
import type { Dish } from './menu';

interface Order {
  restaurant: string;
}

export interface OrderLine {
  orderId: string;
  dishId: string;
  name: string;
  price: number;
  amount: number;
}

// One order per restaurant: the instance id is the restaurant id.
export const Orders = model({
  name: 'orders',
  defaults: { restaurant: '' } as Order,
});

export const OrderLines = model({
  name: 'order-lines',
  defaults: {
    orderId: '',
    dishId: '',
    name: '',
    price: 0,
    amount: 1,
  } as OrderLine,
  events: {
    increased: line => ({ ...line, amount: line.amount + 1 }),
    decreased: line =>
      line.amount > 1 ? { ...line, amount: line.amount - 1 } : line,
  },
});

// Lines belong to an order: placing (deleting) the order deletes them.
export const orderLines = child({
  parent: Orders,
  model: OrderLines,
  key: 'orderId',
});

export const orderOpened = createEvent<string>();
export const dishAdded = createEvent<{ restaurant: string; dish: Dish }>();

// `upsert` keeps an existing order and creates a missing one.
sample({
  clock: orderOpened,
  fn: restaurant => ({ id: restaurant, data: { restaurant } }),
  target: Orders.upsert,
});

sample({
  clock: dishAdded,
  source: OrderLines.$instances,
  filter: (lines, { restaurant, dish }) =>
    !(lineId(restaurant, dish.id) in lines),
  fn: (_, { restaurant, dish }) => ({
    id: lineId(restaurant, dish.id),
    data: {
      orderId: restaurant,
      dishId: dish.id,
      name: dish.name,
      price: dish.price,
    },
  }),
  target: OrderLines.create,
});

export function lineId(restaurant: string, dishId: string): string {
  return `${restaurant}:${dishId}`;
}

export function calculateTotal(
  lines: Array<Pick<OrderLine, 'price' | 'amount'>>,
): number {
  return lines.reduce((sum, line) => sum + line.price * line.amount, 0);
}
