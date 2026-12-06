import { useChildIds, useCollection } from '@effector-tools/models/react';
import { useUnit } from 'effector-react';
import {
  $currentOrder,
  Dishes,
  dishes,
  dishOpened,
  orderOpened,
  restaurantsOpened,
} from '../model';
import { AddToOrder, Title } from './components';

const MenuItem = ({ id }: { id: string }) => {
  const { state } = useCollection(Dishes, id);
  const onOpen = useUnit(dishOpened);

  if (!state) {
    return null;
  }

  return (
    <div
      role="button"
      tabIndex={0}
      className="cursor-pointer flex justify-between items-center mb-4 p-2 hover:bg-gray-100"
      onClick={() => onOpen(state.name)}
      onKeyDown={event => event.key === 'Enter' && onOpen(state.name)}
    >
      <p className="text-lg font-bold">{state.name}</p>
      <p className="text-lg text-teal-500">{state.price}₸</p>
    </div>
  );
};

export const MenuView = ({ restaurant }: { restaurant: string }) => {
  const { order, onOrderOpen, onBack } = useUnit({
    order: $currentOrder,
    onOrderOpen: orderOpened,
    onBack: restaurantsOpened,
  });
  const dishIds = useChildIds(dishes, restaurant);
  const totalPrice = order?.total ?? 0;

  return (
    <>
      <div className="max-w-md mx-auto mb-24 bg-white rounded-lg shadow-md overflow-hidden">
        <div className="p-4">
          <Title goBack={onBack} text={restaurant} />
          <h2 className="text-2xl font-bold mb-4">Выберите блюдо</h2>
          {dishIds.map(id => (
            <MenuItem key={id} id={id} />
          ))}
        </div>
      </div>
      <AddToOrder disabled={totalPrice === 0} onClick={onOrderOpen}>
        {totalPrice === 0 ? (
          <>Добавьте блюдо для оформления заказа</>
        ) : (
          <>Перейти к заказу ({totalPrice}₸)</>
        )}
      </AddToOrder>
    </>
  );
};
