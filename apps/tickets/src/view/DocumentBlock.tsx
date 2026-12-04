import { useInstance, useInstanceEvents } from '@effector-tools/models/react';
import { Checkbox, Flex, Select, TextInput } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { categories, citizenships, Passengers } from '../model';
import type {
  ForeignId,
  MilitaryTicket,
  Passenger,
  PassengerDocument,
  PersonError,
} from '../types';

const documentOf = (
  passenger: Passenger | undefined,
): PassengerDocument | undefined => passenger?.document;

interface Props {
  id: string;
  errors: PersonError['document'];
}

export const DocumentBlock = ({ id, errors }: Props) => {
  // Subscribes to the document only: typing a name does not rerender it.
  const document = useInstance(Passengers, id, documentOf);
  const events = useInstanceEvents(Passengers, id);

  if (!document) {
    return null;
  }

  const documentNumber = (
    <TextInput
      error={errors.documentNumber}
      value={document.documentNumber}
      onChange={event =>
        events.documentNumberChanged(event.currentTarget.value)
      }
      placeholder="Номер документа"
    />
  );

  switch (document.type) {
    case 'foreign-id':
      return (
        <>
          <Select
            error={errors.citizenship}
            value={document.citizenship}
            onChange={value =>
              events.citizenshipEdited(value as ForeignId['citizenship'])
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
              error={errors.category}
              value={document.category}
              onChange={value =>
                events.categoryEdited(value as MilitaryTicket['category'])
              }
              placeholder="Категория военнослужащего"
              data={categories}
            />
          </Flex>

          <Flex direction="column" gap="xs">
            <DateInput
              error={errors.startDate}
              value={document.startDate}
              clearable
              onChange={value => events.startDateEdited(value)}
              disabled={document.notServed}
              placeholder="Дата начала военной службы"
            />

            <Checkbox
              checked={document.notServed}
              onChange={event =>
                events.notServedEdited(event.currentTarget.checked)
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
