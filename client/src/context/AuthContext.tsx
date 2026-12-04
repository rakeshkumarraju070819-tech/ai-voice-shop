import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { api, loadStored, saveToken, setUnauthorizedHandler } from '../services/api';
import { User } from '../types';

interface AuthValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Call this after any profile/store/preferences update to keep cached user fresh. */
  updateUser: (updated: User) => Promise<void>;
}

const AuthContext = createContext<AuthValue>(null as unknown as AuthValue);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const logout = useCallback(async () => {
    await saveToken(null);
    await SecureStore.deleteItemAsync('user');
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => { logout(); });
    (async () => {
      try {
        const { token } = await loadStored();
        const raw = await SecureStore.getItemAsync('user');
        if (token && raw) setUser(JSON.parse(raw));
      } finally {
        setLoading(false);
      }
    })();
  }, [logout]);

  const finish = async (res: { token: string; user: User }) => {
    await saveToken(res.token);
    await SecureStore.setItemAsync('user', JSON.stringify(res.user));
    setUser(res.user);
  };

  const updateUser = useCallback(async (updated: User) => {
    await SecureStore.setItemAsync('user', JSON.stringify(updated));
    setUser(updated);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      loading,
      login: async (email, password) => finish(await api.post('/auth/login', { email: email.trim(), password })),
      register: async (name, email, password) => finish(await api.post('/auth/register', { name: name.trim(), email: email.trim(), password })),
      logout,
      updateUser,
    }),
    [user, loading, logout, updateUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
