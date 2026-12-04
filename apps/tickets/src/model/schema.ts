import { array, boolean, date, number, object, string } from 'yup';

const isMilitary = (type: string) =>
  type === 'military-ticket' || type === 'serviceman-ticket';

// Conditions are written as functions: `when(keys, (values, field) => field)`.
export const schema = array()
  .of(
    object({
      firstname: string().required(),
      lastname: string().required(),
      middlename: string()
        .nullable()
        .when('hasMiddlename', ([hasMiddlename], field) =>
          hasMiddlename === true ? field.required() : field.notRequired(),
        ),
      hasMiddlename: boolean().required(),
      gender: string().oneOf(['m', 'f']).required(),
      birthday: date().required(),
      isChild: boolean().required(),
      seat: number().required(),

      document: object({
        type: string()
          .oneOf([
            'national-id',
            'birth-id',
            'seaman-id',
            'international-id',
            'foreign-id',
            'military-ticket',
            'serviceman-ticket',
          ])
          .required(),
        documentNumber: string().required(),
        citizenship: string()
          .nullable()
          .when('type', ([type], field) =>
            type === 'foreign-id'
              ? field.oneOf(['ua', 'bel', 'kz', 'uzb']).required()
              : field,
          ),
        notServed: boolean().when('type', ([type], field) =>
          isMilitary(type) ? field.required() : field,
        ),
        // The date of service is needed only when there is a mark about it.
        startDate: date()
          .nullable()
          .when(['type', 'notServed'], ([type, notServed], field) =>
            isMilitary(type) && !notServed
              ? field.required()
              : field.notRequired(),
          ),
        category: string()
          .nullable()
          .when('type', ([type], field) =>
            isMilitary(type)
              ? field
                  .oneOf(['mobilized', 'cadet', 'contractor', 'conscript'])
                  .required()
              : field,
          ),
      }),
    }).required(),
  )
  .min(1);
