import { Fragment } from 'react';
import { useUnit } from 'effector-react';
import { $filterMode, filterModeChanged } from '../../model';
import { filters } from '../text';

export const TodoFilters = () => {
  const { mode, onChange } = useUnit({
    mode: $filterMode,
    onChange: filterModeChanged,
  });

  return (
    <ul data-filter-mode={mode}>
      {filters.map((filter, index) => (
        <Fragment key={filter.mode}>
          <li>
            <a
              role="button"
              tabIndex={0}
              aria-pressed={mode === filter.mode}
              onClick={() => onChange(filter.mode)}
              onKeyDown={event =>
                event.key === 'Enter' && onChange(filter.mode)
              }
              data-filter={filter.mode}
            >
              {filter.label}
            </a>
          </li>
          {/* The reference markup has a space after the first filter: without it
            the filters sit two pixels to the left. */}
          {index === 0 && <span> </span>}
        </Fragment>
      ))}
    </ul>
  );
};
