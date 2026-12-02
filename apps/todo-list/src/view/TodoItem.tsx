import { useState, type FormEvent } from 'react';
import type { ReactModelEntity } from '@effector-kit/react';
import type { todoModel } from '../model';

interface Props {
  todo: ReactModelEntity<typeof todoModel>;
  onRemove: (id: string) => void;
}

export function TodoItem({ todo, onRemove }: Props) {
  // A purely visual draft: it never leaves this component until submit.
  const [subtaskDraft, setSubtaskDraft] = useState('');
  const done = todo.subtasks.filter(subtask => subtask.completed).length;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    todo.onSubtaskAdded(subtaskDraft);
    setSubtaskDraft('');
  };

  return (
    <li className="todo" data-completed={todo.completed || undefined}>
      <div className="row">
        <label>
          <input
            type="checkbox"
            checked={todo.completed}
            onChange={() => todo.onToggled()}
          />
          <span className="title">{todo.title}</span>
        </label>
        {todo.subtasks.length > 0 && (
          <span className="progress">
            {done}/{todo.subtasks.length}
          </span>
        )}
        <button
          type="button"
          aria-label={`Remove ${todo.title}`}
          onClick={() => onRemove(todo.id)}
        >
          ×
        </button>
      </div>

      <ul className="subtasks">
        {todo.subtasks.map(subtask => (
          <li key={subtask.id} data-completed={subtask.completed || undefined}>
            <label>
              <input
                type="checkbox"
                checked={subtask.completed}
                onChange={() => subtask.onToggled()}
              />
              <span className="title">{subtask.title}</span>
            </label>
            <button
              type="button"
              aria-label={`Remove ${subtask.title}`}
              onClick={() => todo.onSubtaskRemoved(subtask.id)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>

      <form className="new-subtask" onSubmit={handleSubmit}>
        <input
          aria-label={`New subtask for ${todo.title}`}
          placeholder="Add a subtask"
          value={subtaskDraft}
          onChange={event => setSubtaskDraft(event.target.value)}
        />
      </form>
    </li>
  );
}
