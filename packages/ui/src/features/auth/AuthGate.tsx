import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { errorMessage } from '../../lib/api';
import { isHostedMode } from '../../lib/apiToken';
import {
  fetchAuthSession,
  HostedAuthContext,
  setUnauthorizedListener,
  signOutSession,
  type SessionPrincipal,
} from '../../lib/auth';
import { useQueryClient } from '../../lib/query';
import { SignInScreen } from './SignInScreen';
import styles from './SignInScreen.module.css';

type AuthState = 'checking' | 'signed_out' | 'signed_in';

function HostedAuthGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>('checking');
  const [principal, setPrincipal] = useState<SessionPrincipal | undefined>();
  const [initialError, setInitialError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchAuthSession()
      .then((session) => {
        if (cancelled) return;
        setInitialError('');
        setPrincipal(session.signedIn ? session.principal : undefined);
        setState(session.signedIn ? 'signed_in' : 'signed_out');
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setPrincipal(undefined);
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
      setPrincipal(undefined);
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
    setPrincipal(undefined);
    setInitialError('');
    setState('signed_out');
  }, [queryClient]);

  const auth = useMemo(() => ({ signOut, principal }), [signOut, principal]);

  if (state === 'checking') {
    return <div className={styles.page} aria-busy="true" />;
  }

  if (state === 'signed_out') {
    return (
      <SignInScreen
        initialError={initialError}
        onSignedIn={(nextPrincipal) => {
          queryClient.clear();
          setInitialError('');
          setPrincipal(nextPrincipal);
          setState('signed_in');
        }}
      />
    );
  }

  return (
    <HostedAuthContext.Provider value={auth}>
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
