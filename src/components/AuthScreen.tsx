import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { ApiError, controlPlaneApi } from '../api/client.ts';
import type { OwnerSessionInfo } from '../types/controlPlane.ts';

interface AuthScreenProps {
  initialized: boolean;
  transportError?: string;
  sessionNotice?: string | null;
  embeddedFrame?: boolean;
  onAuthenticated: (owner: OwnerSessionInfo) => void;
  onSetupCompleted: () => void;
}

type AuthMode = 'setup' | 'login' | 'recover';
type LoginStep = 'identifier' | 'password';
type SetupStep = 'identity' | 'password';

const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function countPasswordClasses(value: string): number {
  let classes = 0;
  if (/[a-z]/.test(value)) classes += 1;
  if (/[A-Z]/.test(value)) classes += 1;
  if (/[0-9]/.test(value)) classes += 1;
  if (/[^a-zA-Z0-9\s]/.test(value)) classes += 1;
  return classes;
}

export function AuthScreen({
  initialized,
  transportError,
  sessionNotice,
  embeddedFrame,
  onAuthenticated,
  onSetupCompleted,
}: AuthScreenProps) {
  const inIframe =
    embeddedFrame === true ||
    (typeof window !== 'undefined' &&
      (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })());

  const [mode, setMode] = useState<AuthMode>(initialized ? 'login' : 'setup');
  const [loginStep, setLoginStep] = useState<LoginStep>('identifier');
  const [setupStep, setSetupStep] = useState<SetupStep>('identity');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  // Setup fields (owner_id is managed automatically so the user only enters username, email, and password)
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);

  // Login fields
  const [identifier, setIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [showMfaInput, setShowMfaInput] = useState(false);

  // Recovery fields
  const [recoverIdentifier, setRecoverIdentifier] = useState('');
  const [recoverCode, setRecoverCode] = useState('');
  const [newPassword, setNewPassword] = useState('');

  useEffect(() => {
    setMode((current) => {
      if (!initialized && current === 'login') return 'setup';
      if (initialized && current === 'setup' && !recoveryCodes) return 'login';
      return current;
    });
  }, [initialized, recoveryCodes]);

  const effectiveMode: AuthMode = !initialized && mode === 'login' ? 'setup' : mode;
  const normalizedUsername = username.trim().toLowerCase();
  const normalizedEmail = email.trim().toLowerCase();
  const setupPasswordClasses = countPasswordClasses(setupPassword);
  const setupLengthOk = setupPassword.length >= 14;
  const setupClassesOk = setupPasswordClasses >= 3;
  const setupPasswordsMatch =
    confirmPassword.length === 0 || setupPassword === confirmPassword;

  function switchMode(nextMode: AuthMode) {
    setError(null);
    setInfoMessage(null);
    setShowPassword(false);
    setMode(nextMode);
    if (nextMode === 'login') setLoginStep('identifier');
    if (nextMode === 'setup') setSetupStep('identity');
  }

  function handleLoginNext(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    const trimmed = identifier.trim();
    if (!trimmed) {
      setError('Enter your username or email to continue.');
      return;
    }
    setIdentifier(trimmed);
    setShowPassword(false);
    setLoginStep('password');
  }

  function handleSetupNext(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    if (!USERNAME_RE.test(normalizedUsername)) {
      setError(
        'Username should be 3–32 characters using lowercase letters, numbers, dots, hyphens, or underscores.',
      );
      return;
    }
    if (!EMAIL_RE.test(normalizedEmail)) {
      setError('Enter a valid email address to continue.');
      return;
    }

    setUsername(normalizedUsername);
    setEmail(normalizedEmail);
    setShowPassword(false);
    setSetupStep('password');
  }

  async function handleSetupSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    if (setupPassword !== confirmPassword) {
      setError('Passwords do not match. Please check and try again.');
      return;
    }
    if (!setupLengthOk || !setupClassesOk) {
      setError(
        'Use at least 14 characters with at least 3 of: lowercase, uppercase, numbers, or symbols.',
      );
      return;
    }

    setBusy(true);
    try {
      const res = await controlPlaneApi.setupOwner({
        owner_id: 'owner_primary',
        username: normalizedUsername,
        email: normalizedEmail,
        password: setupPassword,
      });
      setSetupPassword('');
      setConfirmPassword('');
      setRecoveryCodes(res.recovery_codes);
      setIdentifier(res.username);
      setLoginStep('password');
      onSetupCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initialize owner account.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    if (!loginPassword) {
      setError('Enter your password to sign in.');
      return;
    }

    setBusy(true);
    try {
      const res = await controlPlaneApi.login({
        identifier: identifier.trim(),
        password: loginPassword,
        mfa_code: mfaCode.trim() || undefined,
      });

      const verifyStatus = await controlPlaneApi.getAuthStatus();
      if (!verifyStatus.authenticated || !verifyStatus.owner) {
        if (verifyStatus.transport_error) {
          setError(verifyStatus.transport_error);
        } else if (verifyStatus.embedded_frame || inIframe) {
          setError(
            'Your credentials worked, but this preview frame blocked the session cookie. Open TEJAURA in its own browser tab to sign in.',
          );
        } else {
          setError(
            'Your credentials worked, but the browser did not store the session cookie. Enable cookies on HTTPS or localhost.',
          );
        }
        return;
      }

      setLoginPassword('');
      setMfaCode('');
      onAuthenticated(verifyStatus.owner ?? res.owner);
    } catch (err) {
      if (err instanceof ApiError && err.mfaRequired) {
        setMfaRequired(true);
        setShowMfaInput(true);
      }
      setError(err instanceof Error ? err.message : 'Incorrect username, email, or password.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecoverSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setBusy(true);
    try {
      const res = await controlPlaneApi.recoverAccount({
        identifier: recoverIdentifier.trim(),
        recovery_code: recoverCode.trim(),
        new_password: newPassword,
      });
      setRecoverCode('');
      setNewPassword('');
      setMode('login');
      setIdentifier(recoverIdentifier.trim());
      setLoginStep('password');
      setInfoMessage(
        `Password updated. ${res.revoked_sessions} session(s) signed out, ${res.remaining_recovery_codes} recovery code(s) left.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Account recovery failed.');
    } finally {
      setBusy(false);
    }
  }

  async function copyRecoveryCodes() {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setCopiedCodes(true);
      setTimeout(() => setCopiedCodes(false), 2000);
    } catch {
      setError('Clipboard copy was blocked. Please copy these codes manually.');
    }
  }

  const currentStepNumber =
    effectiveMode === 'login'
      ? loginStep === 'identifier'
        ? 1
        : 2
      : effectiveMode === 'setup'
        ? setupStep === 'identity'
          ? 1
          : 2
        : 1;

  return (
    <div
      className="min-h-screen bg-ink text-ivory flex flex-col justify-center px-4 py-10 sm:px-6"
      style={{
        backgroundImage:
          'radial-gradient(640px circle at 50% 0%, rgba(143, 185, 174, 0.08), transparent 65%)',
      }}
    >
      <div className="w-full max-w-[440px] mx-auto">
        <div className="mb-7 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-surface border border-line-strong flex items-center justify-center text-jade shrink-0">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-ivory leading-tight">
                TEJAURA
              </h1>
              <p className="text-xs text-muted mt-0.5">
                Owner workspace · Secure access
              </p>
            </div>
          </div>

          {!recoveryCodes && effectiveMode !== 'recover' && (
            <span className="font-mono text-xs text-quiet tabular-nums whitespace-nowrap shrink-0">
              Step {currentStepNumber} of 2
            </span>
          )}
        </div>

        {transportError && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-rust/40 bg-surface px-4 py-3 text-sm text-rust flex items-start gap-2.5"
          >
            <ShieldAlert className="h-4 w-4 text-rust shrink-0 mt-0.5" aria-hidden="true" />
            <span>{transportError}</span>
          </div>
        )}

        {sessionNotice && (
          <div
            role="status"
            className="mb-4 rounded-lg border border-amber/35 bg-surface px-4 py-3 text-sm text-amber"
          >
            {sessionNotice}
          </div>
        )}

        {inIframe && !transportError && (
          <div className="mb-4 rounded-lg border border-line-strong bg-surface px-4 py-3 text-xs text-muted leading-relaxed">
            Preview frame detected. If your browser blocks cookies inside this frame, open this URL in a new tab.
          </div>
        )}

        {recoveryCodes ? (
          <section
            aria-label="Single-use recovery codes"
            className="rounded-xl border border-line-strong bg-graphite p-6 sm:p-7 space-y-5"
          >
            <div className="space-y-1.5">
              <h2 className="text-2xl font-semibold tracking-tight text-ivory">
                Save your recovery codes
              </h2>
              <p className="text-sm text-muted leading-relaxed">
                Keep these offline in a safe place. Each code works once and is only shown right now.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2 rounded-lg border border-line bg-ink p-4 font-mono text-xs text-jade tabular-nums">
              {recoveryCodes.map((code) => (
                <div key={code} className="select-all">
                  {code}
                </div>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={copyRecoveryCodes}
                className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-lg border border-line-strong bg-surface px-4 py-2.5 text-sm font-medium text-ivory hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jade transition-colors whitespace-nowrap"
              >
                {copiedCodes ? (
                  <>
                    <Check className="h-4 w-4 text-jade" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    <span>Copy codes</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecoveryCodes(null);
                  setMode('login');
                  setLoginStep('password');
                }}
                className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-jade px-4 py-2.5 text-sm font-semibold text-ink hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jade transition-opacity whitespace-nowrap"
              >
                <span>Next: Sign in</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </section>
        ) : (
          <section className="rounded-xl border border-line-strong bg-graphite overflow-hidden">
            {effectiveMode !== 'recover' && (
              <div className="h-0.5 w-full bg-surface-2" aria-hidden="true">
                <div
                  className="h-full bg-jade transition-all duration-200 ease-out"
                  style={{ width: currentStepNumber === 1 ? '50%' : '100%' }}
                />
              </div>
            )}

            <div className="p-6 sm:p-7">
              {initialized && (
                <div className="flex items-center gap-1 p-1 rounded-lg bg-ink border border-line mb-6">
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className={`flex-1 min-h-[38px] rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                      effectiveMode === 'login'
                        ? 'bg-surface-2 text-ivory'
                        : 'text-muted hover:text-ivory'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('recover')}
                    className={`flex-1 min-h-[38px] rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                      effectiveMode === 'recover'
                        ? 'bg-surface-2 text-ivory'
                        : 'text-muted hover:text-ivory'
                    }`}
                  >
                    Account Recovery
                  </button>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="mb-5 rounded-lg border border-rust/40 bg-surface px-3.5 py-2.5 text-sm text-rust"
                >
                  {error}
                </div>
              )}

              {infoMessage && (
                <div
                  role="status"
                  className="mb-5 rounded-lg border border-jade/35 bg-surface px-3.5 py-2.5 text-sm text-jade"
                >
                  {infoMessage}
                </div>
              )}

              {/* ── INITIAL SETUP (2 simple steps) ── */}
              {effectiveMode === 'setup' && setupStep === 'identity' && (
                <form onSubmit={handleSetupNext} className="space-y-5">
                  <div>
                    <h2 className="text-2xl font-semibold tracking-tight text-ivory">
                      Initial Owner Account Setup
                    </h2>
                    <p className="text-sm text-muted mt-1.5">
                      Start with your username and email. Secured with Argon2id.
                    </p>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <label
                        htmlFor="setup-username"
                        className="block text-xs font-medium text-muted mb-1.5"
                      >
                        Username
                      </label>
                      <input
                        id="setup-username"
                        type="text"
                        required
                        autoFocus
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="ritesh"
                        className="w-full min-h-[46px] rounded-lg border border-line-strong bg-ink px-4 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none transition-colors"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="setup-email"
                        className="block text-xs font-medium text-muted mb-1.5"
                      >
                        Email
                      </label>
                      <input
                        id="setup-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full min-h-[46px] rounded-lg border border-line-strong bg-ink px-4 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none transition-colors"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-lg bg-jade px-5 py-2.5 text-sm font-semibold text-ink hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jade transition-opacity whitespace-nowrap"
                  >
                    <span>Next</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </form>
              )}

              {effectiveMode === 'setup' && setupStep === 'password' && (
                <form onSubmit={handleSetupSubmit} className="space-y-5">
                  <div>
                    <h2 className="text-2xl font-semibold tracking-tight text-ivory">
                      Set your password
                    </h2>
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-line bg-ink px-3.5 py-2.5 text-xs">
                      <span className="text-ivory truncate">
                        {normalizedUsername} · {normalizedEmail}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setSetupStep('identity');
                        }}
                        className="text-jade hover:underline font-medium whitespace-nowrap shrink-0"
                      >
                        Edit
                      </button>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <label
                        htmlFor="setup-password"
                        className="block text-xs font-medium text-muted mb-1.5"
                      >
                        Password
                      </label>
                      <div className="relative">
                        <input
                          id="setup-password"
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoFocus
                          minLength={14}
                          autoComplete="new-password"
                          value={setupPassword}
                          onChange={(e) => setSetupPassword(e.target.value)}
                          placeholder="Choose a password"
                          className="w-full min-h-[46px] rounded-lg border border-line-strong bg-ink pl-4 pr-11 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 h-9 w-9 inline-flex items-center justify-center rounded-md text-muted hover:text-ivory transition-colors"
                        >
                          {showPassword ? (
                            <EyeOff className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Eye className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                      <p className="mt-2 text-xs text-muted">
                        <span className={setupLengthOk ? 'text-jade' : 'text-quiet'}>
                          {setupLengthOk ? '✓' : '·'} 14+ characters
                        </span>
                        <span aria-hidden="true" className="mx-2 text-quiet">
                          /
                        </span>
                        <span className={setupClassesOk ? 'text-jade' : 'text-quiet'}>
                          {setupClassesOk ? '✓' : '·'} 3 of a–z, A–Z, 0–9, symbol
                        </span>
                      </p>
                    </div>

                    <div>
                      <label
                        htmlFor="setup-confirm-password"
                        className="block text-xs font-medium text-muted mb-1.5"
                      >
                        Confirm password
                      </label>
                      <input
                        id="setup-confirm-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter password"
                        className={`w-full min-h-[46px] rounded-lg border bg-ink px-4 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none transition-colors ${
                          setupPasswordsMatch ? 'border-line-strong' : 'border-rust'
                        }`}
                      />
                      {!setupPasswordsMatch && (
                        <p className="mt-1.5 text-xs text-rust">Passwords do not match.</p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setSetupStep('identity');
                      }}
                      className="min-h-[46px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-4 py-2.5 text-sm font-medium text-ivory hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jade transition-colors whitespace-nowrap"
                    >
                      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                      <span>Back</span>
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-jade px-5 py-2.5 text-sm font-semibold text-ink hover:opacity-90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jade transition-opacity whitespace-nowrap"
                    >
                      <Lock className="h-4 w-4" aria-hidden="true" />
                      <span>{busy ? 'Creating…' : 'Create Account'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* ── SIGN IN (2 simple steps) ── */}
              {effectiveMode === 'login' && loginStep === 'identifier' && (
                <form onSubmit={handleLoginNext} className="space-y-5">
                  <div>
                    <h2 className="text-2xl font-semibold tracking-tight text-ivory">
                      Authenticate Owner Session
                    </h2>
                    <p className="text-sm text-muted mt-1.5">
                      Enter your username or email to continue.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="login-identifier"
                      className="block text-xs font-medium text-muted mb-1.5"
                    >
                      Username or Email
                    </label>
                    <input
                      id="login-identifier"
                      type="text"
                      required
                      autoFocus
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="username or you@example.com"
                      className="w-full min-h-[46px] rounded-lg border border-line-strong bg-ink px-4 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none transition-colors"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-lg bg-jade px-5 py-2.5 text-sm font-semibold text-ink hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jade transition-opacity whitespace-nowrap"
                  >
                    <span>Next</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <p className="text-center text-xs text-muted">
                    Forgot password?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('recover')}
                      className="text-jade hover:underline font-medium"
                    >
                      Recover access
                    </button>
                  </p>
                </form>
              )}

              {effectiveMode === 'login' && loginStep === 'password' && (
                <form onSubmit={handleLoginSubmit} className="space-y-5">
                  <div>
                    <h2 className="text-2xl font-semibold tracking-tight text-ivory">
                      Enter your password
                    </h2>
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-line bg-ink px-3.5 py-2.5 text-xs">
                      <span className="text-ivory truncate">{identifier}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setLoginPassword('');
                          setLoginStep('identifier');
                        }}
                        className="text-jade hover:underline font-medium whitespace-nowrap shrink-0"
                      >
                        Change
                      </button>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-medium text-muted mb-1.5"
                      >
                        Password
                      </label>
                      <div className="relative">
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoFocus
                          autoComplete="current-password"
                          value={loginPassword}
                          onChange={(e) => setLoginPassword(e.target.value)}
                          placeholder="Your password"
                          className="w-full min-h-[46px] rounded-lg border border-line-strong bg-ink pl-4 pr-11 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 h-9 w-9 inline-flex items-center justify-center rounded-md text-muted hover:text-ivory transition-colors"
                        >
                          {showPassword ? (
                            <EyeOff className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Eye className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>

                    {showMfaInput || mfaRequired ? (
                      <div>
                        <label
                          htmlFor="login-mfa"
                          className="block text-xs font-medium text-muted mb-1.5"
                        >
                          {mfaRequired
                            ? '6-digit Authenticator Code (Required)'
                            : '6-digit Authenticator Code'}
                        </label>
                        <input
                          id="login-mfa"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          required={mfaRequired}
                          value={mfaCode}
                          onChange={(e) => setMfaCode(e.target.value)}
                          placeholder="000000"
                          className="w-full min-h-[46px] rounded-lg border border-jade bg-ink px-4 font-mono text-sm tracking-widest text-ivory placeholder:text-quiet focus:border-jade focus:outline-none"
                        />
                      </div>
                    ) : (
                      <div className="flex items-center justify-between text-xs">
                        <button
                          type="button"
                          onClick={() => setShowMfaInput(true)}
                          className="text-muted hover:text-ivory transition-colors"
                        >
                          Use authenticator code
                        </button>
                        <button
                          type="button"
                          onClick={() => switchMode('recover')}
                          className="text-jade hover:underline font-medium"
                        >
                          Forgot password?
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setLoginPassword('');
                        setLoginStep('identifier');
                      }}
                      className="min-h-[46px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-4 py-2.5 text-sm font-medium text-ivory hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jade transition-colors whitespace-nowrap"
                    >
                      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                      <span>Back</span>
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-jade px-5 py-2.5 text-sm font-semibold text-ink hover:opacity-90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jade transition-opacity whitespace-nowrap"
                    >
                      <Lock className="h-4 w-4" aria-hidden="true" />
                      <span>{busy ? 'Signing in…' : 'Sign In'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* ── ACCOUNT RECOVERY ── */}
              {effectiveMode === 'recover' && (
                <form onSubmit={handleRecoverSubmit} className="space-y-4">
                  <div>
                    <h2 className="text-2xl font-semibold tracking-tight text-ivory">
                      Recover access
                    </h2>
                    <p className="text-sm text-muted mt-1.5">
                      Use one single-use recovery code to set a new password.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="recover-identifier"
                      className="block text-xs font-medium text-muted mb-1.5"
                    >
                      Username or Email
                    </label>
                    <input
                      id="recover-identifier"
                      type="text"
                      required
                      autoFocus
                      value={recoverIdentifier}
                      onChange={(e) => setRecoverIdentifier(e.target.value)}
                      placeholder="username or you@example.com"
                      className="w-full min-h-[46px] rounded-lg border border-line-strong bg-ink px-4 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="recover-code"
                      className="block text-xs font-medium text-muted mb-1.5"
                    >
                      Recovery Code
                    </label>
                    <input
                      id="recover-code"
                      type="text"
                      required
                      value={recoverCode}
                      onChange={(e) => setRecoverCode(e.target.value)}
                      placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
                      className="w-full min-h-[46px] rounded-lg border border-line-strong bg-ink px-4 font-mono text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="recover-new-password"
                      className="block text-xs font-medium text-muted mb-1.5"
                    >
                      New Password
                    </label>
                    <div className="relative">
                      <input
                        id="recover-new-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={14}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="14+ chars, 3+ character types"
                        className="w-full min-h-[46px] rounded-lg border border-line-strong bg-ink pl-4 pr-11 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 h-9 w-9 inline-flex items-center justify-center rounded-md text-muted hover:text-ivory transition-colors"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="min-h-[46px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-4 py-2.5 text-sm font-medium text-ivory hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jade transition-colors whitespace-nowrap"
                    >
                      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                      <span>Back</span>
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-jade px-5 py-2.5 text-sm font-semibold text-ink hover:opacity-90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jade transition-opacity whitespace-nowrap"
                    >
                      <KeyRound className="h-4 w-4" aria-hidden="true" />
                      <span>{busy ? 'Resetting…' : 'Reset Password'}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </section>
        )}

        <p className="mt-5 text-center text-xs text-quiet">
          Protected with HttpOnly cookies and Argon2id hashing
        </p>
      </div>
    </div>
  );
}
