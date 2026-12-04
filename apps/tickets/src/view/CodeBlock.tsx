import { CodeHighlight } from '@mantine/code-highlight';
import { Flex } from '@mantine/core';
import { useUnit } from 'effector-react';
import { $errorsList, $passengers } from '../model';

export const CodeBlock = () => {
  const { errors, passengers } = useUnit({
    errors: $errorsList,
    passengers: $passengers,
  });

  return (
    <Flex direction="row">
      <CodeHighlight
        flex="1"
        code={JSON.stringify(passengers, null, 2)}
        language="json"
      />
      <CodeHighlight
        flex="1"
        code={JSON.stringify(errors, null, 2)}
        language="json"
      />
    </Flex>
  );
};
