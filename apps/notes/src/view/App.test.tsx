import { StrictMode } from 'react';
import { fork } from 'effector';
import { Provider } from 'effector-react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { saveNoteFx } from '../model';
import { App } from './App';

afterEach(cleanup);

interface SaveResult {
  draftId: string;
  id: string;
}

function setup() {
  let answer!: (result: SaveResult) => void;
  const scope = fork({
    handlers: [
      [
        saveNoteFx,
        () =>
          new Promise<SaveResult>(resolve => {
            answer = resolve;
          }),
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

  return { answer: (result: SaveResult) => answer(result) };
}

const text = (testId: string) => screen.getByTestId(testId).textContent;

test('keeps the text typed while the note is being saved', async () => {
  const { answer } = setup();

  fireEvent.click(screen.getByRole('button', { name: 'New note' }));
  await screen.findByText('Saving…');
  expect(text('opened-id')).toBe('draft-1');
  expect(text('real-id')).toBe('draft-1');

  fireEvent.change(screen.getByLabelText('Text'), {
    target: { value: 'Typed at once' },
  });

  await act(async () => {
    answer({ draftId: 'draft-1', id: 'note-a' });
  });
  await screen.findByText('Saved');

  // the editor still holds the draft id, the note lives under the server id
  expect(text('opened-id')).toBe('draft-1');
  expect(text('real-id')).toBe('note-a');
  expect((screen.getByLabelText('Text') as HTMLTextAreaElement).value).toBe(
    'Typed at once',
  );

  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Renamed later' },
  });
  expect(
    (await screen.findByRole('button', { name: 'Renamed later' })).getAttribute(
      'aria-pressed',
    ),
  ).toBe('true');
});

test('deletes the note opened by its draft id', async () => {
  const { answer } = setup();

  fireEvent.click(screen.getByRole('button', { name: 'New note' }));
  await screen.findByText('Saving…');
  await act(async () => {
    answer({ draftId: 'draft-1', id: 'note-a' });
  });
  await screen.findByText('Saved');

  // Deleting asks first; "Keep" closes the question and changes nothing.
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Keep' }));
  await act(async () => {});
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.getByLabelText('Notes').children).toHaveLength(1);

  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  expect(
    (await screen.findByRole('alertdialog')).getAttribute('aria-label'),
  ).toBe('Delete “New note”?');
  fireEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));

  await screen.findByText('Select a note or create a new one.');
  expect(screen.queryByRole('button', { name: 'New note' })).toBeTruthy();
  expect(screen.getByLabelText('Notes').children).toHaveLength(0);
});
