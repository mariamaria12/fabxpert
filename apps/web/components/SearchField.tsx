'use client';

import { FORM_LABEL_CLASS, FORM_SEARCH_INPUT_CLASS } from '@/components/formFieldStyles';
import { useSearchAutofillProps } from '@/components/inputAutofill';

interface SearchFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** Shown above the field; set it when the fields beside it have labels too. */
  label?: string;
  disabled?: boolean;
  className?: string;
}

/** The search box above every list. */
export function SearchField({
  id,
  value,
  onChange,
  placeholder,
  label,
  disabled,
  className,
}: SearchFieldProps) {
  const autofillProps = useSearchAutofillProps();

  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className={FORM_LABEL_CLASS}>
          {label}
        </label>
      )}
      <div className="relative">
        <i
          className="ti ti-search pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base text-text-muted"
          aria-hidden="true"
        />
        <input
          id={id}
          type="search"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          aria-label={placeholder.replace(/(…|\.\.\.)$/, '')}
          className={FORM_SEARCH_INPUT_CLASS}
          {...autofillProps}
        />
      </div>
    </div>
  );
}
