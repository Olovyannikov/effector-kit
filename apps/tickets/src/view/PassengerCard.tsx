import {
  Card,
  Checkbox,
  CloseButton,
  Flex,
  Group,
  SegmentedControl,
  Select,
  Text,
} from '@mantine/core';
import { useListField } from '@effector-tools/forms/react';
import { DateInput } from '@mantine/dates';
import { useUnit } from 'effector-react';
import {
  birthdayChanged,
  documents,
  middlenameToggled,
  order,
  passengerRemoved,
  type Passenger,
} from '../model';
import { DocumentBlock } from './DocumentBlock';
import { PassengerText } from './PassengerField';

interface Props {
  row: string;
  /** The position in the list: row ids are stable, the numbers are not. */
  number: number;
}

export const PassengerCard = ({ row, number }: Props) => {
  // The card reads the fields it decides on; every input reads its own.
  const isChild = useListField(order, 'passengers', row, 'isChild').value;
  const hasMiddlename = useListField(
    order,
    'passengers',
    row,
    'hasMiddlename',
  ).value;
  const gender = useListField(order, 'passengers', row, 'gender');
  const birthday = useListField(order, 'passengers', row, 'birthday');
  const documentType = useListField(order, 'passengers', row, 'document.type');
  const { onRemove, onMiddlenameToggle, onBirthdayChange } = useUnit({
    onRemove: passengerRemoved,
    onMiddlenameToggle: middlenameToggled,
    onBirthdayChange: birthdayChanged,
  });

  return (
    <Card shadow="sm" padding="md" radius="md" withBorder>
      <Group justify="space-between">
        <Text fw={500}>
          {number}. {isChild ? 'Ребёнок' : 'Взрослый'}
        </Text>

        <CloseButton
          aria-label={`Удалить пассажира ${number}`}
          onClick={() => onRemove(row)}
        />
      </Group>

      <Flex direction="row" gap="xs" mt="md">
        <PassengerText row={row} field="firstname" placeholder="Имя" />
        <PassengerText row={row} field="lastname" placeholder="Фамилия" />
        <Flex direction="column" gap="xs">
          <PassengerText
            row={row}
            field="middlename"
            placeholder="Отчество"
            disabled={!hasMiddlename}
          />
          <Checkbox
            checked={!hasMiddlename}
            onChange={event =>
              onMiddlenameToggle({
                row,
                hasMiddlename: !event.currentTarget.checked,
              })
            }
            label="Нет отчества"
          />
        </Flex>
      </Flex>

      <Flex direction="row" gap="xs" align="flex-end">
        <Flex direction="column" gap={4}>
          <Text size="xs" {...(gender.error ? { c: 'red' } : {})}>
            Пол
          </Text>

          <SegmentedControl
            aria-label="Пол"
            value={gender.value ?? ''}
            onChange={value => gender.change(value as 'm' | 'f')}
            withItemsBorders={false}
            radius="md"
            data={[
              { value: 'm', label: 'М' },
              { value: 'f', label: 'Ж' },
            ]}
          />
        </Flex>

        <DateInput
          error={birthday.error}
          value={birthday.value}
          onChange={value =>
            onBirthdayChange({ row, birthday: value, now: new Date() })
          }
          placeholder="Дата рождения"
          maxDate={new Date()}
          clearable
        />
      </Flex>

      <Flex direction="column" gap="xs" mt="md">
        <Select
          value={documentType.value}
          onChange={value =>
            documentType.change(
              (value as Passenger['document']['type'] | null) ?? 'national-id',
            )
          }
          w="fit-content"
          label="Документ"
          data={documents}
          allowDeselect={false}
        />

        <Flex gap="xs" direction="row">
          <DocumentBlock row={row} type={documentType.value} />
        </Flex>
      </Flex>
    </Card>
  );
};
