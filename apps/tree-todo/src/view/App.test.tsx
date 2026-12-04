import { StrictMode } from 'react';
import { fork } from 'effector';
import { Provider } from 'effector-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { seedValues } from '../model';
import { App } from './App';

afterEach(cleanup);

function setup() {
  render(
    <StrictMode>
      <Provider value={fork({ values: seedValues })}>
        <App />
      </Provider>
    </StrictMode>,
  );
}

const draft = () => screen.getByLabelText('New todo') as HTMLInputElement;
const type = (value: string) =>
  fireEvent.change(draft(), { target: { value } });
const count = () => document.querySelector('.todo-count')?.textContent;
const shown = () =>
  [...document.querySelectorAll('[data-item-title]')].map(
    node => node.textContent,
  );

test('показывает дерево со счётчиками подзадач', () => {
  setup();

  expect(shown()).toEqual([
    '🖱 Double-click to edit',
    'Effector models',
    'Example task',
    'subtask #1',
    'Foo',
    'Bar',
    'subtask #2',
  ]);
  expect(screen.getByText('4 subtasks out of 4 are shown')).toBeTruthy();
  expect(count()).toBe('7 items');
});

test('добавляет задачу по Enter и подзадачу кнопкой «+»', () => {
  setup();

  type('Buy milk');
  fireEvent.keyDown(draft(), { key: 'Enter' });
  expect(shown().at(-1)).toBe('Buy milk');
  expect(draft().value).toBe('');

  type('Oat');
  fireEvent.click(screen.getByLabelText('Add a subtask to Buy milk'));
  expect(shown().slice(-2)).toEqual(['Buy milk', 'Oat']);
  expect(screen.getByText('1 subtasks out of 1 are shown')).toBeTruthy();
  expect(count()).toBe('9 items');
});

test('двойной клик включает редактирование: Enter сохраняет, Escape отменяет', () => {
  setup();

  fireEvent.doubleClick(screen.getByText('Effector models'));
  const input = screen.getByLabelText('Edit Effector models');
  expect(document.activeElement).toBe(input);

  fireEvent.change(input, { target: { value: 'Models' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(shown()).toContain('Models');

  fireEvent.doubleClick(screen.getByText('Models'));
  const again = screen.getByLabelText('Edit Models');
  fireEvent.change(again, { target: { value: 'Nope' } });
  fireEvent.keyDown(again, { key: 'Escape' });
  expect(shown()).toContain('Models');
  expect(shown()).not.toContain('Nope');
});

test('фильтр скрывает ветку выполненной задачи; «Clear completed» удаляет её', () => {
  setup();

  fireEvent.click(screen.getByLabelText('Complete subtask #1'));
  fireEvent.click(screen.getByText('Active'));

  expect(shown()).toEqual([
    '🖱 Double-click to edit',
    'Effector models',
    'Example task',
    'subtask #2',
  ]);
  expect(screen.getByText('1 subtasks out of 4 are shown')).toBeTruthy();

  fireEvent.click(screen.getByText('Completed'));
  expect(shown()).toEqual([]);

  fireEvent.click(screen.getByText('All'));
  fireEvent.click(screen.getByText('Clear completed'));
  expect(shown()).toEqual([
    '🖱 Double-click to edit',
    'Effector models',
    'Example task',
    'subtask #2',
  ]);
  expect(count()).toBe('4 items');
});

test('«отметить все» и удаление задачи с веткой', () => {
  setup();
  const toggleAll = screen.getByLabelText('Toggle all') as HTMLInputElement;

  fireEvent.click(toggleAll);
  expect(toggleAll.checked).toBe(true);
  expect(document.querySelectorAll('li[data-completed]')).toHaveLength(7);

  fireEvent.click(toggleAll);
  expect(document.querySelectorAll('li[data-completed]')).toHaveLength(0);

  fireEvent.click(screen.getByLabelText('Remove Example task'));
  expect(count()).toBe('2 items');
});
