import { StrictMode } from 'react';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { appStarted } from '../model';
import { App } from './App';

afterEach(cleanup);

const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const input = (label: RegExp) =>
  screen.getByLabelText(label) as HTMLInputElement;

test('books adults and children with different documents', async () => {
  const scope = fork();

  await allSettled(appStarted, { scope, params: { passengers: [] } });

  render(
    <StrictMode>
      <Provider value={scope}>
        <App />
      </Provider>
    </StrictMode>,
  );

  click('+ Adult');
  click('+ Child');
  await screen.findByText('2 passengers · $180');

  fireEvent.change(input(/^Passport of/), { target: { value: '12-34 ab56' } });
  fireEvent.change(input(/^Birth certificate of/), {
    target: { value: 'II-AB 123' },
  });
  await waitFor(() => {
    expect(input(/^Passport of/).value).toBe('123456');
    expect(input(/^Birth certificate of/).value).toBe('II-AB 123');
  });

  // Infants travel for free.
  fireEvent.change(input(/^Age of/), { target: { value: '1' } });
  await screen.findByText('2 passengers · $120');

  click('Clear documents');
  await waitFor(() => {
    expect(input(/^Passport of/).value).toBe('');
    expect(input(/^Birth certificate of/).value).toBe('');
  });

  fireEvent.click(screen.getByRole('button', { name: /^Remove adult/ }));
  await screen.findByText('1 passengers · $0');
  expect(screen.queryByLabelText(/^Passport of/)).toBeNull();
});
