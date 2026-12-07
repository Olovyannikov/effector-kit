import { useForm, useList } from '@effector-tools/forms/react';
import { useUnit } from 'effector-react';
import { $placed, $placing, order } from '../model';
import { ItemRow } from './ItemRow';
import { TextField } from './TextField';

export function App() {
  // Flags and actions of the whole form: typing does not rerender this component.
  const { isDirty, isSubmitting, onSubmit, reset } = useForm(order);
  const items = useList(order, 'items');
  const { placing, placed } = useUnit({ placing: $placing, placed: $placed });

  return (
    <main className="app">
      <h1>Order</h1>

      <form className="form" noValidate onSubmit={onSubmit}>
        {/* The fields are locked while the order is on its way: the reset after
            it is accepted would erase what was typed meanwhile. */}
        <fieldset className="fields" disabled={placing}>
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
        </fieldset>

        <div className="actions">
          <span className="hint">
            <code>taken@example.com</code> fails the check of the field,{' '}
            <code>blocked@example.com</code> is refused on sending.
          </span>
          <span>
            <button type="button" disabled={!isDirty} onClick={() => reset()}>
              Reset
            </button>{' '}
            <button
              className="primary"
              type="submit"
              disabled={placing || isSubmitting}
            >
              {isSubmitting
                ? 'Checking…'
                : placing
                  ? 'Placing…'
                  : 'Place order'}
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
