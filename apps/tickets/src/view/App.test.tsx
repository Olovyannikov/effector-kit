import { StrictMode } from 'react';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { MantineProvider } from '@mantine/core';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { order } from '../model';
import { App } from './App';

// jsdom has no layout: Mantine asks for these two.
beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = () => {};
});

afterEach(cleanup);

function setup() {
  const scope = fork();

  render(
    <StrictMode>
      <Provider value={scope}>
        <MantineProvider defaultColorScheme="dark">
          <App />
        </MantineProvider>
      </Provider>
    </StrictMode>,
  );

  return scope;
}

const setAmount = (value: string) =>
  fireEvent.change(screen.getByLabelText('Укажите количество пассажиров'), {
    target: { value },
  });

test('количество пассажиров управляет карточками; удаление сохраняет остальных', () => {
  setup();

  expect(screen.getByText('Бро добавь пассажиров пж')).toBeTruthy();

  setAmount('3');
  expect(screen.getAllByPlaceholderText('Имя')).toHaveLength(3);
  expect(screen.getByText('3. Взрослый')).toBeTruthy();

  fireEvent.change(screen.getAllByPlaceholderText('Имя')[2]!, {
    target: { value: 'Ann' },
  });
  fireEvent.click(screen.getByLabelText('Удалить пассажира 2'));

  // Третий пассажир стал вторым и сохранил введённое.
  const names = screen.getAllByPlaceholderText('Имя') as HTMLInputElement[];
  expect(names.map(input => input.value)).toEqual(['', 'Ann']);
  expect(screen.getByText('2. Взрослый')).toBeTruthy();
  expect(
    (screen.getByLabelText('Укажите количество пассажиров') as HTMLInputElement)
      .value,
  ).toBe('2');

  setAmount('0');
  expect(screen.queryByPlaceholderText('Имя')).toBeNull();
});

test('ошибки показаны под полями и уходят при заполнении', () => {
  setup();
  setAmount('1');

  expect(screen.getByText('firstname is a required field')).toBeTruthy();

  fireEvent.change(screen.getByPlaceholderText('Имя'), {
    target: { value: 'Ann' },
  });
  expect(screen.queryByText('firstname is a required field')).toBeNull();

  // «Нет отчества» отключает поле и снимает его ошибку.
  expect(screen.getByText('middlename is a required field')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Нет отчества'));
  expect(screen.queryByText('middlename is a required field')).toBeNull();
  expect(
    (screen.getByPlaceholderText('Отчество') as HTMLInputElement).disabled,
  ).toBe(true);
});

test('поля документа зависят от его типа', async () => {
  const scope = setup();
  setAmount('1');

  expect(screen.queryByPlaceholderText('Гражданство')).toBeNull();

  await act(() =>
    allSettled(order.lists.passengers.change, {
      scope,
      params: { row: 'r1', field: 'document.type', value: 'foreign-id' },
    }),
  );
  expect(screen.getByPlaceholderText('Гражданство')).toBeTruthy();
  expect(screen.getByText('citizenship is a required field')).toBeTruthy();

  await act(() =>
    allSettled(order.lists.passengers.change, {
      scope,
      params: { row: 'r1', field: 'document.type', value: 'military-ticket' },
    }),
  );
  expect(screen.getByPlaceholderText('Категория военнослужащего')).toBeTruthy();

  fireEvent.click(screen.getByLabelText('Нет отметки о прохождении службы'));
  expect(screen.queryByText('startDate is a required field')).toBeNull();
});
