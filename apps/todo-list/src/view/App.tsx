import type { FormEvent } from 'react';
import { useUnit } from 'effector-react';
import { useModel } from '@effector-kit/react';
import {
  $draft,
  $filter,
  allToggled,
  completedCleared,
  draftChanged,
  draftSubmitted,
  filterChanged,
  todoLenses,
  todoModel,
  todoRemoved,
  type Filter,
} from '../model';
import { TodoItem } from './TodoItem';

const filters: Filter[] = ['all', 'active', 'completed'];

export function App() {
  const {
    draft,
    filter,
    onDraftChange,
    onDraftSubmit,
    onFilterChange,
    onAllToggle,
    onCompletedClear,
    onTodoRemove,
  } = useUnit({
    draft: $draft,
    filter: $filter,
    onDraftChange: draftChanged,
    onDraftSubmit: draftSubmitted,
    onFilterChange: filterChanged,
    onAllToggle: allToggled,
    onCompletedClear: completedCleared,
    onTodoRemove: todoRemoved,
  });

  // `useModel(model, lens)` returns existing instances matched by the lens:
  // stores are resolved to values, events to `onXxx` handlers.
  const visible = useModel(todoModel, todoLenses[filter]);
  const active = useModel(todoModel, todoLenses.active);
  const completed = useModel(todoModel, todoLenses.completed);
  const total = active.length + completed.length;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onDraftSubmit();
  };

  return (
    <main className="app">
      <h1>Todo list</h1>

      <form className="new-todo" onSubmit={handleSubmit}>
        <input
          aria-label="New todo"
          placeholder="What needs to be done?"
          value={draft}
          onChange={event => onDraftChange(event.target.value)}
        />
        <button type="submit">Add</button>
      </form>

      {total > 0 && (
        <label className="toggle-all">
          <input
            type="checkbox"
            checked={active.length === 0}
            onChange={event => onAllToggle(event.target.checked)}
          />
          Mark all as completed
        </label>
      )}

      <ul className="todos">
        {visible.map(todo => (
          <TodoItem key={todo.id} todo={todo} onRemove={onTodoRemove} />
        ))}
      </ul>

      <footer className="footer">
        <span data-testid="counter">
          {active.length} of {total} left
        </span>
        <div className="filters" role="group" aria-label="Filter">
          {filters.map(name => (
            <button
              key={name}
              type="button"
              aria-pressed={filter === name}
              onClick={() => onFilterChange(name)}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={completed.length === 0}
          onClick={() => onCompletedClear()}
        >
          Clear completed
        </button>
      </footer>
    </main>
  );
}
