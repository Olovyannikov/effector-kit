import {
  useChildIds,
  useComputed,
  useTaskPending,
} from '@effector-tools/models/react';
import { useUnit } from 'effector-react';
import {
  dishOrders,
  menuOpened,
  orderedDishes,
  orderSubmitted,
  orderTotals,
  submission,
} from '../model';
import { AddToOrder, Title } from './components';

const OrderRow = ({ id }: { id: string }) => {
  // The row of one ordered dish: its price and additives, joined with the menu.
  const row = useComputed(orderedDishes, id);

  if (!row) {
    return null;
  }

  return (
    <div className="mb-4">
      <div className="flex justify-between items-center">
        <p className="text-lg font-bold">{row.dish}</p>
        <p className="text-lg text-teal-500">{row.totalPrice}₸</p>
      </div>
      <div className="ml-4">
        {row.additives.map(additive => (
          <div
            className="flex justify-between items-center"
            key={additive.additive}
          >
            <p className="text-md">
              {additive.choice}{' '}
              {additive.showAmount && <>x {additive.amount}</>}
            </p>
            <p className="text-md text-gray-500">{additive.totalPrice}₸</p>
          </div>
        ))}
      </div>
    </div>
  );
};

export const OrderView = ({ restaurant }: { restaurant: string }) => {
  const { onBack, onSubmit } = useUnit({
    onBack: menuOpened,
    onSubmit: orderSubmitted,
  });
  // Every order is placed on its own: another restaurant's order on the way
  // does not block this one.
  const inProgress = useTaskPending(submission, restaurant);
  const dishIds = useChildIds(dishOrders, restaurant);
  const totalPrice = useComputed(orderTotals, restaurant) ?? 0;

  return (
    <>
      <div className="max-w-md mx-auto mb-24 bg-white rounded-lg shadow-md overflow-hidden">
        <Title goBack={onBack} text="Оформление заказа" />
        <div className="p-4">
          <h2 className="text-xl font-bold mb-4">Ваш заказ:</h2>

          {dishIds.map(id => (
            <OrderRow key={id} id={id} />
          ))}

          <div className="flex justify-between items-center border-t border-gray-200 pt-4">
            <p className="text-lg font-bold">Итоговая стоимость:</p>
            <p className="text-lg text-teal-500" data-testid="total">
              {totalPrice}₸
            </p>
          </div>
        </div>
      </div>

      <AddToOrder
        onClick={onSubmit}
        disabled={inProgress || dishIds.length === 0}
      >
        {inProgress ? <>Заказ оформляется</> : <>Оформить заказ</>}
      </AddToOrder>
    </>
  );
};
