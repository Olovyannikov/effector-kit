import { createEvent, sample } from 'effector';
import {
  child,
  contract,
  define,
  model,
  type TNumber,
  type TString,
} from '@effector-kit/models';
import type { Dish } from './menu';

const orderLineModel = model({
  contract: contract({
    name: define.store(define.schema<TString>(), ''),
    price: define.store(define.schema<TNumber>(), 0),
    amount: define.store(define.schema<TNumber>(), 1),
  })(),
  fn: ({ name, price, amount }) => {
    const increased = createEvent();
    const decreased = createEvent();

    sample({
      clock: increased,
      source: amount,
      fn: value => value + 1,
      target: amount,
    });

    sample({
      clock: decreased,
      source: amount,
      filter: value => value > 1,
      fn: value => value - 1,
      target: amount,
    });

    return { name, price, amount, increased, decreased };
  },
});

// One order per restaurant: the instance id is the restaurant id.
export const orderModel = model({
  contract: contract({
    restaurant: define.store(define.schema<TString>(), ''),
  })(),
  fn: ({ restaurant }) => {
    // Order lines live inside the order: the line id is the dish id.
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

    sample({
      clock: lineRemoved,
      target: lines.delete,
    });

    return { restaurant, lines, dishAdded, lineRemoved };
  },
});

interface PricedLine {
  price: number;
  amount: number;
}

export function calculateTotal(lines: PricedLine[]): number {
  return lines.reduce((sum, line) => sum + line.price * line.amount, 0);
}
