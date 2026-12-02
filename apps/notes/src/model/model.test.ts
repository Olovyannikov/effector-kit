import { allSettled, fork, scopeBind } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $selectedId,
  noteAdded,
  Notes,
  saveNoteFx,
  selectedDeleted,
} from './index';

const savedAs = (id: string) =>
  fork({
    handlers: [
      [saveNoteFx, ({ draftId }: { draftId: string }) => ({ draftId, id })],
    ],
  });

describe('notes model', () => {
  test('a saved note moves to the server id, the draft id stays as an alias', async () => {
    const scope = savedAs('note-a');

    await allSettled(noteAdded, { scope });

    expect(scope.getState(Notes.$instances)).toEqual({
      'note-a': { title: 'New note', text: '', saved: true },
    });
    expect(scope.getState(Notes.$aliases)).toEqual({ 'draft-1': 'note-a' });
    // the selection is not rewritten
    expect(scope.getState($selectedId)).toBe('draft-1');

    await allSettled(Notes.events.textChanged, {
      scope,
      params: { id: 'draft-1', payload: 'By the draft id' },
    });

    expect(scope.getState(Notes.$instances)['note-a']?.text).toBe(
      'By the draft id',
    );
  });

  test('text typed while saving is kept', async () => {
    let answer!: (result: { draftId: string; id: string }) => void;
    const scope = fork({
      handlers: [
        [
          saveNoteFx,
          () =>
            new Promise<{ draftId: string; id: string }>(resolve => {
              answer = resolve;
            }),
        ],
      ],
    });
    const settled = allSettled(noteAdded, { scope });

    expect(scope.getState(Notes.$instances)['draft-1']?.saved).toBe(false);

    scopeBind(Notes.events.textChanged, { scope })({
      id: 'draft-1',
      payload: 'Typed before the answer',
    });
    answer({ draftId: 'draft-1', id: 'note-a' });
    await settled;

    expect(scope.getState(Notes.$instances)).toEqual({
      'note-a': {
        title: 'New note',
        text: 'Typed before the answer',
        saved: true,
      },
    });
  });

  test('a note is deleted by its draft id, and the selection is dropped', async () => {
    const scope = savedAs('note-a');

    await allSettled(noteAdded, { scope });
    await allSettled(selectedDeleted, { scope });

    expect(scope.getState(Notes.$instances)).toEqual({});
    expect(scope.getState(Notes.$aliases)).toEqual({});
    expect(scope.getState($selectedId)).toBeNull();
  });

  test('a draft deleted before the answer is not brought back', async () => {
    let answer!: (result: { draftId: string; id: string }) => void;
    const scope = fork({
      handlers: [
        [
          saveNoteFx,
          () =>
            new Promise<{ draftId: string; id: string }>(resolve => {
              answer = resolve;
            }),
        ],
      ],
    });
    const settled = allSettled(noteAdded, { scope });

    scopeBind(selectedDeleted, { scope })();
    answer({ draftId: 'draft-1', id: 'note-a' });
    await settled;

    expect(scope.getState(Notes.$instances)).toEqual({});
    expect(scope.getState(Notes.$aliases)).toEqual({});
  });
});
