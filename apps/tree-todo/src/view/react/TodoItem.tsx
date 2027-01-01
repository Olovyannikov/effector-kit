import {
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
  useEffect,
  useRef,
} from 'react';
import { useModel } from '@effector-tools/models/react';
import { useUnit, useStoreMap } from 'effector-react';
import { subtaskAdded, Todos, todos, $todoStats } from '../../model';

const noChildren: string[] = [];

// The component renders itself for every subtask: the tree has no depth limit.
export const TodoItem = ({ id, nesting }: { id: string; nesting: number }) => {
  const todo = useModel(Todos, id);
  const subtaskIds = useStoreMap({
    store: todos.$idsByParent,
    keys: [id] as const,
    fn: (index, [key]) =>
      Object.hasOwn(index, key) ? index[key]! : noChildren,
  });
  const stats = useStoreMap({
    store: $todoStats,
    keys: [id] as const,
    fn: (values, [key]) => values[key] ?? null,
  });
  const onSubtaskAdd = useUnit(subtaskAdded);
  const editInput = useRef<HTMLInputElement>(null);
  const editing = todo?.editing ?? false;

  // The field appears by double click: it takes the focus at once.
  useEffect(() => {
    if (editing) {
      editInput.current?.focus();
    }
  }, [editing]);

  if (!todo || !stats?.visible) {
    return null;
  }

  const onConfirm = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') todo.draftSaved();
    else if (event.key === 'Escape') todo.editCancelled();
  };
  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    todo.draftChanged(event.target.value);
  };

  return (
    <ul className="todo-list" style={{ '--nesting': nesting } as CSSProperties}>
      <li
        data-completed={todo.completed || null}
        data-editing={todo.editing || null}
      >
        <div className="view">
          <input
            className="toggle"
            type="checkbox"
            aria-label={`Complete ${todo.title}`}
            checked={todo.completed}
            onChange={() => todo.toggled()}
          />
          <label onDoubleClick={() => todo.editStarted()}>
            <span data-item-title>{todo.title}</span>
            {stats.subtasksTotal > 0 && (
              <span data-item-stats>
                Showing {stats.subtasksVisible} of {stats.subtasksTotal}{' '}
                {stats.subtasksTotal === 1 ? 'subtask' : 'subtasks'}
              </span>
            )}
          </label>
          <button
            type="button"
            aria-label={`Add a subtask to ${todo.title}`}
            onClick={() => onSubtaskAdd(id)}
            data-item-button="+"
          />
          <button
            type="button"
            aria-label={`Remove ${todo.title}`}
            onClick={() => todo.instance.delete()}
            data-item-button="×"
          />
        </div>
        <input
          ref={editInput}
          className="edit"
          aria-label={`Edit ${todo.title}`}
          onBlur={() => todo.draftSaved()}
          onKeyDown={onConfirm}
          onChange={onChange}
          value={todo.titleDraft}
        />
      </li>
      {subtaskIds.map(subtaskId => (
        <TodoItem key={subtaskId} id={subtaskId} nesting={nesting + 1} />
      ))}
    </ul>
  );
};
