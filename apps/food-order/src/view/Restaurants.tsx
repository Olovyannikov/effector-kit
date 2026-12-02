import { useUnit } from 'effector-react';
import { useModel } from '@effector-kit/react';
import { orderModel, restaurantOpened, restaurants } from '../model';

export function Restaurants() {
  const { onRestaurantOpen } = useUnit({ onRestaurantOpen: restaurantOpened });
  // Every order that is still alive, no matter which screen created it.
  const orders = useModel(orderModel, orderModel.lens);

  return (
    <ul className="cards">
      {restaurants.map(restaurant => {
        const order = orders.find(item => item.id === restaurant.id);
        const dishes = order?.lines.length ?? 0;

        return (
          <li key={restaurant.id}>
            <button
              type="button"
              aria-label={`Open ${restaurant.name}`}
              onClick={() => onRestaurantOpen(restaurant.id)}
            >
              <strong>{restaurant.name}</strong>
              <span className="muted">{restaurant.cuisine}</span>
              {dishes > 0 && (
                <span className="badge">{dishes} in the order</span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
