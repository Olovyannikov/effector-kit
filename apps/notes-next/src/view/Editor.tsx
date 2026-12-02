import { useUnit } from 'effector-react';
import {
  useInstance,
  useInstanceEvents,
  useResolvedId,
} from '@olovyannikov/effector-models/react';
import { Notes, selectedDeleted } from '../model';

interface Props {
  /** The id the note was opened with: a real id or a draft id that became an alias. */
  id: string;
}

export function Editor({ id }: Props) {
  const onDelete = useUnit(selectedDeleted);
  // Both hooks take the id as it is: an alias reads and writes the same note.
  const note = useInstance(Notes, id);
  const { titleChanged, textChanged } = useInstanceEvents(Notes, id);
  const realId = useResolvedId(Notes, id);

  if (!note) {
    return <p className="empty">This note no longer exists.</p>;
  }

  return (
    <section className="editor" aria-label="Editor">
      <input
        aria-label="Title"
        value={note.title}
        onChange={event => titleChanged(event.target.value)}
      />
      <textarea
        aria-label="Text"
        placeholder="Type while the note is being saved…"
        value={note.text}
        onChange={event => textChanged(event.target.value)}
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
        <span data-testid="status">{note.saved ? 'Saved' : 'Saving…'}</span>
        <button type="button" onClick={() => onDelete()}>
          Delete
        </button>
      </div>
    </section>
  );
}
