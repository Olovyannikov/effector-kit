import { useListRow } from '@effector-tools/forms/react';
import { order } from '../model';

// The whole row of one passenger: values and errors by the paths of the
// fields. Typing in a card rerenders that card only.
export const usePassenger = (row: string) =>
  useListRow(order, 'passengers', row);

export type PassengerView = ReturnType<typeof usePassenger>;
