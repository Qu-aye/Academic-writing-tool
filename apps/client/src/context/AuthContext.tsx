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
  getIdToken: () => Promise<string | null>;
  refreshProfile: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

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

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      profile,
      loading,
      getIdToken,
      refreshProfile,
      signInWithGoogle: async () => {
        await signInWithPopup(firebaseAuth, googleAuthProvider);
      },
      signOutUser: () => signOut(firebaseAuth),
    }),
    [user, profile, loading, refreshProfile, getIdToken],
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
