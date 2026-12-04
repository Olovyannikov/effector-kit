import { Checkbox, Flex, Select, TextInput } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { useUnit } from 'effector-react';
import { categories, citizenships, notServedChanged } from '../model';
import type { ForeignId, MilitaryTicket } from '../types';
import type { PassengerView } from './usePassenger';

interface Props {
  row: string;
  passenger: PassengerView;
}

// The fields of a document depend on its type. The form keeps only the
// fields of the current type, so the block just shows what the type has.
export const DocumentBlock = ({ row, passenger }: Props) => {
  const { values, errors, change } = passenger;
  const onNotServedChange = useUnit(notServedChanged);

  const documentNumber = (
    <TextInput
      error={errors['document.documentNumber']}
      value={values['document.documentNumber']}
      onChange={event =>
        change('document.documentNumber', event.currentTarget.value)
      }
      placeholder="Номер документа"
    />
  );

  switch (values['document.type']) {
    case 'foreign-id':
      return (
        <>
          <Select
            error={errors['document.citizenship']}
            value={values['document.citizenship']}
            onChange={value =>
              change('document.citizenship', value as ForeignId['citizenship'])
            }
            placeholder="Гражданство"
            data={citizenships}
          />

          {documentNumber}
        </>
      );

    case 'military-ticket':
    case 'serviceman-ticket':
      return (
        <Flex direction="column" gap="xs">
          <Flex gap="xs">
            {documentNumber}

            <Select
              error={errors['document.category']}
              value={values['document.category']}
              onChange={value =>
                change('document.category', value as MilitaryTicket['category'])
              }
              placeholder="Категория военнослужащего"
              data={categories}
            />
          </Flex>

          <Flex direction="column" gap="xs">
            <DateInput
              error={errors['document.startDate']}
              value={values['document.startDate']}
              clearable
              onChange={value => change('document.startDate', value)}
              disabled={values['document.notServed']}
              placeholder="Дата начала военной службы"
            />

            <Checkbox
              checked={values['document.notServed'] ?? false}
              onChange={event =>
                onNotServedChange({
                  row,
                  notServed: event.currentTarget.checked,
                })
              }
              label="Нет отметки о прохождении службы"
            />
          </Flex>
        </Flex>
      );

    default:
      return documentNumber;
  }
};
