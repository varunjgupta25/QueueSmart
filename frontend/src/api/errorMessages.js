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
  SESSION_EXPIRED: () => 'Session expired. Please sign in again.',
  ALREADY_IN_QUEUE: () => 'You already have an active token in the queue.',
  OUT_OF_RANGE: (err) =>
    err?.error && /within\s+\d+/i.test(err.error)
      ? `${err.error} Move closer and try again.`
      : 'You appear to be outside the branch check-in radius. Move closer and try again.',
  INVALID_QR: (err) =>
    err?.error || 'Scan this QR inside QueueSmart. Invalid entrance QR code.',
  NON_QUEUESMART_QR: () =>
    'Scan this QR inside QueueSmart. This code is not a valid QueueSmart entrance QR.',
  EXPIRED_QR: () =>
    'This entrance QR code expired. Scan the refreshed code on the entrance display.',
  LOW_GPS_ACCURACY: (err) =>
    err?.error ||
    'Your GPS accuracy is too low for check-in. Move near an open area and retry location.',
  ORG_NOT_FOUND: () => 'Selected branch was not found. Please pick another branch.',
  SERVICE_NOT_FOUND: () => 'Selected service is unavailable right now.',
  NOT_IN_QUEUE: () => 'No active queue token was found.',
  QUEUE_EMPTY: () => 'No customers are currently waiting in this queue.',
  COUNTER_BUSY: () => 'Finish or skip the current token before calling the next one.',
  COUNTER_CLOSED: () => 'This counter is currently closed.',
  NO_TOKEN_AT_COUNTER: () => 'There is no active token at this counter.',
  NO_ACTIVE_TOKEN: () => 'No active queue token was found.',
  INVALID_TRANSITION: () => 'That action is not allowed for the token’s current status.',
  COUNTER_NOT_FOUND: () => 'Selected counter could not be found.',
  COUNTER_EXISTS: () => 'A counter with that ID already exists.',
  INVALID_SERVICE: (err) => err?.error || 'Please choose a valid service name.',
  SERVICE_EXISTS: (err) =>
    err?.error || 'A service with that name or token prefix already exists for this branch.',
  SERVICE_IN_USE: (err) =>
    err?.error || 'Drop active counters and finish waiting tokens before removing this service.',
  STAFF_NOT_ALLOWLISTED: () =>
    'Access denied: this email is not on the admin-approved staff allowlist.',
  STAFF_ACCESS_INACTIVE: () =>
    'Staff access for this email has been disabled by an admin.',
  STAFF_ACCESS_EXPIRED: () =>
    'Temporary staff access for this email has expired. Contact an admin to renew it.',
  DEMO_MODE_DISABLED: () => 'Evaluator demo sandbox mode is currently disabled.',
  FORBIDDEN: (err) =>
    err?.error || 'Access denied: this email is not on the admin-approved staff allowlist.',
  STAFF_EXISTS: () => 'That email is already an active staff member.',
  STAFF_NOT_FOUND: () => 'Active staff member could not be found.',
  LAST_MANAGER: () => 'Cannot remove the last remaining manager.',
  INVALID_EMAIL: () => 'Please enter a valid email address.',
};

export function getErrorMessage(
  err,
  fallback = 'Request failed. Please try again.',
  { useFallbackOnUnknown = false } = {}
) {
  const code = err?.code;
  if (code && code in ERROR_MESSAGES) {
    return ERROR_MESSAGES[code](err);
  }
  if (useFallbackOnUnknown) {
    return fallback;
  }
  return err?.error || err?.message || fallback;
}
