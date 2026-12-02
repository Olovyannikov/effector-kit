import { useUnit } from 'effector-react';
import {
  useChildIds,
  useInstance,
  useInstanceEvents,
} from '@olovyannikov/effector-models/react';
import { todoAdded, Todos, todos } from '../model';
import { NewTodo } from './NewTodo';

// The component renders itself for every child: the tree has no depth limit.
export function TodoNode({ id }: { id: string }) {
  const todo = useInstance(Todos, id);
  const { toggled } = useInstanceEvents(Todos, id);
  const childIds = useChildIds(todos, id);
  const { onRemove, onTodoAdd } = useUnit({
    onRemove: Todos.delete,
    onTodoAdd: todoAdded,
  });

  if (!todo) {
    return null;
  }

  return (
    <li className="node" data-completed={todo.completed || undefined}>
      <div className="row">
        <label>
          <input
            type="checkbox"
            checked={todo.completed}
            onChange={() => toggled()}
          />
          <span className="title">{todo.title}</span>
        </label>
        <button
          type="button"
          aria-label={`Remove ${todo.title}`}
          onClick={() => onRemove(id)}
        >
          ×
        </button>
      </div>

      {childIds.length > 0 && (
        <ul>
          {childIds.map(childId => (
            <TodoNode key={childId} id={childId} />
          ))}
        </ul>
      )}

      <NewTodo
        label={`New subtask for ${todo.title}`}
        placeholder="Add a subtask"
        onSubmit={title => onTodoAdd({ parentId: id, title })}
      />
    </li>
  );
}
