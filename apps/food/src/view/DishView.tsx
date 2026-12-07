import { useList, useStoreMap, useUnit } from 'effector-react';
import {
  $currentDishTotalPrice,
  $dish,
  $dishAdditives,
  $isInOrder,
  $isOrderLocked,
  $missingAdditives,
  additiveAdded,
  additiveRemoved,
  $draft,
  dishAddedToOrder,
  isAdditiveSimple,
  menuOpened,
} from '../model';
import type { AdditiveSelect } from '../types';
import { AddToOrder, Radio, Title } from './components';

const DishNotFound = () => {
  const onBack = useUnit(menuOpened);

  return (
    <div className="max-w-md mx-auto bg-white rounded-lg shadow-md overflow-hidden">
      <Title goBack={onBack} text="Блюдо не найдено" />
      <p className="p-4 text-gray-500">Этого блюда больше нет в меню.</p>
    </div>
  );
};

const DishHead = () => {
  const { dish, onBack } = useUnit({ dish: $dish, onBack: menuOpened });

  return (
    <>
      <Title goBack={onBack} text={dish?.name ?? ''} />
      <div className="p-4">
        <p className="text-lg text-gray-500 mt-2">{dish?.price ?? 0}₸</p>
        <p className="text-sm text-gray-400 mt-2">{dish?.description}</p>
      </div>
    </>
  );
};

const AdditiveWithPrice = ({
  text,
  price,
}: {
  text: string;
  price: number;
}) => (
  <div className="flex items-center gap-x-3">
    <p className="text-md">{text}</p>
    <p className="text-teal-500 mr-2">+{price}₸</p>
  </div>
);

const AdditiveSimpleItem = ({
  additive,
  choice,
  price,
  amountPerItem,
}: {
  additive: string;
  choice: string;
  amountPerItem: 'single' | 'many';
  price: number;
}) => {
  // Subscribes to one additive of the draft: the other rows do not rerender.
  const draft = useStoreMap({
    store: $draft,
    keys: [additive],
    fn: (entries, [name]) =>
      entries.find(entry => entry.additive === name) ?? null,
  });
  const { onAdd, onRemove } = useUnit({
    onAdd: additiveAdded,
    onRemove: additiveRemoved,
  });
  const orderedAmount = draft?.choice === choice ? draft.amount : 0;
  const selected = orderedAmount !== 0;

  return (
    <div className="flex justify-between items-center mb-2">
      <AdditiveWithPrice text={choice} price={price} />
      <div className="flex items-center">
        {amountPerItem === 'single' ? (
          <Radio
            name={choice}
            checked={selected}
            onClick={() =>
              selected ? onRemove(additive) : onAdd({ additive, choice })
            }
          />
        ) : orderedAmount === 0 ? (
          <button
            aria-label={`Добавить ${choice}`}
            onClick={() => onAdd({ additive, choice })}
            className="text-teal-500 rounded-full px-0.5"
          >
            +
          </button>
        ) : (
          <>
            <button
              aria-label={`Убрать ${choice}`}
              onClick={() => onRemove(additive)}
              className="bg-teal-500 text-white rounded-full w-6 h-6 flex items-center justify-center"
            >
              -
            </button>
            <span className="mx-2" data-testid={`amount-${choice}`}>
              {orderedAmount}
            </span>
            <button
              aria-label={`Добавить ${choice}`}
              onClick={() => onAdd({ additive, choice })}
              className="bg-teal-500 text-white rounded-full w-6 h-6 flex items-center justify-center"
            >
              +
            </button>
          </>
        )}
      </div>
    </div>
  );
};

const AdditiveSelectItem = ({ name, options, required }: AdditiveSelect) => (
  <div className="mt-4">
    <h2 className="text-xl font-bold mb-2">
      {name}:
      {required && (
        <span className="ml-2 text-sm font-normal text-gray-400">
          обязательно
        </span>
      )}
    </h2>
    {options.map(({ name: choice, price, amountPerItem }) => (
      <AdditiveSimpleItem
        additive={name}
        choice={choice}
        price={price}
        amountPerItem={amountPerItem}
        key={choice}
      />
    ))}
  </div>
);

const DishAdditives = () => (
  <div className="p-4">
    <h2 className="text-xl font-bold mb-2">Добавки:</h2>
    {useList($dishAdditives, additive =>
      isAdditiveSimple(additive) ? (
        <AdditiveSimpleItem
          additive={additive.name}
          choice={additive.name}
          price={additive.price}
          amountPerItem={additive.amountPerItem}
        />
      ) : (
        <AdditiveSelectItem
          name={additive.name}
          options={additive.options}
          required={additive.required}
        />
      ),
    )}
  </div>
);

export const DishView = () => {
  const { dish, currentPrice, isInOrder, locked, missing, onSubmit } = useUnit({
    dish: $dish,
    currentPrice: $currentDishTotalPrice,
    isInOrder: $isInOrder,
    locked: $isOrderLocked,
    missing: $missingAdditives,
    onSubmit: dishAddedToOrder,
  });
  const showAdditives = useStoreMap($dishAdditives, list => list.length > 0);

  // The route may point at a dish that is gone from the menu after a reload.
  if (dish === null) {
    return <DishNotFound />;
  }

  return (
    <>
      <div className="max-w-md mx-auto mb-24 bg-white rounded-lg shadow-md overflow-hidden">
        <DishHead />
        {showAdditives && <DishAdditives />}
      </div>

      {/* The order of this restaurant is on its way: it cannot be changed. */}
      <AddToOrder onClick={onSubmit} disabled={locked || missing.length > 0}>
        {locked ? (
          <>Заказ оформляется</>
        ) : missing.length > 0 ? (
          <>Выберите: {missing.join(', ')}</>
        ) : isInOrder ? (
          <>Обновить заказ ({currentPrice}₸)</>
        ) : (
          <>Добавить в заказ за {currentPrice}₸</>
        )}
      </AddToOrder>
    </>
  );
};
