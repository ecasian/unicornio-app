import { useId, useState } from 'react';

type SecretInputProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  pin?: boolean;
  required?: boolean;
};

export function SecretInput({ label, value, onChange, pin = false, required }: SecretInputProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const visibleValue = visible && value.length > 0;
  const name = pin ? 'PIN' : 'contraseña';

  return <div className="min-w-0 text-sm">
    <label htmlFor={id}>{label}</label>
    <div className="mt-1 flex rounded border">
      <input
        id={id}
        type={visibleValue ? 'text' : 'password'}
        autoComplete="new-password"
        inputMode={pin ? 'numeric' : undefined}
        required={required}
        minLength={pin ? 6 : 12}
        maxLength={pin ? 6 : 128}
        pattern={pin ? '[0-9]{6}' : undefined}
        value={value}
        onChange={(event) => {
          const next = event.currentTarget.value;
          if (!value || !next) setVisible(false);
          onChange(next);
        }}
        className="min-h-11 min-w-0 flex-1 rounded-l px-3 py-2"
      />
      <button
        type="button"
        onClick={() => setVisible(!visibleValue)}
        disabled={!value}
        aria-controls={id}
        className="min-h-11 border-l px-3 text-slate-700 disabled:opacity-50"
      >{visibleValue ? `Ocultar ${name}` : `Mostrar ${name}`}</button>
    </div>
  </div>;
}
