import { useInstanceIds } from '@effector-tools/models/react';
import { useUnit } from 'effector-react';
import { $activeCount, allCancelled, allStarted, Files } from '../model';
import { FileRow } from './FileRow';

export function App() {
  const { activeCount, onAllStart, onAllCancel } = useUnit({
    activeCount: $activeCount,
    onAllStart: allStarted,
    onAllCancel: allCancelled,
  });
  const ids = useInstanceIds(Files);

  return (
    <main className="app">
      <div className="toolbar">
        <h1>Downloads</h1>
        <button type="button" onClick={() => onAllStart()}>
          Download all
        </button>
        <button
          type="button"
          disabled={activeCount === 0}
          onClick={() => onAllCancel()}
        >
          Cancel all
        </button>
      </div>
      <p className="hint">
        Every file is downloaded on its own. Cancel a download or remove its
        file on the way: the request stops at once, and what was received stays
        where it was.
      </p>

      {ids.length === 0 ? (
        <p className="empty">No files left.</p>
      ) : (
        <ul className="files" aria-label="Files">
          {ids.map(id => (
            <FileRow key={id} id={id} />
          ))}
        </ul>
      )}

      <p className="summary" data-testid="summary">
        {activeCount === 0
          ? 'Nothing is downloading'
          : `Downloading: ${activeCount}`}
      </p>
    </main>
  );
}
