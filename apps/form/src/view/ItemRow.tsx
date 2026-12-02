import { useListField } from '@olovyannikov/effector-forms/react';
import { order } from '../model';

interface Props {
  row: string;
  number: number;
  onRemove: () => void;
}

export function ItemRow({ row, number, onRemove }: Props) {
  // Every field of every row is its own subscription.
  const title = useListField(order, 'items', row, 'title');
  const qty = useListField(order, 'items', row, 'qty');

  return (
    <li className="row">
      <label className="field">
        <input
          aria-label={`Item ${number}`}
          aria-invalid={title.error !== undefined}
          placeholder="What to order"
          value={title.value}
          onChange={event => title.change(event.target.value)}
          onBlur={title.blur}
        />
        <span className="error" role={title.error ? 'alert' : undefined}>
          {title.error}
        </span>
      </label>
      <label className="field">
        <input
          aria-label={`Quantity ${number}`}
          aria-invalid={qty.error !== undefined}
          type="number"
          min={1}
          value={Number.isNaN(qty.value) ? '' : qty.value}
          onChange={event => qty.change(event.target.valueAsNumber)}
          onBlur={qty.blur}
        />
        <span className="error" role={qty.error ? 'alert' : undefined}>
          {qty.error}
        </span>
      </label>
      <button
        className="icon"
        type="button"
        aria-label={`Remove item ${number}`}
        onClick={onRemove}
      >
        ×
      </button>
    </li>
  );
}
