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

  const fetchProfileForUser = useCallback(async (targetUser: User | null) => {
    if (!targetUser) {
      setProfile(null);
      return;
    }

    try {
      const userProfile = await getCurrentUser({
        getIdToken: () => targetUser.getIdToken(),
      });
      setProfile(userProfile);
    } catch {
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    return onAuthStateChanged(firebaseAuth, async (nextUser) => {
      setUser(nextUser);
      await fetchProfileForUser(nextUser);
      setLoading(false);
    });
  }, [fetchProfileForUser]);

  const refreshProfile = useCallback(async () => {
    await fetchProfileForUser(user);
  }, [fetchProfileForUser, user]);

  const getIdToken = useCallback(
    () => user?.getIdToken() ?? Promise.resolve(null),
    [user],
  );

  const signInWithGoogle = useCallback(async () => {
    await signInWithPopup(firebaseAuth, googleAuthProvider);
  }, []);

  const signOutUser = useCallback(() => signOut(firebaseAuth), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      profile,
      loading,
      getIdToken,
      refreshProfile,
      signInWithGoogle,
      signOutUser,
    }),
    [user, profile, loading, getIdToken, refreshProfile, signInWithGoogle, signOutUser],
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
