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

export function App() {
  const { running, files, toasts, onExport, onCancel, onDismiss } = useUnit({
    // The exports that run now: every one is an instance with its state.
    running: Exports.$instances,
    files: $files,
    toasts: Toasts.$instances,
    onExport: exportRequested,
    onCancel: exportCancelled,
    onDismiss: Toasts.events.dismissed,
  });
  const runningKeys = Object.keys(running);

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
          {runningKeys.map(key => {
            const { format, progress } = running[key]!;

            return (
              <li key={key} className="run">
                <span className="run-name">{format?.toUpperCase()}</span>
                <progress
                  aria-label={`Progress of ${format}`}
                  value={progress}
                  max={1}
                />
                <span className="run-share">{Math.round(progress * 100)}%</span>
                <button type="button" onClick={() => onCancel(key)}>
                  Cancel
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <h2>Ready</h2>
      {files.length === 0 ? (
        <p className="empty">No files yet.</p>
      ) : (
        <ul className="files" aria-label="Ready">
          {files.map((file, index) => (
            <li key={`${file.name}-${files.length - index}`}>
              <span>{file.name}</span>
              <span className="muted">{size(file.size)}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="toasts" aria-live="polite">
        {Object.entries(toasts).map(([key, toast]) => (
          <div key={key} className="toast" role="status">
            <span>{toast.text}</span>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => onDismiss({ id: key })}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </main>
  );
}
