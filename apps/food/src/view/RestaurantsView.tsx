import { useCollection } from '@effector-tools/models/react';
import clsx from 'clsx';
import { useStoreMap, useUnit } from 'effector-react';
import {
  $categories,
  $category,
  $loading,
  categorySelected,
  Orders,
  restaurantOpened,
  Restaurants,
  visibleRestaurants,
} from '../model';

const CategoryFilter = () => {
  const { categories, selected, onSelect } = useUnit({
    categories: $categories,
    selected: $category,
    onSelect: categorySelected,
  });

  if (categories.length === 0) {
    return null;
  }

  return (
    <div className="px-4 flex flex-wrap gap-2" role="group" aria-label="Кухня">
      {[null, ...categories].map(category => (
        <button
          key={category ?? 'all'}
          aria-pressed={selected === category}
          onClick={() => onSelect(category)}
          className={clsx(
            'px-3 py-1 rounded-full text-sm capitalize border',
            selected === category
              ? 'bg-teal-500 border-teal-500 text-white'
              : 'border-gray-300 text-gray-600 hover:bg-gray-100',
          )}
        >
          {category ?? 'Все'}
        </button>
      ))}
    </div>
  );
};

const RestaurantCard = ({ id }: { id: string }) => {
  // Subscribes to one restaurant: the others do not rerender this card.
  const { state } = useCollection(Restaurants, id);
  const onOpen = useUnit(restaurantOpened);
  const total = useStoreMap({
    store: Orders.$instances,
    keys: [id],
    fn: (orders, [restaurant]) => orders[restaurant]?.total ?? 0,
  });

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
      <div className="flex justify-between items-center">
        <p className="text-lg font-bold">{state.name}</p>
        {total > 0 && (
          <p className="text-sm text-teal-500">В заказе: {total}₸</p>
        )}
      </div>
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
  const { ids, loading } = useUnit({
    ids: visibleRestaurants.$ids,
    loading: $loading,
  });

  return (
    <div className="max-w-md mx-auto bg-white rounded-lg shadow-md overflow-hidden">
      <div className="p-4">
        <h1 className="text-2xl font-bold">Выберите ресторан</h1>
      </div>
      <CategoryFilter />
      <div className="p-4">
        {loading && ids.length === 0 ? (
          <p className="text-sm text-gray-400">Загружаем рестораны…</p>
        ) : (
          ids.map(id => <RestaurantCard key={id} id={id} />)
        )}
      </div>
    </div>
  );
};
