import { useUnit } from 'effector-react';
import { useModel } from '@effector-kit/react';
import {
  $submitting,
  calculateTotal,
  orderModel,
  orderSubmitted,
  restaurantsOpened,
  type Restaurant,
} from '../model';

export function Menu({ restaurant }: { restaurant: Restaurant }) {
  const { submitting, onRestaurantsOpen, onOrderSubmit } = useUnit({
    submitting: $submitting,
    onRestaurantsOpen: restaurantsOpened,
    onOrderSubmit: orderSubmitted,
  });

  // Creates the order on the first visit and reuses it afterwards.
  // `retain: true` keeps the instance alive when the user leaves the screen.
  const order = useModel(orderModel, {
    id: restaurant.id,
    data: { restaurant: restaurant.id },
    retain: true,
  });
  const total = calculateTotal(order.lines);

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
              disabled={order.lines.some(line => line.id === dish.id)}
              onClick={() => order.onDishAdded(dish)}
            >
              ${dish.price}
            </button>
          </li>
        ))}
      </ul>

      <h3>Your order</h3>
      {order.lines.length === 0 ? (
        <p className="muted">Pick something from the menu.</p>
      ) : (
        <>
          <ul className="lines">
            {order.lines.map(line => (
              <li key={line.id}>
                <span className="name">{line.name}</span>
                <button
                  type="button"
                  aria-label={`Less ${line.name}`}
                  disabled={line.amount === 1}
                  onClick={() => line.onDecreased()}
                >
                  −
                </button>
                <span className="amount" data-testid={`amount-${line.id}`}>
                  {line.amount}
                </span>
                <button
                  type="button"
                  aria-label={`More ${line.name}`}
                  onClick={() => line.onIncreased()}
                >
                  +
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${line.name}`}
                  onClick={() => order.onLineRemoved(line.id)}
                >
                  ×
                </button>
              </li>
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
