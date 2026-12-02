import type { FormEvent } from 'react';
import { useUnit } from 'effector-react';
import {
  $counters,
  $draft,
  $filter,
  $visibleIds,
  allToggled,
  completedCleared,
  draftChanged,
  draftSubmitted,
  filterChanged,
  type Filter,
} from '../model';
import { TodoItem } from './TodoItem';

const filters: Filter[] = ['all', 'active', 'completed'];

export function App() {
  const {
    draft,
    filter,
    visibleIds,
    counters,
    onDraftChange,
    onDraftSubmit,
    onFilterChange,
    onAllToggle,
    onCompletedClear,
  } = useUnit({
    draft: $draft,
    filter: $filter,
    visibleIds: $visibleIds,
    counters: $counters,
    onDraftChange: draftChanged,
    onDraftSubmit: draftSubmitted,
    onFilterChange: filterChanged,
    onAllToggle: allToggled,
    onCompletedClear: completedCleared,
  });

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

      {counters.total > 0 && (
        <label className="toggle-all">
          <input
            type="checkbox"
            checked={counters.active === 0}
            onChange={event => onAllToggle(event.target.checked)}
          />
          Mark all as completed
        </label>
      )}

      <ul className="todos">
        {/* The list knows only ids: every item subscribes to its own instance. */}
        {visibleIds.map(id => (
          <TodoItem key={id} id={id} />
        ))}
      </ul>

      <footer className="footer">
        <span data-testid="counter">
          {counters.active} of {counters.total} left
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
          disabled={counters.completed === 0}
          onClick={() => onCompletedClear()}
        >
          Clear completed
        </button>
      </footer>
    </main>
  );
}
