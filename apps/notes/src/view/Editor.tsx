import { useModel } from '@effector-tools/models/react';
import { useUnit } from 'effector-react';
import { Notes, selectedDeleted } from '../model';

interface Props {
  /** The id the note was created with: it does not change after saving. */
  id: string;
}

export function Editor({ id }: Props) {
  // `null` for a note that is already deleted: nothing to edit.
  const note = useModel(Notes, id);
  const onDelete = useUnit(selectedDeleted);

  if (!note) return null;

  return (
    <section className="editor" aria-label="Editor">
      <input
        aria-label="Title"
        value={note.title}
        onChange={event => note.titleChanged(event.target.value)}
      />
      <textarea
        aria-label="Text"
        placeholder="Type while the note is being saved…"
        value={note.text}
        onChange={event => note.textChanged(event.target.value)}
      />

      <dl className="ids">
        <div>
          <dt>Opened as</dt>
          <dd>
            <code data-testid="opened-id">{id}</code>
          </dd>
        </div>
        <div>
          <dt>Stored as</dt>
          <dd>
            <code data-testid="real-id">{note.serverId ?? id}</code>
          </dd>
        </div>
      </dl>

      <div className="editor-footer">
        <span data-testid="status">
          {note.pinRefused
            ? 'The server refused: the pin went back'
            : note.pinning
              ? 'Pinning…'
              : note.saved
                ? 'Saved'
                : note.saveFailed
                  ? 'Not saved'
                  : 'Saving…'}
        </span>
        <div className="actions">
          {note.saveFailed && (
            <button type="button" onClick={() => note.saveRetried()}>
              Retry
            </button>
          )}
          <button
            type="button"
            aria-pressed={note.pinned}
            disabled={!note.saved}
            onClick={() => note.pinToggled()}
          >
            {note.pinned ? 'Unpin' : 'Pin'}
          </button>
          <button type="button" onClick={() => onDelete()}>
            Delete
          </button>
        </div>
      </div>
    </section>
  );
}
