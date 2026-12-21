function formatRetryTime(retryAfterSeconds) {
  if (
    typeof retryAfterSeconds !== 'number' ||
    !Number.isFinite(retryAfterSeconds) ||
    retryAfterSeconds <= 0
  ) {
    return '';
  }

  const totalSeconds = Math.ceil(retryAfterSeconds);
  if (totalSeconds >= 60) {
    const minutes = Math.ceil(totalSeconds / 60);
    return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  }
  return `${totalSeconds} second${totalSeconds === 1 ? '' : 's'}`;
}

const ERROR_MESSAGES = {
  INVALID_OTP: () => 'Incorrect OTP code. Please check your email and try again.',
  OTP_EXPIRED: () => 'This OTP has expired. Please request a new code.',
  OTP_LOCKED: (err) => {
    const retryText = formatRetryTime(err?.retry_after);
    return retryText
      ? `Too many failed attempts. Try again in ${retryText}.`
      : 'Too many failed attempts. Please wait before trying again.';
  },
  NETWORK_ERROR: () =>
    'Unable to reach the server. Please check your connection and try again.',
};

export function getErrorMessage(err, fallback = 'Request failed. Please try again.') {
  const code = err?.code;
  if (code && code in ERROR_MESSAGES) {
    return ERROR_MESSAGES[code](err);
  }
  return err?.error || err?.message || fallback;
}
