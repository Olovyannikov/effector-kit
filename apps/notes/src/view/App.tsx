import { useUnit } from 'effector-react';
import {
  $selectedId,
  $serverFails,
  noteAdded,
  Notes,
  serverFailsToggled,
} from '../model';
import { ConfirmDialog } from './ConfirmDialog';
import { Editor } from './Editor';
import { NoteRow } from './NoteRow';

export function App() {
  const { ids, selectedId, serverFails, onNoteAdd, onServerFailsToggle } =
    useUnit({
      ids: Notes.instances.$ids,
      selectedId: $selectedId,
      serverFails: $serverFails,
      onNoteAdd: noteAdded,
      onServerFailsToggle: serverFailsToggled,
    });

  return (
    <main className="app">
      <div className="toolbar">
        <h1>Notes</h1>
        <button type="button" onClick={() => onNoteAdd()}>
          New note
        </button>
      </div>
      <p className="hint">
        A new note is saved in the background. Start typing right away: the note
        gets its server id when it comes, and nothing is lost.
      </p>
      <label className="switch">
        <input
          type="checkbox"
          checked={serverFails}
          onChange={event => onServerFailsToggle(event.target.checked)}
        />
        The server refuses to pin: a pin shows at once and goes back
      </label>

      <div className="layout">
        <ul className="notes" aria-label="Notes">
          {ids.map(id => (
            <NoteRow key={id} id={id} selected={id === selectedId} />
          ))}
        </ul>

        {selectedId === null ? (
          <p className="empty">Select a note or create a new one.</p>
        ) : (
          <Editor id={selectedId} />
        )}
      </div>

      <ConfirmDialog />
    </main>
  );
}
