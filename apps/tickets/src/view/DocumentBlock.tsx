import { useListField } from '@effector-tools/forms/react';
import { Checkbox, Flex, Select } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { useUnit } from 'effector-react';
import {
  categories,
  citizenships,
  notServedChanged,
  order,
  type Passenger,
} from '../model';
import type { ForeignId, MilitaryTicket } from '../types';
import { PassengerText } from './PassengerField';

interface Props {
  row: string;
  type: Passenger['document']['type'];
}

// The fields of a document depend on its type. The form keeps only the
// fields of the current type, so the block just shows what the type has; each
// part reads the fields it shows.
export const DocumentBlock = ({ row, type }: Props) => {
  const documentNumber = (
    <PassengerText
      row={row}
      field="document.documentNumber"
      placeholder="Номер документа"
    />
  );

  switch (type) {
    case 'foreign-id':
      return (
        <>
          <Citizenship row={row} />
          {documentNumber}
        </>
      );

    case 'military-ticket':
    case 'serviceman-ticket':
      return (
        <Flex direction="column" gap="xs">
          <Flex gap="xs">
            {documentNumber}
            <Category row={row} />
          </Flex>
          <Service row={row} />
        </Flex>
      );

    default:
      return documentNumber;
  }
};

const Citizenship = ({ row }: { row: string }) => {
  const { value, error, change } = useListField(
    order,
    'passengers',
    row,
    'document.citizenship',
  );

  return (
    <Select
      error={error}
      value={value}
      onChange={next => change(next as ForeignId['citizenship'])}
      placeholder="Гражданство"
      data={citizenships}
    />
  );
};

const Category = ({ row }: { row: string }) => {
  const { value, error, change } = useListField(
    order,
    'passengers',
    row,
    'document.category',
  );

  return (
    <Select
      error={error}
      value={value}
      onChange={next => change(next as MilitaryTicket['category'])}
      placeholder="Категория военнослужащего"
      data={categories}
    />
  );
};

const Service = ({ row }: { row: string }) => {
  const startDate = useListField(
    order,
    'passengers',
    row,
    'document.startDate',
  );
  const notServed = useListField(
    order,
    'passengers',
    row,
    'document.notServed',
  ).value;
  const onNotServedChange = useUnit(notServedChanged);

  return (
    <Flex direction="column" gap="xs">
      <DateInput
        error={startDate.error}
        value={startDate.value}
        clearable
        onChange={value => startDate.change(value)}
        disabled={notServed ?? false}
        placeholder="Дата начала военной службы"
      />

      <Checkbox
        checked={notServed ?? false}
        onChange={event =>
          onNotServedChange({ row, notServed: event.currentTarget.checked })
        }
        label="Нет отметки о прохождении службы"
      />
    </Flex>
  );
};
