import {
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
  useEffect,
  useRef,
} from 'react';
import { useModel } from '@effector-tools/models/react';
import { useStoreMap, useUnit } from 'effector-react';
import { $stats, subtaskAdded, Todos, todos, type TodoStats } from '../model';

const noStats: TodoStats = {
  visible: true,
  subtasksTotal: 0,
  subtasksVisible: 0,
};

// The component renders itself for every subtask: the tree has no depth limit.
export const TodoItem = ({ id, nesting }: { id: string; nesting: number }) => {
  // The todo, its actions and the ids of its subtasks — in one hook.
  const {
    state: todo,
    events,
    remove,
    subtaskIds,
  } = useModel(Todos, id, { subtaskIds: todos });
  const stats = useStoreMap({
    store: $stats,
    keys: [id],
    fn: (all, [key]) => all[key] ?? noStats,
    updateFilter: (next, prev) =>
      next.visible !== prev.visible ||
      next.subtasksTotal !== prev.subtasksTotal ||
      next.subtasksVisible !== prev.subtasksVisible,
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

  if (!todo || !stats.visible) {
    return null;
  }

  const onConfirm = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') events.draftSaved();
    else if (event.key === 'Escape') events.editCancelled();
  };
  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    events.draftChanged(event.target.value);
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
            onChange={() => events.toggled()}
          />
          <label onDoubleClick={() => events.editStarted()}>
            <span data-item-title>{todo.title}</span>
            {stats.subtasksTotal > 0 && (
              <span data-item-stats>
                {stats.subtasksVisible} subtasks out of {stats.subtasksTotal}{' '}
                are shown
              </span>
            )}
          </label>
          <button
            type="button"
            aria-label={`Add a subtask to ${todo.title}`}
            title="Add the text from the field above as a subtask"
            onClick={() => onSubtaskAdd(id)}
            data-item-button="+"
          />
          <button
            type="button"
            aria-label={`Remove ${todo.title}`}
            onClick={() => remove()}
            data-item-button="×"
          />
        </div>
        <input
          ref={editInput}
          className="edit"
          aria-label={`Edit ${todo.title}`}
          onBlur={() => events.draftSaved()}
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
