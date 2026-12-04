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
  // row busy. Facts of the model are not needed on the screen.
  const file = Files.instance(id);
  const { name, size, loaded, status, loading, start, cancel } = useUnit({
    name: file.name,
    size: file.size,
    loaded: file.loaded,
    status: file.status,
    loading: file.loading,
    start: file.start,
    cancel: file.cancel,
  });
  const onRemove = useUnit(removeClicked);

  return (
    <li className="file">
      <span className="file-name">{name}</span>
      {loading ? (
        <button type="button" className="file-action" onClick={() => cancel()}>
          Cancel
        </button>
      ) : (
        <button
          type="button"
          className="file-action"
          disabled={status === 'done'}
          onClick={() => start()}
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
