import type { ChangeEvent, KeyboardEvent } from 'react';
import { useUnit } from 'effector-react';
import {
  $allCompleted,
  $rootIds,
  $todoDraft,
  allToggled,
  completedRemoved,
  draftEdited,
  todoAdded,
} from '../model';
import { TodoCount } from './TodoCount';
import { TodoFilters } from './TodoFilters';
import { TodoItem } from './TodoItem';
import './main.css';

export const App = () => {
  const {
    rootIds,
    todoDraft,
    allCompleted,
    onDraftEdit,
    onTodoAdd,
    onCompletedRemove,
    onAllToggle,
  } = useUnit({
    rootIds: $rootIds,
    todoDraft: $todoDraft,
    allCompleted: $allCompleted,
    onDraftEdit: draftEdited,
    onTodoAdd: todoAdded,
    onCompletedRemove: completedRemoved,
    onAllToggle: allToggled,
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
          {rootIds.map(id => (
            <TodoItem key={id} id={id} nesting={0} />
          ))}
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
