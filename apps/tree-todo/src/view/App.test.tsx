import { StrictMode } from 'react';
import { fork } from 'effector';
import { Provider } from 'effector-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { App } from './App';

afterEach(cleanup);

function add(label: string, title: string) {
  const input = screen.getByLabelText(label);

  fireEvent.change(input, { target: { value: title } });
  fireEvent.submit(input);
}

test('builds a tree, completes a node and removes a branch', async () => {
  render(
    <StrictMode>
      <Provider value={fork()}>
        <App />
      </Provider>
    </StrictMode>,
  );

  add('New todo', 'Trip');
  await screen.findByText('Trip');
  add('New subtask for Trip', 'Tickets');
  await screen.findByText('Tickets');
  add('New subtask for Tickets', 'Choose seats');
  await screen.findByText('Choose seats');
  add('New todo', 'Party');
  await screen.findByText('0 of 4 completed');

  fireEvent.click(screen.getByLabelText('Choose seats'));
  await screen.findByText('1 of 4 completed');

  // Removing a node removes everything below it.
  fireEvent.click(screen.getByRole('button', { name: 'Remove Tickets' }));
  await screen.findByText('0 of 2 completed');
  expect(screen.queryByText('Choose seats')).toBeNull();
  expect(screen.getByText('Party')).toBeTruthy();
});
