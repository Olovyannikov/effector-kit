import { createEvent, sample } from 'effector';
import {
  contract,
  define,
  model,
  type TNumber,
  type TString,
} from '@effector-kit/models';

// Two passenger kinds with different documents and different rules.

export const adultModel = model({
  contract: contract({
    name: define.store(define.schema<TString>(), ''),
    passport: define.store(define.schema<TString>(), ''),
  })(),
  fn: ({ name, passport }) => {
    const nameChanged = createEvent<string>();
    const passportChanged = createEvent<string>();

    sample({ clock: nameChanged, target: name });
    sample({ clock: passportChanged, fn: onlyDigits, target: passport });

    return { name, passport, nameChanged, passportChanged };
  },
});

export const childModel = model({
  contract: contract({
    name: define.store(define.schema<TString>(), ''),
    birthCertificate: define.store(define.schema<TString>(), ''),
    age: define.store(define.schema<TNumber>(), 5),
  })(),
  fn: ({ name, birthCertificate, age }) => {
    const nameChanged = createEvent<string>();
    const birthCertificateChanged = createEvent<string>();
    const ageChanged = createEvent<number>();

    sample({ clock: nameChanged, target: name });
    sample({ clock: birthCertificateChanged, target: birthCertificate });
    sample({ clock: ageChanged, fn: clampAge, target: age });

    return {
      name,
      birthCertificate,
      age,
      nameChanged,
      birthCertificateChanged,
      ageChanged,
    };
  },
});

function onlyDigits(value: string): string {
  return value.replace(/\D/g, '').slice(0, 10);
}

function clampAge(value: number): number {
  return Math.min(Math.max(Math.trunc(value) || 0, 0), 17);
}
