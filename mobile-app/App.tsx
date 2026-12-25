import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Updates from 'expo-updates';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { LoginScreen } from './src/screens/LoginScreen';
import { DashboardScreen } from './src/screens/DashboardScreen';
import {
  fetchMobileDashboard,
  getDefaultServerUrl,
  getStoredServerUrl,
  getStoredSessionToken,
  logoutMobileSession,
  saveSessionToken,
  type DashboardPayload,
  type MobileUser,
} from './src/services/apiClient';
import { ICE_THEME } from './src/theme/iceTheme';

function buildOptimisticDashboard(user?: MobileUser): DashboardPayload {
  return {
    ok: true,
    brandName: 'Easy Recharge Solution',
    ticker: null,
    user: user || {
      userId: '',
      name: 'Partner',
      tierLabel: 'Premium User',
      role: 'user',
    },
    wallet: {
      balanceFormatted: '0.00',
      balanceMinor: '0',
    },
    todayStats: {
      successCount: 0,
      successFormatted: '0.00',
      pendingCount: 0,
      marginFormatted: '0.00',
    },
    unreadNotifications: 0,
    recentActivity: [],
  };
}

export default function App() {
  const [isBooting, setIsBooting] = useState(true);
  const [serverUrl, setServerUrl] = useState(getDefaultServerUrl());
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadDashboard = useCallback(async (url: string, token: string) => {
    const data = await fetchMobileDashboard(url, token);
    setDashboard(data);
  }, []);

  useEffect(() => {
    let active = true;

    async function boot() {
      // Check Expo EAS OTA Updates safely when configured in production builds
      try {
        if (!__DEV__ && Updates.isEnabled) {
          const update = await Updates.checkForUpdateAsync();
          if (update.isAvailable) {
            await Updates.fetchUpdateAsync();
            await Updates.reloadAsync();
            return;
          }
        }
      } catch {
        // Offline or unconfigured EAS update ID - proceed cleanly
      }

      const [storedUrl, storedToken] = await Promise.all([
        getStoredServerUrl(),
        getStoredSessionToken(),
      ]);
      if (!active) return;
      setServerUrl(storedUrl);

      if (storedToken) {
        try {
          const data = await fetchMobileDashboard(storedUrl, storedToken);
          if (!active) return;
          setSessionToken(storedToken);
          setDashboard(data);
        } catch {
          await saveSessionToken(null);
        }
      }
      if (active) setIsBooting(false);
    }

    boot();
    return () => {
      active = false;
    };
  }, []);

  async function handleLoginSuccess(payload: { token: string; user?: MobileUser }) {
    setSessionToken(payload.token);
    setDashboard(buildOptimisticDashboard(payload.user));
    try {
      await loadDashboard(serverUrl, payload.token);
    } catch {
      // Keep optimistic dashboard state if instant fetch faces transient hiccup
    }
  }

  async function handleRefresh() {
    if (!sessionToken) return;
    setIsRefreshing(true);
    try {
      await loadDashboard(serverUrl, sessionToken);
    } catch (err) {
      if (err instanceof Error && err.message === 'SESSION_EXPIRED') {
        setSessionToken(null);
        setDashboard(null);
      }
    } finally {
      setIsRefreshing(false);
    }
  }

  async function handleLogout() {
    const token = sessionToken;
    setSessionToken(null);
    setDashboard(null);
    await logoutMobileSession(serverUrl, token);
  }

  if (isBooting) {
    return (
      <SafeAreaProvider>
        <LinearGradient colors={['#DFF0FF', '#EFF7FF']} style={styles.bootContainer}>
          <StatusBar style="dark" />
          <LinearGradient colors={['#38BDF8', '#2563EB']} style={styles.bootBadge}>
            <Text style={styles.bootBadgeText}>ERS</Text>
          </LinearGradient>
          <ActivityIndicator
            size="large"
            color={ICE_THEME.colors.primary}
            style={{ marginTop: 18 }}
          />
          <Text style={styles.bootText}>Loading Easy Recharge Solution...</Text>
        </LinearGradient>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {sessionToken && dashboard ? (
        <DashboardScreen
          dashboard={dashboard}
          isRefreshing={isRefreshing}
          onRefresh={handleRefresh}
          onLogout={handleLogout}
        />
      ) : (
        <LoginScreen
          serverUrl={serverUrl}
          onServerUrlChange={setServerUrl}
          onLoginSuccess={handleLoginSuccess}
        />
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  bootContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  bootBadge: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  bootBadgeText: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
    fontStyle: 'italic',
  },
  bootText: {
    marginTop: 12,
    fontSize: 13.5,
    fontWeight: '700',
    color: ICE_THEME.colors.navy,
  },
});
