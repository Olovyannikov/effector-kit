import { useUnit } from 'effector-react';
import { orderLines, restaurantOpened, restaurants } from '../model';

export function Restaurants() {
  const { linesByOrder, onRestaurantOpen } = useUnit({
    linesByOrder: orderLines.$idsByParent,
    onRestaurantOpen: restaurantOpened,
  });

  return (
    <ul className="cards">
      {restaurants.map(restaurant => {
        const dishes = linesByOrder[restaurant.id]?.length ?? 0;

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
