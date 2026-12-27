import { useRef } from 'react';

export function OtpInput({
  value = '',
  onChange,
  disabled = false,
  hasError = false,
  id = 'otp-input-0',
}) {
  const inputRefs = useRef([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] || '');

  const emitDigits = (nextDigits) => {
    onChange?.(nextDigits.join(''));
  };

  const handleDigitChange = (index, rawVal) => {
    const clean = rawVal.replace(/\D/g, '').slice(-1);
    const next = [...digits];
    next[index] = clean;
    emitDigits(next);

    if (clean && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      e.preventDefault();
      const next = [...digits];
      next[index - 1] = '';
      emitDigits(next);
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      e.preventDefault();
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    const next = Array.from({ length: 6 }, (_, i) => pasted[i] || '');
    emitDigits(next);
    const focusIndex = Math.min(5, pasted.length);
    inputRefs.current[focusIndex]?.focus();
  };

  return (
    <div className="grid grid-cols-6 gap-xs" onPaste={handlePaste}>
      {digits.map((digit, idx) => (
        <input
          key={idx}
          id={idx === 0 ? id : `${id}-${idx}`}
          name={`otp-digit-${idx}`}
          ref={(el) => {
            inputRefs.current[idx] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={idx === 0 ? 'one-time-code' : 'off'}
          maxLength={1}
          value={digit}
          autoFocus={idx === 0}
          disabled={disabled}
          aria-label={`Digit ${idx + 1}`}
          onChange={(e) => handleDigitChange(idx, e.target.value)}
          onKeyDown={(e) => handleKeyDown(idx, e)}
          className={`h-[48px] w-full text-center rounded-md bg-surface font-headline text-title-md text-on-surface tabular-nums focus:outline-none disabled:opacity-60 ${
            hasError
              ? 'border-2 border-danger focus:ring-2 focus:ring-danger/20'
              : 'border border-border focus:border-primary focus:ring-2 focus:ring-primary/20'
          }`}
        />
      ))}
    </div>
  );
}
