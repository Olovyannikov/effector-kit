import { useUnit } from 'effector-react';

import {
  $currentOrder,
  $placementProgress,
  menuOpened,
  type OrderLine,
  orderSubmitted,
} from '../model';
import { AddToOrder, Title } from './components';

const OrderRow = ({ line }: { line: OrderLine }) => (
  <div className="mb-4">
    <div className="flex justify-between items-center">
      <p className="text-lg font-bold">{line.dish}</p>
      <p className="text-lg text-teal-500">{line.totalPrice}₸</p>
    </div>
    <div className="ml-4">
      {line.additives.map(additive => (
        <div
          className="flex justify-between items-center"
          key={additive.additive}
        >
          <p className="text-md">
            {additive.choice} {additive.showAmount && <>x {additive.amount}</>}
          </p>
          <p className="text-md text-gray-500">{additive.totalPrice}₸</p>
        </div>
      ))}
    </div>
  </div>
);

export const OrderView = () => {
  const { order, progress, onBack, onSubmit } = useUnit({
    order: $currentOrder,
    progress: $placementProgress,
    onBack: menuOpened,
    onSubmit: orderSubmitted,
  });
  const lines = order?.lines ?? [];
  // Every order is placed on its own: another restaurant's order on the way
  // does not block this one.
  const locked = order?.locked ?? false;

  return (
    <>
      <div className="max-w-md mx-auto mb-24 bg-white rounded-lg shadow-md overflow-hidden">
        <Title goBack={onBack} text="Оформление заказа" />
        <div className="p-4">
          <h2 className="text-xl font-bold mb-4">Ваш заказ:</h2>

          {lines.map(line => (
            <OrderRow key={line.dish} line={line} />
          ))}

          <div className="flex justify-between items-center border-t border-gray-200 pt-4">
            <p className="text-lg font-bold">Итоговая стоимость:</p>
            <p className="text-lg text-teal-500" data-testid="total">
              {order?.total ?? 0}₸
            </p>
          </div>

          {progress !== null && (
            <p className="mt-4 text-sm text-gray-500" role="status">
              {progress}
            </p>
          )}
          {order?.error && (
            <p className="mt-4 text-sm text-red-500" role="alert">
              Заказ не оформлен: {order.error}
            </p>
          )}
        </div>
      </div>

      <AddToOrder onClick={onSubmit} disabled={locked || lines.length === 0}>
        {locked ? <>Заказ оформляется</> : <>Оформить заказ</>}
      </AddToOrder>
    </>
  );
};
