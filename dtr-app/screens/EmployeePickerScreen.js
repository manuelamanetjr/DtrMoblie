import React, { useEffect, useState, useCallback, useRef } from 'react';
import { View, FlatList, StyleSheet, RefreshControl } from 'react-native';
import {
  Searchbar, List, ActivityIndicator, Text, Avatar, Button, Chip,
  IconButton,
} from 'react-native-paper';
import { useNetInfo } from '@react-native-community/netinfo';
import dayjs from 'dayjs';
import { getEmployees } from '../api';
import { getCachedWithMeta } from '../cache';

// ── Relative time formatter (Messenger-style) ───────────────
function formatRelativeTime(ts) {
  if (!ts) return '';
  const now = dayjs();
  const then = dayjs(ts);

  if (now.isSame(then, 'day')) {
    const diffMin = now.diff(then, 'minute');
    if (diffMin < 1) return 'Just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = now.diff(then, 'hour');
    return `${diffHr}h ago`;
  }

  if (now.subtract(1, 'day').isSame(then, 'day')) {
    return 'Yesterday';
  }

  return then.format('MMM D, YYYY');
}

export default function EmployeePickerScreen({ navigation }) {
  const netInfo = useNetInfo();
  const isOffline = netInfo.isConnected === false;

  const [employees, setEmployees]   = useState([]);
  const [filtered, setFiltered]     = useState([]);
  const [query, setQuery]           = useState('');
  const [loading, setLoading]       = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError]           = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);

  const connectingRef = useRef(true);

  const load = useCallback(async (force = false) => {
    if (!force) setLoading(true);
    setError(null);

    if (!force) {
      try {
        const cached = await getCachedWithMeta('employees', Infinity);
        if (cached) {
          setEmployees(cached.data);
          setFiltered(cached.data);
          setLastUpdated(cached.savedAt);
          setError(null);
          connectingRef.current = false;
          setLoading(false);
          setRefreshing(false);
          return;
        }
      } catch (e) {
        console.warn('Cache read error', e);
      }
    }

    try {
      const data = await getEmployees({ force });
      setEmployees(data);
      setFiltered(data);
      setLastUpdated(Date.now());
      setError(null);
      connectingRef.current = false;
      setLoading(false);
    } catch (err) {
      console.error('[EmployeePicker]', err);

      try {
        const cached = await getCachedWithMeta('employees', Infinity);
        if (cached) {
          setEmployees(cached.data);
          setFiltered(cached.data);
          setLastUpdated(cached.savedAt);
          setError(null);
          connectingRef.current = false;
          setLoading(false);
          return;
        }
      } catch (e) {
        console.warn('Cache fallback error', e);
      }

      if (connectingRef.current) {
        setLoading(true);
        return;
      }
      setError(
        err?.response?.data?.error ||
        err?.message ||
        'Could not load employees'
      );
      setLoading(false);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(false); }, [load]);

  useEffect(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      setFiltered(employees);
      return;
    }
    setFiltered(
      employees.filter((e) => {
        const full = `${e.last ?? ''} ${e.first ?? ''}`.toLowerCase();
        return full.includes(q) || String(e.employee_number).includes(q);
      })
    );
  }, [query, employees]);

  const onRefresh = () => {
    setRefreshing(true);
    load(true);
  };

  const onForceRefreshPress = () => {
    if (refreshing) return;
    setRefreshing(true);
    load(true);
  };

  const renderOfflineBanner = () => {
    if (!isOffline) return null;
    return (
      <View style={styles.offlineBanner}>
        <IconButton icon="wifi-off" iconColor="#fff" size={16} style={{ margin: 0, marginRight: 8 }} />
        <Text style={{ color: '#fff', fontSize: 12, fontWeight: 'bold' }}>
          Offline Mode
        </Text>
      </View>
    );
  };

  const renderSkeleton = () => (
    <View style={{ flex: 1 }}>
      {renderOfflineBanner()}
      <View style={styles.searchRow}>
        <View style={styles.skeletonSearchbar} />
        <View style={styles.skeletonIcon} />
      </View>
      <View style={styles.countRow}>
        <View style={styles.skeletonChip} />
      </View>
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <View key={i} style={styles.skeletonRow}>
          <View style={styles.skeletonAvatar} />
          <View style={{ flex: 1, marginLeft: 16 }}>
            <View style={styles.skeletonLineWide} />
            <View style={styles.skeletonLineNarrow} />
          </View>
        </View>
      ))}
      <View style={styles.skeletonLoadingIndicator}>
        <ActivityIndicator size="small" />
        <Text style={{ marginLeft: 8, color: '#999' }}>
          Connecting…
        </Text>
      </View>
    </View>
  );

  if (connectingRef.current || loading) {
    return renderSkeleton();
  }

  if (error) {
    return (
      <View style={styles.center}>
        {renderOfflineBanner()}
        <Text style={{ marginBottom: 8, textAlign: 'center' }}>
          Failed to load employees.
        </Text>
        <Text style={{ marginBottom: 16, color: '#666', textAlign: 'center' }}>
          {error}
        </Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      {renderOfflineBanner()}
      <View style={styles.searchRow}>
        <Searchbar
          placeholder="Search name or employee #"
          value={query}
          onChangeText={setQuery}
          style={styles.searchbar}
        />
        <IconButton
          icon="refresh"
          size={24}
          onPress={onForceRefreshPress}
          disabled={refreshing}
          accessibilityLabel="Force refresh employees"
        />
      </View>

      <View style={styles.countRow}>
        <Chip compact icon="account-multiple">
          {filtered.length} employee{filtered.length === 1 ? '' : 's'}
        </Chip>
        {lastUpdated && (
          <Text style={styles.updatedText}>
            Updated {formatRelativeTime(lastUpdated)}
          </Text>
        )}
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => String(item.employee_number)}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        ListEmptyComponent={
          <Text style={{ textAlign: 'center', marginTop: 24 }}>
            No matches
          </Text>
        }
        renderItem={({ item }) => {
          const last  = (item.last  ?? '').toString();
          const first = (item.first ?? '').toString();
          const mi    = (item.mi    ?? '').toString();
          const initials =
            (first[0] || '').toUpperCase() +
            (last[0]  || '').toUpperCase();

          return (
            <List.Item
              title={`${last.toUpperCase()}, ${first} ${mi ? mi.toUpperCase() : ''}`.trim()}
              description={`#${item.employee_number}`}
              left={(props) => (
                <Avatar.Text
                  {...props}
                  size={40}
                  label={initials || '?'}
                />
              )}
              onPress={() =>
                navigation.navigate('DTR', { employee: item })
              }
            />
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 12,
    marginTop: 12,
  },
  searchbar: {
    flex: 1,
  },
  countRow: {
    paddingHorizontal: 12,
    paddingBottom: 4,
    flexDirection: 'row',
    alignItems: 'center',
  },
  updatedText: {
    marginLeft: 8,
    color: '#999',
    fontSize: 11,
  },
  offlineBanner: {
    backgroundColor: '#ef6c00',
    paddingVertical: 6,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  skeletonSearchbar: {
    flex: 1,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#e0e0e0',
  },
  skeletonIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#e0e0e0',
    marginLeft: 8,
  },
  skeletonChip: {
    width: 120,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#e0e0e0',
    marginVertical: 6,
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  skeletonAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#e0e0e0',
  },
  skeletonLineWide: {
    height: 14,
    borderRadius: 4,
    backgroundColor: '#e0e0e0',
    width: '70%',
    marginBottom: 8,
  },
  skeletonLineNarrow: {
    height: 12,
    borderRadius: 4,
    backgroundColor: '#e0e0e0',
    width: '35%',
  },
  skeletonLoadingIndicator: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 16,
  },
});