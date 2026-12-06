import { useUnit } from 'effector-react';
import { Files, type FileStatus, removeClicked } from '../model';

const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1);

const outcome: Record<FileStatus, string> = {
  idle: 'Not downloaded',
  done: 'Downloaded',
  cancelled: 'Cancelled',
  failed: 'Failed',
};

const again: Record<FileStatus, string> = {
  idle: 'Download',
  done: 'Downloaded',
  cancelled: 'Retry',
  failed: 'Retry',
};

export function FileRow({ id }: { id: string }) {
  // The units of this file only: another file on the way does not make this
  // row busy.
  const file = Files.instance(id);
  const { name, size, loaded, status, loading, onStart, onCancel, onRemove } =
    useUnit({
      name: file.name,
      size: file.size,
      loaded: file.loaded,
      status: file.status,
      loading: file.loading,
      onStart: file.start,
      onCancel: file.cancel,
      onRemove: removeClicked,
    });

  return (
    <li className="file">
      <span className="file-name">{name}</span>
      {loading ? (
        <button
          type="button"
          className="file-action"
          onClick={() => onCancel()}
        >
          Cancel
        </button>
      ) : (
        <button
          type="button"
          className="file-action"
          disabled={status === 'done'}
          onClick={() => onStart()}
        >
          {again[status]}
        </button>
      )}
      <button
        type="button"
        aria-label={`Remove ${name}`}
        onClick={() => onRemove(id)}
      >
        ×
      </button>
      <progress aria-label={`Progress of ${name}`} value={loaded} max={size} />
      <span className="file-status" data-testid={`status-${id}`}>
        {loading ? 'Downloading' : outcome[status]} · {megabytes(loaded)} of{' '}
        {megabytes(size)} MB
      </span>
    </li>
  );
}
