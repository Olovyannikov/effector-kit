import { useField } from '@olovyannikov/effector-forms/react';
import { order } from '../model';

interface Props {
  field: 'customer' | 'email' | 'comment';
  label: string;
  type?: string;
  multiline?: boolean;
}

export function TextField({ field, label, type = 'text', multiline }: Props) {
  // Subscribes to this field only: typing here rerenders nothing else.
  const { value, error, change, blur } = useField(order, field);
  const props = {
    'aria-label': label,
    'aria-invalid': error !== undefined,
    value,
    onBlur: blur,
  };

  return (
    <label className="field">
      <span>{label}</span>
      {multiline ? (
        <textarea {...props} onChange={event => change(event.target.value)} />
      ) : (
        <input
          {...props}
          type={type}
          onChange={event => change(event.target.value)}
        />
      )}
      <span className="error" role={error ? 'alert' : undefined}>
        {error}
      </span>
    </label>
  );
}
