import { useUnit } from 'effector-react';
import { $route } from '../model';
import { DishView } from './DishView';
import { MenuView } from './MenuView';
import { OrderView } from './OrderView';
import { RestaurantsView } from './RestaurantsView';

export function App() {
  const route = useUnit($route);

  switch (route.name) {
    case 'menu':
      return <MenuView restaurant={route.restaurant} />;
    case 'dish':
      return <DishView />;
    case 'order':
      return <OrderView restaurant={route.restaurant} />;
    default:
      return <RestaurantsView />;
  }
}
