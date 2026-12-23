import { StrictMode } from 'react';
import { fork, allSettled } from 'effector';
import { Provider } from 'effector-react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { Todos } from '../model';
import { App } from './App';

afterEach(cleanup);

function setup() {
  const scope = fork();
  render(
    <StrictMode>
      <Provider value={scope}>
        <App />
      </Provider>
    </StrictMode>,
  );
  return scope;
}

function addTodo(title: string) {
  fireEvent.change(screen.getByLabelText('New todo'), {
    target: { value: title },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
}

function addSubtask(todo: string, title: string) {
  const input = screen.getByLabelText(`New subtask for ${todo}`);

  fireEvent.change(input, { target: { value: title } });
  fireEvent.submit(input);
}

const counter = () => screen.getByTestId('counter').textContent;

test('adds, completes, filters and clears todos', async () => {
  setup();

  addTodo('Buy milk');
  addTodo('Write docs');
  expect(await screen.findByText('Buy milk')).toBeTruthy();
  expect(counter()).toBe('2 of 2 left');

  fireEvent.click(screen.getByLabelText('Buy milk'));
  await screen.findByText('1 of 2 left');

  fireEvent.click(screen.getByRole('button', { name: 'active' }));
  expect(screen.queryByText('Buy milk')).toBeNull();
  expect(screen.getByText('Write docs')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'all' }));
  fireEvent.click(screen.getByRole('button', { name: 'Clear completed' }));
  await screen.findByText('1 of 1 left');
  expect(screen.queryByText('Buy milk')).toBeNull();

  fireEvent.click(screen.getByLabelText('Mark all as completed'));
  await screen.findByText('0 of 1 left');
});

test('keeps subtasks isolated between todos', async () => {
  setup();

  addTodo('Trip');
  addTodo('Party');
  await screen.findByText('Party');

  addSubtask('Trip', 'Tickets');
  addSubtask('Trip', 'Hotel');
  addSubtask('Party', 'Cake');
  await screen.findByText('Cake');

  fireEvent.click(screen.getByLabelText('Tickets'));
  await screen.findByText('1/2');
  expect(screen.getByText('0/1')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Remove Hotel' }));
  await screen.findByText('1/1');
  expect(screen.getByText('Cake')).toBeTruthy();
  expect(screen.getByText('Tickets')).toBeTruthy();
});

test('keeps the unfinished subtask draft with its todo when tasks move', async () => {
  const scope = setup();
  addTodo('Trip');
  addTodo('Party');
  const field = (todo: string) =>
    screen.getByLabelText<HTMLInputElement>(`New subtask for ${todo}`);
  fireEvent.change(field('Trip'), { target: { value: 'Book hotel' } });
  await act(async () => {
    await allSettled(Todos.instances.move, {
      scope,
      params: { id: 'todo-2', to: 0 },
    });
  });
  expect(screen.getAllByPlaceholderText('Add a subtask')[0]).toBe(
    field('Party'),
  );
  expect(field('Party').value).toBe('');
  expect(field('Trip').value).toBe('Book hotel');
});
