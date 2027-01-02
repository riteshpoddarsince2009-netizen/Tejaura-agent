import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { controlPlaneApi } from '../api/client.ts';
import type {
  ActiveSessionInfo,
  MfaFactorInfo,
  OwnerProfileInfo,
  SystemOverviewResponse,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

interface SecuritySettingsViewProps {
  overview: SystemOverviewResponse | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onSignedOut?: (notice?: string) => void;
}

export function SecuritySettingsView({
  overview,
  loading,
  onRefresh,
  onSignedOut,
}: SecuritySettingsViewProps) {
  const [profile, setProfile] = useState<OwnerProfileInfo | null>(null);
  const [sessions, setSessions] = useState<ActiveSessionInfo[]>([]);
  const [factors, setFactors] = useState<MfaFactorInfo[]>([]);
  const [recoveryRemaining, setRecoveryRemaining] = useState<number | null>(null);

  // Profile form
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [timezone, setTimezone] = useState('UTC');

  // Password change form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // MFA enrollment & verification password
  const [mfaLabel, setMfaLabel] = useState('Owner Authenticator');
  const [mfaVerifyPassword, setMfaVerifyPassword] = useState('');
  const [mfaProvisioning, setMfaProvisioning] = useState<{
    factor_id: string;
    otpauth_uri?: string;
    provisioning_secret?: string;
  } | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  // Recovery codes regeneration
  const [regenPassword, setRegenPassword] = useState('');
  const [newRecoveryCodes, setNewRecoveryCodes] = useState<string[] | null>(null);
  const [copiedRecovery, setCopiedRecovery] = useState(false);

  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadAccountDetails = useCallback(async () => {
    if (!overview?.owner) return;
    const [profileRes, sessionsRes, mfaRes] = await Promise.allSettled([
      controlPlaneApi.getProfile(),
      controlPlaneApi.listSessions(),
      controlPlaneApi.listMfaFactors(),
    ]);
    if (profileRes.status === 'fulfilled') {
      setProfile(profileRes.value.profile);
      setDisplayName(profileRes.value.profile.display_name ?? '');
      setEmail(profileRes.value.profile.email);
      setTimezone(profileRes.value.profile.timezone || 'UTC');
    }
    if (sessionsRes.status === 'fulfilled') {
      setSessions(sessionsRes.value.sessions);
    }
    if (mfaRes.status === 'fulfilled') {
      setFactors(mfaRes.value.factors);
      setRecoveryRemaining(mfaRes.value.recovery_codes_remaining);
    }
  }, [overview?.owner]);

  useEffect(() => {
    void loadAccountDetails();
  }, [loadAccountDetails]);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const res = await controlPlaneApi.updateProfile({
        display_name: displayName.trim(),
        email: email.trim(),
        timezone: timezone.trim() || 'UTC',
      });
      setProfile(res.profile);
      setStatusMessage('Owner profile updated.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update owner profile.');
    } finally {
      setBusy(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const res = await controlPlaneApi.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setStatusMessage(
        `Password updated. Revoked ${res.revoked_other_sessions} other active session(s).`,
      );
      await loadAccountDetails();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change password.');
    } finally {
      setBusy(false);
    }
  }

  async function handleEnrollMfa(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const res = await controlPlaneApi.enrollMfa(mfaLabel.trim() || 'Owner Authenticator');
      setMfaProvisioning({
        factor_id: res.factor_id,
        otpauth_uri: res.otpauth_uri,
        provisioning_secret: res.provisioning_secret,
      });
      await loadAccountDetails();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to enroll TOTP MFA factor.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleFactor(factor: MfaFactorInfo) {
    if (!mfaVerifyPassword) {
      setError('Enter your current password in the MFA confirmation field before toggling an MFA factor.');
      return;
    }
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      await controlPlaneApi.toggleMfaFactor(
        factor.factor_id,
        !factor.enabled,
        mfaVerifyPassword,
      );
      setMfaVerifyPassword('');
      setStatusMessage(
        `MFA factor "${factor.label}" ${!factor.enabled ? 'enabled' : 'disabled'}.`,
      );
      await loadAccountDetails();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update MFA factor.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveFactor(factor: MfaFactorInfo) {
    if (!mfaVerifyPassword) {
      setError('Enter your current password in the MFA confirmation field before removing an MFA factor.');
      return;
    }
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      await controlPlaneApi.removeMfaFactor(factor.factor_id, mfaVerifyPassword);
      setMfaVerifyPassword('');
      setStatusMessage(`MFA factor "${factor.label}" removed.`);
      await loadAccountDetails();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove MFA factor.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegenerateRecoveryCodes(e: FormEvent) {
    e.preventDefault();
    if (!regenPassword) {
      setError('Enter your current password to regenerate single-use recovery codes.');
      return;
    }
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const res = await controlPlaneApi.regenerateRecoveryCodes(regenPassword);
      setRegenPassword('');
      setNewRecoveryCodes(res.recovery_codes);
      setStatusMessage('Generated new single-use recovery codes. Previous unused codes are now invalid.');
      await loadAccountDetails();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to regenerate recovery codes.');
    } finally {
      setBusy(false);
    }
  }

  async function copyProvisioningUri() {
    if (!mfaProvisioning?.otpauth_uri) return;
    try {
      await navigator.clipboard.writeText(mfaProvisioning.otpauth_uri);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 2000);
    } catch {
      setError('Clipboard copy blocked. Copy the provisioning details manually.');
    }
  }

  async function copyGeneratedRecoveryCodes() {
    if (!newRecoveryCodes) return;
    try {
      await navigator.clipboard.writeText(newRecoveryCodes.join('\n'));
      setCopiedRecovery(true);
      setTimeout(() => setCopiedRecovery(false), 2000);
    } catch {
      setError('Clipboard copy blocked. Copy the recovery codes manually.');
    }
  }

  async function handleLogout() {
    if (!onSignedOut) return;
    setBusy(true);
    setError(null);
    try {
      await controlPlaneApi.logout();
      onSignedOut('You have signed out cleanly.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Logout failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeSingleSession(sessionId: string) {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await controlPlaneApi.revokeSession(sessionId);
      if (res.revoked_current && onSignedOut) {
        onSignedOut('Current session revoked. Please sign in again.');
        return;
      }
      setStatusMessage(`Session ${sessionId} revoked.`);
      await loadAccountDetails();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke session.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeOthers() {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await controlPlaneApi.revokeOtherSessions();
      setStatusMessage(`Revoked ${res.revoked_count} other active session(s).`);
      await loadAccountDetails();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke other sessions.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeAll() {
    setBusy(true);
    setError(null);
    try {
      const res = await controlPlaneApi.revokeAllSessions();
      setConfirmRevokeAll(false);
      onSignedOut?.(`Revoked ${res.revoked_count} active session(s). Please sign in again.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke active sessions.');
    } finally {
      setBusy(false);
    }
  }

  if (loading && !overview) {
    return <div className="h-44 rounded-sm border border-line bg-surface animate-pulse" />;
  }

  if (!overview) {
    return (
      <div className="rounded-sm border border-line bg-surface p-5 text-sm text-muted">
        Security and session metadata is unavailable.
      </div>
    );
  }

  const posture = overview.auth_posture;
  const effectiveRecoveryRemaining =
    recoveryRemaining ?? posture?.recovery_codes_remaining ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-ivory">
            Owner Profile & Security Center
          </h2>
          <p className="text-xs text-muted mt-0.5">
            Profile identity, Argon2id password rotation, active sessions, TOTP MFA, recovery codes, and secret presence inventory.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAccountDetails()}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-sm border border-line-strong bg-surface px-4 text-xs font-medium text-ivory hover:bg-surface-2 self-start"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh Security State</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-sm border border-rust/40 bg-[#1d1110] p-3 text-sm text-rust"
        >
          {error}
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="rounded-sm border border-jade/35 bg-[#0f1816] p-3 text-sm text-jade"
        >
          {statusMessage}
        </div>
      )}

      {/* 1. Owner Profile */}
      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-jade" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-ivory">Owner Profile</h3>
          </div>
          <span className="text-xs font-mono text-muted">
            {overview.owner.username} · {overview.owner.role}
          </span>
        </div>

        <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="owner-display-name" className="block text-xs text-muted mb-1">
              Display Name
            </label>
            <input
              id="owner-display-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Ritesh (Owner)"
              maxLength={80}
              className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-sm text-ivory focus:border-jade focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="owner-email" className="block text-xs text-muted mb-1">
              Owner Email
            </label>
            <input
              id="owner-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="owner@example.com"
              className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-sm text-ivory focus:border-jade focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="owner-timezone" className="block text-xs text-muted mb-1">
              Timezone (IANA)
            </label>
            <input
              id="owner-timezone"
              type="text"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="UTC"
              maxLength={64}
              className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 font-mono text-sm text-ivory focus:border-jade focus:outline-none"
            />
          </div>
          <div className="sm:col-span-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-1">
            <span className="text-xs text-muted font-mono tabular-nums">
              {profile
                ? `Password rotated: ${formatTimestamp(profile.password_changed_at)} · Updated: ${formatTimestamp(profile.updated_at)}`
                : `Owner ID: ${overview.owner.owner_id}`}
            </span>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-4 rounded-sm bg-ivory text-xs font-medium text-ink hover:bg-white disabled:opacity-50"
            >
              Save Profile
            </button>
          </div>
        </form>
      </section>

      {/* 2. Password Rotation */}
      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-jade" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-ivory">Change Owner Password</h3>
        </div>
        <p className="text-xs text-muted">
          Verified against Argon2id hash. Rotating your password immediately revokes all other active sessions.
        </p>
        <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label htmlFor="pw-current" className="block text-xs text-muted mb-1">
              Current Password
            </label>
            <input
              id="pw-current"
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-sm text-ivory focus:border-jade focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="pw-new" className="block text-xs text-muted mb-1">
              New Passphrase (min 14 chars, 3+ classes)
            </label>
            <input
              id="pw-new"
              type="password"
              required
              minLength={14}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-sm text-ivory focus:border-jade focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-4 rounded-sm bg-ivory text-xs font-medium text-ink hover:bg-white disabled:opacity-50"
          >
            Update Password
          </button>
        </form>
      </section>

      {/* 3. Active Owner Sessions */}
      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-jade" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-ivory">Active Owner Sessions</h3>
          </div>
          <span className="text-xs font-mono tabular-nums text-muted">
            {sessions.length || posture?.active_sessions_count || 1} active
          </span>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs border-b border-line pb-3">
          <div>
            <dt className="text-muted">Current Session ID</dt>
            <dd className="text-ivory font-mono mt-0.5 truncate">{overview.owner.session_id}</dd>
          </div>
          <div>
            <dt className="text-muted">RBAC Role</dt>
            <dd className="text-jade font-mono mt-0.5">{overview.owner.role}</dd>
          </div>
          <div>
            <dt className="text-muted">Absolute Expiration</dt>
            <dd className="text-ivory font-mono tabular-nums mt-0.5">
              {formatTimestamp(overview.owner.expires_at)}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Idle Timeout</dt>
            <dd className="text-ivory font-mono tabular-nums mt-0.5">
              {formatTimestamp(overview.owner.idle_expires_at)}
            </dd>
          </div>
        </dl>

        {sessions.length > 0 && (
          <div className="divide-y divide-line border border-line rounded-sm overflow-hidden">
            {sessions.map((sess) => (
              <div
                key={sess.session_id}
                className="p-3 bg-ink/60 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-mono text-ivory flex items-center gap-2">
                    <span className="truncate">{sess.session_id}</span>
                    {sess.is_current && (
                      <span className="text-jade font-semibold">Current</span>
                    )}
                  </div>
                  <div className="text-muted font-mono tabular-nums truncate">
                    IP: {sess.ip_address} · Last seen: {formatTimestamp(sess.last_seen_at)} ·{' '}
                    {sess.user_agent}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRevokeSingleSession(sess.session_id)}
                  className="min-h-[44px] px-3.5 rounded-sm border border-line-strong text-xs font-medium text-ivory hover:bg-surface-2 disabled:opacity-50 shrink-0"
                >
                  {sess.is_current ? 'Sign Out Here' : 'Revoke Session'}
                </button>
              </div>
            ))}
          </div>
        )}

        {confirmRevokeAll ? (
          <div className="rounded-sm border border-rust/40 bg-[#1d1110] p-3.5 space-y-2.5">
            <p className="text-xs text-rust">
              Revoke all active owner sessions across all phones and browsers? You will need to sign in again immediately.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRevokeAll()}
                className="min-h-[44px] px-4 rounded-sm bg-rust text-xs font-medium text-ink hover:bg-rust/85 disabled:opacity-50"
              >
                {busy ? 'Revoking…' : 'Confirm Revoke All Sessions'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmRevokeAll(false)}
                className="min-h-[44px] px-4 rounded-sm border border-line-strong text-xs font-medium text-muted hover:bg-surface-2"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row flex-wrap gap-2.5 pt-1">
            {onSignedOut && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLogout()}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-sm border border-line-strong bg-ink px-4 text-xs font-medium text-ivory hover:bg-surface-2 disabled:opacity-50"
              >
                <LogOut className="h-4 w-4 text-muted" aria-hidden="true" />
                <span>Sign Out Current Session</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRevokeOthers()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-sm border border-line-strong bg-ink px-4 text-xs font-medium text-ivory hover:bg-surface-2 disabled:opacity-50"
            >
              <span>Revoke Other Sessions</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmRevokeAll(true)}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-sm border border-rust/40 bg-[#1d1110] px-4 text-xs font-medium text-rust hover:bg-[#1d1110] disabled:opacity-50"
            >
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              <span>Revoke All Sessions</span>
            </button>
          </div>
        )}
      </section>

      {/* 4. MFA & Recovery Codes */}
      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-jade" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-ivory">
              Multi-Factor Authentication (TOTP) & Recovery Codes
            </h3>
          </div>
          <span className="text-xs font-mono tabular-nums text-muted">
            {factors.filter((f) => f.enabled).length || posture?.mfa_enrolled_count || 0} active factor(s) ·{' '}
            {effectiveRecoveryRemaining} recovery codes left
          </span>
        </div>

        <form onSubmit={handleEnrollMfa} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            aria-label="Authenticator device label"
            value={mfaLabel}
            onChange={(e) => setMfaLabel(e.target.value)}
            maxLength={64}
            placeholder="Owner Android Authenticator"
            className="flex-1 min-h-[44px] rounded-sm border border-line-strong bg-ink px-3.5 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-4 rounded-sm bg-ivory text-xs font-medium text-ink hover:bg-white disabled:opacity-50 whitespace-nowrap"
          >
            Enroll TOTP Factor
          </button>
        </form>

        {factors.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-line">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <label htmlFor="mfa-verify-pw" className="text-xs text-muted shrink-0">
                Confirm password to toggle or remove MFA factors:
              </label>
              <input
                id="mfa-verify-pw"
                type="password"
                value={mfaVerifyPassword}
                onChange={(e) => setMfaVerifyPassword(e.target.value)}
                placeholder="Current owner password"
                className="flex-1 min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>

            <div className="divide-y divide-line rounded-sm border border-line">
              {factors.map((factor) => (
                <div
                  key={factor.factor_id}
                  className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-medium text-ivory">
                      {factor.label}{' '}
                      <span className="font-mono text-muted">({factor.factor_id})</span>
                    </div>
                    <div className="font-mono text-muted mt-0.5 tabular-nums">
                      Type: {factor.type} · Status:{' '}
                      <span className={factor.enabled ? 'text-jade' : 'text-amber'}>
                        {factor.enabled ? 'Enabled' : 'Disabled'}
                      </span>{' '}
                      · Enrolled {formatTimestamp(factor.enrolled_at)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleFactor(factor)}
                      className="min-h-[44px] px-3.5 rounded-sm border border-line-strong text-xs font-medium text-ivory hover:bg-surface-2 disabled:opacity-50"
                    >
                      {factor.enabled ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRemoveFactor(factor)}
                      aria-label={`Remove MFA factor ${factor.label}`}
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-sm border border-rust/40 bg-[#1d1110] px-3 text-rust hover:bg-[#1d1110] disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {mfaProvisioning && (
          <div className="rounded-sm border border-amber/40 bg-[#1d1810] p-4 space-y-2.5 text-xs">
            <p className="font-medium text-amber">
              Add this TOTP secret to your authenticator app now. It is displayed only once during enrollment.
            </p>
            <div className="space-y-1 font-mono text-ivory break-all bg-ink border border-line rounded-sm p-3">
              <div>Factor ID: {mfaProvisioning.factor_id}</div>
              {mfaProvisioning.provisioning_secret && (
                <div className="text-jade select-all">
                  Secret: {mfaProvisioning.provisioning_secret}
                </div>
              )}
              {mfaProvisioning.otpauth_uri && (
                <div className="text-muted select-all">
                  URI: {mfaProvisioning.otpauth_uri}
                </div>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              {mfaProvisioning.otpauth_uri && (
                <button
                  type="button"
                  onClick={() => void copyProvisioningUri()}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 rounded-sm border border-line-strong bg-surface text-ivory hover:bg-surface-2"
                >
                  {copiedUri ? (
                    <>
                      <Check className="h-4 w-4 text-jade" aria-hidden="true" />
                      <span>Copied URI</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" aria-hidden="true" />
                      <span>Copy otpauth URI</span>
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMfaProvisioning(null);
                  setStatusMessage('TOTP factor registered. Require MFA code on future owner sign-ins.');
                }}
                className="min-h-[44px] px-4 rounded-sm bg-ivory font-medium text-ink hover:bg-white"
              >
                Dismiss Secret Display
              </button>
            </div>
          </div>
        )}

        {/* Regenerate Recovery Codes */}
        <div className="pt-3 border-t border-line space-y-3">
          <div className="text-xs font-semibold text-ivory">
            Single-Use Recovery Codes ({effectiveRecoveryRemaining} remaining)
          </div>
          <form onSubmit={handleRegenerateRecoveryCodes} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="password"
              aria-label="Current password to regenerate recovery codes"
              value={regenPassword}
              onChange={(e) => setRegenPassword(e.target.value)}
              placeholder="Current password to regenerate 8 new codes"
              className="flex-1 min-h-[44px] rounded-sm border border-line-strong bg-ink px-3.5 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-4 rounded-sm border border-line-strong bg-ink text-xs font-medium text-ivory hover:bg-surface-2 disabled:opacity-50 whitespace-nowrap"
            >
              Regenerate Recovery Codes
            </button>
          </form>

          {newRecoveryCodes && (
            <div className="rounded-sm border border-amber/40 bg-[#1d1810] p-4 space-y-2.5 text-xs">
              <p className="font-medium text-amber">
                Save these new recovery codes offline now. They will not be shown again.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-sm border border-line bg-ink p-3 font-mono text-jade tabular-nums">
                {newRecoveryCodes.map((code) => (
                  <div key={code} className="select-all">
                    {code}
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void copyGeneratedRecoveryCodes()}
                  className="min-h-[44px] px-4 rounded-sm border border-line-strong bg-surface text-ivory hover:bg-surface-2"
                >
                  {copiedRecovery ? 'Copied Codes' : 'Copy Recovery Codes'}
                </button>
                <button
                  type="button"
                  onClick={() => setNewRecoveryCodes(null)}
                  className="min-h-[44px] px-4 rounded-sm bg-ivory text-ink hover:bg-white"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {posture && (
        <section className="rounded-sm border border-line bg-surface p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-semibold text-ivory">
            Session Cookie & Transport Posture
          </h3>
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <dt className="text-muted">Cookie Name</dt>
              <dd className="text-ivory font-mono mt-0.5 break-all">{posture.cookie_name}</dd>
            </div>
            <div>
              <dt className="text-muted">HttpOnly Cookie</dt>
              <dd className="text-jade font-mono mt-0.5">{String(posture.http_only)}</dd>
            </div>
            <div>
              <dt className="text-muted">SameSite Policy</dt>
              <dd className="text-ivory font-mono mt-0.5">{posture.same_site}</dd>
            </div>
            <div>
              <dt className="text-muted">Secure Cookie Flag</dt>
              <dd className="text-jade font-mono mt-0.5">{String(posture.secure_cookie)}</dd>
            </div>
            <div>
              <dt className="text-muted">Production HTTPS Required</dt>
              <dd className="text-jade font-mono mt-0.5">
                {String(posture.enforce_https_in_deployment)}
              </dd>
            </div>
          </dl>
        </section>
      )}

      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-ivory">
            Secret Key Inventory (Presence Metadata Only)
          </h3>
          <p className="text-xs text-muted mt-0.5">
            Master encryption keys, AirLLM worker bearer tokens, and vault ciphertexts remain server-side only and are never readable by browser clients.
          </p>
        </div>

        {overview.secrets_inventory.length === 0 ? (
          <p className="text-xs text-quiet">No secret entries indexed.</p>
        ) : (
          <div className="divide-y divide-line border-t border-line">
            {overview.secrets_inventory.map((entry) => (
              <div
                key={`${entry.source}:${entry.key}`}
                className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-mono font-medium text-ivory break-all">
                    {entry.key}
                  </div>
                  <div className="font-mono text-muted mt-0.5">
                    Source: {entry.source} · Scope: {entry.scope}
                    {entry.updated_at ? ` · Updated ${formatTimestamp(entry.updated_at)}` : ''}
                  </div>
                </div>
                <span
                  className={`font-medium shrink-0 ${
                    entry.present ? 'text-jade' : 'text-muted'
                  }`}
                >
                  {entry.present ? 'Configured' : 'Not Set'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
