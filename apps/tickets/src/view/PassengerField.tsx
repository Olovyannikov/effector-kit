import { useListField } from '@effector-tools/forms/react';
import { TextInput } from '@mantine/core';
import { order } from '../model';

type TextField =
  | 'firstname'
  | 'lastname'
  | 'middlename'
  | 'document.documentNumber';

interface Props {
  row: string;
  field: TextField;
  placeholder: string;
  disabled?: boolean;
}

// One input, one field: typing rerenders this input only, not the card.
export const PassengerText = ({ row, field, placeholder, disabled }: Props) => {
  const { value, error, change } = useListField(
    order,
    'passengers',
    row,
    field,
  );

  return (
    <TextInput
      error={error}
      value={value ?? ''}
      onChange={event => change(event.currentTarget.value)}
      disabled={disabled ?? false}
      placeholder={placeholder}
    />
  );
};
