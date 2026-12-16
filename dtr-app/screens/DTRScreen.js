import React, { useState, useEffect, useCallback } from 'react';
import { View, ScrollView, StyleSheet, RefreshControl, Pressable, Alert, Platform } from 'react-native';
import {
  SegmentedButtons,
  Button,
  Card,
  Text,
  ActivityIndicator,
  DataTable,
  Divider,
  IconButton,
} from 'react-native-paper';
import { DatePickerModal } from 'react-native-paper-dates';
import { useNetInfo } from '@react-native-community/netinfo';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import { getDTRWeek, getDTRMonth, getDTRRange } from '../api';
import { getCachedWithMeta } from '../cache';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystemLegacy from 'expo-file-system/legacy';
import { Asset } from 'expo-asset';

dayjs.extend(customParseFormat);

const STANDARD_HOURS = 8;
const OVERTIME_HOURS = 9;

const STATUS_COLOR = {
  complete: '#2e7d32',
  overtime: '#1565c0',
  undertime: '#ef6c00',
  absent: '#d32f2f',
};
const STATUS_BG = {
  complete: '#e8f5e9',
  overtime: '#e3f2fd',
  undertime: '#fff3e0',
  absent: '#ffebee',
};

const startOfMondayWeek = (d) => d.subtract((d.day() + 6) % 7, 'day');
const endOfMondayWeek   = (d) => d.add(6 - ((d.day() + 6) % 7), 'day');

const fmtTime = (t) => {
  if (!t) return '—';
  const parsed = dayjs(t, ['HH:mm:ss', 'HH:mm', 'H:mm:ss', 'H:mm'], true);
  return parsed.isValid() ? parsed.format('h:mm A') : t;
};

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

const deriveStatus = (item) => {
  const itemDate = dayjs(item.date);
  const today = dayjs().startOf('day');

  if (itemDate.isAfter(today, 'day')) return null;

  const isSunday = itemDate.day() === 0;
  const hasIn = !!item.in;
  const hasOut = !!item.out;
  const hrs = Number(item.hours) || 0;

  if (!hasIn || !hasOut || hrs <= 0) {
    return isSunday ? null : 'absent';
  }

  if (isSunday) return 'overtime';
  if (hrs >= OVERTIME_HOURS) return 'overtime';
  if (hrs >= STANDARD_HOURS) return 'complete';
  return 'undertime';
};

const getHours = (item) => {
  const isSunday = dayjs(item.date).day() === 0;
  let reg = Number(item.hours) || 0;
  let ot = 0;

  if (isSunday) {
    ot = Math.floor(reg);
    reg = 0;
  } else if (item.out) {
    const inT = dayjs(`2000-01-01 ${item.in}`);
    const outT = dayjs(`2000-01-01 ${item.out}`);
    const shiftEnd = dayjs('2000-01-01 15:00:00');

    if (inT.isValid() && outT.isValid() && outT.isAfter(shiftEnd)) {
      const otStart = inT.isAfter(shiftEnd) ? inT : shiftEnd;
      const rawOt = outT.diff(otStart, 'hour', true);
      ot = Math.floor(rawOt);
      reg = reg - ot;
    }
  }

  if (reg >= 8) {
    reg = Math.floor(reg);
  } else {
    reg = Math.round(reg * 100) / 100;
  }

  return {
    reg: Math.max(0, reg),
    ot: ot,
  };
};

async function getLogoBase64() {
  try {
    const asset = Asset.fromModule(require('../assets/logo.png'));
    await asset.downloadAsync();
    if (asset.localUri) {
      const base64 = await FileSystemLegacy.readAsStringAsync(asset.localUri, {
        encoding: FileSystemLegacy.EncodingType.Base64,
      });
      return `data:image/png;base64,${base64}`;
    }
  } catch (error) {
    console.warn('Logo load failed:', error);
  }
  return null;
}

function generatePdfHtml(days, employee, logoBase64) {
  const validDays = days.filter(d => d.in || d.out);
  const sortedDays = [...validDays].sort((a, b) => a.date.localeCompare(b.date));

  const ROWS_PER_COL = 45;
  const MAX_COLS_PER_PAGE = 3;
  const ITEMS_PER_PAGE = ROWS_PER_COL * MAX_COLS_PER_PAGE;
  const totalPages = Math.ceil(sortedDays.length / ITEMS_PER_PAGE) || 1;

  let html = `
    <html>
      <head>
        <style>
          @page { margin: 15px; }
          body { font-family: Helvetica, Arial, sans-serif; font-size: 11px; margin: 0; padding: 0; }
          .page { display: flex; flex-direction: column; min-height: 97vh; page-break-after: always; box-sizing: border-box; }
          .page:last-child { page-break-after: auto; }
          .logo-container { text-align: center; margin-bottom: 10px; }
          .logo-container img { max-height: 75px; max-width: 200px; object-fit: contain; }
          .header-container { display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 15px; }
          h1 { font-size: 14px; margin: 0; text-transform: uppercase; }
          .date-generated { font-size: 11px; }
          .columns-wrapper { display: flex; flex-direction: row; justify-content: flex-start; gap: 15px; flex: 1; }
          .column { width: 32%; }
          table { border-collapse: collapse; width: 100%; }
          th, td { border: 1px solid #000; padding: 2px 4px; text-align: left; font-size: 11px; }
          th { font-weight: bold; text-transform: uppercase; }
          .signatures { margin-top: auto; padding-top: 20px; padding-bottom: 10px; page-break-inside: avoid; }
          .sig-line { margin-bottom: 20px; font-size: 12px; }
        </style>
      </head>
      <body>
  `;

  for (let p = 0; p < totalPages; p++) {
    const pageStart = p * ITEMS_PER_PAGE;
    const pageItems = sortedDays.slice(pageStart, pageStart + ITEMS_PER_PAGE);

    let colsNeeded = Math.ceil(pageItems.length / ROWS_PER_COL);
    if (colsNeeded === 0) colsNeeded = 1;

    html += `<div class="page">`;

    if (p === 0 && logoBase64) {
      html += `
        <div class="logo-container">
          <img src="${logoBase64}" alt="Company Logo" />
        </div>
      `;
    }

    html += `
      <div class="header-container">
        <h1>${employee.last.toUpperCase()}, ${employee.first}</h1>
        <div class="date-generated">Generated on: ${dayjs().format('MMM D, YYYY')}</div>
      </div>
      <div class="columns-wrapper">
    `;

    for (let c = 0; c < colsNeeded; c++) {
      const colStart = c * ROWS_PER_COL;
      const colItems = pageItems.slice(colStart, colStart + ROWS_PER_COL);

      html += `<div class="column"><table><tr><th>DATE</th><th>IN</th><th>OUT</th></tr>`;
      colItems.forEach(d => {
        html += `
          <tr>
            <td>${dayjs(d.date).format('DD-MMM-YY')}</td>
            <td>${d.in || ''}</td>
            <td>${d.out || ''}</td>
          </tr>
        `;
      });
      html += `</table></div>`;
    }

    html += `</div>`;

    if (p === totalPages - 1) {
      html += `
        <div class="signatures">
          <div class="sig-line">Prepared By: _________________</div>
          <div class="sig-line">Approved By: _________________</div>
        </div>
      `;
    }
    html += `</div>`;
  }

  html += `</body></html>`;
  return html;
}

export default function DTRScreen({ route }) {
  const { employee } = route.params;
  const netInfo = useNetInfo();
  const isOffline = netInfo.isConnected === false;

  const [mode, setMode] = useState('week');
  const [anchor, setAnchor] = useState(dayjs());
  const [range, setRange] = useState({
    start: dayjs().startOf('month'),
    end: dayjs(),
  });

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [rangePickerOpen, setRangePickerOpen] = useState(false);

  const load = useCallback(
    async (force = false) => {
      if (!force) setLoading(true);

      let cacheKey;
      let fetchFn;
      if (mode === 'week') {
        cacheKey = `dtr:week:${employee.employee_number}:${anchor.format('YYYY-MM-DD')}`;
        fetchFn = () => getDTRWeek(employee.employee_number, anchor.format('YYYY-MM-DD'), { force });
      } else if (mode === 'month') {
        cacheKey = `dtr:month:${employee.employee_number}:${anchor.year()}-${anchor.month() + 1}`;
        fetchFn = () => getDTRMonth(employee.employee_number, anchor.year(), anchor.month() + 1, { force });
      } else {
        cacheKey = `dtr:range:${employee.employee_number}:${range.start.format('YYYY-MM-DD')}:${range.end.format('YYYY-MM-DD')}`;
        fetchFn = () => getDTRRange(
          employee.employee_number,
          range.start.format('YYYY-MM-DD'),
          range.end.format('YYYY-MM-DD'),
          { force },
        );
      }

      if (!force) {
        try {
          const cached = await getCachedWithMeta(cacheKey, Infinity);
          if (cached) {
            setData(cached.data);
            setLastUpdated(cached.savedAt);
            setLoading(false);
            setRefreshing(false);
            return;
          }
        } catch (e) {
          console.warn('Cache error', e);
        }
      }

      try {
        const result = await fetchFn();
        setData(result);
        setLastUpdated(Date.now());
      } catch (err) {
        console.warn('[DTRScreen]', err?.message);
        try {
          const cached = await getCachedWithMeta(cacheKey, Infinity);
          if (cached) {
            setData(cached.data);
            setLastUpdated(cached.savedAt);
            return;
          }
        } catch (e) {
          console.warn('Cache fallback error', e);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [mode, anchor, range, employee.employee_number],
  );

  useEffect(() => {
    load(false);
  }, [load]);

  const onRefresh = () => {
    setRefreshing(true);
    load(true);
  };

  const shift = (delta) => {
    if (mode === 'range') {
      const days = range.end.diff(range.start, 'day') + 1;
      setRange({
        start: range.start.add(delta * days, 'day'),
        end: range.end.add(delta * days, 'day'),
      });
      return;
    }
    setAnchor((a) => (mode === 'week' ? a.add(delta, 'week') : a.add(delta, 'month')));
  };

  const onConfirmSingleDate = (params) => {
    setPickerOpen(false);
    if (!params?.date) return;
    const picked = dayjs(params.date);
    setAnchor(
      mode === 'week'
        ? picked.subtract((picked.day() + 6) % 7, 'day')
        : picked.startOf('month'),
    );
  };

  const onConfirmRange = ({ startDate, endDate }) => {
    setRangePickerOpen(false);
    if (!startDate || !endDate) return;
    setRange({
      start: dayjs(startDate),
      end: dayjs(endDate),
    });
  };

  const openPicker = () => {
    if (mode === 'range') setRangePickerOpen(true);
    else setPickerOpen(true);
  };

  const generatePdfBase64 = async () => {
    if (!data?.days?.length) {
      Alert.alert('Nothing to export', 'No DTR data for this range.');
      return null;
    }
    const logoBase64 = await getLogoBase64();
    const html = generatePdfHtml(data.days, employee, logoBase64);
    const { base64 } = await Print.printToFileAsync({ html, base64: true });
    const safeName = `${employee.last}_${employee.first}_${data.range.start}_to_${data.range.end}`
      .replace(/[^a-z0-9_\-]/gi, '_');
    return { base64, fileName: `${safeName}.pdf` };
  };

  const onShare = async () => {
    try {
      setExporting(true);
      const pdf = await generatePdfBase64();
      if (!pdf) return;

      const tempUri = `${FileSystemLegacy.cacheDirectory}${pdf.fileName}`;
      await FileSystemLegacy.writeAsStringAsync(tempUri, pdf.base64, {
        encoding: FileSystemLegacy.EncodingType.Base64,
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(tempUri, {
          mimeType: 'application/pdf',
          dialogTitle: 'Share DTR',
          UTI: 'com.adobe.pdf',
        });
      } else {
        Alert.alert('Error', 'Sharing is not available on this device.');
      }
    } catch (err) {
      console.warn('[Share]', err);
      Alert.alert('Share failed', err?.message ?? 'Unknown error');
    } finally {
      setExporting(false);
    }
  };

  const onDownload = async () => {
    if (Platform.OS !== 'android') {
      Alert.alert('Not Supported', 'Direct download is only available on Android. Use Share on iOS.');
      return;
    }

    try {
      setExporting(true);
      const pdf = await generatePdfBase64();
      if (!pdf) return;

      const SAF = FileSystemLegacy.StorageAccessFramework;
      const permissions = await SAF.requestDirectoryPermissionsAsync(
        SAF.getUriForDirectoryInRoot('Download')
      );

      if (!permissions.granted) return;

      const fileUri = await SAF.createFileAsync(
        permissions.directoryUri,
        pdf.fileName,
        'application/pdf'
      );

      await SAF.writeAsStringAsync(fileUri, pdf.base64, {
        encoding: FileSystemLegacy.EncodingType.Base64,
      });

      Alert.alert('Success', 'PDF saved successfully.');
    } catch (err) {
      if (err?.message?.includes('canceled')) return;
      console.warn('[Download]', err);
      Alert.alert('Download failed', err?.message ?? 'Unknown error');
    } finally {
      setExporting(false);
    }
  };

  const rangeLabel = (() => {
    if (mode === 'week') {
      return `${startOfMondayWeek(anchor).format('MMM D, YYYY')} – ${endOfMondayWeek(anchor).format('MMM D, YYYY')}`;
    }
    if (mode === 'month') {
      return `${anchor.startOf('month').format('MMM D, YYYY')} – ${anchor.endOf('month').format('MMM D, YYYY')}`;
    }
    return `${range.start.format('MMM D, YYYY')} – ${range.end.format('MMM D, YYYY')}`;
  })();

  let totalReg = 0;
  let totalOt = 0;
  if (data?.days) {
    data.days.forEach(day => {
      const { reg, ot } = getHours(day);
      totalReg += reg;
      totalOt += ot;
    });
  }

  return (
    <View style={{ flex: 1 }}>
      {isOffline && (
        <View style={styles.offlineBanner}>
          <IconButton icon="wifi-off" iconColor="#fff" size={16} style={{ margin: 0, marginRight: 8 }} />
          <Text style={{ color: '#fff', fontSize: 12, fontWeight: 'bold' }}>
            Offline Mode
          </Text>
        </View>
      )}

      <ScrollView
        style={{ flex: 1 }}
        stickyHeaderIndices={[1]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <View>
          <Card style={{ margin: 12 }}>
            <Card.Title
              title={`${employee.last.toUpperCase()}, ${employee.first}`}
              subtitle={`#${employee.employee_number}`}
            />
          </Card>

          <SegmentedButtons
            value={mode}
            onValueChange={setMode}
            buttons={[
              { value: 'week',  label: 'Weekly',  icon: 'calendar-week' },
              { value: 'month', label: 'Monthly', icon: 'calendar-month' },
              { value: 'range', label: 'Range',   icon: 'calendar-range' },
            ]}
            style={{ marginHorizontal: 12 }}
          />

          <View style={styles.navRow}>
            <Button icon="chevron-left" onPress={() => shift(-1)}>Prev</Button>

            <Pressable
              onPress={openPicker}
              style={styles.pickerButton}
              accessibilityRole="button"
              accessibilityLabel="Pick a date range"
            >
              <Text style={styles.rangeLabel}>{rangeLabel}</Text>
              <IconButton icon="calendar" size={18} style={{ margin: 0 }} />
            </Pressable>

            <Button icon="chevron-right" onPress={() => shift(1)}>Next</Button>
          </View>

          {mode === 'range' && (
            <View style={{ flexDirection: 'row', marginHorizontal: 12, marginTop: 4, marginBottom: 4, gap: 8 }}>
              <Button
                mode="outlined"
                icon="share-variant"
                onPress={onShare}
                loading={exporting}
                disabled={exporting || loading || !data}
                style={{ flex: 1 }}
              >
                Share PDF
              </Button>
              <Button
                mode="contained"
                icon="download"
                onPress={onDownload}
                loading={exporting}
                disabled={exporting || loading || !data}
                style={{ flex: 1 }}
              >
                Download PDF
              </Button>
            </View>
          )}

          <DatePickerModal
            locale="en"
            mode="single"
            visible={pickerOpen}
            onDismiss={() => setPickerOpen(false)}
            date={anchor.toDate()}
            onConfirm={onConfirmSingleDate}
            saveLabel="Go"
            label={mode === 'week' ? 'Pick any day in the week' : 'Pick any day in the month'}
          />

          <DatePickerModal
            locale="en"
            mode="range"
            visible={rangePickerOpen}
            onDismiss={() => setRangePickerOpen(false)}
            startDate={range.start.toDate()}
            endDate={range.end.toDate()}
            onConfirm={onConfirmRange}
            saveLabel="Go"
            label="Select start and end date"
            startLabel="From"
            endLabel="To"
          />

          {loading && <ActivityIndicator style={{ margin: 24 }} />}

          {!loading && data && (
            <Card style={{ margin: 12 }}>
              <Card.Content>
                <Text variant="labelMedium">TOTAL HOURS</Text>
                <Text variant="displaySmall" style={{ fontWeight: '700' }}>{Number((totalReg + totalOt).toFixed(2))}</Text>
                <View style={{ flexDirection: 'row', gap: 16, marginTop: 4 }}>
                  <Text variant="bodySmall" style={{ color: '#2e7d32' }}>Reg: {Number(totalReg.toFixed(2))}</Text>
                  <Text variant="bodySmall" style={{ color: '#1565c0' }}>OT: {Number(totalOt.toFixed(2))}</Text>
                </View>
                {lastUpdated && (
                  <Text variant="labelSmall" style={{ marginTop: 8, color: '#999' }}>
                    Last updated: {formatRelativeTime(lastUpdated)}
                  </Text>
                )}
              </Card.Content>
            </Card>
          )}
        </View>

        {data && !loading && (
          <View style={styles.stickyHeader}>
            <DataTable.Header>
              <DataTable.Title style={[styles.colDate, styles.centerTitle]}>Date</DataTable.Title>
              <DataTable.Title style={[styles.colIn, styles.centerTitle]}>In</DataTable.Title>
              <DataTable.Title style={[styles.colOut, styles.centerTitle]}>Out</DataTable.Title>
              <DataTable.Title style={[styles.colReg, styles.centerTitle]}>Reg</DataTable.Title>
              <DataTable.Title style={[styles.colOt, styles.centerTitle]}>OT</DataTable.Title>
            </DataTable.Header>
          </View>
        )}

        {data && !loading && (
          <View style={styles.tableWrap}>
            <DataTable>
              {data.days.map((item) => {
                const status = deriveStatus(item);
                const { reg, ot } = getHours(item);

                return (
                  <DataTable.Row
                    key={item.date}
                    style={[
                      styles.row,
                      {
                        backgroundColor: status ? STATUS_BG[status] : '#fff',
                        borderLeftColor: status ? STATUS_COLOR[status] : 'transparent',
                      },
                    ]}
                  >
                    <DataTable.Cell style={[styles.colDate, styles.centerCell]}>
                      <View style={{ alignItems: 'center' }}>
                        <Text>{dayjs(item.date).format('MMM D ddd')}</Text>
                        {status && (
                          <Text style={{ fontSize: 10, color: STATUS_COLOR[status], fontWeight: '600' }}>
                            {status.toUpperCase()}
                          </Text>
                        )}
                      </View>
                    </DataTable.Cell>
                    <DataTable.Cell style={[styles.colIn, styles.centerCell]}>{fmtTime(item.in)}</DataTable.Cell>
                    <DataTable.Cell style={[styles.colOut, styles.centerCell]}>{fmtTime(item.out)}</DataTable.Cell>
                    <DataTable.Cell style={[styles.colReg, styles.centerCell]}>
                      {reg >= 1 ? reg : '—'}
                    </DataTable.Cell>
                    <DataTable.Cell style={[styles.colOt, styles.centerCell]}>
                      {ot >= 1 ? ot : '—'}
                    </DataTable.Cell>
                  </DataTable.Row>
                );
              })}
            </DataTable>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 4,
    paddingVertical: 8,
  },
  pickerButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rangeLabel: { textAlign: 'center', fontSize: 13 },

  stickyHeader: {
    backgroundColor: '#fff',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    zIndex: 10,
  },

  tableWrap: { marginHorizontal: 12, marginBottom: 40 },
  row: { borderLeftWidth: 4 },

  colDate: { flex: 2 },
  colIn: { flex: 1.3 },
  colOut: { flex: 1.3 },
  colReg: { flex: 1 },
  colOt: { flex: 1 },

  centerTitle: { justifyContent: 'center', alignItems: 'center' },
  centerCell:  { justifyContent: 'center', alignItems: 'center' },

  offlineBanner: {
    backgroundColor: '#ef6c00',
    paddingVertical: 6,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
});