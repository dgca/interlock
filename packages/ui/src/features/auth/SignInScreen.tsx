import { useState, type FormEvent } from 'react';
import { ActionError, Button, Text, TextInput } from '../../design-system';
import { errorMessage } from '../../lib/api';
import { signInWithToken, type SessionPrincipal } from '../../lib/auth';
import styles from './SignInScreen.module.css';

export function SignInScreen({
  onSignedIn,
  initialError = '',
}: {
  onSignedIn: (principal?: SessionPrincipal) => void;
  initialError?: string;
}) {
  const [token, setToken] = useState('');
  const [error, setError] = useState(initialError);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = token.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const result = await signInWithToken(trimmed);
      if (result.ok) {
        setToken('');
        onSignedIn(result.principal);
      } else {
        setError(result.message);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <form
          className={styles.form}
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <div className={styles.brand}>
            <img src="/interlock-logo.svg" width={28} height={28} alt="" />
            <h1 className={styles.title}>Interlock</h1>
          </div>
          <TextInput
            type="password"
            label="API token"
            autoComplete="current-password"
            autoFocus
            value={token}
            onChange={(event) => setToken(event.currentTarget.value)}
            disabled={submitting}
          />
          <Text size="xs" c="dimmed">
            Find the API token in the server&apos;s api-token file (under
            INTERLOCK_DATA_DIR/keys/api-token or the engine config directory).
          </Text>
          <ActionError message={error} />
          <Button
            type="submit"
            variant="primary"
            fullWidth
            loading={submitting}
            disabled={!token.trim() || submitting}
          >
            Sign in
          </Button>
        </form>
      </div>
    </div>
  );
}
