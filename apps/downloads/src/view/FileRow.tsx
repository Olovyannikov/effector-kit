import { useModel, useTaskPending } from '@effector-tools/models/react';
import { useUnit } from 'effector-react';
import {
  cancelClicked,
  download,
  downloadClicked,
  Files,
  type FileState,
  removeClicked,
} from '../model';

const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1);

const outcome: Record<FileState['status'], string> = {
  idle: 'Not downloaded',
  done: 'Downloaded',
  cancelled: 'Cancelled',
  failed: 'Failed',
};

const again: Record<FileState['status'], string> = {
  idle: 'Download',
  done: 'Downloaded',
  cancelled: 'Retry',
  failed: 'Retry',
};

export function FileRow({ id }: { id: string }) {
  const file = useModel(Files, id);
  // Every file is downloaded on its own: another file on the way does not
  // make this row busy.
  const loading = useTaskPending(download, id);
  const { onDownload, onCancel, onRemove } = useUnit({
    onDownload: downloadClicked,
    onCancel: cancelClicked,
    onRemove: removeClicked,
  });

  if (!file.state) {
    return null;
  }

  const { name, size, loaded, status } = file.state;

  return (
    <li className="file">
      <span className="file-name">{name}</span>
      {loading ? (
        <button
          type="button"
          className="file-action"
          onClick={() => onCancel(id)}
        >
          Cancel
        </button>
      ) : (
        <button
          type="button"
          className="file-action"
          disabled={status === 'done'}
          onClick={() => onDownload(id)}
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
