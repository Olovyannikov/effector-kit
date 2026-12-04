import {
  Card,
  Checkbox,
  CloseButton,
  Flex,
  Group,
  SegmentedControl,
  Select,
  Text,
  TextInput,
} from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { useUnit } from 'effector-react';
import {
  birthdayChanged,
  documents,
  middlenameToggled,
  passengerRemoved,
  type Passenger,
} from '../model';
import { DocumentBlock } from './DocumentBlock';
import { usePassenger } from './usePassenger';

interface Props {
  row: string;
  /** The position in the list: row ids are stable, the numbers are not. */
  number: number;
}

export const PassengerCard = ({ row, number }: Props) => {
  const passenger = usePassenger(row);
  const { onRemove, onMiddlenameToggle, onBirthdayChange } = useUnit({
    onRemove: passengerRemoved,
    onMiddlenameToggle: middlenameToggled,
    onBirthdayChange: birthdayChanged,
  });
  const { values, errors, change } = passenger;

  if (!passenger.exists) {
    return null;
  }

  return (
    <Card shadow="sm" padding="md" radius="md" withBorder>
      <Group justify="space-between">
        <Text fw={500}>
          {number}. {values.isChild ? 'Ребёнок' : 'Взрослый'}
        </Text>

        <CloseButton
          aria-label={`Удалить пассажира ${number}`}
          onClick={() => onRemove(row)}
        />
      </Group>

      <Flex direction="row" gap="xs" mt="md">
        <TextInput
          error={errors.firstname}
          value={values.firstname}
          onChange={event => change('firstname', event.currentTarget.value)}
          placeholder="Имя"
        />
        <TextInput
          error={errors.lastname}
          value={values.lastname}
          onChange={event => change('lastname', event.currentTarget.value)}
          placeholder="Фамилия"
        />
        <Flex direction="column" gap="xs">
          <TextInput
            error={errors.middlename}
            value={values.middlename ?? ''}
            onChange={event => change('middlename', event.currentTarget.value)}
            disabled={!values.hasMiddlename}
            placeholder="Отчество"
          />
          <Checkbox
            checked={!values.hasMiddlename}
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
          <Text size="xs" {...(errors.gender ? { c: 'red' } : {})}>
            Пол
          </Text>

          <SegmentedControl
            aria-label="Пол"
            value={values.gender ?? ''}
            onChange={gender => change('gender', gender as 'm' | 'f')}
            withItemsBorders={false}
            radius="md"
            data={[
              { value: 'm', label: 'М' },
              { value: 'f', label: 'Ж' },
            ]}
          />
        </Flex>

        <DateInput
          error={errors.birthday}
          value={values.birthday}
          onChange={birthday =>
            onBirthdayChange({ row, birthday, now: new Date() })
          }
          placeholder="Дата рождения"
          maxDate={new Date()}
          clearable
        />
      </Flex>

      <Flex direction="column" gap="xs" mt="md">
        <Select
          value={values['document.type']}
          onChange={value =>
            change(
              'document.type',
              (value as Passenger['document']['type'] | null) ?? 'national-id',
            )
          }
          w="fit-content"
          label="Документ"
          data={documents}
          allowDeselect={false}
        />

        <Flex gap="xs" direction="row">
          <DocumentBlock row={row} passenger={passenger} />
        </Flex>
      </Flex>
    </Card>
  );
};
