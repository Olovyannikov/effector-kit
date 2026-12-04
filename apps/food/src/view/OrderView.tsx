import { useStoreMap, useUnit } from 'effector-react';
import {
  $orderedDishes,
  $orderTotals,
  $submitInProgress,
  menuOpened,
  orderSubmitted,
  type OrderedDish,
} from '../model';
import { AddToOrder, Title } from './components';

const noDishes: OrderedDish[] = [];

export const OrderView = ({ restaurant }: { restaurant: string }) => {
  const { onBack, onSubmit, inProgress } = useUnit({
    onBack: menuOpened,
    onSubmit: orderSubmitted,
    inProgress: $submitInProgress,
  });
  const dishes = useStoreMap({
    store: $orderedDishes,
    keys: [restaurant],
    fn: (byRestaurant, [name]) => byRestaurant[name] ?? noDishes,
  });
  const totalPrice = useStoreMap({
    store: $orderTotals,
    keys: [restaurant],
    fn: (totals, [name]) => totals[name] ?? 0,
  });

  return (
    <>
      <div className="max-w-md mx-auto mb-24 bg-white rounded-lg shadow-md overflow-hidden">
        <Title goBack={onBack} text="Оформление заказа" />
        <div className="p-4">
          <h2 className="text-xl font-bold mb-4">Ваш заказ:</h2>

          {dishes.map(({ id, dish, totalPrice: dishPrice, additives }) => (
            <div className="mb-4" key={id}>
              <div className="flex justify-between items-center">
                <p className="text-lg font-bold">{dish}</p>
                <p className="text-lg text-teal-500">{dishPrice}₸</p>
              </div>
              <div className="ml-4">
                {additives.map(additive => (
                  <div
                    className="flex justify-between items-center"
                    key={additive.additive}
                  >
                    <p className="text-md">
                      {additive.choice}{' '}
                      {additive.showAmount && <>x {additive.amount}</>}
                    </p>
                    <p className="text-md text-gray-500">
                      {additive.totalPrice}₸
                    </p>
                  </div>
                ))}
              </div>
            </div>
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
        disabled={inProgress || dishes.length === 0}
      >
        {inProgress ? <>Заказ оформляется</> : <>Оформить заказ</>}
      </AddToOrder>
    </>
  );
};
