import { useModel } from '@effector-tools/models/react';
import { useUnit } from 'effector-react';
import { Notes, noteSelected } from '../model';

interface Props {
  id: string;
  selected: boolean;
}

export function NoteRow({ id, selected }: Props) {
  // The row reads the units of its own note only.
  const note = useModel(Notes, id);
  const onSelect = useUnit(noteSelected);

  if (!note) return null;

  const { title, pinned, saved, saveFailed } = note;

  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={() => onSelect(id)}
      >
        <span className="title">
          {pinned && <span aria-label="Pinned">★ </span>}
          {title || 'Untitled'}
        </span>
        {!saved && (
          <span className="badge">{saveFailed ? 'not saved' : 'saving…'}</span>
        )}
      </button>
    </li>
  );
}
