import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { errorMessage } from '../../lib/api';
import { isHostedMode } from '../../lib/apiToken';
import {
  fetchAuthSession,
  HostedAuthContext,
  setUnauthorizedListener,
  signOutSession,
} from '../../lib/auth';
import { useQueryClient } from '../../lib/query';
import { SignInScreen } from './SignInScreen';
import styles from './SignInScreen.module.css';

type AuthState = 'checking' | 'signed_out' | 'signed_in';

function HostedAuthGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>('checking');
  const [initialError, setInitialError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchAuthSession()
      .then((signedIn) => {
        if (cancelled) return;
        setInitialError('');
        setState(signedIn ? 'signed_in' : 'signed_out');
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setInitialError(errorMessage(error));
        setState('signed_out');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setUnauthorizedListener(() => {
      queryClient.clear();
      setInitialError('');
      setState('signed_out');
    });
    return () => {
      setUnauthorizedListener(undefined);
    };
  }, [queryClient]);

  const signOut = useCallback(async () => {
    await signOutSession().catch(() => {});
    queryClient.clear();
    setInitialError('');
    setState('signed_out');
  }, [queryClient]);

  if (state === 'checking') {
    return <div className={styles.page} aria-busy="true" />;
  }

  if (state === 'signed_out') {
    return (
      <SignInScreen
        initialError={initialError}
        onSignedIn={() => {
          queryClient.clear();
          setInitialError('');
          setState('signed_in');
        }}
      />
    );
  }

  return (
    <HostedAuthContext.Provider value={signOut}>
      {children}
    </HostedAuthContext.Provider>
  );
}

export function AuthGate({
  children,
  hosted = isHostedMode,
}: {
  children: ReactNode;
  hosted?: boolean;
}) {
  if (!hosted) return <>{children}</>;
  return <HostedAuthGate>{children}</HostedAuthGate>;
}
