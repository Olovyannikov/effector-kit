import { useState, type FormEvent } from 'react';
import { useUnit } from 'effector-react';
import { childrenOf, useCollection } from '@effector-tools/models/react';
import {
  subtaskAdded,
  Subtasks,
  subtasks,
  Todos,
  type Subtask,
} from '../model';

export function TodoItem({ id }: { id: string }) {
  // Everything about one todo. Rerenders only when this todo, the set of its
  // subtasks or the number of completed ones changes.
  const {
    state: todo,
    events,
    remove,
    subtaskIds,
    done,
  } = useCollection(Todos, id, {
    subtaskIds: subtasks,
    done: completedCount,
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
            onChange={() => events.toggled()}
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
          onClick={() => remove()}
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
  const { state: subtask, events, remove } = useCollection(Subtasks, id);

  if (!subtask) {
    return null;
  }

  return (
    <li data-completed={subtask.completed || undefined}>
      <label>
        <input
          type="checkbox"
          checked={subtask.completed}
          onChange={() => events.toggled()}
        />
        <span className="title">{subtask.title}</span>
      </label>
      <button
        type="button"
        aria-label={`Remove ${subtask.title}`}
        onClick={() => remove()}
      >
        ×
      </button>
    </li>
  );
}

function countCompleted(children: Subtask[]): number {
  return children.filter(subtask => subtask.completed).length;
}

// A value over the children, declared once: a new spec on every render would
// subscribe the component again.
const completedCount = childrenOf(subtasks, countCompleted);
