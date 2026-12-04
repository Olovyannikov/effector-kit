import { useInstanceIds } from '@effector-tools/models/react';
import { NumberInput, Stack, Text, Title } from '@mantine/core';
import { useUnit } from 'effector-react';
import { Passengers, passengersAmountSet } from '../model';
import { CodeBlock } from './CodeBlock';
import { PassengerCard } from './PassengerCard';

export const App = () => {
  // Rerenders only when passengers are added or removed, not on typing.
  const ids = useInstanceIds(Passengers);
  const onAmountChange = useUnit(passengersAmountSet);

  return (
    <Stack mx={12} mt={24}>
      <NumberInput
        min={0}
        value={ids.length}
        onChange={value => onAmountChange(+value)}
        label="Укажите количество пассажиров"
      />

      <Title order={3}>Пассажиры</Title>

      {ids.length === 0 && <Text>Бро добавь пассажиров пж</Text>}

      {ids.map((id, index) => (
        <PassengerCard key={id} id={id} number={index + 1} />
      ))}

      <CodeBlock />
    </Stack>
  );
};
