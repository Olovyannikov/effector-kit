import { NumberInput, Stack, Text, Title } from '@mantine/core';
import { useUnit } from 'effector-react';
import { $rowIds, passengersAmountSet } from '../model';
import { CodeBlock } from './CodeBlock';
import { PassengerCard } from './PassengerCard';

export const App = () => {
  // Rerenders only when passengers are added or removed, not on typing.
  const { rowIds, onAmountChange } = useUnit({
    rowIds: $rowIds,
    onAmountChange: passengersAmountSet,
  });

  return (
    <Stack mx={12} mt={24}>
      <NumberInput
        min={0}
        value={rowIds.length}
        // Mantine gives '' for an empty field: it goes on as NaN and is ignored.
        onChange={value =>
          onAmountChange(typeof value === 'number' ? value : Number.NaN)
        }
        label="Укажите количество пассажиров"
      />

      <Title order={3}>Пассажиры</Title>

      {rowIds.length === 0 && <Text>Бро добавь пассажиров пж</Text>}

      {rowIds.map((row, index) => (
        <PassengerCard key={row} row={row} number={index + 1} />
      ))}

      <CodeBlock />
    </Stack>
  );
};
