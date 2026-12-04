import { allSettled, fork, scopeBind } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $pinFailedId,
  $selectedId,
  noteAdded,
  Notes,
  pinning,
  pinToggled,
  requestPinFx,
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
      'note-a': { title: 'New note', text: '', saved: true, pinned: false },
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
        pinned: false,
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

describe('pinning', () => {
  function setup() {
    const answers: { resolve: () => void; reject: (error: Error) => void }[] =
      [];
    const scope = fork({
      handlers: [
        [
          saveNoteFx,
          ({ draftId }: { draftId: string }) => ({ draftId, id: 'note-a' }),
        ],
        [
          requestPinFx,
          ({ signal }: { signal: AbortSignal }) =>
            new Promise<void>((resolve, reject) => {
              answers.push({ resolve, reject });
              signal.addEventListener('abort', () =>
                reject(new Error('aborted')),
              );
            }),
        ],
      ],
    });
    const tick = () => new Promise(resolve => setTimeout(resolve, 0));
    const note = () => scope.getState(Notes.$instances)['note-a'];

    return { scope, answers, tick, note };
  }

  test('the pin shows at once and stays when the server agrees', async () => {
    const { scope, answers, tick, note } = setup();

    await allSettled(noteAdded, { scope });
    void allSettled(pinToggled, { scope, params: 'draft-1' });
    await tick();

    expect(note()?.pinned).toBe(true);
    expect(scope.getState(pinning.$pending)).toEqual({ 'note-a': true });

    answers[0]!.resolve();
    await allSettled(scope);

    expect(note()?.pinned).toBe(true);
    expect(scope.getState($pinFailedId)).toBeNull();
  });

  test('a refused pin goes back, the text typed meanwhile stays', async () => {
    const { scope, answers, tick, note } = setup();

    await allSettled(noteAdded, { scope });
    void allSettled(pinToggled, { scope, params: 'note-a' });
    await tick();
    void allSettled(Notes.events.textChanged, {
      scope,
      params: { id: 'note-a', payload: 'Typed while pinning' },
    });
    await tick();

    answers[0]!.reject(new Error('refused'));
    await allSettled(scope);

    expect(note()).toMatchObject({
      pinned: false,
      text: 'Typed while pinning',
    });
    expect(scope.getState($pinFailedId)).toBe('note-a');
  });

  test('a note deleted while pinning stops the request', async () => {
    const { scope, tick } = setup();

    await allSettled(noteAdded, { scope });
    void allSettled(pinToggled, { scope, params: 'note-a' });
    await tick();
    await allSettled(selectedDeleted, { scope });

    const aborted = Object.keys(scope.getState(pinning.$pending)).length === 0;

    expect(aborted).toBe(true);
    expect(scope.getState(Notes.$instances)).toEqual({});
  });
});
