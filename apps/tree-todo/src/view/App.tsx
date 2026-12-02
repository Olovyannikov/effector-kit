import { useUnit } from 'effector-react';
import { $counters, $rootIds, completedCleared, todoAdded } from '../model';
import { NewTodo } from './NewTodo';
import { TodoNode } from './TodoNode';

export function App() {
  const { rootIds, counters, onTodoAdd, onCompletedClear } = useUnit({
    rootIds: $rootIds,
    counters: $counters,
    onTodoAdd: todoAdded,
    onCompletedClear: completedCleared,
  });

  return (
    <main className="app">
      <h1>Tree todo list</h1>

      <NewTodo
        label="New todo"
        placeholder="What needs to be done?"
        onSubmit={title => onTodoAdd({ parentId: null, title })}
      />

      <ul className="tree">
        {rootIds.map(id => (
          <TodoNode key={id} id={id} />
        ))}
      </ul>

      <footer className="footer">
        <span data-testid="counter">
          {counters.completed} of {counters.total} completed
        </span>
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
