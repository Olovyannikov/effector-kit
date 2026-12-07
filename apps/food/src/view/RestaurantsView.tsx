import { useCollection } from '@effector-tools/models/react';
import { useUnit } from 'effector-react';
import { restaurantOpened, Restaurants } from '../model';

const RestaurantCard = ({ id }: { id: string }) => {
  // Subscribes to one restaurant: the others do not rerender this card.
  const { state } = useCollection(Restaurants, id);
  const onOpen = useUnit(restaurantOpened);

  if (!state) {
    return null;
  }

  return (
    <div
      role="button"
      tabIndex={0}
      className="cursor-pointer mb-4 p-2 hover:bg-gray-100"
      onClick={() => onOpen(id)}
      onKeyDown={event => event.key === 'Enter' && onOpen(id)}
    >
      <p className="text-lg font-bold">{state.name}</p>
      <p className="flex gap-x-1 text-sm text-gray-500">
        {state.category.map(item => (
          <span className="categories capitalize" key={item}>
            {item}
          </span>
        ))}
      </p>
      <p className="text-sm text-gray-400 mt-1">{state.description}</p>
    </div>
  );
};

export const RestaurantsView = () => {
  const ids = useUnit(Restaurants.$ids);

  return (
    <div className="max-w-md mx-auto bg-white rounded-lg shadow-md overflow-hidden">
      <div className="p-4">
        <h1 className="text-2xl font-bold">Выберите ресторан</h1>
      </div>
      <div className="p-4">
        {ids.map(id => (
          <RestaurantCard key={id} id={id} />
        ))}
      </div>
    </div>
  );
};
