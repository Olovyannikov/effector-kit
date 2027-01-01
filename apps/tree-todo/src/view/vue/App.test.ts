import { allSettled, fork } from 'effector';
import { EffectorScopePlugin } from 'effector-vue/composition';
import { fireEvent, screen } from '@testing-library/dom';
import { createApp, nextTick } from 'vue';
import { expect, onTestFinished, test } from 'vitest';
import { initialTodos, outline } from '../../model';
import App from './App.vue';

async function setup(todos = initialTodos) {
  const scope = fork();
  await allSettled(outline.set, { scope, params: todos });
  const el = document.body.appendChild(document.createElement('div'));
  const app = createApp(App).use(EffectorScopePlugin({ scope }));
  app.mount(el);
  onTestFinished(() => {
    app.unmount();
    el.remove();
  });
}

const draft = () => screen.getByLabelText('New todo') as HTMLInputElement;
const type = (value: string) => fireEvent.input(draft(), { target: { value } });
const count = () => document.querySelector('.todo-count')?.textContent;
const shown = () =>
  [...document.querySelectorAll('[data-item-title]')].map(
    node => node.textContent,
  );

test('shows the tree with subtask counters', async () => {
  await setup();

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

test('adds a todo with Enter and a subtask with the "+" button', async () => {
  await setup();

  type('Buy milk');
  fireEvent.keyDown(draft(), { key: 'Enter' });
  await nextTick();
  expect(shown().at(-1)).toBe('Buy milk');
  expect(draft().value).toBe('');

  type('Oat');
  fireEvent.click(screen.getByLabelText('Add a subtask to Buy milk'));
  await nextTick();
  expect(shown().slice(-2)).toEqual(['Buy milk', 'Oat']);
  expect(screen.getByText('1 subtasks out of 1 are shown')).toBeTruthy();
  expect(count()).toBe('9 items');
});

test('double click starts editing: Enter saves, Escape cancels', async () => {
  await setup();

  fireEvent.doubleClick(screen.getByText('Effector models'));
  await nextTick();
  const input = screen.getByLabelText('Edit Effector models');
  expect(document.activeElement).toBe(input);

  fireEvent.input(input, { target: { value: 'Models' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await nextTick();
  expect(shown()).toContain('Models');

  fireEvent.doubleClick(screen.getByText('Models'));
  await nextTick();
  const again = screen.getByLabelText('Edit Models');
  fireEvent.input(again, { target: { value: 'Nope' } });
  fireEvent.keyDown(again, { key: 'Escape' });
  await nextTick();
  expect(shown()).toContain('Models');
  expect(shown()).not.toContain('Nope');
});

test('leaves Enter and Escape to the IME while composing', async () => {
  await setup();
  const before = shown();

  // The text reaches the model when the composition ends.
  fireEvent.compositionStart(draft());
  type('にほん');
  // `fireEvent` returns false when a handler calls `preventDefault()`.
  expect(fireEvent.keyDown(draft(), { key: 'Enter', isComposing: true })).toBe(
    true,
  );
  await nextTick();
  expect(shown()).toEqual(before);
  expect(draft().value).toBe('にほん');

  fireEvent.compositionEnd(draft());
  expect(fireEvent.keyDown(draft(), { key: 'Enter' })).toBe(false);
  await nextTick();
  expect(shown()).toEqual([...before, 'にほん']);

  fireEvent.doubleClick(screen.getByText('Foo'));
  await nextTick();
  const edit = screen.getByLabelText('Edit Foo') as HTMLInputElement;
  const editing = () => edit.closest('li')!.hasAttribute('data-editing');
  fireEvent.input(edit, { target: { value: 'Food' } });

  for (const key of ['Escape', 'Enter']) {
    fireEvent.keyDown(edit, { key, isComposing: true });
    await nextTick();
    expect(editing()).toBe(true);
    expect(edit.value).toBe('Food');
  }

  fireEvent.keyDown(edit, { key: 'Escape' });
  await nextTick();
  expect(editing()).toBe(false);
  expect(shown()).toContain('Foo');
});

test('the filter hides the branch of a completed todo, "Clear completed" removes it', async () => {
  await setup();

  fireEvent.click(screen.getByLabelText('Complete subtask #1'));
  await nextTick();
  fireEvent.click(screen.getByText('Active'));
  await nextTick();

  expect(shown()).toEqual([
    '🖱 Double-click to edit',
    'Effector models',
    'Example task',
    'subtask #2',
  ]);
  expect(screen.getByText('1 subtasks out of 4 are shown')).toBeTruthy();

  fireEvent.click(screen.getByText('Completed'));
  await nextTick();
  expect(shown()).toEqual([]);

  fireEvent.click(screen.getByText('All'));
  await nextTick();
  fireEvent.click(screen.getByText('Clear completed'));
  await nextTick();
  expect(shown()).toEqual([
    '🖱 Double-click to edit',
    'Effector models',
    'Example task',
    'subtask #2',
  ]);
  expect(count()).toBe('4 items');
});

test('"Toggle all" and removing a todo with its branch', async () => {
  await setup();
  const toggleAll = screen.getByLabelText('Toggle all') as HTMLInputElement;

  fireEvent.click(toggleAll);
  await nextTick();
  expect(toggleAll.checked).toBe(true);
  expect(document.querySelectorAll('li[data-completed]')).toHaveLength(7);

  fireEvent.click(toggleAll);
  await nextTick();
  expect(document.querySelectorAll('li[data-completed]')).toHaveLength(0);

  fireEvent.click(screen.getByLabelText('Remove Example task'));
  await nextTick();
  expect(count()).toBe('2 items');
});

test('"Toggle all" stays unchecked on an empty list', async () => {
  await setup([]);
  const toggleAll = screen.getByLabelText('Toggle all') as HTMLInputElement;

  fireEvent.click(toggleAll);
  await nextTick();
  expect(toggleAll.checked).toBe(false);
});

test('sorts the roots by title and restores the order with their branches', async () => {
  await setup();
  const original = shown();
  type('Alpha');
  fireEvent.keyDown(draft(), { key: 'Enter' });
  await nextTick();
  type('Zulu');
  fireEvent.keyDown(draft(), { key: 'Enter' });
  await nextTick();
  const sort = screen.getByLabelText('Sort root tasks by title');
  fireEvent.click(sort);
  await nextTick();
  const sorted = shown();
  expect(sorted.indexOf('Alpha')).toBeLessThan(
    sorted.indexOf('Effector models'),
  );
  const start = sorted.indexOf('Example task');
  expect(sorted.slice(start, start + 5)).toEqual(original.slice(2));
  fireEvent.click(sort);
  await nextTick();
  expect(shown()).toEqual([...original, 'Alpha', 'Zulu']);
});

test('saves the title on blur and switches the filter from the keyboard', async () => {
  await setup();
  fireEvent.doubleClick(screen.getByText('Foo'));
  await nextTick();
  const edit = screen.getByLabelText('Edit Foo');
  fireEvent.input(edit, { target: { value: 'Edited' } });
  fireEvent.blur(edit);
  await nextTick();
  expect(shown()).toContain('Edited');
  fireEvent.keyDown(screen.getByText('Completed'), { key: 'Enter' });
  await nextTick();
  expect(shown()).toEqual([]);
  expect(screen.getByText('Completed').getAttribute('aria-pressed')).toBe(
    'true',
  );
});
