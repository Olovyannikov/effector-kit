import { useStoreMap, useUnit } from 'effector-react';
import {
  useChildIds,
  useInstance,
  useInstanceEvents,
} from '@olovyannikov/effector-models/react';
import {
  $submitting,
  calculateTotal,
  dishAdded,
  lineId,
  orderLines,
  OrderLines,
  orderSubmitted,
  restaurantsOpened,
  type Restaurant,
} from '../model';

export function Menu({ restaurant }: { restaurant: Restaurant }) {
  const { submitting, onRestaurantsOpen, onOrderSubmit, onDishAdd } = useUnit({
    submitting: $submitting,
    onRestaurantsOpen: restaurantsOpened,
    onOrderSubmit: orderSubmitted,
    onDishAdd: dishAdded,
  });
  const lineIds = useChildIds(orderLines, restaurant.id);
  const total = useStoreMap({
    store: OrderLines.$instances,
    keys: [lineIds],
    fn: (lines, [ids]) =>
      calculateTotal(ids.flatMap(id => (lines[id] ? [lines[id]] : []))),
  });

  return (
    <section>
      <button type="button" onClick={() => onRestaurantsOpen()}>
        ← Restaurants
      </button>
      <h2>{restaurant.name}</h2>

      <ul className="dishes">
        {restaurant.dishes.map(dish => (
          <li key={dish.id}>
            <div>
              <strong>{dish.name}</strong>
              <span className="muted">{dish.description}</span>
            </div>
            <button
              type="button"
              aria-label={`Add ${dish.name}`}
              disabled={lineIds.includes(lineId(restaurant.id, dish.id))}
              onClick={() => onDishAdd({ restaurant: restaurant.id, dish })}
            >
              ${dish.price}
            </button>
          </li>
        ))}
      </ul>

      <h3>Your order</h3>
      {lineIds.length === 0 ? (
        <p className="muted">Pick something from the menu.</p>
      ) : (
        <>
          <ul className="lines">
            {lineIds.map(id => (
              <Line key={id} id={id} />
            ))}
          </ul>
          <div className="checkout">
            <strong data-testid="total">Total: ${total}</strong>
            <button
              type="button"
              className="primary"
              disabled={submitting}
              onClick={() => onOrderSubmit(restaurant.id)}
            >
              {submitting ? 'Placing…' : 'Place order'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function Line({ id }: { id: string }) {
  // Changing the amount rerenders only this line (and the total).
  const line = useInstance(OrderLines, id);
  const { increased, decreased } = useInstanceEvents(OrderLines, id);
  const { onRemove } = useUnit({ onRemove: OrderLines.delete });

  if (!line) {
    return null;
  }

  return (
    <li>
      <span className="name">{line.name}</span>
      <button
        type="button"
        aria-label={`Less ${line.name}`}
        disabled={line.amount === 1}
        onClick={() => decreased()}
      >
        −
      </button>
      <span className="amount" data-testid={`amount-${line.dishId}`}>
        {line.amount}
      </span>
      <button
        type="button"
        aria-label={`More ${line.name}`}
        onClick={() => increased()}
      >
        +
      </button>
      <button
        type="button"
        aria-label={`Remove ${line.name}`}
        onClick={() => onRemove(id)}
      >
        ×
      </button>
    </li>
  );
}
