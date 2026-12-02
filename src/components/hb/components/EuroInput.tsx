import { useEffect, useId, useState } from 'react';
import { euroInputText, parseEuro } from '../lib/money';

/**
 * Amount field in euros. Shows "62.400" while not focused; accepts "62400", "62.400,50" etc.
 * Calls onChange with a number, or null when emptied (only if `nullable`, otherwise 0).
 */
export function EuroInput({
  value,
  onChange,
  nullable = false,
  allowNegative = false,
  id,
  className = '',
  placeholder,
  onBlurValue,
  ...rest
}: {
  value: number | null | undefined;
  onChange: (v: number | null) => void;
  /** Called when the field loses focus with a changed, valid value (save on leave). */
  onBlurValue?: (v: number | null) => void;
  nullable?: boolean;
  allowNegative?: boolean;
  id?: string;
  className?: string;
  placeholder?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
}) {
  const [text, setText] = useState(euroInputText(value));
  const [focused, setFocused] = useState(false);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    if (!focused) setText(euroInputText(value));
  }, [value, focused]);

  return (
    <input
      id={id}
      className={`ctl amt ${invalid ? 'invalid' : ''} ${className}`}
      inputMode="decimal"
      autoComplete="off"
      value={text}
      placeholder={placeholder ?? (nullable ? '' : '0')}
      aria-invalid={invalid || undefined}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        setText(e.target.value);
        const v = parseEuro(e.target.value);
        const bad = v === undefined || (!allowNegative && v !== null && v < 0);
        setInvalid(bad);
        if (!bad) onChange(v === null ? (nullable ? null : 0) : v);
      }}
      onBlur={() => {
        setFocused(false);
        if (onBlurValue && !invalid) {
          const v = parseEuro(text);
          const next = v === undefined ? undefined : v === null ? (nullable ? null : 0) : v;
          if (next !== undefined && next !== (value ?? null)) onBlurValue(next);
          return;
        }
        if (!invalid) setText(euroInputText(value));
      }}
      {...rest}
    />
  );
}

export function EuroField({
  label,
  hint,
  ...props
}: { label: string; hint?: React.ReactNode } & Omit<React.ComponentProps<typeof EuroInput>, 'id'>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <EuroInput id={id} aria-describedby={hint ? `${id}-h` : undefined} {...props} />
      {hint && (
        <span className="label" id={`${id}-h`}>
          {hint}
        </span>
      )}
    </div>
  );
}
