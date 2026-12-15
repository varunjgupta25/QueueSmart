import { USE_MOCKS } from '../config';
import authMocks from '../mocks/auth.json';
import { requestOtp as realRequestOtp, verifyOtp as realVerifyOtp } from './auth';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeError(err) {
  if (err && typeof err === 'object' && 'error' in err && 'code' in err) {
    return err;
  }
  return {
    error: err?.message || 'Request failed',
    code: err?.code || 'REQUEST_FAILED',
  };
}

export async function requestOtp(email) {
  const trimmedEmail = String(email || '').trim();

  if (USE_MOCKS) {
    await delay(250);
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      throw { ...authMocks.invalidEmailError };
    }
    return { ...authMocks.requestOtpSuccess };
  }

  try {
    return await realRequestOtp(trimmedEmail);
  } catch (err) {
    throw normalizeError(err);
  }
}

export async function verifyOtp(email, otp) {
  const trimmedEmail = String(email || '').trim();
  const trimmedOtp = String(otp || '').trim();

  if (USE_MOCKS) {
    await delay(300);
    if (trimmedOtp !== authMocks.validOtp) {
      throw { ...authMocks.invalidOtpError };
    }
    const isStaff = trimmedEmail.toLowerCase().includes('staff');
    const template = isStaff ? authMocks.staffAuthResponse : authMocks.userAuthResponse;

    return {
      token: template.token,
      user: {
        email: trimmedEmail,
        role: template.user.role,
        strikes: template.user.strikes,
      },
    };
  }

  try {
    return await realVerifyOtp(trimmedEmail, trimmedOtp);
  } catch (err) {
    throw normalizeError(err);
  }
}
