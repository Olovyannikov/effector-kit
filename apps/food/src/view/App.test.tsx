import { StrictMode } from 'react';
import { fork } from 'effector';
import { Provider } from 'effector-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { submitOrderFx } from '../model';
import { App } from './App';

afterEach(cleanup);

const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const total = () => screen.getByTestId('total').textContent;

test('keeps an order per restaurant and places it', async () => {
  const scope = fork({ handlers: [[submitOrderFx, (id: string) => id]] });

  render(
    <StrictMode>
      <Provider value={scope}>
        <App />
      </Provider>
    </StrictMode>,
  );

  click('Open Napoli');
  click('Add Margherita');
  click('Add Diavola');
  await screen.findByText('Total: $21');

  click('More Margherita');
  await screen.findByText('Total: $30');
  expect(screen.getByTestId('amount-margherita').textContent).toBe('2');

  click('Remove Diavola');
  await screen.findByText('Total: $18');

  // The order of another restaurant is independent…
  click('← Restaurants');
  await screen.findByText('1 in the order');
  click('Open Umami');
  expect(screen.queryByTestId('total')).toBeNull();
  click('Add Gyoza');
  await screen.findByText('Total: $7');

  // …and the first one is still there after coming back.
  click('← Restaurants');
  click('Open Napoli');
  expect(total()).toBe('Total: $18');

  click('Place order');
  await screen.findByText('Your order from Napoli is on its way.');

  click('Back to restaurants');
  expect(screen.getAllByText('1 in the order')).toHaveLength(1);
});
