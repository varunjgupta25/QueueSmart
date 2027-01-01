import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  assignSuperAdminManager,
  createSuperAdminOrg,
  getSuperAdminManagers,
  getSuperAdminOrgs,
  patchSuperAdminOrg,
  removeSuperAdminManager,
} from '../../api';
import { getErrorMessage } from '../../api/errorMessages';
import { useAuth } from '../../auth/AuthContext';
import { AlertBanner } from '../../components/AlertBanner';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import { DashboardSkeleton } from '../../components/Skeletons';

export function SuperAdminPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [orgs, setOrgs] = useState([]);
  const [managers, setManagers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [noticeMessage, setNoticeMessage] = useState('');

  // Create Branch modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [orgSlug, setOrgSlug] = useState('');
  const [orgName, setOrgName] = useState('');
  const [orgCity, setOrgCity] = useState('');
  const [orgType, setOrgType] = useState('bank');
  const [orgLat, setOrgLat] = useState('19.0760');
  const [orgLng, setOrgLng] = useState('72.8777');
  const [creatingOrg, setCreatingOrg] = useState(false);

  // Assign Manager form
  const [managerEmail, setManagerEmail] = useState('');
  const [managerOrgId, setManagerOrgId] = useState('');
  const [assigningManager, setAssigningManager] = useState(false);
  const [togglingOrgId, setTogglingOrgId] = useState('');
  const [revokingEmail, setRevokingEmail] = useState('');

  const loadData = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setRefreshing(true);
    setErrorMessage('');
    try {
      const [orgList, mgrList] = await Promise.all([
        getSuperAdminOrgs(),
        getSuperAdminManagers(),
      ]);
      const safeOrgs = Array.isArray(orgList) ? orgList : [];
      setOrgs(safeOrgs);
      setManagers(Array.isArray(mgrList) ? mgrList : []);
      setManagerOrgId((prev) =>
        prev && safeOrgs.some((o) => o.id === prev) ? prev : safeOrgs[0]?.id || ''
      );
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Unable to load platform organizations.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreateBranch = async (e) => {
    e.preventDefault();
    if (creatingOrg) return;
    const slug = orgSlug.trim().toLowerCase();
    const name = orgName.trim();
    const city = orgCity.trim();
    const lat = Number(orgLat);
    const lng = Number(orgLng);

    if (!slug || !name || !city || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      setErrorMessage('Please enter branch slug, name, city, and valid latitude/longitude.');
      return;
    }

    setCreatingOrg(true);
    setErrorMessage('');
    setNoticeMessage('');
    try {
      const created = await createSuperAdminOrg({
        org_id: slug,
        name,
        city,
        type: orgType.trim() || 'bank',
        lat,
        lng,
      });
      setNoticeMessage(`Created branch "${created.name}" (${created.id}).`);
      setShowCreateModal(false);
      setOrgSlug('');
      setOrgName('');
      setOrgCity('');
      await loadData({ silent: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Could not create branch.'));
    } finally {
      setCreatingOrg(false);
    }
  };

  const handleToggleOrgStatus = async (org) => {
    if (togglingOrgId) return;
    const nextStatus = org.status === 'suspended' ? 'active' : 'suspended';
    setTogglingOrgId(org.id);
    setErrorMessage('');
    setNoticeMessage('');
    try {
      await patchSuperAdminOrg(org.id, { status: nextStatus });
      setNoticeMessage(
        `${org.name} is now ${nextStatus === 'suspended' ? 'suspended' : 'active'}.`
      );
      await loadData({ silent: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Could not update organization status.'));
    } finally {
      setTogglingOrgId('');
    }
  };

  const handleAssignManager = async (e) => {
    e.preventDefault();
    if (assigningManager) return;
    const email = managerEmail.trim().toLowerCase();
    if (!email || !managerOrgId) {
      setErrorMessage('Enter a manager email and choose a branch.');
      return;
    }

    setAssigningManager(true);
    setErrorMessage('');
    setNoticeMessage('');
    try {
      const assigned = await assignSuperAdminManager({ email, org_id: managerOrgId });
      setNoticeMessage(`Assigned ${assigned.email} as manager for ${assigned.org_id}.`);
      setManagerEmail('');
      await loadData({ silent: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Could not assign manager.'));
    } finally {
      setAssigningManager(false);
    }
  };

  const handleRevokeManager = async (email) => {
    if (revokingEmail) return;
    setRevokingEmail(email);
    setErrorMessage('');
    setNoticeMessage('');
    try {
      await removeSuperAdminManager(email);
      setNoticeMessage(`Revoked manager access for ${email}.`);
      await loadData({ silent: true });
    } catch (err) {
      setErrorMessage(getErrorMessage(err, 'Could not revoke manager.'));
    } finally {
      setRevokingEmail('');
    }
  };

  const handleLogout = () => {
    logout();
    navigate('/staff', { replace: true });
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col">
      <Navbar
        user={user}
        onLogout={handleLogout}
        subtitle="QueueSmart Platform Console"
        desktop
      />

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-xl py-xl flex flex-col gap-lg">
        <header className="flex flex-wrap items-center justify-between gap-md">
          <div>
            <h1 className="font-headline text-headline-lg text-on-surface">
              Organizations &amp; Managers
            </h1>
            <p className="font-body text-body-md text-muted">
              Create partner branches, manage org status, and assign branch manager emails.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-sm">
            <button
              type="button"
              onClick={() => loadData({ silent: true })}
              disabled={refreshing}
              className="inline-flex items-center gap-xs h-[42px] px-md rounded-md bg-surface border border-border font-label text-label-md hover:bg-background disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-xs h-[42px] px-md rounded-md bg-primary text-on-primary font-label text-label-md hover:opacity-95"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Create Branch</span>
            </button>
          </div>
        </header>

        <AlertBanner variant="error" title="Action failed" message={errorMessage} />
        <AlertBanner variant="success" title="Updated" message={noticeMessage} />

        {loading ? (
          <DashboardSkeleton />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-lg items-start">
            {/* Organizations List */}
            <section
              aria-label="Organizations"
              className="lg:col-span-7 bg-surface border border-border rounded-lg shadow-sm overflow-hidden"
            >
              <header className="px-lg py-md border-b border-border flex items-center justify-between">
                <div className="flex items-center gap-xs">
                  <Building2 className="w-5 h-5 text-primary" aria-hidden="true" />
                  <h2 className="font-title text-title-md text-on-surface">
                    Branches ({orgs.length})
                  </h2>
                </div>
              </header>

              {orgs.length === 0 ? (
                <div className="p-xl text-center text-muted font-body text-body-md">
                  No branches registered yet. Click &ldquo;Create Branch&rdquo; to add the first one.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-border bg-background font-label text-label-md text-muted">
                        <th className="py-sm px-lg">Branch</th>
                        <th className="py-sm px-md">City</th>
                        <th className="py-sm px-md">Status</th>
                        <th className="py-sm px-lg text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border font-body text-body-md">
                      {orgs.map((org) => {
                        const suspended = org.status === 'suspended';
                        return (
                          <tr key={org.id}>
                            <td className="py-md px-lg">
                              <p className="font-label text-label-md text-on-surface">{org.name}</p>
                              <p className="font-body text-xs text-muted">{org.id}</p>
                            </td>
                            <td className="py-md px-md text-on-surface">{org.city || '—'}</td>
                            <td className="py-md px-md">
                              <span
                                className={`inline-flex items-center px-sm py-0.5 rounded-full font-label text-xs ${
                                  suspended
                                    ? 'bg-danger/10 text-danger border border-danger/30'
                                    : 'bg-success-soft text-success border border-success/30'
                                }`}
                              >
                                {suspended ? 'Suspended' : 'Active'}
                              </span>
                            </td>
                            <td className="py-md px-lg text-right">
                              <button
                                type="button"
                                onClick={() => handleToggleOrgStatus(org)}
                                disabled={togglingOrgId === org.id}
                                className="inline-flex items-center gap-1 h-[34px] px-sm rounded-md border border-border bg-surface hover:bg-background font-label text-xs text-on-surface disabled:opacity-50"
                              >
                                {suspended ? (
                                  <>
                                    <PlayCircle className="w-3.5 h-3.5 text-success" aria-hidden="true" />
                                    <span>Activate</span>
                                  </>
                                ) : (
                                  <>
                                    <PauseCircle className="w-3.5 h-3.5 text-warning" aria-hidden="true" />
                                    <span>Suspend</span>
                                  </>
                                )}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Assign Manager */}
            <section
              aria-label="Branch managers"
              className="lg:col-span-5 bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-md"
            >
              <div>
                <h2 className="font-title text-title-md text-on-surface">Assign Manager</h2>
                <p className="font-body text-xs text-muted mt-0.5">
                  Each email can belong to one branch and one role.
                </p>
              </div>

              <form onSubmit={handleAssignManager} className="flex flex-col gap-sm">
                <label className="flex flex-col gap-xs">
                  <span className="font-label text-xs text-muted">Manager email</span>
                  <input
                    type="email"
                    placeholder="manager@bank.com"
                    value={managerEmail}
                    onChange={(e) => setManagerEmail(e.target.value)}
                    disabled={assigningManager || orgs.length === 0}
                    required
                    className="h-[42px] px-md rounded-md bg-surface border border-border text-body-md focus:border-primary focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-xs">
                  <span className="font-label text-xs text-muted">Branch</span>
                  <select
                    value={managerOrgId}
                    onChange={(e) => setManagerOrgId(e.target.value)}
                    disabled={assigningManager || orgs.length === 0}
                    className="h-[42px] px-md rounded-md bg-surface border border-border text-body-md focus:border-primary focus:outline-none"
                  >
                    {orgs.map((org) => (
                      <option key={org.id} value={org.id}>
                        {org.name} ({org.id})
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="submit"
                  disabled={assigningManager || orgs.length === 0}
                  className="inline-flex items-center justify-center gap-xs h-[42px] px-md rounded-md bg-primary text-on-primary font-label text-label-md hover:opacity-95 disabled:opacity-50"
                >
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                  <span>{assigningManager ? 'Assigning...' : 'Assign Manager'}</span>
                </button>
              </form>

              <div className="pt-sm border-t border-border flex flex-col gap-xs">
                <h3 className="font-label text-label-md text-on-surface">
                  Assigned Managers ({managers.length})
                </h3>
                {managers.length === 0 ? (
                  <p className="font-body text-xs text-muted">No managers assigned yet.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {managers.map((m) => (
                      <li
                        key={m.email}
                        className="py-sm flex items-center justify-between gap-sm"
                      >
                        <div className="min-w-0">
                          <p className="font-label text-body-md text-on-surface truncate">
                            {m.email}
                          </p>
                          <p className="font-body text-xs text-muted">
                            {m.org_id} · {m.status}
                          </p>
                        </div>
                        {m.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => handleRevokeManager(m.email)}
                            disabled={revokingEmail === m.email}
                            className="inline-flex items-center gap-1 h-[32px] px-sm rounded-md border border-danger/30 text-danger hover:bg-danger/10 font-label text-xs shrink-0 disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Revoke</span>
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Create Branch Modal */}
      {showCreateModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-branch-title"
          className="fixed inset-0 z-50 bg-on-surface/50 flex items-center justify-center p-md"
        >
          <div className="w-full max-w-md bg-surface border border-border rounded-lg p-lg shadow-xl flex flex-col gap-md">
            <div className="flex items-center justify-between">
              <h2 id="create-branch-title" className="font-title text-title-md text-on-surface">
                Create Branch
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setShowCreateModal(false)}
                className="p-1 rounded-md text-muted hover:text-on-surface"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateBranch} className="flex flex-col gap-sm">
              <label className="flex flex-col gap-xs">
                <span className="font-label text-xs text-muted">Branch slug ID</span>
                <input
                  type="text"
                  placeholder="e.g. hdfc-bandra-west"
                  value={orgSlug}
                  onChange={(e) => setOrgSlug(e.target.value)}
                  required
                  className="h-[42px] px-md rounded-md border border-border text-body-md"
                />
              </label>

              <label className="flex flex-col gap-xs">
                <span className="font-label text-xs text-muted">Branch name</span>
                <input
                  type="text"
                  placeholder="e.g. HDFC Bank — Bandra West"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  required
                  className="h-[42px] px-md rounded-md border border-border text-body-md"
                />
              </label>

              <div className="grid grid-cols-2 gap-sm">
                <label className="flex flex-col gap-xs">
                  <span className="font-label text-xs text-muted">City</span>
                  <input
                    type="text"
                    placeholder="Mumbai"
                    value={orgCity}
                    onChange={(e) => setOrgCity(e.target.value)}
                    required
                    className="h-[42px] px-md rounded-md border border-border text-body-md"
                  />
                </label>

                <label className="flex flex-col gap-xs">
                  <span className="font-label text-xs text-muted">Sector / Type</span>
                  <input
                    type="text"
                    placeholder="bank"
                    value={orgType}
                    onChange={(e) => setOrgType(e.target.value)}
                    className="h-[42px] px-md rounded-md border border-border text-body-md"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-sm">
                <label className="flex flex-col gap-xs">
                  <span className="font-label text-xs text-muted">Latitude</span>
                  <input
                    type="number"
                    step="any"
                    value={orgLat}
                    onChange={(e) => setOrgLat(e.target.value)}
                    required
                    className="h-[42px] px-md rounded-md border border-border text-body-md"
                  />
                </label>

                <label className="flex flex-col gap-xs">
                  <span className="font-label text-xs text-muted">Longitude</span>
                  <input
                    type="number"
                    step="any"
                    value={orgLng}
                    onChange={(e) => setOrgLng(e.target.value)}
                    required
                    className="h-[42px] px-md rounded-md border border-border text-body-md"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-sm pt-sm">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="h-[40px] px-md rounded-md border border-border font-label text-label-md text-on-surface"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingOrg}
                  className="h-[40px] px-lg rounded-md bg-primary text-on-primary font-label text-label-md hover:opacity-95 disabled:opacity-50"
                >
                  {creatingOrg ? 'Creating...' : 'Create Branch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <Footer />
    </div>
  );
}
