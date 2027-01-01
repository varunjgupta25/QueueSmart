import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { saveUserProfile } from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { isProfileComplete, useAuth } from '../../auth/AuthContext';
import { getRoleHomePath, isStaffPortalRole } from '../../auth/ProtectedRoute';
import { AlertBanner } from '../../components/AlertBanner';
import { BrandMark } from '../../components/BrandMark';
import { Footer } from '../../components/Footer';
import { AuthCardSkeleton } from '../../components/Skeletons';

function cleanDisplayName(value) {
  return String(value || '')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function UserProfilePage() {
  const { user, updateProfile, logout } = useAuth();
  const navigate = useNavigate();

  const [displayName, setDisplayName] = useState(() => user?.display_name || '');
  const [consent, setConsent] = useState(() => Boolean(user?.consent_at));
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  if (isStaffPortalRole(user?.role)) {
    return <Navigate to={getRoleHomePath(user?.role, user)} replace />;
  }

  if (isProfileComplete(user)) {
    return <Navigate to="/user" replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;

    const cleaned = cleanDisplayName(displayName);
    if (cleaned.length < 2 || cleaned.length > 60) {
      setErrorMessage('Please enter a display name between 2 and 60 characters.');
      return;
    }
    if (!consent) {
      setErrorMessage('Please agree to the Privacy Policy before continuing.');
      return;
    }

    setSaving(true);
    setErrorMessage('');
    try {
      const saved = await saveUserProfile({
        display_name: cleaned,
        consent: true,
        consent_version: '2026-12-27',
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

          <div className="flex flex-col gap-xs">
            <h1 className="font-headline text-headline-lg font-bold text-on-surface">
              Choose your display name
            </h1>
            <p className="font-body text-body-md text-muted">
              Staff see only this name when your token is called — no phone number or age required.
            </p>
          </div>

          <AlertBanner variant="error" title="Check your details" message={errorMessage} />

          <form className="flex flex-col gap-md" onSubmit={handleSubmit} noValidate>
            <label className="flex flex-col gap-xs" htmlFor="display-name">
              <span className="font-label text-label-md text-on-surface">
                Display name <span aria-hidden="true" className="text-danger">*</span>
              </span>
              <input
                id="display-name"
                name="displayName"
                type="text"
                autoComplete="name"
                maxLength={60}
                placeholder="e.g. Varun G"
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                disabled={saving}
                required
                className="h-[46px] w-full bg-surface border border-border rounded-md px-md font-body text-body-md text-on-surface placeholder:text-muted focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors disabled:opacity-60"
              />
              <span className="font-body text-xs text-muted">2 to 60 characters</span>
            </label>

            <label className="flex items-start gap-sm rounded-md border border-border bg-background p-md cursor-pointer">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => {
                  setConsent(e.target.checked);
                  if (errorMessage) setErrorMessage('');
                }}
                disabled={saving}
                className="mt-1 h-4 w-4 rounded border-border text-primary focus:ring-primary"
              />
              <span className="font-body text-xs text-muted leading-relaxed">
                I agree to share my display name for queue calling as described in the{' '}
                <Link to="/privacy" className="text-primary font-label hover:underline">
                  Privacy Policy
                </Link>
                .
              </span>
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
          </form>
        </main>
      </div>
      <Footer compact />
    </div>
  );
}
