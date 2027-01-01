import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { saveUserProfile } from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { isProfileComplete, useAuth } from '../../auth/AuthContext';
import { isStaffPortalRole } from '../../auth/ProtectedRoute';
import { AlertBanner } from '../../components/AlertBanner';
import { BrandMark } from '../../components/BrandMark';
import { Footer } from '../../components/Footer';
import { AuthCardSkeleton } from '../../components/Skeletons';

export function UserProfilePage() {
  const { user, updateProfile, logout } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState(() => user?.full_name || '');
  const [phoneNumber, setPhoneNumber] = useState(() => user?.phone_number || '');
  const [age, setAge] = useState(() => (user?.age ? String(user.age) : ''));
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  if (isStaffPortalRole(user?.role)) {
    return <Navigate to="/org" replace />;
  }

  if (isProfileComplete(user)) {
    return <Navigate to="/user" replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;

    const cleanName = fullName.trim();
    const cleanPhone = phoneNumber.trim();
    const digitCount = cleanPhone.replace(/\D/g, '').length;
    const parsedAge = Number(age);

    if (cleanName.length < 2) {
      setErrorMessage('Please enter your full name.');
      return;
    }
    if (digitCount < 7 || digitCount > 15) {
      setErrorMessage('Please enter a valid phone number.');
      return;
    }
    if (!Number.isInteger(parsedAge) || parsedAge < 1 || parsedAge > 120) {
      setErrorMessage('Please enter a valid age between 1 and 120.');
      return;
    }

    setSaving(true);
    setErrorMessage('');
    try {
      const saved = await saveUserProfile({
        email: user?.email,
        full_name: cleanName,
        phone_number: cleanPhone,
        age: parsedAge,
      });
      updateProfile(saved);
      navigate('/user', { replace: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Could not save your profile. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSwitchAccount = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col justify-between">
      <div className="flex-1 flex items-center justify-center p-md sm:p-lg">
        <main className="w-full max-w-md bg-surface border border-border rounded-lg p-lg sm:p-xl shadow-sm flex flex-col gap-lg">
          {/* Minimal Top Brand Header */}
          <div className="flex items-center justify-between gap-sm">
            <div className="flex items-center gap-sm min-w-0">
              <div
                aria-hidden="true"
                className="w-9 h-9 bg-primary rounded-md flex items-center justify-center text-on-primary shrink-0"
              >
                <BrandMark size={20} />
              </div>
              <span className="font-headline text-headline-md font-bold text-on-surface">
                QueueSmart
              </span>
            </div>

            {user?.email && (
              <button
                type="button"
                onClick={handleSwitchAccount}
                className="font-label text-xs text-primary hover:underline shrink-0"
              >
                Change email
              </button>
            )}
          </div>

          {/* Heading & Subtext */}
          <div className="flex flex-col gap-xs">
            <h1 className="font-headline text-headline-lg font-bold text-on-surface">
              Complete your profile
            </h1>
            <p className="font-body text-body-md text-muted">
              Just a couple of quick details so the counter knows who to call when it&apos;s your turn.
            </p>
          </div>

          <AlertBanner variant="error" title="Check your details" message={errorMessage} />

          {/* Profile Completion Form */}
          <form className="flex flex-col gap-md" onSubmit={handleSubmit} noValidate>
            <label className="flex flex-col gap-xs" htmlFor="full-name">
              <span className="font-label text-label-md text-on-surface">
                Full name <span aria-hidden="true" className="text-danger">*</span>
              </span>
              <input
                id="full-name"
                name="fullName"
                type="text"
                autoComplete="name"
                placeholder="e.g. Varun Gupta"
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                disabled={saving}
                required
                className="h-[46px] w-full bg-surface border border-border rounded-md px-md font-body text-body-md text-on-surface placeholder:text-muted focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors disabled:opacity-60"
              />
            </label>

            <label className="flex flex-col gap-xs" htmlFor="phone-number">
              <span className="font-label text-label-md text-on-surface">
                Phone number <span aria-hidden="true" className="text-danger">*</span>
              </span>
              <input
                id="phone-number"
                name="phoneNumber"
                type="tel"
                autoComplete="tel"
                placeholder="e.g. +91 98765 43210"
                value={phoneNumber}
                onChange={(e) => {
                  setPhoneNumber(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                disabled={saving}
                required
                className="h-[46px] w-full bg-surface border border-border rounded-md px-md font-body text-body-md text-on-surface placeholder:text-muted focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors disabled:opacity-60"
              />
            </label>

            <label className="flex flex-col gap-xs" htmlFor="age">
              <span className="font-label text-label-md text-on-surface">
                Age <span aria-hidden="true" className="text-danger">*</span>
              </span>
              <input
                id="age"
                name="age"
                type="number"
                inputMode="numeric"
                min={1}
                max={120}
                placeholder="e.g. 21"
                value={age}
                onChange={(e) => {
                  setAge(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                disabled={saving}
                required
                className="h-[46px] w-full bg-surface border border-border rounded-md px-md font-body text-body-md text-on-surface placeholder:text-muted focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors disabled:opacity-60"
              />
            </label>

            <div className="pt-xs">
              <button
                type="submit"
                disabled={saving}
                className="w-full h-[48px] bg-primary hover:opacity-95 text-on-primary font-label text-label-lg font-semibold rounded-md px-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {saving ? 'Saving...' : 'Save & Continue'}
              </button>
            </div>

            {saving && <AuthCardSkeleton label="Saving profile…" />}

            <p className="font-body text-xs text-muted text-center pt-xs">
              Saved securely to your account. You won&apos;t have to enter this again.
            </p>
          </form>
        </main>
      </div>
      <Footer compact />
    </div>
  );
}
