import { useUnit } from 'effector-react';
import { Notes, selectedDeleted } from '../model';

interface Props {
  /** The id the note was created with: it does not change after saving. */
  id: string;
}

export function Editor({ id }: Props) {
  const instance = Notes.instance(id);
  const note = useUnit({
    title: instance.title,
    text: instance.text,
    serverId: instance.serverId,
    saved: instance.saved,
    pinned: instance.pinned,
    pinning: instance.pinning,
    pinRefused: instance.pinRefused,
    onTitleChange: instance.titleChanged,
    onTextChange: instance.textChanged,
    onPinToggle: instance.pinToggled,
    onDelete: selectedDeleted,
  });

  return (
    <section className="editor" aria-label="Editor">
      <input
        aria-label="Title"
        value={note.title}
        onChange={event => note.onTitleChange(event.target.value)}
      />
      <textarea
        aria-label="Text"
        placeholder="Type while the note is being saved…"
        value={note.text}
        onChange={event => note.onTextChange(event.target.value)}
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
                : 'Saving…'}
        </span>
        <div className="actions">
          <button
            type="button"
            aria-pressed={note.pinned}
            onClick={() => note.onPinToggle()}
          >
            {note.pinned ? 'Unpin' : 'Pin'}
          </button>
          <button type="button" onClick={() => note.onDelete()}>
            Delete
          </button>
        </div>
      </div>
    </section>
  );
}
