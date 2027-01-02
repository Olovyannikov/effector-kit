import type { ChangeEvent, KeyboardEvent } from 'react';
import { useList, useUnit } from 'effector-react';
import {
  $allCompleted,
  $rootIds,
  $sortByTitle,
  sortChanged,
  $todoDraft,
  allToggled,
  completedRemoved,
  draftEdited,
  todoAdded,
} from '../../model';
import { TodoCount } from './TodoCount';
import { TodoFilters } from './TodoFilters';
import { TodoItem } from './TodoItem';
import '../main.css';

export const App = () => {
  const {
    sorted,
    onSort,
    todoDraft,
    allCompleted,
    onDraftEdit,
    onTodoAdd,
    onCompletedRemove,
    onAllToggle,
  } = useUnit({
    sorted: $sortByTitle,
    onSort: sortChanged,
    todoDraft: $todoDraft,
    allCompleted: $allCompleted,
    onDraftEdit: draftEdited,
    onTodoAdd: todoAdded,
    onCompletedRemove: completedRemoved,
    onAllToggle: allToggled,
  });
  const roots = useList($rootIds, {
    getKey: id => id,
    fn: id => <TodoItem id={id} nesting={0} />,
  });
  const onChangeDraft = (event: ChangeEvent<HTMLInputElement>) => {
    onDraftEdit(event.target.value);
  };
  const onAddTodo = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    onTodoAdd();
  };

  return (
    <section className="todoapp">
      <div>
        <header className="header">
          <h1>TodoApp</h1>
          <input
            className="new-todo"
            placeholder="What needs to be done?"
            aria-label="New todo"
            onKeyDown={onAddTodo}
            onChange={onChangeDraft}
            value={todoDraft}
          />
        </header>
        <section className="main">
          <input
            type="checkbox"
            className="toggle-all"
            id="toggle-all"
            aria-label="Toggle all"
            checked={allCompleted}
            onChange={() => onAllToggle()}
          />
          <label htmlFor="toggle-all" />
          <label className="root-order">
            <input
              type="checkbox"
              checked={sorted}
              onChange={event => onSort(event.target.checked)}
            />
            Sort root tasks by title
          </label>
          {roots}
        </section>
        <footer className="footer">
          <TodoCount />
          <TodoFilters />
          <button
            type="button"
            className="clear-completed"
            onClick={() => onCompletedRemove()}
          >
            Clear completed
          </button>
        </footer>
      </div>
    </section>
  );
};
