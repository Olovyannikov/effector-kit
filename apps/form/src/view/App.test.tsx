import { StrictMode } from 'react';
import { fork } from 'effector';
import { Provider } from 'effector-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { checkEmailFx, placeOrderFx, type OrderValues } from '../model';
import { App } from './App';

afterEach(cleanup);

function setup() {
  const sent: OrderValues[] = [];
  const scope = fork({
    handlers: [
      [checkEmailFx, () => null],
      [
        placeOrderFx,
        (values: OrderValues) => {
          sent.push(values);

          return { emailError: null };
        },
      ],
    ],
  });

  render(
    <StrictMode>
      <Provider value={scope}>
        <App />
      </Provider>
    </StrictMode>,
  );

  return { sent };
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

test('shows errors on blur and on submit, clears them while typing', async () => {
  const { sent } = setup();

  fireEvent.blur(screen.getByLabelText('Email'));
  expect(await screen.findByText('Enter an email')).toBeTruthy();

  type('Email', 'ann');
  expect(await screen.findByText('This is not an email')).toBeTruthy();

  type('Email', 'ann@example.com');
  expect(screen.queryByRole('alert')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
  fireEvent.click(screen.getByRole('button', { name: 'Place order' }));

  expect(await screen.findByText('Enter a name')).toBeTruthy();
  expect(screen.getByText('Name the item')).toBeTruthy();
  expect(sent).toEqual([]);
});

test('places a valid order with its rows and resets the form', async () => {
  const { sent } = setup();

  type('Name', 'Ann');
  type('Email', 'ann@example.com');

  fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
  type('Item 1', 'Tea');
  type('Item 2', 'Milk');
  fireEvent.change(screen.getByLabelText('Quantity 2'), {
    target: { value: '3' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Remove item 1' }));
  expect((screen.getByLabelText('Item 1') as HTMLInputElement).value).toBe(
    'Milk',
  );

  fireEvent.click(screen.getByRole('button', { name: 'Place order' }));

  const placed = await screen.findByTestId('placed');

  expect(sent).toEqual([
    {
      customer: 'Ann',
      email: 'ann@example.com',
      comment: '',
      items: [{ title: 'Milk', qty: 3 }],
    },
  ]);
  expect(placed.textContent).toContain('"title": "Milk"');
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('');
  expect(screen.queryByLabelText('Item 1')).toBeNull();
});
