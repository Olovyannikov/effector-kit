import {
  collection,
  type StateOf,
  union,
  type UnionRef,
} from '@effector-tools/models';

// Two passenger kinds with different documents and different rules. The
// state of each is inferred from its defaults: no interface, no cast.

export const Adults = collection({
  name: 'adults',
  createId: index => `adult-${index}`,
  defaults: { name: '', passport: '' },
  events: {
    nameChanged: (adult, name: string) => ({ ...adult, name }),
    passportChanged: (adult, passport: string) => ({
      ...adult,
      passport: onlyDigits(passport),
    }),
  },
});

export const Children = collection({
  name: 'children',
  createId: index => `child-${index}`,
  defaults: { name: '', birthCertificate: '', age: 5 },
  events: {
    nameChanged: (child, name: string) => ({ ...child, name }),
    birthCertificateChanged: (child, birthCertificate: string) => ({
      ...child,
      birthCertificate,
    }),
    // An empty field gives NaN: the age stays as it was instead of turning into 0.
    ageChanged: (child, age: number) =>
      Number.isFinite(age) ? { ...child, age: clampAge(age) } : child,
  },
});

export type Adult = StateOf<typeof Adults>;
export type Child = StateOf<typeof Children>;

// Both models as one collection: a passenger is addressed by `{ kind, id }`.
export const passengers = union({ adult: Adults, child: Children });

export type PassengerRef = UnionRef<typeof passengers.models>;
export type PassengerKind = PassengerRef['kind'];

function onlyDigits(value: string): string {
  return value.replace(/\D/g, '').slice(0, 10);
}

function clampAge(value: number): number {
  return Math.min(Math.max(Math.trunc(value), 0), 17);
}
