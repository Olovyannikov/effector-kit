import { allSettled, serialize, fork, type Scope, scopeBind } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $selectedId,
  $serverFails,
  Confirmations,
  noteAdded,
  noteSelected,
  Notes,
  notesLoaded,
  requestPinFx,
  saveNoteFx,
  selectedDeleted,
} from './index';

test('the same note can receive independent answers in separate scopes', async () => {
  const first = savedAs('note-a');
  const second = savedAs('note-a');
  for (const scope of [first, second]) {
    await allSettled(noteAdded, { scope });
    await allSettled(selectedDeleted, { scope });
  }
  const dialog = Confirmations.instances.at('draft-1');
  await allSettled(dialog.answer, { scope: first, params: false });
  expect(first.getState(Confirmations.instances.$ids)).toEqual([]);
  expect(second.getState(Confirmations.instances.$ids)).toEqual(['draft-1']);
  await allSettled(dialog.answer, { scope: second, params: true });
  expect(first.getState(Notes.instances.$ids)).toEqual(['draft-1']);
  expect(second.getState(Notes.instances.$ids)).toEqual([]);
});

test('a late answer to a closed dialog cannot delete a note', async () => {
  const scope = savedAs('note-a');
  await allSettled(noteAdded, { scope });
  await allSettled(selectedDeleted, { scope });
  await allSettled(Confirmations.instances.delete, {
    scope,
    params: 'draft-1',
  });
  await allSettled(Confirmations.answer, {
    scope,
    params: { id: 'draft-1', payload: true },
  });
  expect(scope.getState(Notes.instances.$ids)).toEqual(['draft-1']);
});

test('confirmation applies to the original note after the selection changes', async () => {
  const scope = savedAs('note-a');
  await allSettled(notesLoaded, {
    scope,
    params: [
      { id: 'a', title: 'First', text: '' },
      { id: 'b', title: 'Second', text: '' },
    ],
  });
  await allSettled(noteSelected, { scope, params: 'a' });
  await allSettled(selectedDeleted, { scope });
  await allSettled(noteSelected, { scope, params: 'b' });
  await allSettled(selectedDeleted, { scope });
  expect(scope.getState(Confirmations.instances.$ids)).toEqual(['a']);
  await allSettled(Confirmations.answer, {
    scope,
    params: { id: 'a', payload: true },
  });
  expect(scope.getState(Notes.instances.$ids)).toEqual(['b']);
  expect(scope.getState($selectedId)).toBe('b');
});

interface SaveResult {
  draftId: string;
  id: string;
}

const savedAs = (id: string) =>
  fork({
    handlers: [
      [saveNoteFx, ({ draftId }: { draftId: string }) => ({ draftId, id })],
    ],
  });

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

// A save or pin request may still be pending in this scope.
const deleteSelected = (scope: Scope, answer: boolean) => {
  scopeBind(selectedDeleted, { scope })();
  const [id] = scope.getState(Confirmations.instances.$ids);
  const question = scope.getState(Confirmations.instances.$state)[id!]!
    .question;
  scopeBind(Confirmations.answer, { scope })({ id: id!, payload: answer });
  return question;
};

// What the screen reads: the state of one note.
const noteOf = (scope: Scope, key: string) =>
  scope.getState(Notes.instances.$state)[key];

describe('notes model', () => {
  test('a saved note keeps its id and gets the server id', async () => {
    const scope = savedAs('note-a');

    await allSettled(noteAdded, { scope });

    expect(scope.getState(Notes.instances.$ids)).toEqual(['draft-1']);
    expect(noteOf(scope, 'draft-1')).toMatchObject({
      title: 'New note',
      text: '',
      saved: true,
      serverId: 'note-a',
      pinned: false,
    });
    // the selection is not rewritten
    expect(scope.getState($selectedId)).toBe('draft-1');

    await allSettled(Notes.textChanged, {
      scope,
      params: { id: 'draft-1', payload: 'After saving' },
    });

    expect(noteOf(scope, 'draft-1')?.text).toBe('After saving');
  });

  test('text typed while saving is kept', async () => {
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
    const settled = allSettled(noteAdded, { scope });

    await new Promise(resolve => setTimeout(resolve, 0));
    expect(noteOf(scope, 'draft-1')?.saved).toBe(false);

    scopeBind(Notes.instances.at('draft-1').textChanged, { scope })(
      'Typed before the answer',
    );
    answer({ draftId: 'draft-1', id: 'note-a' });
    await settled;

    expect(noteOf(scope, 'draft-1')).toMatchObject({
      title: 'New note',
      text: 'Typed before the answer',
      saved: true,
      serverId: 'note-a',
    });
  });

  test('notes that came from the server are saved already', async () => {
    const scope = fork();

    await allSettled(notesLoaded, {
      scope,
      params: [{ id: 'note-1', title: 'Groceries', text: 'Milk' }],
    });

    expect(noteOf(scope, 'note-1')).toMatchObject({
      title: 'Groceries',
      text: 'Milk',
      saved: true,
      serverId: 'note-1',
    });
  });

  test('the selected note is deleted after a confirmation, and the selection is dropped', async () => {
    const scope = savedAs('note-a');

    await allSettled(noteAdded, { scope });

    // "Keep" leaves everything as it was, and the question is gone.
    expect(deleteSelected(scope, false)).toBe('Delete “New note”?');
    expect(scope.getState(Notes.instances.$ids)).toEqual(['draft-1']);
    expect(scope.getState(Confirmations.instances.$ids)).toEqual([]);

    deleteSelected(scope, true);

    expect(scope.getState(Notes.instances.$ids)).toEqual([]);
    expect(scope.getState(Notes.instances.$state)).toEqual({});
    expect(scope.getState($selectedId)).toBeNull();
    expect(scope.getState(Confirmations.instances.$ids)).toEqual([]);
  });

  test('a draft deleted before the answer is not brought back', async () => {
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
    const settled = allSettled(noteAdded, { scope });

    await tick();
    deleteSelected(scope, true);
    answer({ draftId: 'draft-1', id: 'note-a' });
    await settled;

    expect(scope.getState(Notes.instances.$ids)).toEqual([]);
    expect(scope.getState(Notes.instances.$state)).toEqual({});
  });
});

describe('pinning', () => {
  function setup() {
    const answers: {
      resolve: () => void;
      reject: (error: Error) => void;
      signal: AbortSignal;
      fail: boolean;
      id: string;
    }[] = [];
    const scope = fork({
      handlers: [
        [
          saveNoteFx,
          ({ draftId }: { draftId: string }) => ({ draftId, id: 'note-a' }),
        ],
        [
          requestPinFx,
          ({
            id,
            signal,
            fail,
          }: {
            id: string;
            signal: AbortSignal;
            fail: boolean;
          }) =>
            new Promise<void>((resolve, reject) => {
              answers.push({ resolve, reject, signal, fail, id });
              signal.addEventListener('abort', () =>
                reject(new Error('aborted')),
              );
            }),
        ],
      ],
    });
    const tick = () => new Promise(resolve => setTimeout(resolve, 0));
    const note = () => noteOf(scope, 'draft-1');
    const toggle = async () => {
      void allSettled(Notes.pinToggled, {
        scope,
        params: { id: 'draft-1' },
      });
      await tick();
    };

    return { scope, answers, tick, note, toggle };
  }

  test('the pin shows at once and stays when the server agrees', async () => {
    const { scope, answers, note, toggle } = setup();

    await allSettled(noteAdded, { scope });
    await toggle();

    expect(note()).toMatchObject({ pinned: true, pinning: true });
    // A second press while the request is on the way does nothing.
    await toggle();
    expect(answers).toHaveLength(1);

    answers[0]!.resolve();
    await allSettled(scope);

    expect(note()).toMatchObject({
      pinned: true,
      pinning: false,
      pinRefused: false,
    });
  });

  test('a refused pin goes back, the text typed meanwhile stays', async () => {
    const { scope, answers, tick, note, toggle } = setup();

    await allSettled(noteAdded, { scope });
    await toggle();
    void allSettled(Notes.textChanged, {
      scope,
      params: { id: 'draft-1', payload: 'Typed while pinning' },
    });
    await tick();

    answers[0]!.reject(new Error('refused'));
    await allSettled(scope);

    expect(note()).toMatchObject({
      pinned: false,
      text: 'Typed while pinning',
      pinRefused: true,
    });

    // The next attempt clears the message.
    await toggle();
    expect(note()).toMatchObject({ pinned: true, pinRefused: false });
  });

  test('the server is asked with its own id of the note, not the draft id', async () => {
    const { scope, answers, toggle } = setup();

    await allSettled(noteAdded, { scope });
    await toggle();

    expect(answers[0]!.id).toBe('note-a');
  });

  test('the request reads the switch of the server from outside the note', async () => {
    const { scope, answers, toggle } = setup();

    await allSettled(noteAdded, { scope });
    await allSettled($serverFails, { scope, params: true });
    await toggle();

    expect(answers[0]!.fail).toBe(true);
  });

  test('a note deleted while pinning stops the request', async () => {
    const { scope, answers, toggle } = setup();

    await allSettled(noteAdded, { scope });
    await toggle();
    deleteSelected(scope, true);

    expect(answers[0]!.signal.aborted).toBe(true);
    expect(scope.getState(Notes.instances.$state)).toEqual({});
  });
});

describe('notes model: saving and deleting', () => {
  test('a note that is not saved yet is not pinned', async () => {
    const pinned: string[] = [];
    const scope = fork({
      handlers: [
        [saveNoteFx, () => new Promise<never>(() => {})],
        [requestPinFx, ({ id }: { id: string }) => void pinned.push(id)],
      ],
    });

    void allSettled(noteAdded, { scope });
    await tick();
    void allSettled(Notes.pinToggled, {
      scope,
      params: { id: 'draft-1' },
    });
    await tick();

    expect(pinned).toEqual([]);
    expect(noteOf(scope, 'draft-1')).toMatchObject({ pinned: false });
  });

  test('a failed save is shown and can be retried', async () => {
    let fails = true;
    const scope = fork({
      handlers: [
        [
          saveNoteFx,
          ({ draftId }: { draftId: string }) => {
            if (fails) {
              throw new Error('offline');
            }

            return { draftId, id: 'note-a' };
          },
        ],
      ],
    });

    await allSettled(noteAdded, { scope });
    expect(noteOf(scope, 'draft-1')).toMatchObject({
      saved: false,
      saveFailed: true,
    });

    fails = false;
    await allSettled(Notes.saveRetried, {
      scope,
      params: { id: 'draft-1' },
    });
    expect(noteOf(scope, 'draft-1')).toMatchObject({
      saved: true,
      saveFailed: false,
      serverId: 'note-a',
    });
  });

  test('a second click on Delete does not ask again; "Keep" deletes nothing', async () => {
    const scope = savedAs('note-a');

    await allSettled(noteAdded, { scope });
    await allSettled(selectedDeleted, { scope });
    await allSettled(selectedDeleted, { scope });

    expect(scope.getState(Confirmations.instances.$ids)).toHaveLength(1);

    const [key] = scope.getState(Confirmations.instances.$ids) as [string];

    await allSettled(Confirmations.answer, {
      scope,
      params: { id: key, payload: false },
    });

    expect(scope.getState(Notes.instances.$ids)).toEqual(['draft-1']);
    expect(scope.getState(Confirmations.instances.$ids)).toEqual([]);
  });
});

test('restoring notes keeps the selection and draft counter without another save', async () => {
  const server = savedAs('server-id');
  await allSettled(noteAdded, { scope: server });
  const saves: string[] = [];
  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
    handlers: [
      [
        saveNoteFx,
        ({ draftId }: { draftId: string }) => {
          saves.push(draftId);
          return { id: 'next', draftId };
        },
      ],
    ],
  });
  await allSettled(Notes.instances.activate, { scope: client });
  expect(saves).toEqual([]);
  expect(client.getState($selectedId)).toBe('draft-1');
  expect(noteOf(client, 'draft-1')).toMatchObject({
    serverId: 'server-id',
    saved: true,
  });
  await allSettled(noteAdded, { scope: client });
  expect(saves).toEqual(['draft-2']);
});
