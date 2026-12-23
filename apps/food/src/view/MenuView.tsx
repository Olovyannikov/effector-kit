import { useModel } from '@effector-tools/models/react';
import { useList, useUnit } from 'effector-react';
import {
  $currentOrder,
  $menuIds,
  Dishes,
  dishOpened,
  orderOpened,
  restaurantsOpened,
} from '../model';
import { AddToOrder, Title } from './components';

const MenuItem = ({ id }: { id: string }) => {
  const dish = useModel(Dishes, id);
  const onOpen = useUnit(dishOpened);

  if (!dish) {
    return null;
  }

  return (
    <div
      role="button"
      tabIndex={0}
      className="cursor-pointer flex justify-between items-center mb-4 p-2 hover:bg-gray-100"
      onClick={() => onOpen(dish.name)}
      onKeyDown={event => event.key === 'Enter' && onOpen(dish.name)}
    >
      <p className="text-lg font-bold">{dish.name}</p>
      <p className="text-lg text-teal-500">{dish.price}₸</p>
    </div>
  );
};

export const MenuView = ({ restaurant }: { restaurant: string }) => {
  const { order, onOrderOpen, onBack } = useUnit({
    order: $currentOrder,
    onOrderOpen: orderOpened,
    onBack: restaurantsOpened,
  });
  const items = useList($menuIds, {
    getKey: id => id,
    fn: id => <MenuItem id={id} />,
  });
  const totalPrice = order?.total ?? 0;

  return (
    <>
      <div className="max-w-md mx-auto mb-24 bg-white rounded-lg shadow-md overflow-hidden">
        <div className="p-4">
          <Title goBack={onBack} text={restaurant} />
          <h2 className="text-2xl font-bold mb-4">Выберите блюдо</h2>
          {items}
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
