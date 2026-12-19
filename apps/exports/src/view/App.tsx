import { useModel } from '@effector-tools/models/react';
import { useUnit } from 'effector-react';
import {
  $files,
  exportCancelled,
  exportRequested,
  Exports,
  type Format,
  Toasts,
} from '../model';

const formats: { format: Format; label: string }[] = [
  { format: 'csv', label: 'CSV' },
  { format: 'pdf', label: 'PDF' },
  { format: 'zip', label: 'Archive' },
];

const size = (kilobytes: number) =>
  kilobytes >= 1000 ? `${(kilobytes / 1000).toFixed(1)} MB` : `${kilobytes} KB`;

// A row reads its own export: progress of one export rerenders one row.
function RunRow({ id }: { id: string }) {
  const run = useModel(Exports, id);
  const onCancel = useUnit(exportCancelled);

  if (!run) return null;

  const { format, progress } = run;

  return (
    <li className="run">
      <span className="run-name">{format?.toUpperCase()}</span>
      <progress aria-label={`Progress of ${format}`} value={progress} max={1} />
      <span className="run-share">{Math.round(progress * 100)}%</span>
      <button type="button" onClick={() => onCancel(id)}>
        Cancel
      </button>
    </li>
  );
}

function Toast({ id }: { id: string }) {
  const toast = useModel(Toasts, id);

  if (!toast) return null;

  return (
    <div className="toast" role="status">
      <span>{toast.text}</span>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => toast.dismissed()}
      >
        ×
      </button>
    </div>
  );
}

export function App() {
  // The list renders ids; every row subscribes to its own instance.
  const { runningKeys, files, toastKeys, onExport } = useUnit({
    runningKeys: Exports.instances.$ids,
    files: $files,
    toastKeys: Toasts.instances.$ids,
    onExport: exportRequested,
  });

  return (
    <main className="app">
      <h1>Exports</h1>
      <p className="hint">
        Start several exports at once. Each of them is an instance of a model
        that lives exactly as long as its effect runs: cancel one, and it is
        gone together with its request.
      </p>

      <div className="toolbar">
        {formats.map(({ format, label }) => (
          <button key={format} type="button" onClick={() => onExport(format)}>
            Export {label}
          </button>
        ))}
      </div>

      <h2>In progress</h2>
      {runningKeys.length === 0 ? (
        <p className="empty">Nothing is being exported.</p>
      ) : (
        <ul className="runs" aria-label="In progress">
          {runningKeys.map(key => (
            <RunRow key={key} id={key} />
          ))}
        </ul>
      )}

      <h2>Ready</h2>
      {files.length === 0 ? (
        <p className="empty">No files yet.</p>
      ) : (
        <ul className="files" aria-label="Ready">
          {files.map(file => (
            <li key={file.key}>
              <span>{file.name}</span>
              <span className="muted">{size(file.size)}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="toasts" aria-live="polite">
        {toastKeys.map(key => (
          <Toast key={key} id={key} />
        ))}
      </div>
    </main>
  );
}
