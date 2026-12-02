import { useForm, useList } from '@olovyannikov/effector-forms/react';
import { useUnit } from 'effector-react';
import { $placed, $placing, order } from '../model';
import { ItemRow } from './ItemRow';
import { TextField } from './TextField';

export function App() {
  // Flags and actions of the whole form: typing does not rerender this component.
  const { isDirty, onSubmit, reset } = useForm(order);
  const items = useList(order, 'items');
  const { placing, placed } = useUnit({ placing: $placing, placed: $placed });

  return (
    <main className="app">
      <h1>Order</h1>

      <form className="form" noValidate onSubmit={onSubmit}>
        <TextField field="customer" label="Name" />
        <TextField field="email" label="Email" type="email" />
        <TextField field="comment" label="Comment" multiline />

        <div className="rows-header">
          <span className="rows-title">Items</span>
          <button type="button" onClick={() => items.append()}>
            Add item
          </button>
        </div>
        <ul className="rows" aria-label="Items">
          {items.rowIds.map((row, index) => (
            <ItemRow
              key={row}
              row={row}
              number={index + 1}
              onRemove={() => items.remove(row)}
            />
          ))}
        </ul>

        <div className="actions">
          <span className="hint">
            Try <code>taken@example.com</code> to get an error from the server.
          </span>
          <span>
            <button type="button" disabled={!isDirty} onClick={() => reset()}>
              Reset
            </button>{' '}
            <button className="primary" type="submit" disabled={placing}>
              {placing ? 'Placing…' : 'Place order'}
            </button>
          </span>
        </div>
      </form>

      {placed && (
        <pre className="result" data-testid="placed">
          {JSON.stringify(placed, null, 2)}
        </pre>
      )}
    </main>
  );
}
