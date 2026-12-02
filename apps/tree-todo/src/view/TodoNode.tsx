import { useUnit } from 'effector-react';
import { useModel } from '@olovyannikov/effector-models/react';
import { todoAdded, Todos, todos } from '../model';
import { NewTodo } from './NewTodo';

// The component renders itself for every child: the tree has no depth limit.
export function TodoNode({ id }: { id: string }) {
  // The node, its actions and the ids of its children — in one hook.
  const {
    state: todo,
    events,
    remove,
    childIds,
  } = useModel(Todos, id, { childIds: todos });
  const onTodoAdd = useUnit(todoAdded);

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
            onChange={() => events.toggled()}
          />
          <span className="title">{todo.title}</span>
        </label>
        <button
          type="button"
          aria-label={`Remove ${todo.title}`}
          onClick={() => remove()}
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
