import {
  model,
  type StateOf,
  union,
  type UnionRef,
} from '@effector-tools/models';

// Two passenger kinds with different documents and different rules. The
// state of each is inferred from its defaults: no interface, no cast.

export const Adults = model(
  { name: '', passport: '' },
  {
    nameChanged: (adult, name: string) => ({ ...adult, name }),
    passportChanged: (adult, passport: string) => ({
      ...adult,
      passport: onlyDigits(passport),
    }),
  },
  { name: 'adults', createId: index => `adult-${index}` },
);

export const Children = model(
  { name: '', birthCertificate: '', age: 5 },
  {
    nameChanged: (child, name: string) => ({ ...child, name }),
    birthCertificateChanged: (child, birthCertificate: string) => ({
      ...child,
      birthCertificate,
    }),
    // An empty field gives NaN: the age stays as it was instead of turning into 0.
    ageChanged: (child, age: number) =>
      Number.isFinite(age) ? { ...child, age: clampAge(age) } : child,
  },
  { name: 'children', createId: index => `child-${index}` },
);

export type Adult = StateOf<typeof Adults>;
export type Child = StateOf<typeof Children>;

// The union addresses passengers in both models by `{ kind, id }`.
export const Passengers = union({ adult: Adults, child: Children });

export type PassengerRef = UnionRef<typeof Passengers.models>;
export type PassengerKind = PassengerRef['kind'];

function onlyDigits(value: string): string {
  return value.replace(/\D/g, '').slice(0, 10);
}

function clampAge(value: number): number {
  return Math.min(Math.max(Math.trunc(value), 0), 17);
}
