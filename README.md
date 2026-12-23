# dtr-app

A React Native (Expo) mobile app for viewing **Daily Time Records (DTR)** per employee. Built as a companion to the [dtr-api](../dtr-api) PHP backend.

Employees are picked from a searchable list; each employee's DTR is displayed as a table with **Regular**, **Overtime**, **Absent**, and **Undertime** statuses. Data is cached offline and can be exported to a formatted PDF.

---

## Tech Stack

| Layer | Library | Version |
|---|---|---|
| Framework | **Expo** | `~58.1.4` |
| Runtime | **React** | `19.3.0` |
| Runtime | **React Native** | `0.88.2` |
| UI Kit | **React Native Paper** (MD3) | `^5.15.3` |
| Navigation | `@react-navigation/native` + `native-stack` | `^7.x` |
| Date picker | `react-native-paper-dates` | `^0.24.2` |
| Date math | `dayjs` | `^1.11.23` |
| HTTP client | `axios` | `^1.21.0` |
| Offline cache | `@react-native-async-storage/async-storage` | `2.2.0` |
| Network detection | `@react-native-community/netinfo` | `12.0.1` |
| PDF export | `expo-print` + `expo-sharing` | `~58.x` |
| File I/O | `expo-file-system` (legacy API) | `~58.0.18` |
| Icons | `@expo/vector-icons` | `^15.0.2` |

---

## Features

- 🔍 **Employee picker** with search by name or employee number
- 📅 **Weekly** (Monday–Sunday), **Monthly**, and **Custom Range** views
- 🕒 Automatic pairing of IN / OUT punches per day
- ✅ Automatic status per day: `COMPLETE`, `OVERTIME`, `UNDERTIME`, `ABSENT`
- 🌙 **Sunday = full overtime** (all hours count as OT, regular = 0)
- 💾 **Offline-first caching** — data loads instantly from AsyncStorage; only refreshes on pull-to-refresh
- 🌐 **Offline banner** when there is no network connection
- 📄 **PDF export** (Share / Download) with company logo, signatures, and pagination
- ⏱️ **Relative "last updated"** timestamps (`5m ago`, `Yesterday`, etc.)

---

## Project Structure

```
dtr-app/
├── App.js                     # Navigation, theme, providers
├── index.js                   # Expo entry point
├── api.js                     # Axios calls + cache-aware helpers
├── cache.js                   # Two-layer cache (memory + AsyncStorage)
├── app.json                   # Expo config (name, icon, permissions)
├── eas.json                   # EAS Build profiles
├── assets/
│   ├── icon.png               # App icon
│   ├── logo.png               # Logo used in exported PDFs
│   ├── splash-icon.png        # Splash screen
│   └── favicon.png            # Web favicon
└── screens/
    ├── EmployeePickerScreen.js  # Home screen — employee list
    └── DTRScreen.js             # DTR view — weekly/monthly/range + PDF
```

---

## Setup

### Prerequisites

- **Node.js 20+** and **npm**
- **Expo CLI** (installed automatically via `npx`)
- **Android Studio** + Android SDK (for Android builds) **OR** the **Expo Go** app on a phone for quick testing
- A running instance of the **[dtr-api](../dtr-api)** backend (PHP on XAMPP)

### 1. Install dependencies

```bash
cd dtr-app
npm install
```

### 2. Configure the backend URL

Open `api.js` and set `BASE_URL` to your backend host:

```js
// api.js
export const BASE_URL = 'http://192.168.44.200/dtr-api';
```

- Use the **LAN IP** of the machine running the PHP backend (e.g. `192.168.44.200`), **not** `localhost` — phones can't reach `localhost` of another machine.
- If Apache runs on port 8080: `http://192.168.44.200:8080/dtr-api`.
- The mobile device must be on the **same Wi-Fi network** as the backend host.

### 3. Run the app

```bash
# Development (Metro dev server + Expo Go)
npx expo start

# Launch directly on a connected Android device/emulator
npm run android
```

Then:
- **Scan the QR code** with the Expo Go app, **or**
- Press `a` in the terminal to open on a connected Android emulator/device

### 4. Verify connectivity

On the same network, open a browser on the phone:

```
http://<PC-IP>/dtr-api/health
```

You should see `{"status":"ok",...}`. If not, see *Troubleshooting* below.

---

## Building a Standalone APK

```bash
# Build a release APK with EAS Build
eas build --platform android --profile preview
```

Or locally with Gradle:

```bash
npx expo prebuild --platform android
cd android
./gradlew assembleRelease
```

The APK is written to `android/app/build/outputs/apk/release/app-release.apk`.

---

## Data Flow

```
Screens → api.js → cache.js (memory + AsyncStorage)
                 ↓
         axios → dtr-api (PHP)
```

- **First visit** to a screen → cache miss → fetch from PHP → save to cache
- **Subsequent visits** → cache hit → instant render (no network call)
- **Pull-to-refresh** → bypasses cache, forces a fresh fetch
- **Offline** → cached data shown with a banner; backend calls are skipped

Cache TTL is effectively **infinite** — data stays until you pull-to-refresh.

---

## DTR Calculation Rules

Handled entirely client-side in `DTRScreen.js`:

| Rule | Behaviour |
|---|---|
| **Shift end** | `15:00` (3:00 PM) |
| **OT threshold** | Hours past 3:00 PM count as overtime |
| **Regular hours** | `total − OT`. Values ≥ 8 floored to integer; values < 8 kept with 2 decimals |
| **OT display** | `Math.floor` — always whole numbers. Only shown if `>= 1` |
| **Sunday** | All hours count as OT; Regular is always `0` |
| **Future dates** | No status, blank row |
| **No punches (weekday)** | Marked `ABSENT` |
| **No punches (Sunday)** | Blank row (not marked absent) |

---

## PDF Export

In **Range** mode, two buttons appear: **Share PDF** and **Download PDF**.

- **Share PDF** — opens the system share sheet (email, Drive, Bluetooth, etc.)
- **Download PDF** — saves directly to the device's Downloads folder via Storage Access Framework (Android); on iOS it falls back to the share sheet

**PDF layout:**
- Company logo at the top of page 1 (from `assets/logo.png`)
- Employee name (`LAST, First`) + generation date
- Table with **3 columns per page**, **45 rows per column** → up to 135 entries/page
- `Prepared By` and `Approved By` signature lines at the bottom of the **last** page
- Automatic pagination for long ranges

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| Employee list stuck on "Connecting…" | Backend unreachable — check `BASE_URL`, Wi-Fi network, Windows firewall |
| Data doesn't refresh after backend change | Pull down on the screen to force-refresh the cache |
| Android build fails on `expo-file-system` | Make sure any file code uses `expo-file-system/legacy` import (current code already does) |
| `react-native-paper-dates` locale warning | Ensure `registerTranslation('en', en)` runs in `App.js` **before** the first render |
| PDF signatures spill to next page | Reduce `ROWS_PER_COL` in `DTRScreen.js` (currently 45) |

---

## Related Repos

- **[dtr-api](../dtr-api)** — PHP backend (XAMPP / Windows 7 compatible)

---

## License

Internal project — not licensed for external distribution.

---

## Contact

Maintained by the DTR project team. For issues, contact the developer or file an issue in the repository.
