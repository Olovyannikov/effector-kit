import { useUnit } from 'effector-react';
import { Notes, noteSelected } from '../model';

interface Props {
  id: string;
  selected: boolean;
}

export function NoteRow({ id, selected }: Props) {
  // The row reads the units of its own note only.
  const note = Notes.instance(id);
  const { title, pinned, saved, onSelect } = useUnit({
    title: note.title,
    pinned: note.pinned,
    saved: note.saved,
    onSelect: noteSelected,
  });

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
        {!saved && <span className="badge">saving…</span>}
      </button>
    </li>
  );
}
