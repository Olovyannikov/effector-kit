import type { PassengerKind } from './passengers';

const ADULT_PRICE = 120;
const CHILD_PRICE = 60;
const INFANT_AGE = 2;

interface PricedPassenger {
  variant: PassengerKind;
  age?: number;
}

export function calculatePrice(passenger: PricedPassenger): number {
  if (passenger.variant === 'adult') {
    return ADULT_PRICE;
  }

  return (passenger.age ?? 0) < INFANT_AGE ? 0 : CHILD_PRICE;
}

export function calculateTotal(passengers: PricedPassenger[]): number {
  return passengers.reduce((sum, item) => sum + calculatePrice(item), 0);
}
