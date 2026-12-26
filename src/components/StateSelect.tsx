import { INDIAN_STATES } from '../utils/challan.ts';

interface StateSelectProps {
  value: string;
  onChange: (state: string) => void;
  className?: string;
}

/** A fixed list, because the GST split on the invoice depends on the exact state. */
export function StateSelect({ value, onChange, className }: StateSelectProps) {
  return (
    <select required aria-label="State" value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      <option value="">Select state</option>
      {INDIAN_STATES.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </select>
  );
}
