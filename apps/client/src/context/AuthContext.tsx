import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { User } from 'firebase/auth';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { firebaseAuth, googleAuthProvider } from '../lib/firebase';
import { getCurrentUser, type UserProfile } from '../api/users';

type AuthContextValue = {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  authError: string | null;
  dismissAuthError: () => void;
  getIdToken: () => Promise<string | null>;
  refreshProfile: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
};

/**
 * Firebase shows most sign-in failures only in the console, which reads as a
 * popup that opens and disappears. Turn the codes we expect into something the
 * banner can explain, including the domain to authorize.
 */
function describeSignInError(error: unknown) {
  const code = String((error as { code?: unknown } | null)?.code ?? '');

  switch (code) {
    case 'auth/unauthorized-domain':
      return `Sign-in is blocked because ${window.location.hostname} is not an authorized domain for the Firebase project. Add it under Authentication → Settings → Authorized domains, or open the app on localhost.`;
    case 'auth/popup-blocked':
      return 'The browser blocked the sign-in window. Allow pop-ups for this site and try again.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'The sign-in window closed before sign-in finished.';
    case 'auth/operation-not-allowed':
      return 'Google sign-in is not enabled for this Firebase project.';
    default:
      return error instanceof Error ? error.message : 'Sign-in failed.';
  }
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    return onAuthStateChanged(firebaseAuth, async (nextUser) => {
      setUser(nextUser);

      if (nextUser) {
        try {
          const userProfile = await getCurrentUser({
            getIdToken: () => nextUser.getIdToken(),
          });
          setProfile(userProfile);
        } catch {
          setProfile(null);
        }
      } else {
        setProfile(null);
      }

      setLoading(false);
    });
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!user) {
      setProfile(null);
      return;
    }

    try {
      const userProfile = await getCurrentUser({
        getIdToken: () => user.getIdToken(),
      });
      setProfile(userProfile);
    } catch {
      // Keep the last known profile rather than blanking the UI.
    }
  }, [user]);

  // Stable identity: consumers use this in effect dependencies, so a new
  // function on every render would re-trigger document loads and searches.
  const getIdToken = useCallback(
    () => user?.getIdToken() ?? Promise.resolve(null),
    [user],
  );

  const dismissAuthError = useCallback(() => setAuthError(null), []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);

    try {
      await signInWithPopup(firebaseAuth, googleAuthProvider);
    } catch (error) {
      console.error('Google sign-in failed:', error);
      setAuthError(describeSignInError(error));
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      profile,
      loading,
      authError,
      dismissAuthError,
      getIdToken,
      refreshProfile,
      signInWithGoogle,
      signOutUser: () => signOut(firebaseAuth),
    }),
    [user, profile, loading, authError, dismissAuthError, refreshProfile, getIdToken, signInWithGoogle],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);

  if (!value) {
    throw new Error('useAuth must be used inside AuthProvider');
  }

  return value;
}
