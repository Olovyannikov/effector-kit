import { StrictMode } from 'react';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { backend } from '../api/backend';
import type { PlacedOrder } from '../types';
import { appStarted, confirmOrderFx, reserveFx } from '../model';
import { App } from './App';

afterEach(cleanup);

const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));
const open = (text: string) => fireEvent.click(screen.getByText(text));

async function setup(
  confirm: (order: PlacedOrder) => PlacedOrder | Promise<PlacedOrder> = order =>
    order,
) {
  const scope = fork({
    handlers: backend(
      new Map<any, (params: any) => unknown>([
        [confirmOrderFx, confirm],
        // The kitchen of the mocks: this dish has run out.
        [
          reserveFx,
          ({ dish }: { dish: string }) => {
            if (dish === 'Утиная грудка') {
              throw new Error(`Нет в наличии: ${dish}`);
            }
          },
        ],
      ]),
    ),
  });

  await allSettled(appStarted, { scope });
  render(
    <StrictMode>
      <Provider value={scope}>
        <App />
      </Provider>
    </StrictMode>,
  );
}

test('фильтр по кухне оставляет подходящие рестораны', async () => {
  await setup();

  click('italian');
  expect(screen.getByText('La Bella Vita')).toBeTruthy();
  expect(screen.queryByText('Кафе у дома')).toBeNull();

  click('Все');
  expect(screen.getByText('Кафе у дома')).toBeTruthy();
});

test('блюдо с добавками попадает в заказ, заказ оформляется', async () => {
  await setup();

  open('Кафе у дома');
  // Пока заказ пуст, перейти к нему нельзя.
  expect(
    screen.getByRole('button', {
      name: 'Добавьте блюдо для оформления заказа',
    }),
  ).toHaveProperty('disabled', true);

  open('Латте');
  // Обязательная группа не выбрана: кнопка говорит, чего не хватает.
  expect(
    screen.getByRole('button', { name: 'Выберите: Зёрна' }),
  ).toHaveProperty('disabled', true);

  click('Добавить Сахар');
  click('Добавить Сахар');
  expect(screen.getByTestId('amount-Сахар').textContent).toBe('2');
  click('Убрать Сахар');
  expect(screen.getByTestId('amount-Сахар').textContent).toBe('1');

  fireEvent.click(screen.getByRole('radio', { name: 'Кенийский кофе' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Индонезийский кофе' }));
  expect(screen.getByRole('radio', { name: 'Кенийский кофе' })).toHaveProperty(
    'checked',
    false,
  );

  click('Добавить в заказ за 1100₸');
  click('Перейти к заказу (1100₸)');

  expect(screen.getByText('Сахар x 1')).toBeTruthy();
  expect(screen.getByText('Индонезийский кофе')).toBeTruthy();
  expect(screen.getByTestId('total').textContent).toBe('1100₸');

  // Назад в меню: блюдо открывается с выбранными добавками.
  click('←');
  open('Латте');
  expect(screen.getByTestId('amount-Сахар').textContent).toBe('1');
  click('Обновить заказ (1100₸)');

  click('Перейти к заказу (1100₸)');
  click('Оформить заказ');

  await screen.findByText('Выберите ресторан');
  expect(screen.queryByText(/В заказе/)).toBeNull();
});

test('пока заказ оформляется, блюдо этого ресторана в него не добавить', async () => {
  let answer!: () => void;

  await setup(
    order =>
      new Promise(resolve => {
        answer = () => resolve(order);
      }),
  );

  open('Кафе у дома');
  open('Лимонный сорбет');
  click(/Добавить в заказ/);
  click(/Перейти к заказу/);
  click('Оформить заказ');

  expect(
    screen.getByRole('button', { name: 'Заказ оформляется' }),
  ).toHaveProperty('disabled', true);

  // Назад в меню и в блюдо: заказ в пути, изменить его нельзя.
  click('←');
  open('Лимонный сорбет');

  expect(
    screen.getByRole('button', { name: 'Заказ оформляется' }),
  ).toHaveProperty('disabled', true);

  // Back to the order: the progress of the transaction is shown there.
  click('←');
  click(/Перейти к заказу/);
  await screen.findByText('Подтверждаем заказ');

  answer();
  await screen.findByText('Выберите ресторан');
});

test('кухня отказала: заказ не оформлен, причина видна, заказ можно поправить', async () => {
  await setup();

  open('Кафе у дома');
  open('Утиная грудка');
  click(/Добавить в заказ/);
  click(/Перейти к заказу/);
  click('Оформить заказ');

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Заказ не оформлен: Нет в наличии: Утиная грудка',
  );
  expect(screen.getByRole('button', { name: 'Оформить заказ' })).toHaveProperty(
    'disabled',
    false,
  );

  // Without the dish the order is placed.
  click('Убрать Утиная грудка');
  expect(screen.queryByRole('alert')).toBeNull();
});
