import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../api/client';
import { useSession } from '../../app/session';
import { passkeyErrorMessage, passkeysSupported, signWithPasskey } from '../../app/webauthn';
import { Notice } from '../../components/Notice';
import { useDocumentTitle } from '../../components/useDocumentTitle';
import { Button, Card, Input } from '../../ui';

interface Challenge { token: string; passkeyAvailable: boolean }

/**
 * Sign in with the password, then, for an account with two-factor sign-in, the second step:
 * a code from the authenticator app, one of the recovery codes, or a passkey.
 */
export function LoginPage() {
  useDocumentTitle('Sign in');
  const { setUser } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api.auth.login(email.trim(), password);
      if (result.requiresTwoFactor && result.twoFactorToken) {
        setChallenge({ token: result.twoFactorToken, passkeyAvailable: result.passkeyAvailable });
        setPassword('');
      } else {
        // The page's guard sends a signed-in user on: to account setup, or to returnUrl.
        setUser(result.user);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const secondStep = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      if (err instanceof ApiError && err.signInExpired) {
        setChallenge(null);
        setCode('');
        setUseRecovery(false);
      }
      setError(err instanceof ApiError ? err.message : passkeyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitCode = (e: FormEvent, token: string) => {
    e.preventDefault();
    void secondStep(async () => {
      const answer = useRecovery ? { recoveryCode: code.trim() } : { code: code.trim() };
      setUser(await api.auth.loginTwoFactor(token, answer));
    });
  };

  const submitPasskey = (token: string) => secondStep(async () => {
    const options = await api.auth.passkeyOptions(token);
    setUser(await api.auth.loginPasskey(token, await signWithPasskey(options)));
  });

  const switchFactor = () => { setUseRecovery((r) => !r); setCode(''); setError(null); };

  if (challenge) {
    return (
      <Card>
        <form className="sz-stack" onSubmit={(e) => submitCode(e, challenge.token)} noValidate aria-label="Two-factor sign-in">
          <h1>Two-factor sign-in</h1>
          <p className="sz-small sz-muted">
            {useRecovery
              ? 'Enter one of your recovery codes. Each one works once.'
              : 'Enter the six-digit code from your authenticator app.'}
          </p>
          <Input
            label={useRecovery ? 'Recovery code' : 'Authentication code'}
            autoComplete="one-time-code"
            inputMode={useRecovery ? 'text' : 'numeric'}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            disabled={busy}
            autoFocus
          />
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <Button type="submit" disabled={busy || !code.trim()}>{busy ? 'Checking…' : 'Verify'}</Button>
          {challenge.passkeyAvailable && passkeysSupported()
            ? <Button type="button" variant="outline" disabled={busy} onClick={() => void submitPasskey(challenge.token)}>Use a passkey</Button>
            : null}
          <div className="sz-row-between">
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={switchFactor}>
              {useRecovery ? 'Use an authenticator code' : 'Use a recovery code'}
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy}
              onClick={() => { setChallenge(null); setCode(''); setError(null); setUseRecovery(false); }}>
              Start over
            </Button>
          </div>
        </form>
      </Card>
    );
  }

  return (
    <Card>
      <form className="sz-stack" onSubmit={submit} noValidate>
        <h1>Sign in</h1>
        <Input label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={busy} />
        <Input label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required disabled={busy} />
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Button type="submit" disabled={busy || !email.trim() || !password}>{busy ? 'Signing in…' : 'Sign in'}</Button>
        <Link className="sz-small" to="/forgot-password">Forgot password?</Link>
      </form>
    </Card>
  );
}
