import { useModel } from '@effector-tools/models/react';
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
import { useStoreMap } from 'effector-react';
import { $errors, documents, emptyErrors, Passengers } from '../model';
import type { Passenger } from '../types';
import { DocumentBlock } from './DocumentBlock';

interface Props {
  id: string;
  /** The position in the list: ids are stable, the numbers are not. */
  number: number;
}

export const PassengerCard = ({ id, number }: Props) => {
  // One hook for one passenger: state, events and writes. Typing in this card
  // rerenders this card only.
  const passenger = useModel(Passengers, id);
  const errors = useStoreMap({
    store: $errors,
    keys: [id],
    fn: (all, [key]) => all[key] ?? emptyErrors,
  });
  const { state, events, update } = passenger;

  if (!state) {
    return null;
  }

  return (
    <Card shadow="sm" padding="md" radius="md" withBorder>
      <Group justify="space-between">
        <Text fw={500}>
          {number}. {state.isChild ? 'Ребёнок' : 'Взрослый'}
        </Text>

        <CloseButton
          aria-label={`Удалить пассажира ${number}`}
          onClick={() => passenger.remove()}
        />
      </Group>

      <Flex direction="row" gap="xs" mt="md">
        <TextInput
          error={errors.firstname}
          value={state.firstname}
          onChange={event => update({ firstname: event.currentTarget.value })}
          placeholder="Имя"
        />
        <TextInput
          error={errors.lastname}
          value={state.lastname}
          onChange={event => update({ lastname: event.currentTarget.value })}
          placeholder="Фамилия"
        />
        <Flex direction="column" gap="xs">
          <TextInput
            error={errors.middlename}
            value={state.middlename ?? ''}
            onChange={event =>
              update({ middlename: event.currentTarget.value })
            }
            disabled={!state.hasMiddlename}
            placeholder="Отчество"
          />
          <Checkbox
            checked={!state.hasMiddlename}
            onChange={event =>
              events.middlenameToggled(!event.currentTarget.checked)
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
            value={state.gender ?? ''}
            onChange={gender => update({ gender: gender as 'm' | 'f' })}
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
          value={state.birthday}
          onChange={birthday =>
            events.birthdayChanged({ birthday, now: new Date() })
          }
          placeholder="Дата рождения"
          maxDate={new Date()}
          clearable
        />
      </Flex>

      <Flex direction="column" gap="xs" mt="md">
        <Select
          value={state.document.type}
          onChange={value =>
            events.documentTypeChanged(
              (value as Passenger['document']['type'] | null) ?? 'national-id',
            )
          }
          w="fit-content"
          label="Документ"
          data={documents}
          allowDeselect={false}
        />

        <Flex gap="xs" direction="row">
          <DocumentBlock id={id} errors={errors.document} />
        </Flex>
      </Flex>
    </Card>
  );
};
