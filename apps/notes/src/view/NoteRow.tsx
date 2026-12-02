import { useUnit } from 'effector-react';
import { useInstance } from '@olovyannikov/effector-models/react';
import { noteSelected, Notes } from '../model';

interface Props {
  id: string;
  selected: boolean;
}

export function NoteRow({ id, selected }: Props) {
  const onSelect = useUnit(noteSelected);
  const note = useInstance(Notes, id);

  if (!note) {
    return null;
  }

  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={() => onSelect(id)}
      >
        <span className="title">{note.title || 'Untitled'}</span>
        {!note.saved && <span className="badge">saving…</span>}
      </button>
    </li>
  );
}
