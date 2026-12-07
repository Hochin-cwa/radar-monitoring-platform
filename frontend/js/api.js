/**
 * api.js — 統一封裝所有對後端的 fetch 呼叫與錯誤處理
 * 其他模組不直接發出 HTTP 請求，一律透過此模組。
 */

const API_BASE = '/api/v1';
const TIMEOUT_MS = 8000;

/**
 * 帶逾時的 fetch wrapper。
 * @returns {Promise<any>} 解析後的 JSON，或拋出含 type 的 Error
 */
async function apiFetch(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(API_BASE + path, {
      ...options,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      err.type = res.status >= 500 ? 'db_error' : 'client_error';
      try { err.detail = await res.json(); } catch (_) {}
      throw err;
    }

    return await res.json();
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') {
      const err = new Error('請求逾時');
      err.type = 'timeout';
      throw err;
    }
    if (!e.type) e.type = 'network_error';
    throw e;
  }
}

/**
 * 警示條件（來源：後端 config/alert_rules.yaml）。
 * 各頁在每次刷新資料前呼叫 loadAlertRules()，之後以 ALERT_RULES 讀取。
 * 取得失敗時沿用上一次成功取得的內容；從未成功過則拋出錯誤。
 */
let ALERT_RULES = null;
async function loadAlertRules() {
  try {
    ALERT_RULES = await apiFetch('/alert-rules');
  } catch (e) {
    if (!ALERT_RULES) throw e;
  }
  return ALERT_RULES;
}

/** 取得所有儀器即時警示狀態 */
async function fetchCurrentStatus() {
  return apiFetch('/completeness/current');
}

/** 取得電腦統一狀態（系統 + 磁碟合併） */
async function fetchComputerStatus() {
  return apiFetch('/computers/current');
}

/**
 * 取得中央氣象署雷達站公告（年度保養 / 維護）
 * @returns {Promise<{available: boolean, notices: {station: string, message: string}[]}>}
 */
async function fetchRadarNotices() {
  return apiFetch('/radar-notices');
}

/**
 * 取得儀器 DiffTime 歷史記錄
 * @param {string} fileType
 * @param {string} ip
 * @param {string} range  6h | 1d | 1w | 1m | 3m
 */
async function fetchInstrumentHistory(fileType, ip, range) {
  return apiFetch(`/history/${encodeURIComponent(fileType)}?ip=${encodeURIComponent(ip)}&range=${encodeURIComponent(range)}`);
}

/**
 * 取得 rb5 / nexrad 雷達依變數拆分的 DiffTime 歷史記錄
 * @param {string} fileType
 * @param {string} ip
 * @param {string} range  6h | 1d | 1w | 1m | 3m
 */
async function fetchRadarHistory(fileType, ip, range) {
  return apiFetch(`/history/${encodeURIComponent(fileType)}/radar?ip=${encodeURIComponent(ip)}&range=${encodeURIComponent(range)}`);
}

/**
 * 取得衛星（HIMA_TP / HIMA_TN / GK2A_XW）資料表最近 10 筆
 * @param {string} fileType
 */
async function fetchSatelliteRecent(fileType) {
  return apiFetch(`/history/${encodeURIComponent(fileType)}/satellite`);
}

/**
 * 取得同 IP 電腦的 CPU / 記憶體 / 磁碟歷史記錄
 * @param {string} ip
 * @param {string} range  6h | 1d | 1w | 1m | 3m
 */
async function fetchSystemHistory(ip, range) {
  return apiFetch(`/history/system?ip=${encodeURIComponent(ip)}&range=${encodeURIComponent(range)}`);
}


/**
 * 取得溫溼度計歷史記錄（溫度 + 濕度）
 * @param {string} ip
 * @param {string} range  6h | 1d | 1w | 1m | 3m
 */
async function fetchEnvironmentHistory(ip, range) {
  return apiFetch(`/history/environment?ip=${encodeURIComponent(ip)}&range=${encodeURIComponent(range)}`);
}
