/**
 * Toolagen — Native Android Bridge
 *
 * Completely inert on web browsers (zero overhead, zero dependencies).
 * When running inside the Toolagen Android app shell (`window.ToolagenAndroid`),
 * routes notifications, OS-level scheduled alarms, WorkManager background sync,
 * theme status-bar colors, and hardware Back navigation to native Android APIs.
 */

let lastSyncedConfigHash = '';
let nativePermissionChangeListener = null;

function getAndroidBridge() {
  if (typeof window === 'undefined') return null;
  return window.ToolagenAndroid || null;
}

export function isAndroidApp() {
  return Boolean(getAndroidBridge());
}

export function getAndroidPermissionStatus() {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.getNotificationPermission !== 'function') return null;
  try {
    return String(bridge.getNotificationPermission() || 'default');
  } catch (_) {
    return 'default';
  }
}

export function requestAndroidNotificationPermission() {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.requestNotificationPermission !== 'function') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const prev = window.__toolagenOnPermissionResult;
    let settled = false;
    const finish = (status) => {
      if (settled) return;
      settled = true;
      window.__toolagenOnPermissionResult = prev;
      if (nativePermissionChangeListener) nativePermissionChangeListener(status);
      resolve(status);
    };
    window.__toolagenOnPermissionResult = (status) => finish(String(status || 'default'));
    try {
      bridge.requestNotificationPermission();
    } catch (_) {
      finish('default');
      return;
    }
    setTimeout(() => finish(getAndroidPermissionStatus() || 'default'), 15000);
  });
}

export function onAndroidPermissionChange(cb) {
  nativePermissionChangeListener = cb;
  if (typeof window !== 'undefined') {
    window.__toolagenPermissionUpdated = (status) => {
      if (nativePermissionChangeListener) nativePermissionChangeListener(String(status || 'default'));
    };
  }
}

export function sendNativeNotification({ title, body, channel = 'edging', tag = 'toolagen-alert', url = '' }) {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.showNotification !== 'function') return false;
  try {
    bridge.showNotification(
      String(channel || 'edging'),
      String(title || 'Toolagen'),
      String(body || ''),
      String(tag || 'toolagen-alert'),
      String(url || '')
    );
    return true;
  } catch (_) {
    return false;
  }
}

export function pullNativeFiredState() {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.getBackgroundFiredState !== 'function') return null;
  try {
    const raw = bridge.getBackgroundFiredState();
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

export function syncNativeAlertConfig(config) {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.syncAlertConfig !== 'function') return;
  try {
    const json = JSON.stringify(config);
    if (json === lastSyncedConfigHash) return;
    lastSyncedConfigHash = json;
    bridge.syncAlertConfig(json);
  } catch (_) {}
}

export function syncNativeTheme(baseHex, isDark) {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.setSystemBarTheme !== 'function') return;
  try {
    bridge.setSystemBarTheme(String(baseHex || '#111315'), Boolean(isDark));
  } catch (_) {}
}

export function clearNativeFiredKey(kind) {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.clearFiredKey !== 'function') return;
  try {
    bridge.clearFiredKey(String(kind || ''));
    lastSyncedConfigHash = '';
  } catch (_) {}
}

export function openNativeExternalUrl(url) {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.openExternalUrl !== 'function') return false;
  try {
    bridge.openExternalUrl(String(url || ''));
    return true;
  } catch (_) {
    return false;
  }
}

export function onAndroidResume(cb) {
  if (typeof window === 'undefined') return;
  window.__toolagenOnResume = () => {
    try {
      cb();
    } catch (_) {}
  };
}

export function registerNativeBackHandler(handler) {
  if (typeof window === 'undefined') return;
  window.__toolagenHandleBack = () => {
    try {
      return Boolean(handler());
    } catch (_) {
      return false;
    }
  };
}
