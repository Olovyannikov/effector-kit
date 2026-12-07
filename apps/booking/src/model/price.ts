import type { Child } from './passengers';

const ADULT_PRICE = 120;
const CHILD_PRICE = 60;
const INFANT_AGE = 2;

/** What the price depends on: the kind, and the age for a child. */
export type PricedPassenger =
  | { kind: 'adult' }
  | { kind: 'child'; state: Pick<Child, 'age'> };

// The one place with the rule: the total and the card both ask here.
export function priceOf(passenger: PricedPassenger): number {
  if (passenger.kind === 'adult') {
    return ADULT_PRICE;
  }

  return passenger.state.age < INFANT_AGE ? 0 : CHILD_PRICE;
}

export function calculateTotal(passengers: PricedPassenger[]): number {
  return passengers.reduce((sum, item) => sum + priceOf(item), 0);
}
