import { useState, type FormEvent } from 'react';
import { useStoreMap, useUnit } from 'effector-react';
import { useModel } from '@effector-tools/models/react';
import { subtaskAdded, Subtasks, subtasks, Todos, $doneByTodo } from '../model';

const emptyIds: string[] = [];

export function TodoItem({ id }: { id: string }) {
  const todo = useModel(Todos, id);
  const subtaskIds = useStoreMap({
    store: subtasks.$idsByParent,
    keys: [id] as const,
    fn: (index, [key]) => (Object.hasOwn(index, key) ? index[key]! : emptyIds),
  });
  const done = useStoreMap({
    store: $doneByTodo,
    keys: [id] as const,
    fn: (counts, [key]) => counts.get(key) ?? 0,
  });
  const onSubtaskAdd = useUnit(subtaskAdded);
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
            onChange={() => todo.toggled()}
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
          onClick={() => todo.instance.delete()}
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
  const subtask = useModel(Subtasks, id);

  if (!subtask) {
    return null;
  }

  return (
    <li data-completed={subtask.completed || undefined}>
      <label>
        <input
          type="checkbox"
          checked={subtask.completed}
          onChange={() => subtask.toggled()}
        />
        <span className="title">{subtask.title}</span>
      </label>
      <button
        type="button"
        aria-label={`Remove ${subtask.title}`}
        onClick={() => subtask.instance.delete()}
      >
        ×
      </button>
    </li>
  );
}
