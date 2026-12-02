import { useState, type FormEvent } from 'react';
import { useUnit } from 'effector-react';
import {
  useChildIds,
  useChildren,
  useInstance,
  useInstanceEvents,
} from '@olovyannikov/effector-models/react';
import {
  subtaskAdded,
  Subtasks,
  subtasks,
  Todos,
  type Subtask,
} from '../model';

export function TodoItem({ id }: { id: string }) {
  // Rerenders only when this todo changes.
  const todo = useInstance(Todos, id);
  const { toggled } = useInstanceEvents(Todos, id);
  const subtaskIds = useChildIds(subtasks, id);
  // An aggregate over the children: rerenders only when the number changes.
  const done = useChildren(subtasks, id, countCompleted);
  const { onRemove, onSubtaskAdd } = useUnit({
    onRemove: Todos.delete,
    onSubtaskAdd: subtaskAdded,
  });
  // A purely visual draft: it never leaves this component until submit.
  const [subtaskDraft, setSubtaskDraft] = useState('');

  if (!todo) {
    return null;
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSubtaskAdd({ todoId: id, title: subtaskDraft });
    setSubtaskDraft('');
  };

  return (
    <li className="todo" data-completed={todo.completed || undefined}>
      <div className="row">
        <label>
          <input
            type="checkbox"
            checked={todo.completed}
            onChange={() => toggled()}
          />
          <span className="title">{todo.title}</span>
        </label>
        {subtaskIds.length > 0 && (
          <span className="progress">
            {done}/{subtaskIds.length}
          </span>
        )}
        <button
          type="button"
          aria-label={`Remove ${todo.title}`}
          onClick={() => onRemove(id)}
        >
          ×
        </button>
      </div>

      <ul className="subtasks">
        {subtaskIds.map(subtaskId => (
          <SubtaskItem key={subtaskId} id={subtaskId} />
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

function SubtaskItem({ id }: { id: string }) {
  const subtask = useInstance(Subtasks, id);
  const { toggled } = useInstanceEvents(Subtasks, id);
  const { onRemove } = useUnit({ onRemove: Subtasks.delete });

  if (!subtask) {
    return null;
  }

  return (
    <li data-completed={subtask.completed || undefined}>
      <label>
        <input
          type="checkbox"
          checked={subtask.completed}
          onChange={() => toggled()}
        />
        <span className="title">{subtask.title}</span>
      </label>
      <button
        type="button"
        aria-label={`Remove ${subtask.title}`}
        onClick={() => onRemove(id)}
      >
        ×
      </button>
    </li>
  );
}

function countCompleted(children: Subtask[]): number {
  return children.filter(subtask => subtask.completed).length;
}
