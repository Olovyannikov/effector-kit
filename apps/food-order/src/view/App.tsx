import { useUnit } from 'effector-react';
import { $route, findRestaurant, restaurantsOpened } from '../model';
import { Menu } from './Menu';
import { Restaurants } from './Restaurants';

export function App() {
  const { route, onRestaurantsOpen } = useUnit({
    route: $route,
    onRestaurantsOpen: restaurantsOpened,
  });
  const restaurant =
    route.name === 'restaurants' ? undefined : findRestaurant(route.restaurant);

  return (
    <main className="app">
      <h1>Food order</h1>

      {route.name === 'menu' && restaurant ? (
        // `key` gives every restaurant its own subtree, so `useModel` binds
        // to the order of exactly this restaurant.
        <Menu key={restaurant.id} restaurant={restaurant} />
      ) : route.name === 'done' && restaurant ? (
        <section className="done">
          <p>Your order from {restaurant.name} is on its way.</p>
          <button type="button" onClick={() => onRestaurantsOpen()}>
            Back to restaurants
          </button>
        </section>
      ) : (
        <Restaurants />
      )}
    </main>
  );
}
