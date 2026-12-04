import { useUnit } from 'effector-react';
import { useModel, useTaskPending } from '@effector-tools/models/react';
import {
  $pinFailedId,
  Notes,
  pinning,
  pinToggled,
  selectedDeleted,
} from '../model';

interface Props {
  /** The id the note was opened with: a real id or a draft id that became an alias. */
  id: string;
}

export function Editor({ id }: Props) {
  const { onDelete, onPinToggle, pinFailedId } = useUnit({
    onDelete: selectedDeleted,
    onPinToggle: pinToggled,
    pinFailedId: $pinFailedId,
  });
  const pinPending = useTaskPending(pinning, id);
  // The hook takes the id as it is: an alias reads and writes the same note.
  // `realId` is the id the note is stored under.
  const { state: note, events, id: realId } = useModel(Notes, id);

  if (!note) {
    return <p className="empty">This note no longer exists.</p>;
  }

  return (
    <section className="editor" aria-label="Editor">
      <input
        aria-label="Title"
        value={note.title}
        onChange={event => events.titleChanged(event.target.value)}
      />
      <textarea
        aria-label="Text"
        placeholder="Type while the note is being saved…"
        value={note.text}
        onChange={event => events.textChanged(event.target.value)}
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
            <code data-testid="real-id">{realId}</code>
          </dd>
        </div>
      </dl>

      <div className="editor-footer">
        <span data-testid="status">
          {pinFailedId === realId
            ? 'The server refused: the pin went back'
            : pinPending
              ? 'Pinning…'
              : note.saved
                ? 'Saved'
                : 'Saving…'}
        </span>
        <div className="actions">
          <button
            type="button"
            aria-pressed={note.pinned}
            onClick={() => onPinToggle(id)}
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
