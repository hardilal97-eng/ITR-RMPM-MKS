/**
 * Agrinesia Makassar: Sistem Kebutuhan RMPM & Final ITR (3-Step Flow)
 * Sumber: SPK Sheet (AY17:BB29), Stock PRD (INPUT_SO), Stock WHS (Kolom Fisik), Multi-BOM & Auth (Cloudflare D1)
 */

const MASTER_RMPM_SHEET_ID = '1zNqfqYFt4DTstU2AnHJFrkgtBH7Ee1mOqw79pHvUxfQ';
const SPK_SHEET_ID = '1YwhCfhH76iYknJ9XhXLvptMZl7WCX5I15UHLLaue8Mo';
const PRD_SO_SHEET_ID = '1V4km772RmQQ7OQBCauxm7trfB3CZzIoIEDDg9oZGbeY';
const WHS_SO_SHEET_ID = '1_PPgpMZp1qrC0-FtmKtqVbmb2T8hhidosUCs05-WhXc';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const MONTHS_SHORT_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'
];

const DEFAULT_VARIANTS = [
  'LAPIS TRIPLE CHOCOLATE',
  'LAPIS BROWNIES',
  'LAPIS KEJU',
  'KUE BALOK PISANG COKELAT',
  'KUE BALOK PISANG KEJU',
  'CHIFFON COKELAT',
  'CHIFFON RAMPAH'
];

const AUTH_TOKEN_KEY = 'agrinesia_itr_auth_token';
const AUTH_USER_KEY = 'agrinesia_itr_auth_user';
const LOCAL_USERS_KEY = 'agrinesia_itr_local_users';
const LOCAL_CONFIG_KEY = 'agrinesia_itr_app_config';
const LOCAL_BOM_VERSIONS_KEY = 'agrinesia_itr_bom_versions';
const LOCAL_BOM_ITEMS_KEY = 'agrinesia_itr_bom_items_by_ver';
const LOCAL_FINALS_KEY = 'agrinesia_itr_final_adjusts';
const LOCAL_SPK_D1_KEY = 'agrinesia_itr_spk_saved';
const LOCAL_ITR_HISTORY_KEY = 'agrinesia_itr_request_history';
const LOCAL_LAST_SELECTION_KEY = 'agrinesia_itr_last_selection';

function getTodayLocalIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function saveLastSelection() {
  try {
    localStorage.setItem(
      LOCAL_LAST_SELECTION_KEY,
      JSON.stringify({
        spkDate: state.spkDate,
        prdDate: state.prdDate,
        wrhDate: state.wrhDate,
        activeBomVersionId: state.activeBomVersionId
      })
    );
  } catch (e) {}
}

function restoreLastSelection() {
  const todayIso = getTodayLocalIso();
  const yesterdayIso = shiftIsoDate(todayIso, -1);
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(LOCAL_LAST_SELECTION_KEY) || '{}') || {};
  } catch (e) {}

  state.spkDate = /^\d{4}-\d{2}-\d{2}$/.test(saved.spkDate || '') ? saved.spkDate : todayIso;
  state.spkOrderDate = shiftIsoDate(state.spkDate, -1);
  state.prdDate = /^\d{4}-\d{2}-\d{2}$/.test(saved.prdDate || '') ? saved.prdDate : yesterdayIso;
  state.wrhDate = /^\d{4}-\d{2}-\d{2}$/.test(saved.wrhDate || '') ? saved.wrhDate : yesterdayIso;
  if (saved.activeBomVersionId && Number(saved.activeBomVersionId) > 0) {
    state.activeBomVersionId = Number(saved.activeBomVersionId);
  }

  const elSpk = document.getElementById('inputSpkDate');
  const elPrd = document.getElementById('inputPrdDate');
  const elWrh = document.getElementById('inputWrhDate');
  if (elSpk) elSpk.value = state.spkDate;
  if (elPrd) elPrd.value = state.prdDate;
  if (elWrh) elWrh.value = state.wrhDate;
}

const DEFAULT_CLIENT_CONFIG = {
  portal: {
    appTitle: 'Kebutuhan RMPM & Final ITR',
    branchName: 'Unit Produksi Makassar',
    allowSelfRegister: true
  },
  menus: [
    { key: 'history', label: 'History', enabled: true },
    { key: 'bom_db', label: 'Kelola BOM', enabled: true },
    { key: 'sync', label: 'Tarik Ulang Semua', enabled: true }
  ],
  rolePermissions: {
    admin: { canEditSpk: true, canEditActual: true, canManageBom: true, canExportPrint: true },
    staff: { canEditSpk: true, canEditActual: true, canManageBom: false, canExportPrint: true }
  }
};

const state = {
  currentUser: null,
  appConfig: JSON.parse(JSON.stringify(DEFAULT_CLIENT_CONFIG)),
  masterItems: [],
  bomVersions: [{ id: 1, name: 'BOM 1 (Utama)', description: 'Resep standar' }],
  activeBomVersionId: 1,
  bomList: [],
  d1Bound: false,
  spkDate: '2026-12-10',
  spkOrderDate: '2026-12-09',
  prdDate: '2026-12-09',
  wrhDate: '2026-12-09',
  spkQuantities: {},
  prdStockMap: {},
  prdBulkyMap: {},
  prdNameMap: {},
  wrhStockMap: {},
  wrhMetaMap: {},
  wrhNameMap: {},
  spkAvailable: false,
  prdAvailable: false,
  wrhAvailable: false,
  savedSpkDates: new Set(),
  savedItrDates: new Set(),
  finalOverrides: {},
  computedRows: [],
  activeFilter: 'need_itr',
  categoryFilter: 'ALL',
  searchQuery: '',
  sortField: 'default',
  sortAsc: true
};

// Proxy Cloudflare Worker (/api/sheet) lebih cepat & stabil, dengan fallback JSONP otomatis
let jsonpCounter = 0;
function fetchSheetGvizJsonp(spreadsheetId, sheetName, range = '', timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const callbackName = `__gvizCb_${Date.now()}_${++jsonpCounter}`;
    const script = document.createElement('script');
    let timer = null;

    function cleanup() {
      if (timer) clearTimeout(timer);
      delete window[callbackName];
      if (script.parentNode) script.parentNode.removeChild(script);
    }

    window[callbackName] = function (response) {
      cleanup();
      if (!response || response.status === 'error') {
        const msg = response?.errors?.[0]?.detailed_message || 'Sheet tidak ditemukan';
        reject(new Error(msg));
        return;
      }
      resolve(response.table);
    };

    timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout memuat "${sheetName}"`));
    }, timeoutMs);

    const tqx = `responseHandler:${callbackName}`;
    let url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=${encodeURIComponent(tqx)}&sheet=${encodeURIComponent(sheetName)}`;
    if (range) url += `&range=${encodeURIComponent(range)}`;
    url += `&_=${Date.now()}`;

    script.src = url;
    script.onerror = () => {
      cleanup();
      reject(new Error(`Gagal mengakses Google Sheets "${sheetName}"`));
    };
    document.head.appendChild(script);
  });
}

async function fetchSheetGviz(spreadsheetId, sheetName, range = '', timeoutMs = 15000) {
  if (window.location.protocol.startsWith('http')) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 12000));
    try {
      let proxyUrl = `/api/sheet?id=${encodeURIComponent(spreadsheetId)}&sheet=${encodeURIComponent(sheetName)}`;
      if (range) proxyUrl += `&range=${encodeURIComponent(range)}`;
      const resp = await fetch(proxyUrl, { signal: controller.signal });
      clearTimeout(timer);
      if (resp.ok) {
        const text = await resp.text();
        const start = text.indexOf('{');
        const end = text.lastIndexOf('}');
        if (start !== -1 && end !== -1) {
          const parsed = JSON.parse(text.slice(start, end + 1));
          if (parsed && parsed.status !== 'error' && parsed.table) {
            return parsed.table;
          }
          if (parsed && parsed.status === 'error') {
            throw new Error(parsed.errors?.[0]?.detailed_message || 'Sheet tidak ditemukan');
          }
        }
      }
    } catch (e) {
      clearTimeout(timer);
      if (e && String(e.message || '').includes('tidak ditemukan')) {
        throw e;
      }
      // Fallback ke JSONP jika proxy gagal/timeout
    }
  }
  return fetchSheetGvizJsonp(spreadsheetId, sheetName, range, timeoutMs);
}

function getCellVal(row, idx) {
  if (!row || !row.c || !row.c[idx]) return null;
  return row.c[idx].v;
}

function getCellStr(row, idx) {
  if (!row || !row.c || !row.c[idx]) return '';
  const cell = row.c[idx];
  if (cell.v !== null && cell.v !== undefined) return String(cell.v).trim();
  if (cell.f) return String(cell.f).trim();
  return '';
}

function getCellNum(row, idx) {
  const val = getCellVal(row, idx);
  if (typeof val === 'number' && !isNaN(val)) return val;
  if (typeof val === 'string') {
    const s = val.trim();
    if (!s) return 0;
    // Handle both Indonesian "1.050,25" and standard "1050.25"
    let normalized = s;
    if (s.includes(',') && s.includes('.')) {
      normalized = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (s.includes(',')) {
      normalized = s.replace(',', '.');
    }
    const n = parseFloat(normalized);
    return isNaN(n) ? 0 : n;
  }
  return 0;
}

function shiftIsoDate(isoDate, offsetDays) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function formatIsoToTabName(isoDate, padDay = true) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10));
  const dayStr = padDay ? String(d).padStart(2, '0') : String(d);
  return `${dayStr} ${MONTHS_ID[m - 1]} ${y}`;
}

function formatIsoReadable(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '-';
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10));
  return `${String(d).padStart(2, '0')} ${MONTHS_SHORT_ID[m - 1]} ${y}`;
}

function parseTimestampCellToIso(cell) {
  if (!cell) return null;
  const v = cell.v;
  const f = String(cell.f || '').trim();

  if (typeof v === 'string' && v.startsWith('Date(')) {
    const parts = v.slice(5, -1).split(',').map((n) => parseInt(n.trim(), 10));
    if (parts.length >= 3) {
      return `${parts[0]}-${String(parts[1] + 1).padStart(2, '0')}-${String(parts[2]).padStart(2, '0')}`;
    }
  }
  const str = f || (typeof v === 'string' ? v : '');
  const isoMatch = str.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

  // Format US M/D/YYYY (contoh: 12/9/2026 12:19:14)
  const usMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (usMatch) {
    const m = String(parseInt(usMatch[1], 10)).padStart(2, '0');
    const d = String(parseInt(usMatch[2], 10)).padStart(2, '0');
    return `${usMatch[3]}-${m}-${d}`;
  }
  return null;
}

function getSapCategory(kodeSap) {
  const code = (kodeSap || '').toUpperCase();
  if (code.startsWith('RM')) return 'RM';
  if (code.startsWith('PM')) return 'PM';
  if (code.startsWith('PP')) return 'PP';
  if (code.startsWith('LV')) return 'LV';
  return 'OTHER';
}

function ceilingToMultiple(value, multiple) {
  if (value <= 0) return 0;
  if (!multiple || multiple <= 0) return Math.ceil(value);
  const ratio = value / multiple;
  const roundedRatio = Math.ceil(ratio - 1e-9);
  return Math.round(roundedRatio * multiple * 10000) / 10000;
}

function formatNum(num, maxDecimals = 2) {
  if (num === null || num === undefined || isNaN(num)) return '-';
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals
  }).format(num);
}

function setSyncStatus(mode, text) {
  const box = document.getElementById('syncStatus');
  const txt = document.getElementById('syncText');
  if (box) box.className = `sync-pill ${mode}`;
  if (txt) txt.textContent = text;
  const bar = document.getElementById('topProgressBar');
  if (bar) bar.classList.toggle('hidden', mode !== 'syncing');
}

function hideAppLoader() {
  const loader = document.getElementById('appLoader');
  if (!loader || loader.classList.contains('is-done')) return;
  loader.classList.add('is-done');
  setTimeout(() => loader.classList.add('hidden'), 320);
}

// =========================================================
// 1. MASTER RMPM + SPK SHEET (AY17:BB29) + PRD + WHS
// =========================================================
const LOCAL_MASTER_RMPM_CACHE_KEY = 'agrinesia_master_rmpm_cache_v1';

async function loadMasterRmpmList() {
  // Muat cache terlebih dahulu agar tampilan langsung siap meski jaringan lambat
  if (state.masterItems.length === 0) {
    try {
      const cached = JSON.parse(localStorage.getItem(LOCAL_MASTER_RMPM_CACHE_KEY) || '[]');
      if (Array.isArray(cached) && cached.length > 0) {
        state.masterItems = cached;
      }
    } catch (e) {}
  }

  try {
    const table = await fetchSheetGviz(MASTER_RMPM_SHEET_ID, 'KEBUTUHAN RMPM', '', 15000);
    const rows = table.rows || [];
    const items = [];
    rows.forEach((row) => {
      const kodeSap = getCellStr(row, 0).toUpperCase();
      const bahanBaku = getCellStr(row, 1).toUpperCase();
      const satuan = getCellStr(row, 2).toUpperCase();
      const bulky = getCellNum(row, 7);
      if (!kodeSap || kodeSap === 'KODE SAP' || !bahanBaku) return;
      items.push({
        kodeSap,
        bahanBaku,
        satuan: satuan || 'KG',
        bulky: bulky > 0 ? bulky : 1,
        category: getSapCategory(kodeSap)
      });
    });
    if (items.length > 0) {
      state.masterItems = items;
      try {
        localStorage.setItem(LOCAL_MASTER_RMPM_CACHE_KEY, JSON.stringify(items));
      } catch (e) {}
    }
  } catch (err) {
    if (state.masterItems.length === 0) {
      console.warn('Master RMPM gagal dimuat, memakai item dari BOM:', err.message);
    }
  }
}

function extractTableHeaderText(table) {
  const parts = [];
  (table.cols || []).forEach((c) => {
    if (c && c.label) parts.push(String(c.label));
  });
  (table.rows || []).slice(0, 5).forEach((row) => {
    (row.c || []).forEach((cell) => {
      if (!cell) return;
      if (cell.f) parts.push(String(cell.f));
      if (cell.v !== null && cell.v !== undefined) parts.push(String(cell.v));
    });
  });
  return parts.join(' ').toLowerCase();
}

function headerMatchesIsoDate(headerText, isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const [yStr, mStr, dStr] = isoDate.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const d = parseInt(dStr, 10);
  const monthFull = MONTHS_ID[m - 1].toLowerCase();
  const monthShort = MONTHS_SHORT_ID[m - 1].toLowerCase();

  const candidates = [
    `${dStr}/${mStr}/${yStr}`,
    `${d}/${m}/${yStr}`,
    `${dStr}-${mStr}-${yStr}`,
    `${yStr}-${mStr}-${dStr}`,
    `${dStr} ${monthFull} ${yStr}`,
    `${d} ${monthFull} ${yStr}`,
    `${dStr} ${monthShort} ${yStr}`,
    `${d} ${monthShort} ${yStr}`,
    `date(${y},${m - 1},${d})`
  ];
  return candidates.some((c) => headerText.includes(c));
}

function setSourceHint(elId, text, status = 'neutral') {
  const el = document.getElementById(elId);
  if (!el) return;
  el.textContent = text;
  el.className = 'source-hint';
  if (status === 'ok') el.classList.add('hint-ok');
  if (status === 'missing') el.classList.add('hint-missing');
  if (status === 'loading') el.classList.add('hint-loading');
}

async function fetchSpkForDate(isoDate) {
  if (!isoDate) return;
  state.spkDate = isoDate;
  saveLastSelection();
  const orderDate = shiftIsoDate(isoDate, -1);
  state.spkOrderDate = orderDate;
  state.spkAvailable = false;

  const inputEl = document.getElementById('inputSpkDate');
  const statusEl = document.getElementById('spkSourceStatus');
  const tabPadded = formatIsoToTabName(orderDate, true);
  const tabUnpadded = formatIsoToTabName(orderDate, false);
  if (inputEl) inputEl.disabled = true;
  if (statusEl) {
    statusEl.textContent = `Loading SPK ${formatIsoReadable(isoDate)}...`;
    statusEl.style.color = 'var(--cta)';
  }
  setSyncStatus('syncing', `Memuat SPK ${formatIsoReadable(isoDate)}...`);

  const baseQty = {};
  DEFAULT_VARIANTS.forEach((v) => {
    baseQty[v] = 0;
  });

  let loadedFromSheet = false;
  for (const tabName of [tabPadded, tabUnpadded]) {
    if (!tabName) continue;
    try {
      // Validasi header A1:H5 dulu agar tidak menerima tab fallback milik tanggal lain
      const headerTable = await fetchSheetGviz(SPK_SHEET_ID, tabName, 'A1:H5', 8000);
      const headerText = extractTableHeaderText(headerTable);
      const isRightTab =
        headerMatchesIsoDate(headerText, orderDate) || headerMatchesIsoDate(headerText, isoDate);
      if (!isRightTab) continue;

      const table = await fetchSheetGviz(SPK_SHEET_ID, tabName, 'AY17:BB29', 9000);
      const rows = table.rows || [];
      let foundCount = 0;
      rows.forEach((row) => {
        const colA = getCellStr(row, 0).toUpperCase();
        const variant = getCellStr(row, 2).toUpperCase();
        const qty = getCellNum(row, 3);
        if (!variant || colA.includes('TOTAL')) return;
        baseQty[variant] = qty;
        foundCount++;
      });
      if (foundCount > 0) {
        loadedFromSheet = true;
        state.spkAvailable = true;
        state.spkQuantities = baseQty;
        if (statusEl) {
          statusEl.textContent = `SPK ${formatIsoReadable(isoDate)} (Order ${formatIsoReadable(orderDate)})`;
          statusEl.style.color = 'var(--brand)';
        }
        break;
      }
    } catch (e) {}
  }

  if (!loadedFromSheet) {
    try {
      const saved = JSON.parse(localStorage.getItem(LOCAL_SPK_D1_KEY) || '{}');
      if (saved[isoDate]) {
        Object.assign(baseQty, saved[isoDate]);
        state.spkAvailable = true;
        if (statusEl) {
          statusEl.textContent = `SPK ${formatIsoReadable(isoDate)} (Tersimpan)`;
          statusEl.style.color = 'var(--brand)';
        }
      } else if (statusEl) {
        statusEl.textContent = `Data SPK ${formatIsoReadable(isoDate)} belum tersedia (Silakan input manual)`;
        statusEl.style.color = 'var(--danger)';
      }
    } catch (e) {}
    state.spkQuantities = baseQty;
  }

  if (inputEl) inputEl.disabled = false;
  const tDone = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  setSyncStatus('online', `Sinkron ${tDone}`);
  updateSavedButtonsUI();
  renderSpkGrid();
  recalculateAndRender();
  if (loadedFromSheet) scheduleAutoSaveSpk();
}

async function fetchPrdStockForDate(isoDate) {
  if (!isoDate) return;
  state.prdDate = isoDate;
  saveLastSelection();
  state.prdAvailable = false;
  const inputEl = document.getElementById('inputPrdDate');
  if (inputEl) inputEl.disabled = true;
  setSourceHint('prdStatusHint', `Loading Stock PRD ${formatIsoReadable(isoDate)}...`, 'loading');
  setSyncStatus('syncing', `Memuat Stock PRD ${formatIsoReadable(isoDate)}...`);

  try {
    const table = await fetchSheetGviz(PRD_SO_SHEET_ID, 'INPUT_SO', '', 12000);
    const rows = table.rows || [];
    const stockMap = {};
    const bulkyMap = {};
    const nameMap = {};

    rows.forEach((row) => {
      const tsIso = parseTimestampCellToIso(row.c?.[1]);
      const periodeStr = getCellStr(row, 2);
      const periodeIso = periodeStr.replace(/^SO-/i, '');
      const rowIso = /^\d{4}-\d{2}-\d{2}$/.test(periodeIso) ? periodeIso : tsIso;

      if (rowIso !== isoDate) return;

      const status = getCellStr(row, 19).toUpperCase();
      if (status && status !== 'VALID') return;

      const kodeSap = getCellStr(row, 3).toUpperCase();
      if (!kodeSap || kodeSap === 'KODE SAP') return;

      const namaBahan = getCellStr(row, 4).toUpperCase();
      const qty = getCellNum(row, 15);
      const bulky = getCellNum(row, 7);

      stockMap[kodeSap] = (stockMap[kodeSap] || 0) + qty;
      if (bulky > 0) bulkyMap[kodeSap] = bulky;
      if (namaBahan) {
        nameMap[namaBahan] = { kodeSap, nama: namaBahan, qty: stockMap[kodeSap], bulky: bulkyMap[kodeSap] || 0 };
      }
    });

    state.prdStockMap = stockMap;
    state.prdBulkyMap = bulkyMap;
    state.prdNameMap = nameMap;
    saveKnownSapCatalogEntries(Object.values(nameMap));
    const uniqueCount = Object.keys(stockMap).length;
    if (uniqueCount > 0) {
      state.prdAvailable = true;
      setSourceHint('prdStatusHint', `${uniqueCount} item tersedia`, 'ok');
    } else {
      state.prdAvailable = false;
      setSourceHint('prdStatusHint', `Data Stock PRD ${formatIsoReadable(isoDate)} belum ada`, 'missing');
    }
  } catch (err) {
    state.prdStockMap = {};
    state.prdAvailable = false;
    setSourceHint('prdStatusHint', `Gagal memuat Stock PRD`, 'missing');
  } finally {
    if (inputEl) inputEl.disabled = false;
    const tDone = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    setSyncStatus('online', `Sinkron ${tDone}`);
  }

  recalculateAndRender();
}

async function fetchWrhStockForDate(isoDate) {
  if (!isoDate) return;
  state.wrhDate = isoDate;
  saveLastSelection();
  state.wrhAvailable = false;
  const inputEl = document.getElementById('inputWrhDate');
  const tabPadded = formatIsoToTabName(isoDate, true);
  const tabUnpadded = formatIsoToTabName(isoDate, false);
  if (inputEl) inputEl.disabled = true;
  setSourceHint('wrhStatusHint', `Loading Stock WHS ${formatIsoReadable(isoDate)}...`, 'loading');
  setSyncStatus('syncing', `Memuat Stock WHS ${formatIsoReadable(isoDate)}...`);

  let loaded = false;
  for (const tabName of [tabPadded, tabUnpadded]) {
    if (!tabName) continue;
    try {
      const table = await fetchSheetGviz(WHS_SO_SHEET_ID, tabName, '', 10000);
      // Validasi tanggal pada header sheet WHS agar tidak menerima tab fallback milik tanggal lain
      const headerText = extractTableHeaderText(table);
      if (!headerMatchesIsoDate(headerText, isoDate)) {
        continue;
      }

      const rows = table.rows || [];
      const stockMap = {};
      const metaMap = {};
      const nameMap = {};

      rows.forEach((row) => {
        const kodeA = getCellStr(row, 2).toUpperCase();
        const namaA = getCellStr(row, 3).toUpperCase();
        if (kodeA && kodeA !== 'ITEM NUMBER') {
          const qtyA = getCellNum(row, 6);
          stockMap[kodeA] = qtyA;
          metaMap[kodeA] = { kodeSap: kodeA, nama: namaA || kodeA, qty: qtyA };
          if (namaA) nameMap[namaA] = metaMap[kodeA];
        }
        const kodeB = getCellStr(row, 12).toUpperCase();
        const namaB = getCellStr(row, 13).toUpperCase();
        if (kodeB && kodeB !== 'ITEM NUMBER' && !(kodeB in stockMap)) {
          const qtyB = getCellNum(row, 16);
          stockMap[kodeB] = qtyB;
          metaMap[kodeB] = { kodeSap: kodeB, nama: namaB || kodeB, qty: qtyB };
          if (namaB && !(namaB in nameMap)) nameMap[namaB] = metaMap[kodeB];
        }
      });

      const count = Object.keys(stockMap).length;
      if (count > 0) {
        state.wrhStockMap = stockMap;
        state.wrhMetaMap = metaMap;
        state.wrhNameMap = nameMap;
        saveKnownSapCatalogEntries(Object.values(metaMap));
        state.wrhAvailable = true;
        loaded = true;
        setSourceHint('wrhStatusHint', `${count} item tersedia`, 'ok');
        break;
      }
    } catch (e) {}
  }

  if (!loaded) {
    state.wrhStockMap = {};
    state.wrhMetaMap = {};
    state.wrhNameMap = {};
    state.wrhAvailable = false;
    setSourceHint('wrhStatusHint', `Data Stock WHS ${formatIsoReadable(isoDate)} belum ada`, 'missing');
  }

  if (inputEl) inputEl.disabled = false;
  const tDone = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  setSyncStatus('online', `Sinkron ${tDone}`);
  recalculateAndRender();
}

// =========================================================
// 2. MULTI-BOM (BOM 1, BOM 2, DST.) DI CLOUDFLARE D1
// =========================================================
function getLocalBomVersions() {
  try {
    const list = JSON.parse(localStorage.getItem(LOCAL_BOM_VERSIONS_KEY) || '[]');
    if (list.length > 0) return list;
  } catch (e) {}
  return [{ id: 1, name: 'BOM 1 (Utama)', description: 'Resep standar produksi Makassar' }];
}

function saveLocalBomVersions(list) {
  try {
    localStorage.setItem(LOCAL_BOM_VERSIONS_KEY, JSON.stringify(list));
  } catch (e) {}
}

function getLocalBomItemsMap() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_BOM_ITEMS_KEY) || '{}');
  } catch (e) {
    return {};
  }
}

function saveLocalBomItemsMap(map) {
  try {
    localStorage.setItem(LOCAL_BOM_ITEMS_KEY, JSON.stringify(map));
  } catch (e) {}
}

async function loadBomVersions() {
  try {
    if (window.location.protocol.startsWith('http')) {
      const resp = await fetch('/api/bom/versions');
      if (resp.ok) {
        const data = await resp.json();
        if (data.ok && Array.isArray(data.versions) && data.versions.length > 0) {
          state.bomVersions = data.versions;
          state.d1Bound = Boolean(data.d1Bound);
          if (data.d1Bound) {
            renderBomVersionDropdowns();
            return;
          }
        }
      }
    }
  } catch (e) {}

  state.bomVersions = getLocalBomVersions();
  renderBomVersionDropdowns();
}

function renderBomVersionDropdowns() {
  const selects = ['selectBomVersion', 'bomModalVersionSelect', 'cloneBomSource'];
  selects.forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = state.activeBomVersionId || Number(el.value) || 1;
    el.innerHTML = '';
    if (id === 'cloneBomSource') {
      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = '(Kosong / Tanpa Duplikat)';
      el.appendChild(emptyOpt);
    }
    state.bomVersions.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = String(v.id);
      opt.textContent = v.itemCount ? `${v.name} (${v.itemCount} resep)` : v.name;
      el.appendChild(opt);
    });
    if (id !== 'cloneBomSource') {
      const exists = state.bomVersions.some((v) => Number(v.id) === prev);
      el.value = String(exists ? prev : state.bomVersions[0]?.id || 1);
    } else if (state.bomVersions[0]) {
      el.value = String(state.bomVersions[0].id);
    }
  });
}

async function loadBomForVersion(versionId) {
  const targetId = Number(versionId) || 1;
  const exists = state.bomVersions.some((v) => Number(v.id) === targetId);
  state.activeBomVersionId = exists ? targetId : Number(state.bomVersions[0]?.id) || 1;
  saveLastSelection();
  const selMain = document.getElementById('selectBomVersion');
  if (selMain) selMain.value = String(state.activeBomVersionId);
  const hint = document.getElementById('bomStatusHint');
  const activeVer = state.bomVersions.find((v) => Number(v.id) === state.activeBomVersionId);
  const verName = activeVer ? activeVer.name : `BOM ${state.activeBomVersionId}`;

  try {
    if (window.location.protocol.startsWith('http')) {
      const resp = await fetch(`/api/bom?versionId=${encodeURIComponent(state.activeBomVersionId)}`);
      if (resp.ok) {
        const data = await resp.json();
        if (data.ok && data.d1Bound && Array.isArray(data.rows)) {
          state.d1Bound = true;
          state.bomList = data.rows.map((r) => ({
            id: r.id,
            varianKue: String(r.varianKue || '').toUpperCase(),
            bahanBaku: String(r.bahanBaku || '').toUpperCase(),
            satuan: String(r.satuan || 'KG').toUpperCase(),
            qtyPerBox: Number(r.qtyPerBox) || 0
          }));
          if (hint) hint.textContent = `${state.bomList.length} resep aktif`;
          recalculateAndRender();
          return;
        }
      }
    }
  } catch (e) {}

  // Fallback lokal / Google Sheet BOM
  const localMap = getLocalBomItemsMap();
  if (Array.isArray(localMap[state.activeBomVersionId])) {
    state.bomList = localMap[state.activeBomVersionId];
  } else {
    const bomTable = await fetchSheetGviz(MASTER_RMPM_SHEET_ID, 'BOM');
    const parsed = [];
    (bomTable.rows || []).forEach((row, idx) => {
      const vk = getCellStr(row, 0).toUpperCase();
      const bb = getCellStr(row, 1).toUpperCase();
      const sat = getCellStr(row, 2).toUpperCase() || 'KG';
      const qty = getCellNum(row, 3);
      if (vk && vk !== 'VARIAN KUE' && vk !== '-' && bb && qty > 0) {
        parsed.push({ id: idx + 1, varianKue: vk, bahanBaku: bb, satuan: sat, qtyPerBox: qty });
      }
    });
    state.bomList = parsed;
    localMap[state.activeBomVersionId] = parsed;
    saveLocalBomItemsMap(localMap);
  }

  if (hint) hint.textContent = `${state.bomList.length} resep aktif`;
  recalculateAndRender();
}

// =========================================================
// 3. KALKULASI KEBUTUHAN RMPM & ANGKA FINAL ITR
// =========================================================
function getFinalOverrideKey(kodeSap) {
  return `${state.spkDate}_BOM${state.activeBomVersionId}__${kodeSap}`;
}

function getBulkyOverrideKey(kodeSap) {
  return `BULKY__${kodeSap}`;
}

async function saveBulkyOverride(kodeSap, value) {
  const key = getBulkyOverrideKey(kodeSap);
  if (value === '' || value === null || isNaN(value) || Number(value) <= 0) {
    delete state.finalOverrides[key];
  } else {
    state.finalOverrides[key] = Number(value);
  }
  try {
    localStorage.setItem(LOCAL_FINALS_KEY, JSON.stringify(state.finalOverrides));
  } catch (e) {}

  if (window.location.protocol.startsWith('http')) {
    try {
      await fetch('/api/actuals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spkDate: 'BULKY',
          kodeSap,
          actualVal: value === '' || value === null || Number(value) <= 0 ? '' : String(value)
        })
      });
    } catch (e) {}
  }
}

async function loadSavedStatusCache() {
  const spkDates = new Set();
  const itrDates = new Set();

  try {
    const localSpk = JSON.parse(localStorage.getItem(LOCAL_SPK_D1_KEY) || '{}');
    Object.keys(localSpk).forEach((d) => spkDates.add(d));
  } catch (e) {}
  try {
    const localItr = getLocalItrHistory();
    localItr.forEach((r) => {
      if (r.spkDate) itrDates.add(r.spkDate);
    });
  } catch (e) {}

  if (window.location.protocol.startsWith('http')) {
    try {
      const [rSpk, rItr] = await Promise.all([fetch('/api/spk'), fetch('/api/itr-history')]);
      if (rSpk.ok) {
        const dSpk = await rSpk.json();
        if (dSpk.ok && dSpk.schedules) {
          Object.keys(dSpk.schedules).forEach((d) => spkDates.add(d));
        }
      }
      if (rItr.ok) {
        const dItr = await rItr.json();
        if (dItr.ok && Array.isArray(dItr.records)) {
          dItr.records.forEach((r) => {
            if (r.spkDate) itrDates.add(r.spkDate);
          });
        }
      }
    } catch (e) {}
  }

  state.savedSpkDates = spkDates;
  state.savedItrDates = itrDates;
  updateSavedButtonsUI();
}

let autoSaveSpkTimer = null;
let autoSaveItrTimer = null;
let lastAutoSavedItrSignature = '';

function updateSavedButtonsUI() {
  const spkSaved = state.savedSpkDates.has(state.spkDate);
  const itrSaved = state.savedItrDates.has(state.spkDate);

  const btnSpk = document.getElementById('btnSaveSpkD1');
  if (btnSpk) {
    btnSpk.className = spkSaved ? 'btn btn-xs btn-saved' : 'btn btn-xs btn-glass-white';
    btnSpk.textContent = spkSaved ? 'SPK Tersimpan Otomatis' : 'Auto-Save SPK';
  }

  const btnItr = document.getElementById('btnSaveItrHistory');
  if (btnItr) {
    btnItr.className = itrSaved ? 'btn btn-saved-pill' : 'btn btn-dark-pill';
    btnItr.textContent = itrSaved ? 'ITR Tersimpan Otomatis' : 'Auto-Save ITR';
  }
}

async function performSaveSpk(silent = true) {
  const totalBox = Object.values(state.spkQuantities).reduce((a, b) => a + (Number(b) || 0), 0);
  if (!state.spkDate || totalBox <= 0) return;

  const btn = document.getElementById('btnSaveSpkD1');
  if (btn) btn.textContent = 'Menyimpan SPK...';

  try {
    const saved = JSON.parse(localStorage.getItem(LOCAL_SPK_D1_KEY) || '{}');
    saved[state.spkDate] = { ...state.spkQuantities };
    localStorage.setItem(LOCAL_SPK_D1_KEY, JSON.stringify(saved));
    if (window.location.protocol.startsWith('http')) {
      const items = Object.entries(state.spkQuantities).map(([varianKue, qtyBox]) => ({ varianKue, qtyBox }));
      await fetch('/api/spk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spkDate: state.spkDate, items })
      });
    }
    state.savedSpkDates.add(state.spkDate);
  } catch (e) {
    if (!silent) alert('Gagal menyimpan SPK: ' + e.message);
  } finally {
    updateSavedButtonsUI();
  }
}

function scheduleAutoSaveSpk() {
  if (autoSaveSpkTimer) clearTimeout(autoSaveSpkTimer);
  autoSaveSpkTimer = setTimeout(() => {
    performSaveSpk(true);
  }, 900);
}

function scheduleAutoSaveItr() {
  const totalBox = Object.values(state.spkQuantities).reduce((a, b) => a + (Number(b) || 0), 0);
  const needed = state.computedRows.filter((r) => Number(r.finalItr) > 0);
  if (!state.spkDate || totalBox <= 0 || needed.length === 0) return;

  const sig = `${state.spkDate}|${state.activeBomVersionId}|${state.prdDate}|${state.wrhDate}|${totalBox}|${needed
    .map((r) => `${r.kodeSap}:${r.finalItr}:${r.bulky}`)
    .join(',')}`;
  if (sig === lastAutoSavedItrSignature) return;

  if (autoSaveItrTimer) clearTimeout(autoSaveItrTimer);
  autoSaveItrTimer = setTimeout(() => {
    lastAutoSavedItrSignature = sig;
    saveCurrentItrHistory(true);
  }, 1200);
}

function loadFinalOverrides() {
  try {
    state.finalOverrides = JSON.parse(localStorage.getItem(LOCAL_FINALS_KEY) || '{}');
  } catch (e) {
    state.finalOverrides = {};
  }
  if (window.location.protocol.startsWith('http')) {
    fetch('/api/actuals')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.ok && data.actuals) {
          state.finalOverrides = { ...state.finalOverrides, ...data.actuals };
          renderTable();
        }
      })
      .catch(() => {});
  }
}

async function saveFinalOverride(kodeSap, value) {
  const key = getFinalOverrideKey(kodeSap);
  if (value === '' || value === null) {
    delete state.finalOverrides[key];
  } else {
    state.finalOverrides[key] = value;
  }
  try {
    localStorage.setItem(LOCAL_FINALS_KEY, JSON.stringify(state.finalOverrides));
  } catch (e) {}

  if (window.location.protocol.startsWith('http')) {
    try {
      await fetch('/api/actuals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spkDate: `${state.spkDate}_BOM${state.activeBomVersionId}`,
          kodeSap,
          actualVal: value === null ? '' : String(value)
        })
      });
    } catch (e) {}
  }
}

function renderSpkGrid() {
  const grid = document.getElementById('spkVariantsGrid');
  if (!grid) return;

  const variants = Object.keys(state.spkQuantities).length > 0 ? Object.keys(state.spkQuantities) : DEFAULT_VARIANTS;
  let totalBoxes = 0;

  grid.innerHTML = variants
    .map((v, idx) => {
      const qty = Number(state.spkQuantities[v]) || 0;
      totalBoxes += qty;
      return `
        <div class="spk-variant-card ${qty > 0 ? 'active-spk' : ''}">
          <label class="spk-variant-name" for="spkInp_${idx}">${v}</label>
          <div class="spk-variant-input-wrap">
            <input id="spkInp_${idx}" type="number" min="0" step="1" class="spk-variant-input" data-variant="${v}" value="${qty}" />
            <span class="spk-variant-unit">BOX</span>
          </div>
        </div>
      `;
    })
    .join('');

  document.getElementById('totalSpkBoxes').textContent = `${formatNum(totalBoxes, 0)} Box`;

  grid.querySelectorAll('.spk-variant-input').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      const v = e.target.getAttribute('data-variant');
      const val = parseFloat(e.target.value);
      state.spkQuantities[v] = isNaN(val) || val < 0 ? 0 : val;
      e.target.closest('.spk-variant-card')?.classList.toggle('active-spk', state.spkQuantities[v] > 0);
      const sum = Object.values(state.spkQuantities).reduce((a, b) => a + (Number(b) || 0), 0);
      document.getElementById('totalSpkBoxes').textContent = `${formatNum(sum, 0)} Box`;
      recalculateAndRender();
      scheduleAutoSaveSpk();
    });
  });

  applyAppConfig();
}

function getCategoryFromSap(kodeSap) {
  const k = String(kodeSap || '').toUpperCase();
  if (k.startsWith('RM')) return 'RM';
  if (k.startsWith('PM')) return 'PM';
  if (k.startsWith('PP')) return 'PP';
  if (k.startsWith('LV')) return 'LV';
  return 'OTHER';
}

function normalizeMaterialTokens(str) {
  return String(str || '')
    .toUpperCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function editDistanceAtMostOne(a, b) {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la < 4 || lb < 4) return false;
  let i = 0;
  let j = 0;
  let diff = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      diff++;
      if (diff > 1) return false;
      if (la > lb) i++;
      else if (lb > la) j++;
      else {
        i++;
        j++;
      }
    }
  }
  if (i < la || j < lb) diff++;
  return diff <= 1;
}

function tokensMatchSmart(tokensA, tokensB) {
  if (tokensA.length === 0 || tokensA.length !== tokensB.length) return false;
  const used = new Array(tokensB.length).fill(false);
  for (const ta of tokensA) {
    let idx = tokensB.findIndex((tb, k) => !used[k] && tb === ta);
    if (idx === -1) {
      idx = tokensB.findIndex((tb, k) => !used[k] && editDistanceAtMostOne(ta, tb));
    }
    if (idx === -1) return false;
    used[idx] = true;
  }
  return true;
}

const LOCAL_SAP_CATALOG_KEY = 'agrinesia_sap_catalog_v1';
const KNOWN_BOM_SAP_MAP = {
  'LAKBAN SAFETY SEAL': 'AP00052A',
  GLUESTICK: 'GL',
  'DORSLAGH CKT CHIFFON': 'PM00400',
  'KAKAO BUBUK COKELAT (1000A)': 'RM00002',
  'BOX CKT CHIFFON RAMPAH': 'PM00398',
  'BUBUK KAYU MANIS': 'RM00152'
};

function loadKnownSapCatalog() {
  try {
    return { ...KNOWN_BOM_SAP_MAP, ...JSON.parse(localStorage.getItem(LOCAL_SAP_CATALOG_KEY) || '{}') };
  } catch (e) {
    return { ...KNOWN_BOM_SAP_MAP };
  }
}

function saveKnownSapCatalogEntries(entries) {
  try {
    const cur = loadKnownSapCatalog();
    let changed = false;
    entries.forEach(({ nama, kodeSap }) => {
      const n = String(nama || '').trim().toUpperCase();
      const k = String(kodeSap || '').trim().toUpperCase();
      if (n && k && cur[n] !== k) {
        cur[n] = k;
        changed = true;
      }
    });
    if (changed) localStorage.setItem(LOCAL_SAP_CATALOG_KEY, JSON.stringify(cur));
  } catch (e) {}
}

function resolveBomNameToSap(bomKey, masterItems) {
  // 1. Exact SAP code di WHS / PRD
  if (state.wrhMetaMap[bomKey]) return state.wrhMetaMap[bomKey];
  if (state.prdStockMap.hasOwnProperty(bomKey)) return { kodeSap: bomKey, nama: bomKey };

  // 2. Exact nama di WHS / PRD
  if (state.wrhNameMap[bomKey]) return state.wrhNameMap[bomKey];
  if (state.prdNameMap[bomKey]) return state.prdNameMap[bomKey];

  // 3. Katalog SAP tetap + hasil belajar dari WHS/PRD sebelumnya
  const catalog = loadKnownSapCatalog();
  if (catalog[bomKey]) return { kodeSap: catalog[bomKey], nama: bomKey };

  // 4. Smart token match (abaikan isi tanda kurung, urutan kata, dan typo 1 huruf)
  const bomTokens = normalizeMaterialTokens(bomKey);
  if (bomTokens.length === 0) return null;

  const candidates = [
    ...masterItems.map((m) => ({ kodeSap: m.kodeSap.toUpperCase(), nama: m.bahanBaku.toUpperCase() })),
    ...Object.values(state.wrhMetaMap),
    ...Object.values(state.prdNameMap),
    ...Object.entries(catalog).map(([nama, kodeSap]) => ({ kodeSap, nama }))
  ];

  for (const cand of candidates) {
    if (!cand || !cand.kodeSap || !cand.nama) continue;
    const candTokens = normalizeMaterialTokens(cand.nama);
    if (tokensMatchSmart(bomTokens, candTokens)) {
      return cand;
    }
  }
  return null;
}

function buildAllRmpmCatalogItems() {
  // Gabungkan Master RMPM + semua material yang ada di BOM (meski belum ada di Master/PRD/WHS)
  const itemBySap = new Map();
  const coveredName = new Set();
  const combinedItems = state.masterItems.map((item) => {
    const cloned = { ...item, bomAliases: [] };
    itemBySap.set(cloned.kodeSap.toUpperCase(), cloned);
    coveredName.add(cloned.bahanBaku.toUpperCase());
    return cloned;
  });

  const extraAdded = new Set();
  let extraCounter = 1;
  state.bomList.forEach((b) => {
    const bomKey = String(b.bahanBaku || '').trim().toUpperCase();
    if (!bomKey || itemBySap.has(bomKey) || coveredName.has(bomKey) || extraAdded.has(bomKey)) return;

    // Cocokkan nama material BOM ke Kode Material (SAP) dari referensi Master/WHS/PRD
    const matched = resolveBomNameToSap(bomKey, state.masterItems);
    const resolvedSap =
      matched?.kodeSap ||
      (/^[A-Z]{2,3}\d{3,}/.test(bomKey) ? bomKey : `BOM-${String(extraCounter++).padStart(3, '0')}`);
    const resolvedName = matched?.nama && matched.kodeSap === bomKey ? matched.nama : bomKey;

    const existingBySap = itemBySap.get(resolvedSap.toUpperCase());
    if (existingBySap) {
      if (!existingBySap.bomAliases.includes(bomKey)) existingBySap.bomAliases.push(bomKey);
      extraAdded.add(bomKey);
      return;
    }

    extraAdded.add(bomKey);
    const newItem = {
      kodeSap: resolvedSap,
      bahanBaku: resolvedName,
      bomAliases: [bomKey],
      satuan: b.satuan || 'KG',
      bulky: 1,
      category: getCategoryFromSap(resolvedSap),
      fromBomOnly: true
    };
    itemBySap.set(resolvedSap.toUpperCase(), newItem);
    coveredName.add(resolvedName.toUpperCase());
    combinedItems.push(newItem);
  });

  return combinedItems;
}

function recalculateAndRender() {
  const rmpmSettings = state.appConfig.rmpmSettings || {};
  const combinedItems = buildAllRmpmCatalogItems().filter((item) => {
    const cfg = rmpmSettings[item.kodeSap.toUpperCase()];
    return cfg ? cfg.enabled !== false : true;
  });

  state.computedRows = combinedItems.map((item, idx) => {
    const keySap = item.kodeSap.toUpperCase();
    const keyName = item.bahanBaku.toUpperCase();
    const aliases = item.bomAliases || [];

    const matchingBom = state.bomList.filter(
      (b) => b.bahanBaku === keyName || b.bahanBaku === keySap || aliases.includes(b.bahanBaku)
    );
    let totalKebutuhan = 0;
    const bomBreakdown = [];

    matchingBom.forEach((b) => {
      const spkBoxes = Number(state.spkQuantities[b.varianKue]) || 0;
      const subTotal = b.qtyPerBox * spkBoxes;
      totalKebutuhan += subTotal;
      bomBreakdown.push({ varianKue: b.varianKue, qtyPerBox: b.qtyPerBox, spkBoxes, subTotal });
    });

    // Pengambilan stok PRD dan WHS murni berpatokan pada Kode Material (Kode SAP)
    const hasPrdItem = state.prdAvailable && state.prdStockMap.hasOwnProperty(keySap);
    const hasWrhItem = state.wrhAvailable && state.wrhStockMap.hasOwnProperty(keySap);
    const stokProduksi = hasPrdItem ? state.prdStockMap[keySap] : 0;
    const stokGudang = hasWrhItem ? state.wrhStockMap[keySap] : 0;

    const bulkyKey = getBulkyOverrideKey(keySap);
    const hasCustomBulky = state.finalOverrides.hasOwnProperty(bulkyKey) && Number(state.finalOverrides[bulkyKey]) > 0;
    const adminDefaultBulky = Number(rmpmSettings[keySap]?.defaultBulky) || 0;
    const defaultBulky = adminDefaultBulky > 0 ? adminDefaultBulky : state.prdBulkyMap[keySap] || item.bulky || 1;
    const bulky = hasCustomBulky ? Number(state.finalOverrides[bulkyKey]) : defaultBulky;

    const selisih = stokProduksi - totalKebutuhan;
    const perluItr = selisih < -1e-9 ? ceilingToMultiple(-selisih, bulky) : 0;

    const overrideKey = getFinalOverrideKey(keySap);
    const hasCustomFinal = state.finalOverrides.hasOwnProperty(overrideKey) && state.finalOverrides[overrideKey] !== '';
    const finalItr = hasCustomFinal ? Number(state.finalOverrides[overrideKey]) : perluItr;

    const needItr = finalItr > 0;
    const wrhShort = state.wrhAvailable && needItr && stokGudang < finalItr;

    return {
      index: idx + 1,
      kodeSap: item.kodeSap,
      bahanBaku: item.bahanBaku,
      satuan: item.satuan,
      category: item.category,
      totalKebutuhan,
      stokProduksi,
      stokGudang,
      hasPrdItem,
      hasWrhItem,
      selisih,
      bulky,
      hasCustomBulky,
      perluItr,
      finalItr,
      hasCustomFinal,
      needItr,
      wrhShort,
      bomBreakdown
    };
  });

  document.getElementById('countAll').textContent = state.computedRows.length;
  document.getElementById('countNeedItr').textContent = state.computedRows.filter((r) => r.needItr).length;
  document.getElementById('countSafe').textContent = state.computedRows.filter((r) => !r.needItr).length;
  document.getElementById('countWrhShort').textContent = state.computedRows.filter((r) => r.wrhShort).length;

  renderTable();
  scheduleAutoSaveItr();
}

function getFilteredRows() {
  let rows = [...state.computedRows];
  if (state.activeFilter === 'need_itr') rows = rows.filter((r) => r.needItr);
  else if (state.activeFilter === 'safe') rows = rows.filter((r) => !r.needItr);
  else if (state.activeFilter === 'wrh_short') rows = rows.filter((r) => r.wrhShort);

  if (state.categoryFilter !== 'ALL') rows = rows.filter((r) => r.category === state.categoryFilter);

  if (state.searchQuery.trim()) {
    const q = state.searchQuery.trim().toLowerCase();
    rows = rows.filter((r) => r.kodeSap.toLowerCase().includes(q) || r.bahanBaku.toLowerCase().includes(q));
  }

  if (state.sortField !== 'default') {
    const f = state.sortField;
    const dir = state.sortAsc ? 1 : -1;
    rows.sort((a, b) => (typeof a[f] === 'string' ? a[f].localeCompare(b[f]) * dir : (a[f] - b[f]) * dir));
  }
  return rows;
}

function renderTable() {
  const tbody = document.getElementById('rmpmTableBody');
  const rows = getFilteredRows();

  const activeVer = state.bomVersions.find((v) => Number(v.id) === state.activeBomVersionId);
  const printMeta = document.getElementById('printMetaInfo');
  if (printMeta) {
    printMeta.textContent = `SPK: ${formatIsoReadable(state.spkDate)} | BOM: ${activeVer?.name || 'BOM 1'} | Stock PRD: ${formatIsoReadable(state.prdDate)} | Stock WHS: ${formatIsoReadable(state.wrhDate)}`;
  }

  if (rows.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="12" class="empty-state">
          <div>Tidak ada bahan baku yang sesuai filter saat ini.</div>
          <div class="state-actions">
            <button type="button" id="btnResetFilters" class="btn btn-sm btn-outline">Reset Filter</button>
          </div>
        </td>
      </tr>
    `;
    document.getElementById('btnResetFilters')?.addEventListener('click', () => {
      state.activeFilter = 'all';
      state.categoryFilter = 'ALL';
      state.searchQuery = '';
      document.getElementById('searchInput').value = '';
      document.getElementById('categoryFilter').value = 'ALL';
      document.querySelectorAll('.filter-tab').forEach((t) => {
        const isAll = t.getAttribute('data-filter') === 'all';
        t.classList.toggle('active', isAll);
        t.setAttribute('aria-selected', String(isAll));
      });
      renderTable();
    });
    return;
  }

  const banner = document.getElementById('stockMissingBanner');
  if (banner) {
    const missingParts = [];
    if (!state.prdAvailable) missingParts.push(`Stock PRD (${formatIsoReadable(state.prdDate)})`);
    if (!state.wrhAvailable) missingParts.push(`Stock WHS (${formatIsoReadable(state.wrhDate)})`);
    if (missingParts.length > 0 && state.computedRows.length > 0) {
      banner.textContent = `Perhatian: Data ${missingParts.join(' dan ')} belum tersedia. Pilih tanggal lain yang sudah memiliki data SO.`;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  tbody.innerHTML = rows
    .map((r, i) => {
      const selClass = r.selisih < -1e-9 ? 'val-negative' : 'val-positive';
      const selPrefix = r.selisih > 0 ? '+' : '';
      const saranHtml = r.perluItr > 0 ? `<span class="itr-highlight">${formatNum(r.perluItr, 2)}</span>` : `<span class="itr-zero">0</span>`;
      const statusHtml = r.wrhShort
        ? `<span class="status-badge status-wrh-warn">WHS Kurang</span>`
        : r.needItr
          ? `<span class="status-badge status-need-itr">Perlu ITR</span>`
          : `<span class="status-badge status-safe">Stok Aman</span>`;
      const prdCellHtml = state.prdAvailable
        ? formatNum(r.stokProduksi, 2)
        : `<span class="missing-val">Belum ada</span>`;
      const wrhCellHtml = state.wrhAvailable
        ? formatNum(r.stokGudang, 2)
        : `<span class="missing-val">Belum ada</span>`;

      return `
        <tr class="${r.needItr ? 'row-need-itr' : 'print-hide-zero'}">
          <td class="col-no">${i + 1}</td>
          <td><span class="sap-code sap-${r.category}">${r.kodeSap}</span></td>
          <td>
            <button type="button" class="material-btn" data-sap="${r.kodeSap}">
              <span>${r.bahanBaku}</span>
              <span class="bom-hint">${r.bomBreakdown.length} resep</span>
            </button>
          </td>
          <td><span class="uom-badge">${r.satuan}</span></td>
          <td class="col-num">${formatNum(r.totalKebutuhan, 3)}</td>
          <td class="col-num">${prdCellHtml}</td>
          <td class="col-num">${wrhCellHtml}</td>
          <td class="col-num no-print ${selClass}">${selPrefix}${formatNum(r.selisih, 2)}</td>
          <td class="col-num">
            <input
              type="number"
              step="any"
              min="0.001"
              class="bulky-input ${r.hasCustomBulky ? 'is-adjusted' : ''}"
              data-sap="${r.kodeSap}"
              aria-label="Bulky untuk ${r.bahanBaku}"
              value="${r.bulky}"
            />
          </td>
          <td class="col-num no-print">${saranHtml}</td>
          <td class="col-num col-final-cell">
            <input
              type="number"
              step="any"
              min="0"
              class="final-itr-input ${r.hasCustomFinal ? 'is-adjusted' : ''}"
              data-sap="${r.kodeSap}"
              aria-label="Final ITR untuk ${r.bahanBaku}"
              value="${r.finalItr}"
            />
          </td>
          <td class="no-print">${statusHtml}</td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('.material-btn').forEach((btn) => {
    btn.addEventListener('click', () => openBomDetailModal(btn.getAttribute('data-sap')));
  });

  tbody.querySelectorAll('.bulky-input').forEach((inp) => {
    inp.addEventListener('change', async (e) => {
      const sap = e.target.getAttribute('data-sap');
      const raw = e.target.value.trim();
      const val = raw === '' ? '' : parseFloat(raw);
      await saveBulkyOverride(sap, val);
      recalculateAndRender();
    });
  });

  tbody.querySelectorAll('.final-itr-input').forEach((inp) => {
    inp.addEventListener('change', async (e) => {
      const sap = e.target.getAttribute('data-sap');
      const raw = e.target.value.trim();
      const val = raw === '' ? '' : Math.max(0, parseFloat(raw) || 0);
      await saveFinalOverride(sap, val);
      recalculateAndRender();
    });
  });

  applyAppConfig();
}

function openBomDetailModal(kodeSap) {
  const row = state.computedRows.find((r) => r.kodeSap === kodeSap);
  if (!row) return;
  const activeVer = state.bomVersions.find((v) => Number(v.id) === state.activeBomVersionId);
  document.getElementById('modalSapBadge').textContent = `${row.kodeSap} | ${row.satuan}`;
  document.getElementById('modalMaterialTitle').textContent = row.bahanBaku;
  document.getElementById('modalSubtitle').textContent = `Versi ${activeVer?.name || 'BOM 1'} pada SPK ${formatIsoReadable(state.spkDate)}:`;

  const tbody = document.getElementById('modalBomBody');
  tbody.innerHTML =
    row.bomBreakdown.length === 0
      ? `<tr><td colspan="4" class="empty-state">Tidak ada resep pada versi BOM ini.</td></tr>`
      : row.bomBreakdown
          .map(
            (b) => `
            <tr>
              <td><strong>${b.varianKue}</strong></td>
              <td class="text-right">${formatNum(b.qtyPerBox, 6)}</td>
              <td class="text-right">${formatNum(b.spkBoxes, 0)} Box</td>
              <td class="text-right"><strong>${formatNum(b.subTotal, 3)} ${row.satuan}</strong></td>
            </tr>
          `
          )
          .join('');
  document.getElementById('modalTotalKebutuhan').textContent = `${formatNum(row.totalKebutuhan, 3)} ${row.satuan}`;
  document.getElementById('bomModal').classList.remove('hidden');
}

async function copyColumnForSap(mode, triggerBtn) {
  const rows = getFilteredRows();
  if (rows.length === 0) {
    alert('Tidak ada baris data pada filter saat ini untuk disalin.');
    return;
  }

  let text = '';
  if (mode === 'sap') {
    text = rows.map((r) => r.kodeSap).join('\n');
  } else if (mode === 'itr') {
    text = rows.map((r) => String(r.finalItr)).join('\n');
  } else {
    text = rows.map((r) => `${r.kodeSap}\t${r.finalItr}`).join('\n');
  }

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }

    if (triggerBtn && triggerBtn.classList.contains('btn-copy-pill')) {
      const origHtml = triggerBtn.innerHTML;
      triggerBtn.classList.add('is-copied');
      triggerBtn.textContent = `Tersalin (${rows.length})`;
      setTimeout(() => {
        triggerBtn.classList.remove('is-copied');
        triggerBtn.innerHTML = origHtml;
      }, 1800);
    } else if (triggerBtn) {
      const origTitle = triggerBtn.title;
      triggerBtn.style.background = '#2f604e';
      triggerBtn.style.color = '#ffffff';
      triggerBtn.title = `Tersalin ${rows.length} baris!`;
      setTimeout(() => {
        triggerBtn.style.background = '';
        triggerBtn.style.color = '';
        triggerBtn.title = origTitle;
      }, 1500);
    }
  } catch (err) {
    alert('Gagal menyalin ke clipboard: ' + err.message);
  }
}

function exportCsv() {
  const rows = getFilteredRows();
  const activeVer = state.bomVersions.find((v) => Number(v.id) === state.activeBomVersionId);
  const headers = ['No', 'Kode SAP', 'Bahan Baku', 'Satuan', 'Kebutuhan', 'Stock PRD', 'Stock WHS', 'Selisih', 'Bulky', 'Saran ITR', 'Final ITR', 'Status'];
  const lines = [
    `"AGRINESIA MAKASSAR - FINAL ITR RMPM","","","","","","","","","","",""`,
    `"Tanggal SPK","${state.spkDate}","Versi BOM","${activeVer?.name || 'BOM 1'}","Stock PRD","${state.prdDate}","Stock WHS","${state.wrhDate}","","","",""`,
    headers.map((h) => `"${h}"`).join(','),
    ...rows.map((r, i) => {
      const st = r.wrhShort ? 'WHS Kurang' : r.needItr ? 'Perlu ITR' : 'Stok Aman';
      return [i + 1, `"${r.kodeSap}"`, `"${r.bahanBaku}"`, `"${r.satuan}"`, r.totalKebutuhan.toFixed(3), r.stokProduksi.toFixed(2), r.stokGudang.toFixed(2), r.selisih.toFixed(2), r.bulky, r.perluItr, r.finalItr, `"${st}"`].join(',');
    })
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Final_ITR_Agrinesia_${state.spkDate}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// =========================================================
// 4. MODAL KELOLA MULTI-BOM (BOM 1, BOM 2, DST.)
// =========================================================
function showBomFeedback(msg, isError = false) {
  const box = document.getElementById('bomFeedback');
  if (!box) return;
  box.textContent = msg;
  box.className = `auth-feedback ${isError ? 'is-error' : 'is-success'}`;
  box.classList.remove('hidden');
}

function renderBomDbModalTable() {
  const variantFilter = document.getElementById('bomDbVariantFilter').value;
  const q = (document.getElementById('bomDbSearch').value || '').trim().toLowerCase();
  const activeVer = state.bomVersions.find((v) => Number(v.id) === state.activeBomVersionId);
  document.getElementById('bomDbSourceBadge').textContent = `${activeVer?.name || 'BOM 1'} | ${state.bomList.length} resep`;

  const filtered = state.bomList.filter((item) => {
    if (variantFilter !== 'ALL' && item.varianKue !== variantFilter) return false;
    if (q && !item.bahanBaku.toLowerCase().includes(q) && !item.varianKue.toLowerCase().includes(q)) return false;
    return true;
  });

  const tbody = document.getElementById('bomDbTableBody');
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">Belum ada resep di versi BOM ini.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map(
      (b, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${b.varianKue}</strong></td>
        <td><span class="sap-code">${b.bahanBaku}</span></td>
        <td>${b.satuan}</td>
        <td class="text-right">
          <input type="number" step="any" min="0.000001" class="bom-qty-inline js-edit-bom-qty" data-id="${b.id}" value="${b.qtyPerBox}" aria-label="Qty per Box ${b.bahanBaku}" />
        </td>
        <td class="text-right">
          <button type="button" class="btn btn-sm btn-ghost js-del-bom" data-id="${b.id}">Hapus</button>
        </td>
      </tr>
    `
    )
    .join('');

  tbody.querySelectorAll('.js-edit-bom-qty').forEach((inp) => {
    inp.addEventListener('change', async () => {
      const id = Number(inp.getAttribute('data-id'));
      const newQty = parseFloat(inp.value);
      const item = state.bomList.find((x) => Number(x.id) === id);
      if (!item || isNaN(newQty) || newQty <= 0) {
        if (item) inp.value = item.qtyPerBox;
        return;
      }
      try {
        if (state.d1Bound && window.location.protocol.startsWith('http')) {
          const resp = await fetch('/api/bom', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id,
              versionId: state.activeBomVersionId,
              varianKue: item.varianKue,
              bahanBaku: item.bahanBaku,
              satuan: item.satuan,
              qtyPerBox: newQty
            })
          });
          const data = await resp.json();
          if (!data.ok) throw new Error(data.error || 'Gagal update Qty BOM');
          await loadBomForVersion(state.activeBomVersionId);
        } else {
          item.qtyPerBox = newQty;
          const localMap = getLocalBomItemsMap();
          localMap[state.activeBomVersionId] = state.bomList;
          saveLocalBomItemsMap(localMap);
          recalculateAndRender();
        }
        showBomFeedback(`Qty ${item.bahanBaku} (${item.varianKue}) diperbarui ke ${formatNum(newQty, 6)}.`);
      } catch (err) {
        showBomFeedback(err.message, true);
      }
    });
  });

  tbody.querySelectorAll('.js-del-bom').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-id'));
      try {
        if (state.d1Bound && window.location.protocol.startsWith('http')) {
          const resp = await fetch(`/api/bom?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
          const data = await resp.json();
          if (!data.ok) throw new Error(data.error || 'Gagal hapus');
          await loadBomVersions();
          await loadBomForVersion(state.activeBomVersionId);
        } else {
          state.bomList = state.bomList.filter((b) => Number(b.id) !== id);
          const localMap = getLocalBomItemsMap();
          localMap[state.activeBomVersionId] = state.bomList;
          saveLocalBomItemsMap(localMap);
          recalculateAndRender();
        }
        renderBomDbModalTable();
      } catch (err) {
        showBomFeedback(err.message, true);
      }
    });
  });
}

function openBomDbModal() {
  document.getElementById('bomFeedback')?.classList.add('hidden');
  renderBomVersionDropdowns();
  document.getElementById('bomModalVersionSelect').value = String(state.activeBomVersionId);

  const selectVar = document.getElementById('bomDbVariantFilter');
  const uniqueVars = [...new Set(state.bomList.map((b) => b.varianKue))].sort();
  selectVar.innerHTML = `<option value="ALL">Semua Varian Kue (${uniqueVars.length})</option>`;
  uniqueVars.forEach((v) => {
    const opt = document.createElement('option');
    opt.value = v;
    opt.textContent = v;
    selectVar.appendChild(opt);
  });

  renderBomDbModalTable();
  document.getElementById('bomDbModal').classList.remove('hidden');
}

// =========================================================
// 4B. PURE WEB BOM IMPORT (EXCEL / CSV / GOOGLE SPREADSHEET) & DOWNLOAD FORMAT
// =========================================================
function downloadBomTemplateExcel() {
  const sampleRows = [
    ['Varian Kue', 'Bahan Baku / Kode SAP', 'Satuan', 'Qty per Box'],
    ['LAPIS TRIPLE CHOCOLATE', 'MINYAK NABATI', 'LITER', 0.0365],
    ['LAPIS TRIPLE CHOCOLATE', 'TEPUNG TERIGU', 'KG', 0.042],
    ['LAPIS KEJU', 'KEJU CHEDDAR GRADE B', 'KG', 0.025],
    ['LAPIS BROWNIES', 'BOX CKT BROWNIES', 'PCS', 1]
  ];

  if (typeof window.XLSX !== 'undefined') {
    const ws = window.XLSX.utils.aoa_to_sheet(sampleRows);
    ws['!cols'] = [{ wch: 26 }, { wch: 28 }, { wch: 12 }, { wch: 15 }];
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, 'BOM');
    window.XLSX.writeFile(wb, 'Format_Import_BOM_Agrinesia.xlsx');
    return;
  }

  // Fallback CSV jika library Excel offline
  const lines = sampleRows.map((r) => r.join(','));
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Format_Import_BOM_Agrinesia.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function exportActiveBomExcel() {
  const activeVer = state.bomVersions.find((v) => Number(v.id) === state.activeBomVersionId);
  const safeName = (activeVer?.name || `BOM_${state.activeBomVersionId}`).replace(/[^a-zA-Z0-9_-]+/g, '_');
  const rows = [
    ['Varian Kue', 'Bahan Baku / Kode SAP', 'Satuan', 'Qty per Box'],
    ...state.bomList.map((b) => [b.varianKue, b.bahanBaku, b.satuan, b.qtyPerBox])
  ];

  if (typeof window.XLSX !== 'undefined') {
    const ws = window.XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 26 }, { wch: 30 }, { wch: 10 }, { wch: 14 }];
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, 'BOM');
    window.XLSX.writeFile(wb, `${safeName}.xlsx`);
    return;
  }

  const lines = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function parseBomNumber(raw) {
  if (typeof raw === 'number' && !isNaN(raw)) return raw;
  let qtyRaw = String(raw ?? '').trim();
  if (!qtyRaw) return NaN;
  if (qtyRaw.includes(',') && !qtyRaw.includes('.')) {
    qtyRaw = qtyRaw.replace(',', '.');
  } else if (qtyRaw.includes(',') && qtyRaw.includes('.')) {
    qtyRaw = qtyRaw.lastIndexOf(',') > qtyRaw.lastIndexOf('.') ? qtyRaw.replace(/\./g, '').replace(',', '.') : qtyRaw.replace(/,/g, '');
  }
  return parseFloat(qtyRaw);
}

function parseBomMatrixRows(matrix) {
  if (!Array.isArray(matrix) || matrix.length === 0) return [];

  let colVar = 0;
  let colMat = 1;
  let colSat = 2;
  let colQty = 3;
  let startRow = 0;

  // Deteksi header otomatis (mendukung tambahan kolom No atau urutan kolom fleksibel)
  for (let r = 0; r < Math.min(matrix.length, 5); r++) {
    const row = (matrix[r] || []).map((c) => String(c ?? '').trim().toUpperCase());
    const idxVar = row.findIndex((h) => h.includes('VARIAN') || h.includes('PRODUK') || h.includes('CAKE'));
    const idxMat = row.findIndex((h) => h.includes('BAHAN') || h.includes('MATERIAL') || h.includes('KODE SAP') || h.includes('RMPM'));
    const idxQty = row.findIndex((h) => h.includes('QTY') || h.includes('GRAMASI') || h.includes('PER BOX') || h.includes('KEBUTUHAN'));
    const idxSat = row.findIndex((h) => h.includes('SATUAN') || h.includes('UOM') || h === 'UNIT');

    if (idxVar !== -1 && idxMat !== -1 && idxQty !== -1) {
      colVar = idxVar;
      colMat = idxMat;
      colQty = idxQty;
      colSat = idxSat !== -1 ? idxSat : -1;
      startRow = r + 1;
      break;
    }
  }

  const parsed = [];
  for (let r = startRow; r < matrix.length; r++) {
    const cols = matrix[r] || [];
    const vk = String(cols[colVar] ?? '').trim().toUpperCase();
    const bb = String(cols[colMat] ?? '').trim().toUpperCase();
    const sat = colSat >= 0 ? String(cols[colSat] ?? '').trim().toUpperCase() || 'KG' : 'KG';
    const qtyRaw = cols[colQty];

    if (r === 0 && (vk.includes('VARIAN') || bb.includes('BAHAN') || String(qtyRaw ?? '').toUpperCase().includes('QTY'))) {
      continue;
    }
    const qtyPerBox = parseBomNumber(qtyRaw);
    if (vk && bb && !isNaN(qtyPerBox) && qtyPerBox > 0) {
      parsed.push({ varianKue: vk, bahanBaku: bb, satuan: sat, qtyPerBox });
    }
  }
  return parsed;
}

function parseBomCsvText(text) {
  const cleanText = String(text || '').replace(/^\uFEFF/, '');
  const lines = cleanText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];

  const firstLine = lines[0];
  const delimiter = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';

  function splitRow(line) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  return parseBomMatrixRows(lines.map(splitRow));
}

function fetchBomFromGoogleSheetUrl(rawUrl, optionalSheetName = '') {
  const trimmed = String(rawUrl || '').trim();
  const idMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/) || (/^[a-zA-Z0-9-_]{25,}$/.test(trimmed) ? [null, trimmed] : null);
  if (!idMatch) {
    return Promise.reject(new Error('Link Google Spreadsheet tidak valid.'));
  }
  const spreadsheetId = idMatch[1];
  const gidMatch = trimmed.match(/[?&#]gid=(\d+)/);
  const gid = gidMatch ? gidMatch[1] : '';
  const tabName = String(optionalSheetName || '').trim();

  return new Promise((resolve, reject) => {
    const callbackName = `__gvizBom_${Date.now()}_${++jsonpCounter}`;
    const script = document.createElement('script');
    let timer = null;

    function cleanup() {
      if (timer) clearTimeout(timer);
      delete window[callbackName];
      if (script.parentNode) script.parentNode.removeChild(script);
    }

    window[callbackName] = function (response) {
      cleanup();
      if (!response || response.status === 'error') {
        const msg = response?.errors?.[0]?.detailed_message || 'Google Spreadsheet tidak dapat diakses. Pastikan akses berbagi sudah Publik (Viewer).';
        reject(new Error(msg));
        return;
      }
      const table = response.table;
      const matrix = [];
      if (table?.cols?.some((c) => c && c.label)) {
        matrix.push(table.cols.map((c) => (c?.label || '').trim()));
      }
      (table?.rows || []).forEach((row) => {
        matrix.push(
          (row.c || []).map((cell) => {
            if (!cell) return '';
            if (cell.v !== null && cell.v !== undefined) return cell.v;
            return cell.f || '';
          })
        );
      });
      resolve(matrix);
    };

    timer = setTimeout(() => {
      cleanup();
      reject(new Error('Timeout membaca Google Spreadsheet.'));
    }, 15000);

    const tqx = `responseHandler:${callbackName}`;
    let url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=${encodeURIComponent(tqx)}`;
    if (tabName) url += `&sheet=${encodeURIComponent(tabName)}`;
    else if (gid) url += `&gid=${encodeURIComponent(gid)}`;
    url += `&_=${Date.now()}`;

    script.src = url;
    script.onerror = () => {
      cleanup();
      reject(new Error('Gagal mengakses Google Spreadsheet. Pastikan link benar dan akses sudah Viewer.'));
    };
    document.head.appendChild(script);
  });
}

async function importBomItemsToActiveVersion(items, sourceLabel) {
  if (!items || items.length === 0) {
    throw new Error('Tidak ditemukan baris BOM valid (pastikan ada kolom Varian Kue, Bahan Baku, Satuan, dan Qty per Box).');
  }
  const replaceAll = document.getElementById('chkReplaceBomImport')?.checked !== false;

  if (state.d1Bound && window.location.protocol.startsWith('http')) {
    const resp = await fetch('/api/bom/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ versionId: state.activeBomVersionId, replaceAll, items })
    });
    const data = await resp.json();
    if (!data.ok) throw new Error(data.error || 'Gagal import BOM ke database.');
    await loadBomVersions();
    await loadBomForVersion(state.activeBomVersionId);
  } else {
    const localMap = getLocalBomItemsMap();
    const existing = replaceAll ? [] : localMap[state.activeBomVersionId] || [...state.bomList];
    const nextList = [...existing, ...items.map((it, idx) => ({ id: Date.now() + idx, ...it }))];
    localMap[state.activeBomVersionId] = nextList;
    saveLocalBomItemsMap(localMap);
    state.bomList = nextList;
    recalculateAndRender();
  }
  openBomDbModal();
  showBomFeedback(`Berhasil import ${items.length} baris resep dari ${sourceLabel}.`);
}

function showHistoryFeedback(msg, isError = false) {
  const box = document.getElementById('historyFeedback');
  if (!box) return;
  box.textContent = msg;
  box.className = `auth-feedback ${isError ? 'is-error' : 'is-success'}`;
  box.classList.remove('hidden');
}

function getLocalItrHistory() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_ITR_HISTORY_KEY) || '[]');
  } catch (e) {
    return [];
  }
}

function saveLocalItrHistory(list) {
  try {
    localStorage.setItem(LOCAL_ITR_HISTORY_KEY, JSON.stringify(list));
  } catch (e) {}
}

async function saveCurrentItrHistory(silent = false) {
  const activeVer = state.bomVersions.find((v) => Number(v.id) === state.activeBomVersionId);
  const bomName = activeVer ? activeVer.name : `BOM ${state.activeBomVersionId}`;
  const createdBy = state.currentUser?.fullName || 'User';

  const items = state.computedRows.map((r) => ({
    kodeSap: r.kodeSap,
    bahanBaku: r.bahanBaku,
    satuan: r.satuan,
    totalKebutuhan: Number(r.totalKebutuhan.toFixed(3)),
    stokProduksi: Number(r.stokProduksi.toFixed(2)),
    stokGudang: Number(r.stokGudang.toFixed(2)),
    bulky: r.bulky,
    perluItr: r.perluItr,
    finalItr: r.finalItr
  }));

  const needItrCount = items.filter((it) => Number(it.finalItr) > 0).length;
  if (needItrCount === 0) return;

  const payload = {
    spkDate: state.spkDate,
    bomName,
    prdDate: state.prdDate,
    wrhDate: state.wrhDate,
    totalItems: items.length,
    needItrCount,
    createdBy,
    items,
    createdAt: new Date().toLocaleString('id-ID')
  };

  const btn = document.getElementById('btnSaveItrHistory');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Menyimpan ITR...';
  }

  try {
    if (window.location.protocol.startsWith('http')) {
      const resp = await fetch('/api/itr-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.ok && data.id) payload.id = data.id;
      }
    }

    // Upsert per tanggal SPK di localStorage agar tidak menumpuk duplikat
    const localList = getLocalItrHistory().filter((r) => r.spkDate !== state.spkDate);
    localList.unshift({ id: payload.id || Date.now(), ...payload });
    saveLocalItrHistory(localList.slice(0, 100));

    // Sekaligus pastikan SPK hari tersebut tersimpan
    const spkSaved = JSON.parse(localStorage.getItem(LOCAL_SPK_D1_KEY) || '{}');
    spkSaved[state.spkDate] = { ...state.spkQuantities };
    localStorage.setItem(LOCAL_SPK_D1_KEY, JSON.stringify(spkSaved));
    if (window.location.protocol.startsWith('http')) {
      const spkItems = Object.entries(state.spkQuantities).map(([varianKue, qtyBox]) => ({ varianKue, qtyBox }));
      fetch('/api/spk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spkDate: state.spkDate, items: spkItems })
      }).catch(() => {});
    }

    state.savedItrDates.add(state.spkDate);
    state.savedSpkDates.add(state.spkDate);
    updateSavedButtonsUI();
  } catch (err) {
    if (!silent) alert('Gagal menyimpan history ITR: ' + err.message);
    updateSavedButtonsUI();
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function renderHistoryItrTable() {
  const tbody = document.getElementById('historyItrTableBody');
  document.getElementById('historyItrDetailBox')?.classList.add('hidden');
  let records = getLocalItrHistory();

  if (window.location.protocol.startsWith('http')) {
    try {
      const resp = await fetch('/api/itr-history');
      if (resp.ok) {
        const data = await resp.json();
        if (data.ok && data.d1Bound && Array.isArray(data.records)) {
          records = data.records;
        }
      }
    } catch (e) {}
  }

  if (records.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">Belum ada riwayat permintaan ITR tersimpan. Klik "Simpan Permintaan ITR" di Step 3.</td></tr>`;
    return;
  }

  tbody.innerHTML = records
    .map(
      (rec) => `
      <tr>
        <td><strong>${formatIsoReadable(rec.spkDate)}</strong></td>
        <td><span class="badge badge-brand">${rec.bomName}</span></td>
        <td>PRD: ${formatIsoReadable(rec.prdDate)} | WHS: ${formatIsoReadable(rec.wrhDate)}</td>
        <td class="text-right"><strong>${rec.needItrCount} item</strong></td>
        <td>${rec.createdBy}<span class="admin-user-email">${rec.createdAt || ''}</span></td>
        <td class="text-right">
          <div class="admin-inline-actions">
            <button type="button" class="btn btn-sm btn-outline js-hist-detail" data-id="${rec.id}">Detail</button>
            <button type="button" class="btn btn-sm btn-outline js-hist-csv" data-id="${rec.id}">CSV</button>
            <button type="button" class="btn btn-sm btn-ghost js-hist-del" data-id="${rec.id}">Hapus</button>
          </div>
        </td>
      </tr>
    `
    )
    .join('');

  tbody.querySelectorAll('.js-hist-detail').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rec = records.find((r) => String(r.id) === String(btn.getAttribute('data-id')));
      if (!rec) return;
      document.getElementById('historyItrDetailTitle').textContent = `Detail Permintaan ITR: SPK ${formatIsoReadable(rec.spkDate)} (${rec.bomName})`;
      const detailBody = document.getElementById('historyItrDetailBody');
      const needed = (rec.items || []).filter((it) => Number(it.finalItr) > 0);
      const showRows = needed.length > 0 ? needed : rec.items || [];
      detailBody.innerHTML = showRows
        .map(
          (it) => `
          <tr>
            <td><span class="sap-code">${it.kodeSap}</span></td>
            <td>${it.bahanBaku}</td>
            <td>${it.satuan}</td>
            <td class="text-right">${formatNum(it.totalKebutuhan, 3)}</td>
            <td class="text-right">${formatNum(it.stokProduksi, 2)}</td>
            <td class="text-right">${formatNum(it.stokGudang, 2)}</td>
            <td class="text-right"><strong>${formatNum(it.finalItr, 2)}</strong></td>
          </tr>
        `
        )
        .join('');
      document.getElementById('historyItrDetailBox').classList.remove('hidden');
    });
  });

  tbody.querySelectorAll('.js-hist-csv').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rec = records.find((r) => String(r.id) === String(btn.getAttribute('data-id')));
      if (!rec) return;
      const headers = ['Kode SAP', 'Bahan Baku', 'Satuan', 'Kebutuhan', 'Stock PRD', 'Stock WHS', 'Saran ITR', 'Final ITR'];
      const lines = [
        `"HISTORY PERMINTAAN ITR - SPK ${rec.spkDate} (${rec.bomName})"`,
        headers.join(','),
        ...(rec.items || []).map((it) =>
          [`"${it.kodeSap}"`, `"${it.bahanBaku}"`, `"${it.satuan}"`, it.totalKebutuhan, it.stokProduksi, it.stokGudang, it.perluItr, it.finalItr].join(',')
        )
      ];
      const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `History_ITR_${rec.spkDate}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });
  });

  tbody.querySelectorAll('.js-hist-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-id'));
      if (window.location.protocol.startsWith('http')) {
        await fetch(`/api/itr-history?id=${id}`, { method: 'DELETE' }).catch(() => {});
      }
      saveLocalItrHistory(getLocalItrHistory().filter((r) => Number(r.id) !== id));
      showHistoryFeedback('Riwayat permintaan ITR dihapus.');
      await loadSavedStatusCache();
      renderHistoryItrTable();
    });
  });
}

let cachedSpkHistorySchedules = {};

function renderSpkMonthlyMatrix(schedules, yearMonth) {
  const thead = document.getElementById('spkMatrixHead');
  const tbody = document.getElementById('spkMatrixBody');
  const tfoot = document.getElementById('spkMatrixFoot');
  const badge = document.getElementById('spkMatrixSummaryBadge');
  if (!thead || !tbody || !tfoot) return;

  const [yStr, mStr] = (yearMonth || state.spkDate.slice(0, 7)).split('-');
  const year = parseInt(yStr, 10) || 2026;
  const month = parseInt(mStr, 10) || 12;
  const daysInMonth = new Date(year, month, 0).getDate();
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const ymPrefix = `${year}-${String(month).padStart(2, '0')}`;

  // Kumpulkan seluruh varian (urutan baku DEFAULT_VARIANTS + varian tambahan jika ada)
  const variantSet = new Set(DEFAULT_VARIANTS);
  Object.entries(schedules).forEach(([iso, map]) => {
    if (!iso.startsWith(ymPrefix)) return;
    Object.keys(map || {}).forEach((v) => {
      if (v) variantSet.add(v);
    });
  });
  const variants = [...variantSet];

  // Header baris 1 (Varian Kue | TANGGAL | TOTAL) + baris 2 (01..31)
  const dayHeaders = days
    .map((d) => {
      const dd = String(d).padStart(2, '0');
      const iso = `${ymPrefix}-${dd}`;
      const hasData = Boolean(schedules[iso] && Object.values(schedules[iso]).some((v) => Number(v) > 0));
      return `<th><button type="button" class="spk-day-btn ${hasData ? 'has-data' : ''}" data-iso="${iso}" title="${hasData ? `Klik untuk muat SPK ${formatIsoReadable(iso)}` : formatIsoReadable(iso)}">${dd}</button></th>`;
    })
    .join('');

  thead.innerHTML = `
    <tr>
      <th rowspan="2" class="spk-col-variant">Varian Kue</th>
      <th colspan="${daysInMonth}">TANGGAL (${MONTHS_ID[month - 1].toUpperCase()} ${year})</th>
      <th rowspan="2" class="spk-col-total">TOTAL</th>
    </tr>
    <tr>${dayHeaders}</tr>
  `;

  const colTotals = new Array(daysInMonth).fill(0);
  let grandTotal = 0;

  tbody.innerHTML = variants
    .map((v) => {
      let rowTotal = 0;
      const cells = days
        .map((d, idx) => {
          const iso = `${ymPrefix}-${String(d).padStart(2, '0')}`;
          const map = schedules[iso];
          const hasDay = Boolean(map);
          const qty = hasDay ? Number(map[v]) || 0 : null;
          if (qty !== null) {
            rowTotal += qty;
            colTotals[idx] += qty;
          }
          if (!hasDay) return `<td class="spk-cell-empty"></td>`;
          return `<td class="spk-cell-num ${qty > 0 ? 'spk-cell-has' : ''}">${formatNum(qty, 0)}</td>`;
        })
        .join('');
      grandTotal += rowTotal;
      return `
        <tr>
          <td class="spk-col-variant">${v}</td>
          ${cells}
          <td class="spk-col-total">${formatNum(rowTotal, 0)}</td>
        </tr>
      `;
    })
    .join('');

  tfoot.innerHTML = `
    <tr>
      <td class="spk-col-variant">TOTAL BOX</td>
      ${colTotals.map((t) => `<td>${formatNum(t, 0)}</td>`).join('')}
      <td class="spk-col-total">${formatNum(grandTotal, 0)}</td>
    </tr>
  `;

  if (badge) badge.textContent = `Total ${MONTHS_SHORT_ID[month - 1]} ${year}: ${formatNum(grandTotal, 0)} Box`;

  thead.querySelectorAll('.spk-day-btn.has-data').forEach((btn) => {
    btn.addEventListener('click', () => {
      const iso = btn.getAttribute('data-iso');
      if (!iso || !schedules[iso]) return;
      state.spkDate = iso;
      document.getElementById('inputSpkDate').value = iso;
      saveLastSelection();
      state.spkQuantities = { ...schedules[iso] };
      document.getElementById('spkSourceStatus').textContent = `SPK ${formatIsoReadable(iso)} (Dari History)`;
      updateSavedButtonsUI();
      renderSpkGrid();
      recalculateAndRender();
      document.getElementById('historyModal').classList.add('hidden');
    });
  });
}

function exportSpkMatrixCsv() {
  const monthVal = document.getElementById('historySpkMonth')?.value || state.spkDate.slice(0, 7);
  const [yStr, mStr] = monthVal.split('-');
  const year = parseInt(yStr, 10) || 2026;
  const month = parseInt(mStr, 10) || 12;
  const daysInMonth = new Date(year, month, 0).getDate();
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const ymPrefix = `${year}-${String(month).padStart(2, '0')}`;

  const header = ['Varian Kue', ...days.map((d) => String(d).padStart(2, '0')), 'TOTAL'];
  const colTotals = new Array(daysInMonth).fill(0);
  let grandTotal = 0;

  const rows = DEFAULT_VARIANTS.map((v) => {
    let rowSum = 0;
    const vals = days.map((d, idx) => {
      const iso = `${ymPrefix}-${String(d).padStart(2, '0')}`;
      const map = cachedSpkHistorySchedules[iso];
      if (!map) return '';
      const q = Number(map[v]) || 0;
      rowSum += q;
      colTotals[idx] += q;
      return q;
    });
    grandTotal += rowSum;
    return [`"${v}"`, ...vals, rowSum].join(',');
  });

  const lines = [
    `"REKAP HISTORY SPK BULANAN - ${MONTHS_ID[month - 1].toUpperCase()} ${year}"`,
    header.join(','),
    ...rows,
    ['"TOTAL BOX"', ...colTotals, grandTotal].join(',')
  ];

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Rekap_SPK_${ymPrefix}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function renderHistorySpkTable() {
  const tbody = document.getElementById('historySpkTableBody');
  let schedules = {};
  try {
    schedules = JSON.parse(localStorage.getItem(LOCAL_SPK_D1_KEY) || '{}');
  } catch (e) {}

  if (window.location.protocol.startsWith('http')) {
    try {
      const resp = await fetch('/api/spk');
      if (resp.ok) {
        const data = await resp.json();
        if (data.ok && data.d1Bound && data.schedules) {
          schedules = { ...schedules, ...data.schedules };
        }
      }
    } catch (e) {}
  }

  cachedSpkHistorySchedules = schedules;
  const monthInput = document.getElementById('historySpkMonth');
  const selectedMonth = monthInput?.value || state.spkDate.slice(0, 7);
  if (monthInput && !monthInput.value) monthInput.value = selectedMonth;
  renderSpkMonthlyMatrix(schedules, selectedMonth);

  const dates = Object.keys(schedules).sort().reverse();
  if (dates.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" class="empty-state">Belum ada riwayat SPK tersimpan. Klik "Simpan SPK" terlebih dahulu.</td></tr>`;
    return;
  }

  tbody.innerHTML = dates
    .map((iso) => {
      const map = schedules[iso] || {};
      const entries = Object.entries(map).filter(([, qty]) => Number(qty) > 0);
      const totalBox = entries.reduce((sum, [, qty]) => sum + Number(qty), 0);
      const summary = entries.map(([v, q]) => `${v}: ${formatNum(q, 0)}`).join(', ') || '0 Box';
      return `
        <tr>
          <td><strong>${formatIsoReadable(iso)}</strong></td>
          <td class="text-right"><strong>${formatNum(totalBox, 0)} Box</strong></td>
          <td style="font-size:12px;color:var(--text-secondary);">${summary}</td>
          <td class="text-right">
            <div class="admin-inline-actions">
              <button type="button" class="btn btn-sm btn-outline js-spk-load" data-date="${iso}">Muat</button>
              <button type="button" class="btn btn-sm btn-ghost js-spk-del" data-date="${iso}">Hapus</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('.js-spk-load').forEach((btn) => {
    btn.addEventListener('click', () => {
      const iso = btn.getAttribute('data-date');
      state.spkDate = iso;
      document.getElementById('inputSpkDate').value = iso;
      saveLastSelection();
      state.spkQuantities = { ...schedules[iso] };
      document.getElementById('spkSourceStatus').textContent = `SPK ${formatIsoReadable(iso)} (Dari History)`;
      updateSavedButtonsUI();
      renderSpkGrid();
      recalculateAndRender();
      document.getElementById('historyModal').classList.add('hidden');
    });
  });

  tbody.querySelectorAll('.js-spk-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const iso = btn.getAttribute('data-date');
      if (window.location.protocol.startsWith('http')) {
        await fetch(`/api/spk?date=${encodeURIComponent(iso)}`, { method: 'DELETE' }).catch(() => {});
      }
      const local = JSON.parse(localStorage.getItem(LOCAL_SPK_D1_KEY) || '{}');
      delete local[iso];
      localStorage.setItem(LOCAL_SPK_D1_KEY, JSON.stringify(local));
      showHistoryFeedback(`History SPK ${formatIsoReadable(iso)} dihapus.`);
      await loadSavedStatusCache();
      renderHistorySpkTable();
    });
  });
}

function openHistoryModal(defaultTab = 'itr') {
  document.getElementById('historyFeedback')?.classList.add('hidden');
  document.querySelectorAll('.history-tab').forEach((b) => {
    const active = b.getAttribute('data-history-tab') === defaultTab;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
  document.getElementById('historyPaneItr').classList.toggle('hidden', defaultTab !== 'itr');
  document.getElementById('historyPaneSpk').classList.toggle('hidden', defaultTab !== 'spk');
  renderHistoryItrTable();
  renderHistorySpkTable();
  document.getElementById('historyModal').classList.remove('hidden');
}

// =========================================================
// 5. LOAD ALL FLOW
// =========================================================
async function loadAllData() {
  try {
    setSyncStatus('syncing', 'Menarik SPK, BOM, Stock PRD & WHS...');
    state.spkDate = document.getElementById('inputSpkDate').value || state.spkDate || getTodayLocalIso();
    state.prdDate = document.getElementById('inputPrdDate').value || state.prdDate || shiftIsoDate(state.spkDate, -1);
    state.wrhDate = document.getElementById('inputWrhDate').value || state.wrhDate || shiftIsoDate(state.spkDate, -1);
    saveLastSelection();

    await Promise.all([loadMasterRmpmList(), loadBomVersions(), loadSavedStatusCache()]);
    await loadBomForVersion(state.activeBomVersionId);
    await Promise.all([
      fetchSpkForDate(state.spkDate),
      fetchPrdStockForDate(state.prdDate),
      fetchWrhStockForDate(state.wrhDate)
    ]);

    const t = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    setSyncStatus('online', `Sinkron ${t}`);
  } catch (err) {
    console.error(err);
    setSyncStatus('error', `Gagal: ${err.message}`);
  }
}

// =========================================================
// 6. AUTHENTICATION & MASTER ADMIN CONTROL CENTER
// =========================================================
function getAuthHeaders() {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${localStorage.getItem(AUTH_TOKEN_KEY) || ''}`
  };
}

function getEffectivePermissions(user) {
  if (!user || user.role === 'master_admin') {
    return { canEditSpk: true, canEditActual: true, canManageBom: true, canExportPrint: true };
  }
  const roleKey = user.role === 'admin' ? 'admin' : 'staff';
  return state.appConfig.rolePermissions?.[roleKey] || DEFAULT_CLIENT_CONFIG.rolePermissions[roleKey];
}

function applyAppConfig() {
  const cfg = state.appConfig || DEFAULT_CLIENT_CONFIG;
  const user = state.currentUser;
  const perms = getEffectivePermissions(user);
  const isMaster = user && user.role === 'master_admin';

  const titleEl = document.getElementById('headerAppTitle');
  const subEl = document.getElementById('headerPortalSubtitle');
  if (titleEl) titleEl.textContent = cfg.portal.appTitle || DEFAULT_CLIENT_CONFIG.portal.appTitle;
  if (subEl) subEl.textContent = cfg.portal.branchName || DEFAULT_CLIENT_CONFIG.portal.branchName;

  const allowReg = cfg.portal.allowSelfRegister !== false;
  document.getElementById('tabRegister')?.classList.toggle('hidden', !allowReg);
  document.getElementById('linkToRegister')?.closest('.auth-switch-hint')?.classList.toggle('hidden', !allowReg);

  const menuMap = {};
  (cfg.menus || []).forEach((m) => (menuMap[m.key] = m));
  document.querySelectorAll('[data-menu-key]').forEach((el) => {
    const key = el.getAttribute('data-menu-key');
    const item = menuMap[key];
    if (!item) return;
    let visible = item.enabled !== false;
    if (key === 'bom_db' && !perms.canManageBom) visible = false;
    el.classList.toggle('hidden', !visible);
    const lbl = el.querySelector('.menu-label');
    if (lbl && item.label) lbl.textContent = item.label;
  });

  document.getElementById('btnOpenMasterAdmin')?.classList.toggle('hidden', !isMaster);
  document.getElementById('btnManageBomInline')?.classList.toggle('hidden', !perms.canManageBom);
  document.getElementById('btnSaveSpkD1')?.classList.toggle('hidden', !perms.canEditSpk);
  document.querySelectorAll('.spk-variant-input').forEach((inp) => (inp.disabled = !perms.canEditSpk));
  document.querySelectorAll('.final-itr-input').forEach((inp) => (inp.disabled = !perms.canEditActual));
  document.getElementById('btnExportCsv')?.classList.toggle('hidden', !perms.canExportPrint);
  document.getElementById('btnPrintItr')?.classList.toggle('hidden', !perms.canExportPrint);
}

async function loadAppConfig() {
  try {
    const raw = localStorage.getItem(LOCAL_CONFIG_KEY);
    if (raw) state.appConfig = JSON.parse(raw);
  } catch (e) {}
  try {
    if (window.location.protocol.startsWith('http')) {
      const token = localStorage.getItem(AUTH_TOKEN_KEY) || '';
      const headers = token && !token.startsWith('local_') ? { Authorization: `Bearer ${token}` } : {};
      const resp = await fetch('/api/config', { headers });
      if (resp.ok) {
        const data = await resp.json();
        if (data.ok && data.config) {
          state.appConfig = data.config;
          localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(data.config));
        }
      }
    }
  } catch (e) {}
  applyAppConfig();
}

function getLocalUsers() {
  try {
    const list = JSON.parse(localStorage.getItem(LOCAL_USERS_KEY) || '[]');
    if (!list.some((u) => u.role === 'master_admin')) {
      list.unshift({
        id: 1,
        fullName: 'Master Admin Agrinesia',
        email: 'admin@agrinesia.co.id',
        department: 'Master Admin',
        role: 'master_admin',
        status: 'active',
        password: 'AdminAgrinesia2026!'
      });
      localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(list));
    }
    return list;
  } catch (e) {
    return [];
  }
}

function saveLocalUsers(list) {
  try {
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(list));
  } catch (e) {}
}

function showAuthFeedback(msg, isError = true) {
  const box = document.getElementById('authFeedback');
  if (!box) return;
  box.textContent = msg;
  box.className = `auth-feedback ${isError ? 'is-error' : 'is-success'}`;
  box.classList.remove('hidden');
}

function switchAuthTab(mode) {
  const isLogin = mode === 'login';
  document.getElementById('tabLogin').classList.toggle('active', isLogin);
  document.getElementById('tabLogin').setAttribute('aria-selected', String(isLogin));
  document.getElementById('tabRegister').classList.toggle('active', !isLogin);
  document.getElementById('tabRegister').setAttribute('aria-selected', String(!isLogin));
  document.getElementById('formLogin').classList.toggle('hidden', !isLogin);
  document.getElementById('formRegister').classList.toggle('hidden', isLogin);
  document.getElementById('authFeedback')?.classList.add('hidden');
}

let appLoadedOnce = false;
function enterDashboard(user) {
  state.currentUser = user;
  const parts = String(user.fullName || 'AG').trim().split(/\s+/);
  const initials = parts.length > 1 ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase() : parts[0].slice(0, 2).toUpperCase();
  const hour = new Date().getHours();
  const greetWord = hour < 11 ? 'Selamat Pagi' : hour < 15 ? 'Selamat Siang' : hour < 18 ? 'Selamat Sore' : 'Selamat Malam';
  const greetEl = document.getElementById('greetingTimeLabel');
  if (greetEl) greetEl.textContent = `${greetWord}, ${user.fullName || 'Tim Produksi'}`;

  document.getElementById('userAvatarInitials').textContent = initials;
  document.getElementById('userDisplayName').textContent = user.fullName || 'Pengguna';
  document.getElementById('userDisplayDept').textContent =
    user.role === 'master_admin' ? 'Master Admin' : user.role === 'admin' ? 'Admin' : user.department || 'Staff';

  document.getElementById('authPortal').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');
  applyAppConfig();
  if (user.role === 'master_admin') {
    loadAppConfig();
  }

  if (!appLoadedOnce) {
    appLoadedOnce = true;
    loadAllData();
  }
}

async function buildFormItrCanvas() {
  if (typeof window.html2canvas === 'undefined') {
    throw new Error('Library export gambar belum termuat. Refresh halaman lalu coba lagi.');
  }

  const needed = state.computedRows.filter((r) => Number(r.finalItr) > 0);
  if (needed.length === 0) {
    throw new Error('Tidak ada material dengan Final ITR > 0 untuk dibuat Form ITR.');
  }

  const activeVer = state.bomVersions.find((v) => Number(v.id) === state.activeBomVersionId);
  const bomName = activeVer?.name || `BOM ${state.activeBomVersionId}`;
  const totalBox = document.getElementById('totalSpkBoxes')?.textContent || '0 Box';
  const compactMode = needed.length > 28;
  const rowPad = compactMode ? '3px 6px' : '5px 7px';
  const fontSize = compactMode ? '10px' : '11px';

  const wrap = document.createElement('div');
  wrap.style.cssText = [
    'position:fixed',
    'left:-99999px',
    'top:0',
    'width:794px',
    'background:#ffffff',
    'color:#111827',
    'padding:26px 28px',
    'font-family:Inter,Arial,sans-serif',
    'box-sizing:border-box'
  ].join(';');

  const rowsHtml = needed
    .map(
      (r, idx) => `
      <tr style="background:${idx % 2 === 1 ? '#f8faf9' : '#ffffff'};">
        <td style="padding:${rowPad};border:1px solid #cbd5e1;text-align:center;color:#475569;">${idx + 1}</td>
        <td style="padding:${rowPad};border:1px solid #cbd5e1;font-family:'IBM Plex Mono',monospace;font-weight:600;">${r.kodeSap}</td>
        <td style="padding:${rowPad};border:1px solid #cbd5e1;font-weight:600;">${r.bahanBaku}</td>
        <td style="padding:${rowPad};border:1px solid #cbd5e1;text-align:center;">${r.satuan}</td>
        <td style="padding:${rowPad};border:1px solid #cbd5e1;text-align:right;font-family:'IBM Plex Mono',monospace;">${formatNum(r.totalKebutuhan, 2)}</td>
        <td style="padding:${rowPad};border:1px solid #cbd5e1;text-align:right;font-family:'IBM Plex Mono',monospace;">${state.prdAvailable ? formatNum(r.stokProduksi, 2) : '-'}</td>
        <td style="padding:${rowPad};border:1px solid #cbd5e1;text-align:right;font-family:'IBM Plex Mono',monospace;">${state.wrhAvailable ? formatNum(r.stokGudang, 2) : '-'}</td>
        <td style="padding:${rowPad};border:1px solid #cbd5e1;text-align:right;font-family:'IBM Plex Mono',monospace;">${formatNum(r.bulky, 2)}</td>
        <td style="padding:${rowPad};border:1px solid #cbd5e1;text-align:right;font-family:'IBM Plex Mono',monospace;font-weight:800;background:#fff7ed;color:#9a3412;">${formatNum(r.finalItr, 2)}</td>
      </tr>
    `
    )
    .join('');

  wrap.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #254b3d;padding-bottom:10px;margin-bottom:12px;">
      <img src="assets/logo-agrinesia.jpg" alt="Agrinesia" style="height:36px;width:auto;object-fit:contain;" />
      <div style="text-align:right;">
        <div style="font-size:15px;font-weight:800;color:#1b382d;letter-spacing:0.02em;">FORM PERMINTAAN TRANSFER BAHAN BAKU (ITR)</div>
        <div style="font-size:10.5px;color:#475569;margin-top:2px;">PT Agrinesia Raya | Unit Produksi Makassar</div>
      </div>
    </div>

    <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;background:#f4f7f6;border:1px solid #d4ddd9;border-radius:8px;padding:8px 12px;margin-bottom:12px;font-size:11px;">
      <div><strong>SPK:</strong> ${formatIsoReadable(state.spkDate)} (${totalBox})</div>
      <div><strong>BOM:</strong> ${bomName}</div>
      <div><strong>Stock PRD:</strong> ${formatIsoReadable(state.prdDate)}</div>
      <div><strong>Stock WHS:</strong> ${formatIsoReadable(state.wrhDate)}</div>
      <div><strong>Total Item:</strong> ${needed.length}</div>
    </div>

    <table style="width:100%;border-collapse:collapse;font-size:${fontSize};">
      <thead>
        <tr style="background:#254b3d;color:#ffffff;">
          <th style="padding:6px;border:1px solid #254b3d;width:28px;">#</th>
          <th style="padding:6px;border:1px solid #254b3d;text-align:left;width:82px;">Kode SAP</th>
          <th style="padding:6px;border:1px solid #254b3d;text-align:left;">Bahan Baku</th>
          <th style="padding:6px;border:1px solid #254b3d;width:52px;">Satuan</th>
          <th style="padding:6px;border:1px solid #254b3d;text-align:right;width:68px;">Kebutuhan</th>
          <th style="padding:6px;border:1px solid #254b3d;text-align:right;width:64px;">Stock PRD</th>
          <th style="padding:6px;border:1px solid #254b3d;text-align:right;width:64px;">Stock WHS</th>
          <th style="padding:6px;border:1px solid #254b3d;text-align:right;width:50px;">Bulky</th>
          <th style="padding:6px;border:1px solid #254b3d;text-align:right;width:72px;background:#cc6d3d;">Final ITR</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:26px;text-align:center;font-size:11px;color:#334155;">
      <div>
        <div style="font-weight:600;">Diminta Oleh (Produksi)</div>
        <div style="height:46px;border-bottom:1px solid #334155;width:76%;margin:0 auto;"></div>
      </div>
      <div>
        <div style="font-weight:600;">Disiapkan Oleh (Gudang WHS)</div>
        <div style="height:46px;border-bottom:1px solid #334155;width:76%;margin:0 auto;"></div>
      </div>
      <div>
        <div style="font-weight:600;">Mengetahui (SPV)</div>
        <div style="height:46px;border-bottom:1px solid #334155;width:76%;margin:0 auto;"></div>
      </div>
    </div>
  `;

  document.body.appendChild(wrap);
  try {
    const img = wrap.querySelector('img');
    if (img && !img.complete) {
      await new Promise((res) => {
        img.onload = res;
        img.onerror = res;
      });
    }
    return await window.html2canvas(wrap, {
      scale: 2,
      backgroundColor: '#ffffff',
      useCORS: true,
      logging: false
    });
  } finally {
    document.body.removeChild(wrap);
  }
}

function buildFormItrPdfFromCanvas(canvas) {
  if (!window.jspdf || !window.jspdf.jsPDF) {
    throw new Error('Library PDF belum termuat. Refresh halaman lalu coba lagi.');
  }
  const imgData = canvas.toDataURL('image/png');
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const margin = 8;
  const maxW = pageW - margin * 2;
  const maxH = pageH - margin * 2;

  let renderW = maxW;
  let renderH = (canvas.height * renderW) / canvas.width;
  if (renderH > maxH) {
    renderH = maxH;
    renderW = (canvas.width * renderH) / canvas.height;
  }
  const offsetX = (pageW - renderW) / 2;
  pdf.addImage(imgData, 'PNG', offsetX, margin, renderW, renderH, undefined, 'FAST');
  return pdf;
}

async function exportFormItrDocument(format = 'pdf') {
  const btn = document.getElementById(format === 'png' ? 'btnDownloadItrPng' : 'btnDownloadItrPdf');
  const origText = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = format === 'png' ? 'Membuat PNG...' : 'Membuat PDF...';
  }
  try {
    const canvas = await buildFormItrCanvas();

    if (format === 'png') {
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `Form_ITR_Agrinesia_${state.spkDate}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }

    const pdf = buildFormItrPdfFromCanvas(canvas);
    pdf.save(`Form_ITR_Agrinesia_${state.spkDate}.pdf`);
  } catch (err) {
    alert(err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }
}

async function sendItrToTelegram() {
  const needed = state.computedRows.filter((r) => Number(r.finalItr) > 0);
  if (needed.length === 0) {
    alert('Tidak ada material dengan Final ITR > 0 untuk dikirim ke Telegram.');
    return;
  }

  const ok = confirm(
    `Kirim Gambar Form ITR (${needed.length} item) untuk SPK ${formatIsoReadable(state.spkDate)} ke Telegram?`
  );
  if (!ok) return;

  const btn = document.getElementById('btnSendTelegram');
  const origHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Mengirim...';
  }

  try {
    const canvas = await buildFormItrCanvas();
    const pngBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Gagal membuat gambar PNG.'))), 'image/png');
    });

    const activeVer = state.bomVersions.find((v) => Number(v.id) === state.activeBomVersionId);
    const bomName = activeVer?.name || `BOM ${state.activeBomVersionId}`;
    const totalBoxText = document.getElementById('totalSpkBoxes')?.textContent || '0 Box';
    const createdBy = state.currentUser?.fullName || 'User';
    const baseName = `Form_ITR_Agrinesia_${state.spkDate}`;

    const escHtml = (s) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const caption =
      `📦 <b>FORM PERMINTAAN ITR RMPM - AGRINESIA MAKASSAR</b>\n` +
      `📅 SPK: <b>${escHtml(formatIsoReadable(state.spkDate))}</b> (${escHtml(totalBoxText)})`;

    const formData = new FormData();
    formData.append('photo', pngBlob, `${baseName}.png`);
    formData.append('caption', caption);

    const token = localStorage.getItem(AUTH_TOKEN_KEY) || '';
    const headers = token && !token.startsWith('local_') ? { Authorization: `Bearer ${token}` } : {};

    const resp = await fetch('/api/telegram/send-itr', {
      method: 'POST',
      headers,
      body: formData
    });
    const data = await resp.json();
    if (!data.ok) throw new Error(data.error || 'Gagal mengirim Form ITR ke Telegram.');
    alert(`Gambar Form ITR berhasil dikirim ke Telegram!`);
  } catch (err) {
    alert('Gagal kirim Telegram: ' + err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
}

async function handleLogout() {
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_USER_KEY);
  if (token && window.location.protocol.startsWith('http')) {
    fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  }
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('authPortal').classList.remove('hidden');
  switchAuthTab('login');
}

function showAdminFeedback(msg, isError = false) {
  const box = document.getElementById('adminFeedback');
  if (!box) return;
  box.textContent = msg;
  box.className = `auth-feedback ${isError ? 'is-error' : 'is-success'}`;
  box.classList.remove('hidden');
}

async function renderAdminUsersTable() {
  const tbody = document.getElementById('adminUsersTableBody');
  let users = getLocalUsers();
  const token = localStorage.getItem(AUTH_TOKEN_KEY) || '';
  if (window.location.protocol.startsWith('http') && !token.startsWith('local_')) {
    try {
      const resp = await fetch('/api/admin/users', { headers: getAuthHeaders() });
      if (resp.status !== 503) {
        const data = await resp.json();
        if (data.ok) users = data.users || [];
      }
    } catch (e) {}
  }

  tbody.innerHTML = users
    .map((u) => {
      const isSelf = state.currentUser && Number(u.id) === Number(state.currentUser.id);
      return `
        <tr data-uid="${u.id}">
          <td><strong>${u.fullName}</strong><span class="admin-user-email">${u.email}</span></td>
          <td><input type="text" class="form-control form-control-sm js-u-dept" value="${u.department || 'Produksi'}" /></td>
          <td>
            <select class="form-control form-control-sm js-u-role" ${isSelf ? 'disabled' : ''}>
              <option value="master_admin" ${u.role === 'master_admin' ? 'selected' : ''}>Master Admin</option>
              <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
              <option value="staff" ${u.role === 'staff' ? 'selected' : ''}>Staff</option>
            </select>
          </td>
          <td>
            <select class="form-control form-control-sm js-u-status" ${isSelf ? 'disabled' : ''}>
              <option value="active" ${u.status !== 'suspended' ? 'selected' : ''}>Aktif</option>
              <option value="suspended" ${u.status === 'suspended' ? 'selected' : ''}>Nonaktif</option>
            </select>
          </td>
          <td class="text-right">
            <div class="admin-inline-actions">
              <button type="button" class="btn btn-sm btn-outline js-u-save" data-id="${u.id}">Simpan</button>
              ${isSelf ? '' : `<button type="button" class="btn btn-sm btn-ghost js-u-del" data-id="${u.id}">Hapus</button>`}
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('.js-u-save').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-id'));
      const tr = btn.closest('tr');
      const department = tr.querySelector('.js-u-dept').value.trim();
      const role = tr.querySelector('.js-u-role').value;
      const status = tr.querySelector('.js-u-status').value;
      try {
        if (window.location.protocol.startsWith('http') && !token.startsWith('local_')) {
          const resp = await fetch('/api/admin/users', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ id, department, role, status }) });
          if (resp.status !== 503) {
            const d = await resp.json();
            if (!d.ok) throw new Error(d.error);
            showAdminFeedback('Pengguna berhasil diperbarui.');
            return;
          }
        }
        saveLocalUsers(getLocalUsers().map((u) => (Number(u.id) === id ? { ...u, department, role, status } : u)));
        showAdminFeedback('Pengguna berhasil diperbarui.');
      } catch (err) {
        showAdminFeedback(err.message, true);
      }
    });
  });

  tbody.querySelectorAll('.js-u-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-id'));
      try {
        if (window.location.protocol.startsWith('http') && !token.startsWith('local_')) {
          const resp = await fetch(`/api/admin/users?id=${id}`, { method: 'DELETE', headers: getAuthHeaders() });
          if (resp.status !== 503) {
            const d = await resp.json();
            if (!d.ok) throw new Error(d.error);
            showAdminFeedback('Pengguna dihapus.');
            renderAdminUsersTable();
            return;
          }
        }
        saveLocalUsers(getLocalUsers().filter((u) => Number(u.id) !== id));
        showAdminFeedback('Pengguna dihapus.');
        renderAdminUsersTable();
      } catch (err) {
        showAdminFeedback(err.message, true);
      }
    });
  });
}

let adminRmpmDraft = {};

function renderAdminRmpmTable() {
  const tbody = document.getElementById('adminRmpmTableBody');
  const badge = document.getElementById('adminRmpmCountBadge');
  if (!tbody) return;

  const q = (document.getElementById('adminRmpmSearch')?.value || '').trim().toLowerCase();
  const filterMode = document.getElementById('adminRmpmFilter')?.value || 'ALL';
  const catalog = buildAllRmpmCatalogItems();

  let onCount = 0;
  let offCount = 0;
  catalog.forEach((it) => {
    const sap = it.kodeSap.toUpperCase();
    const isEnabled = adminRmpmDraft[sap]?.enabled !== false;
    if (isEnabled) onCount++;
    else offCount++;
  });
  if (badge) badge.textContent = `${onCount} aktif | ${offCount} nonaktif`;

  const rows = catalog.filter((it) => {
    const sap = it.kodeSap.toUpperCase();
    const isEnabled = adminRmpmDraft[sap]?.enabled !== false;
    if (filterMode === 'ON' && !isEnabled) return false;
    if (filterMode === 'OFF' && isEnabled) return false;
    if (q && !sap.toLowerCase().includes(q) && !it.bahanBaku.toLowerCase().includes(q)) return false;
    return true;
  });

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-state">Tidak ada material yang sesuai pencarian.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows
    .map((it) => {
      const sap = it.kodeSap.toUpperCase();
      const cfg = adminRmpmDraft[sap] || {};
      const isEnabled = cfg.enabled !== false;
      const sheetBulky = state.prdBulkyMap[sap] || it.bulky || 1;
      const savedBulky = Number(cfg.defaultBulky) > 0 ? cfg.defaultBulky : '';
      return `
        <tr class="${isEnabled ? '' : 'rmpm-row-off'}" data-sap="${sap}">
          <td>
            <button type="button" class="rmpm-toggle-btn ${isEnabled ? 'is-on' : 'is-off'} js-rmpm-toggle" data-sap="${sap}">
              ${isEnabled ? 'ON' : 'OFF'}
            </button>
          </td>
          <td><span class="sap-code sap-${it.category}">${it.kodeSap}</span></td>
          <td><strong>${it.bahanBaku}</strong></td>
          <td><span class="uom-badge">${it.satuan}</span></td>
          <td class="text-right">
            <input type="number" step="any" min="0.001" class="bom-qty-inline js-rmpm-bulky" data-sap="${sap}" value="${savedBulky}" placeholder="${sheetBulky}" title="Kosongkan untuk pakai default sheet (${sheetBulky})" />
          </td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('.js-rmpm-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sap = btn.getAttribute('data-sap');
      const cur = adminRmpmDraft[sap] || { enabled: true };
      adminRmpmDraft[sap] = { ...cur, enabled: cur.enabled === false ? true : false };
      renderAdminRmpmTable();
    });
  });

  tbody.querySelectorAll('.js-rmpm-bulky').forEach((inp) => {
    inp.addEventListener('change', () => {
      const sap = inp.getAttribute('data-sap');
      const raw = inp.value.trim();
      const val = raw === '' ? 0 : parseFloat(raw);
      const cur = adminRmpmDraft[sap] || { enabled: true };
      if (!val || isNaN(val) || val <= 0) {
        const next = { ...cur };
        delete next.defaultBulky;
        adminRmpmDraft[sap] = next;
        inp.value = '';
      } else {
        adminRmpmDraft[sap] = { ...cur, defaultBulky: val };
      }
    });
  });
}

function openMasterAdminModal() {
  if (!state.currentUser || state.currentUser.role !== 'master_admin') return;
  document.getElementById('adminFeedback')?.classList.add('hidden');
  document.querySelectorAll('.admin-tab').forEach((b) => b.classList.toggle('active', b.getAttribute('data-admin-tab') === 'users'));
  document.getElementById('adminPaneUsers').classList.remove('hidden');
  document.getElementById('adminPaneMenus').classList.add('hidden');
  document.getElementById('adminPanePermissions').classList.add('hidden');
  document.getElementById('adminPaneRmpm')?.classList.add('hidden');

  adminRmpmDraft = JSON.parse(JSON.stringify(state.appConfig.rmpmSettings || {}));
  renderAdminRmpmTable();

  renderAdminUsersTable();

  const menuContainer = document.getElementById('adminMenuList');
  menuContainer.innerHTML = (state.appConfig.menus || DEFAULT_CLIENT_CONFIG.menus)
    .map(
      (m) => `
      <div class="admin-menu-row" data-menu-edit="${m.key}">
        <input type="checkbox" class="js-menu-enabled" ${m.enabled !== false ? 'checked' : ''} />
        <input type="text" class="form-control form-control-sm js-menu-label" value="${m.label}" />
      </div>
    `
    )
    .join('');

  const p = state.appConfig.rolePermissions || DEFAULT_CLIENT_CONFIG.rolePermissions;
  document.getElementById('permAdminSpk').checked = Boolean(p.admin?.canEditSpk);
  document.getElementById('permAdminActual').checked = Boolean(p.admin?.canEditActual);
  document.getElementById('permAdminBom').checked = Boolean(p.admin?.canManageBom);
  document.getElementById('permAdminExport').checked = Boolean(p.admin?.canExportPrint);
  document.getElementById('permStaffSpk').checked = Boolean(p.staff?.canEditSpk);
  document.getElementById('permStaffActual').checked = Boolean(p.staff?.canEditActual);
  document.getElementById('permStaffBom').checked = Boolean(p.staff?.canManageBom);
  document.getElementById('permStaffExport').checked = Boolean(p.staff?.canExportPrint);
  document.getElementById('cfgAppTitle').value = state.appConfig.portal?.appTitle || '';
  document.getElementById('cfgBranchName').value = state.appConfig.portal?.branchName || '';
  document.getElementById('cfgAllowRegister').checked = state.appConfig.portal?.allowSelfRegister !== false;
  document.getElementById('cfgTelegramBotToken').value = state.appConfig.telegram?.botToken || '';
  document.getElementById('cfgTelegramChatId').value = state.appConfig.telegram?.chatId || '';
  document.getElementById('cfgTelegramThreadId').value = state.appConfig.telegram?.threadId || '';

  document.getElementById('masterAdminModal').classList.remove('hidden');
}

async function persistAppConfig(nextConfig, msg) {
  state.appConfig = nextConfig;
  localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(nextConfig));
  const token = localStorage.getItem(AUTH_TOKEN_KEY) || '';
  if (window.location.protocol.startsWith('http') && !token.startsWith('local_')) {
    const resp = await fetch('/api/admin/config', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify(nextConfig) });
    if (resp.status !== 503) {
      const d = await resp.json();
      if (!d.ok) throw new Error(d.error || 'Gagal simpan config');
    }
  }
  applyAppConfig();
  showAdminFeedback(msg);
}

// =========================================================
// 7. EVENT LISTENERS
// =========================================================
function initEvents() {
  restoreLastSelection();
  loadFinalOverrides();

  // Auth tabs & forms
  document.getElementById('tabLogin')?.addEventListener('click', () => switchAuthTab('login'));
  document.getElementById('tabRegister')?.addEventListener('click', () => switchAuthTab('register'));
  document.getElementById('linkToRegister')?.addEventListener('click', () => switchAuthTab('register'));
  document.getElementById('linkToLogin')?.addEventListener('click', () => switchAuthTab('login'));
  document.getElementById('btnLogout')?.addEventListener('click', handleLogout);

  document.getElementById('formLogin')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('loginEmail').value.trim().toLowerCase();
    const password = document.getElementById('loginPassword').value;
    if (!email || !password) return showAuthFeedback('Email dan kata sandi wajib diisi.');
    try {
      let result = null;
      if (window.location.protocol.startsWith('http')) {
        const resp = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
        if (resp.status !== 503) {
          const data = await resp.json();
          if (!data.ok) throw new Error(data.error || 'Email atau kata sandi salah.');
          result = data;
        }
      }
      if (!result) {
        const found = getLocalUsers().find((u) => u.email === email && u.password === password);
        if (!found) throw new Error('Email atau kata sandi salah.');
        if (found.status === 'suspended') throw new Error('Akun dinonaktifkan oleh Master Admin.');
        result = { token: `local_${Date.now()}`, user: { id: found.id, fullName: found.fullName, email: found.email, department: found.department, role: found.role || 'staff', status: 'active' } };
      }
      localStorage.setItem(AUTH_TOKEN_KEY, result.token);
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify(result.user));
      enterDashboard(result.user);
    } catch (err) {
      showAuthFeedback(err.message);
    }
  });

  document.getElementById('formRegister')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fullName = document.getElementById('regName').value.trim();
    const email = document.getElementById('regEmail').value.trim().toLowerCase();
    const department = document.getElementById('regDepartment').value;
    const password = document.getElementById('regPassword').value;
    if (fullName.length < 2 || !email.includes('@') || password.length < 6) {
      return showAuthFeedback('Lengkapi nama, email valid, dan kata sandi min. 6 karakter.');
    }
    try {
      let result = null;
      if (window.location.protocol.startsWith('http')) {
        const resp = await fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fullName, email, department, password }) });
        if (resp.status !== 503) {
          const data = await resp.json();
          if (!data.ok) throw new Error(data.error || 'Gagal registrasi.');
          result = data;
        }
      }
      if (!result) {
        const users = getLocalUsers();
        if (users.some((u) => u.email === email)) throw new Error('Email sudah terdaftar.');
        const newU = { id: Date.now(), fullName, email, department, role: 'staff', status: 'active', password };
        users.push(newU);
        saveLocalUsers(users);
        result = { token: `local_${Date.now()}`, user: { id: newU.id, fullName, email, department, role: 'staff', status: 'active' } };
      }
      localStorage.setItem(AUTH_TOKEN_KEY, result.token);
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify(result.user));
      enterDashboard(result.user);
    } catch (err) {
      showAuthFeedback(err.message);
    }
  });

  // Auto-loading saat tanggal diubah (tanpa perlu klik tombol tarik)
  document.getElementById('btnRefreshAll')?.addEventListener('click', loadAllData);
  document.getElementById('btnRefreshTop')?.addEventListener('click', loadAllData);
  document.getElementById('inputSpkDate')?.addEventListener('change', (e) => fetchSpkForDate(e.target.value));
  document.getElementById('inputPrdDate')?.addEventListener('change', (e) => fetchPrdStockForDate(e.target.value));
  document.getElementById('inputWrhDate')?.addEventListener('change', (e) => fetchWrhStockForDate(e.target.value));

  document.getElementById('btnSaveSpkD1')?.addEventListener('click', () => performSaveSpk(false));

  document.getElementById('selectBomVersion')?.addEventListener('change', (e) => loadBomForVersion(Number(e.target.value)));
  document.getElementById('btnOpenBomDb')?.addEventListener('click', openBomDbModal);
  document.getElementById('btnManageBomInline')?.addEventListener('click', openBomDbModal);
  document.getElementById('btnCloseBomDbModal')?.addEventListener('click', () => document.getElementById('bomDbModal').classList.add('hidden'));
  document.getElementById('btnCloseModal')?.addEventListener('click', () => document.getElementById('bomModal').classList.add('hidden'));

  document.getElementById('bomModalVersionSelect')?.addEventListener('change', async (e) => {
    const vid = Number(e.target.value);
    document.getElementById('selectBomVersion').value = String(vid);
    await loadBomForVersion(vid);
    openBomDbModal();
  });

  document.getElementById('bomCreateVersionForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('newBomVersionName').value.trim();
    const cloneFromId = document.getElementById('cloneBomSource').value ? Number(document.getElementById('cloneBomSource').value) : null;
    if (!name) return;

    try {
      let newId = null;
      if (state.d1Bound && window.location.protocol.startsWith('http')) {
        const resp = await fetch('/api/bom/versions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, cloneFromId }) });
        const data = await resp.json();
        if (!data.ok) throw new Error(data.error || 'Gagal membuat versi BOM');
        newId = data.id;
        await loadBomVersions();
      } else {
        const list = getLocalBomVersions();
        newId = Math.max(1, ...list.map((v) => Number(v.id))) + 1;
        list.push({ id: newId, name, description: '' });
        saveLocalBomVersions(list);
        state.bomVersions = list;
        const localMap = getLocalBomItemsMap();
        localMap[newId] = cloneFromId && Array.isArray(localMap[cloneFromId])
          ? localMap[cloneFromId].map((r, i) => ({ ...r, id: Date.now() + i }))
          : [];
        saveLocalBomItemsMap(localMap);
        renderBomVersionDropdowns();
      }
      document.getElementById('newBomVersionName').value = '';
      await loadBomForVersion(newId);
      openBomDbModal();
      showBomFeedback(`Versi "${name}" berhasil dibuat dan diaktifkan.`);
    } catch (err) {
      showBomFeedback(err.message, true);
    }
  });

  document.getElementById('btnDeleteBomVersion')?.addEventListener('click', async () => {
    if (state.bomVersions.length <= 1) return showBomFeedback('Minimal harus ada 1 versi BOM aktif.', true);
    const id = state.activeBomVersionId;
    const activeVer = state.bomVersions.find((v) => Number(v.id) === id);
    if (!confirm(`Yakin ingin menghapus versi "${activeVer?.name || 'BOM'}" beserta seluruh resep di dalamnya?`)) return;
    try {
      if (state.d1Bound && window.location.protocol.startsWith('http')) {
        const resp = await fetch(`/api/bom/versions?id=${id}`, { method: 'DELETE' });
        const data = await resp.json();
        if (!data.ok) throw new Error(data.error);
        await loadBomVersions();
      } else {
        const list = getLocalBomVersions().filter((v) => Number(v.id) !== id);
        saveLocalBomVersions(list);
        state.bomVersions = list;
        renderBomVersionDropdowns();
      }
      await loadBomForVersion(state.bomVersions[0].id);
      openBomDbModal();
      showBomFeedback('Versi BOM berhasil dihapus.');
    } catch (err) {
      showBomFeedback(err.message, true);
    }
  });

  document.getElementById('btnRenameBomVersion')?.addEventListener('click', async () => {
    const id = state.activeBomVersionId;
    const activeVer = state.bomVersions.find((v) => Number(v.id) === id);
    const currentName = activeVer?.name || `BOM ${id}`;
    const nextName = prompt('Masukkan nama baru untuk versi BOM ini:', currentName);
    if (!nextName || !nextName.trim() || nextName.trim() === currentName) return;
    const cleanName = nextName.trim();

    try {
      if (state.d1Bound && window.location.protocol.startsWith('http')) {
        const resp = await fetch('/api/bom/versions', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, name: cleanName })
        });
        const data = await resp.json();
        if (!data.ok) throw new Error(data.error || 'Gagal mengubah nama versi BOM');
        await loadBomVersions();
      } else {
        const list = getLocalBomVersions().map((v) => (Number(v.id) === id ? { ...v, name: cleanName } : v));
        saveLocalBomVersions(list);
        state.bomVersions = list;
        renderBomVersionDropdowns();
      }
      openBomDbModal();
      showBomFeedback(`Nama versi BOM diubah menjadi "${cleanName}".`);
    } catch (err) {
      showBomFeedback(err.message, true);
    }
  });

  document.getElementById('bomDbVariantFilter')?.addEventListener('change', renderBomDbModalTable);
  document.getElementById('bomDbSearch')?.addEventListener('input', renderBomDbModalTable);

  document.getElementById('bomDbAddForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const varianKue = document.getElementById('newBomVariant').value.trim().toUpperCase();
    const bahanBaku = document.getElementById('newBomMaterial').value.trim().toUpperCase();
    const satuan = document.getElementById('newBomSatuan').value.trim().toUpperCase() || 'KG';
    const qtyPerBox = parseFloat(document.getElementById('newBomQty').value);
    if (!varianKue || !bahanBaku || isNaN(qtyPerBox) || qtyPerBox <= 0) return;

    try {
      if (state.d1Bound && window.location.protocol.startsWith('http')) {
        const resp = await fetch('/api/bom', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ versionId: state.activeBomVersionId, varianKue, bahanBaku, satuan, qtyPerBox }) });
        const data = await resp.json();
        if (!data.ok) throw new Error(data.error);
        await loadBomVersions();
        await loadBomForVersion(state.activeBomVersionId);
      } else {
        const localMap = getLocalBomItemsMap();
        const arr = localMap[state.activeBomVersionId] || [...state.bomList];
        arr.push({ id: Date.now(), varianKue, bahanBaku, satuan, qtyPerBox });
        localMap[state.activeBomVersionId] = arr;
        saveLocalBomItemsMap(localMap);
        state.bomList = arr;
        recalculateAndRender();
      }
      document.getElementById('newBomMaterial').value = '';
      document.getElementById('newBomQty').value = '';
      openBomDbModal();
      showBomFeedback('Resep berhasil ditambahkan.');
    } catch (err) {
      showBomFeedback(err.message, true);
    }
  });

  // Pure Web BOM: Download Format (.xlsx), Export BOM (.xlsx), Import Excel/CSV, dan Import Google Spreadsheet
  document.getElementById('btnDownloadBomTemplate')?.addEventListener('click', downloadBomTemplateExcel);
  document.getElementById('btnExportBomExcel')?.addEventListener('click', exportActiveBomExcel);
  document.getElementById('btnImportBomExcel')?.addEventListener('click', () => {
    document.getElementById('inputBomExcelFile')?.click();
  });

  document.getElementById('inputBomExcelFile')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const lowerName = file.name.toLowerCase();
      let items = [];
      if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
        if (typeof window.XLSX === 'undefined') {
          throw new Error('Library pembaca Excel belum termuat. Refresh halaman lalu coba lagi.');
        }
        const buf = await file.arrayBuffer();
        const wb = window.XLSX.read(buf, { type: 'array' });
        const firstSheet = wb.Sheets[wb.SheetNames[0]];
        const matrix = window.XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
        items = parseBomMatrixRows(matrix);
      } else {
        const text = await file.text();
        items = parseBomCsvText(text);
      }
      await importBomItemsToActiveVersion(items, `file ${file.name}`);
    } catch (err) {
      showBomFeedback(err.message, true);
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('btnImportBomGsheet')?.addEventListener('click', async () => {
    const urlInput = document.getElementById('inputBomGsheetUrl');
    const tabInput = document.getElementById('inputBomGsheetTab');
    const btn = document.getElementById('btnImportBomGsheet');
    const urlVal = (urlInput?.value || '').trim();
    const tabVal = (tabInput?.value || '').trim();
    if (!urlVal) {
      showBomFeedback('Tempel link Google Spreadsheet terlebih dahulu.', true);
      return;
    }
    const origLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Mengimpor...';
    try {
      const matrix = await fetchBomFromGoogleSheetUrl(urlVal, tabVal);
      const items = parseBomMatrixRows(matrix);
      await importBomItemsToActiveVersion(items, tabVal ? `Google Sheet (${tabVal})` : 'Google Spreadsheet');
    } catch (err) {
      showBomFeedback(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = origLabel;
    }
  });

  // History SPK & Permintaan ITR events
  document.getElementById('btnSaveItrHistory')?.addEventListener('click', () => saveCurrentItrHistory(false));
  document.getElementById('btnOpenHistory')?.addEventListener('click', () => openHistoryModal('itr'));
  document.getElementById('btnCloseHistoryModal')?.addEventListener('click', () => {
    document.getElementById('historyModal').classList.add('hidden');
  });
  document.getElementById('btnCloseItrDetail')?.addEventListener('click', () => {
    document.getElementById('historyItrDetailBox').classList.add('hidden');
  });
  document.getElementById('historySpkMonth')?.addEventListener('change', (e) => {
    renderSpkMonthlyMatrix(cachedSpkHistorySchedules, e.target.value);
  });
  document.getElementById('btnExportSpkMatrixCsv')?.addEventListener('click', exportSpkMatrixCsv);
  document.querySelectorAll('.history-tab').forEach((b) => {
    b.addEventListener('click', () => {
      const tab = b.getAttribute('data-history-tab');
      document.querySelectorAll('.history-tab').forEach((x) => {
        x.classList.toggle('active', x === b);
        x.setAttribute('aria-selected', String(x === b));
      });
      document.getElementById('historyPaneItr').classList.toggle('hidden', tab !== 'itr');
      document.getElementById('historyPaneSpk').classList.toggle('hidden', tab !== 'spk');
    });
  });

  // Table filter, search, sort, export, print, reset adjust
  document.querySelectorAll('.filter-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.filter-tab').forEach((t) => {
        t.classList.remove('active');
        t.setAttribute('aria-selected', 'false');
      });
      tab.classList.add('active');
      tab.setAttribute('aria-selected', 'true');
      state.activeFilter = tab.getAttribute('data-filter');
      renderTable();
    });
  });

  document.getElementById('searchInput')?.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderTable();
  });

  document.getElementById('categoryFilter')?.addEventListener('change', (e) => {
    state.categoryFilter = e.target.value;
    renderTable();
  });

  document.querySelectorAll('.data-table thead th.sortable').forEach((th) => {
    (th.querySelector('.sort-btn') || th).addEventListener('click', () => {
      const f = th.getAttribute('data-sort');
      if (state.sortField === f) state.sortAsc = !state.sortAsc;
      else {
        state.sortField = f;
        state.sortAsc = f === 'kodeSap' || f === 'bahanBaku';
      }
      document.querySelectorAll('.data-table thead th.sortable').forEach((el) => el.setAttribute('aria-sort', 'none'));
      th.setAttribute('aria-sort', state.sortAsc ? 'ascending' : 'descending');
      renderTable();
    });
  });

  document.getElementById('btnResetFinalAdjust')?.addEventListener('click', () => {
    const prefix = `${state.spkDate}_BOM${state.activeBomVersionId}__`;
    Object.keys(state.finalOverrides).forEach((k) => {
      if (k.startsWith(prefix)) delete state.finalOverrides[k];
    });
    localStorage.setItem(LOCAL_FINALS_KEY, JSON.stringify(state.finalOverrides));
    recalculateAndRender();
  });

  document.getElementById('btnExportCsv')?.addEventListener('click', exportCsv);
  document.getElementById('btnCopyColSap')?.addEventListener('click', (e) => copyColumnForSap('sap', e.currentTarget));
  document.getElementById('btnCopyColItr')?.addEventListener('click', (e) => copyColumnForSap('itr', e.currentTarget));
  document.getElementById('btnCopyColPair')?.addEventListener('click', (e) => copyColumnForSap('pair', e.currentTarget));
  document.getElementById('btnCopyThSap')?.addEventListener('click', (e) => {
    e.stopPropagation();
    copyColumnForSap('sap', e.currentTarget);
  });
  document.getElementById('btnCopyThItr')?.addEventListener('click', (e) => {
    e.stopPropagation();
    copyColumnForSap('itr', e.currentTarget);
  });
  document.getElementById('btnPrintItr')?.addEventListener('click', () => window.print());
  document.getElementById('btnDownloadItrPng')?.addEventListener('click', () => exportFormItrDocument('png'));
  document.getElementById('btnDownloadItrPdf')?.addEventListener('click', () => exportFormItrDocument('pdf'));
  document.getElementById('btnSendTelegram')?.addEventListener('click', sendItrToTelegram);

  // Master Admin Events
  document.getElementById('btnOpenMasterAdmin')?.addEventListener('click', openMasterAdminModal);
  document.getElementById('btnCloseMasterAdmin')?.addEventListener('click', () => document.getElementById('masterAdminModal').classList.add('hidden'));
  document.querySelectorAll('.admin-tab').forEach((b) => {
    b.addEventListener('click', () => {
      const tab = b.getAttribute('data-admin-tab');
      document.querySelectorAll('.admin-tab').forEach((x) => x.classList.toggle('active', x === b));
      document.getElementById('adminPaneUsers').classList.toggle('hidden', tab !== 'users');
      document.getElementById('adminPaneMenus').classList.toggle('hidden', tab !== 'menus');
      document.getElementById('adminPanePermissions').classList.toggle('hidden', tab !== 'permissions');
      document.getElementById('adminPaneRmpm')?.classList.toggle('hidden', tab !== 'rmpm');
      if (tab === 'rmpm') renderAdminRmpmTable();
    });
  });

  document.getElementById('adminRmpmSearch')?.addEventListener('input', renderAdminRmpmTable);
  document.getElementById('adminRmpmFilter')?.addEventListener('change', renderAdminRmpmTable);
  document.getElementById('btnSaveRmpmConfig')?.addEventListener('click', async () => {
    // Bersihkan entri default (enabled: true tanpa custom defaultBulky) agar config tetap ringkas
    const cleaned = {};
    Object.entries(adminRmpmDraft).forEach(([sap, cfg]) => {
      if (!cfg) return;
      const isOff = cfg.enabled === false;
      const hasBulky = Number(cfg.defaultBulky) > 0;
      if (isOff || hasBulky) {
        cleaned[sap] = {};
        if (isOff) cleaned[sap].enabled = false;
        if (hasBulky) cleaned[sap].defaultBulky = Number(cfg.defaultBulky);
      }
    });
    try {
      await persistAppConfig({ ...state.appConfig, rmpmSettings: cleaned }, 'Setelan RMPM (ON/OFF) & Default Bulky berhasil disimpan.');
      recalculateAndRender();
    } catch (err) {
      showAdminFeedback(err.message, true);
    }
  });

  document.getElementById('adminAddUserForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fullName = document.getElementById('adminNewName').value.trim();
    const email = document.getElementById('adminNewEmail').value.trim().toLowerCase();
    const department = document.getElementById('adminNewDept').value;
    const role = document.getElementById('adminNewRole').value;
    const password = document.getElementById('adminNewPass').value;
    try {
      const token = localStorage.getItem(AUTH_TOKEN_KEY) || '';
      if (window.location.protocol.startsWith('http') && !token.startsWith('local_')) {
        const resp = await fetch('/api/admin/users', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ fullName, email, department, role, password }) });
        if (resp.status !== 503) {
          const d = await resp.json();
          if (!d.ok) throw new Error(d.error);
          e.target.reset();
          showAdminFeedback(`Pengguna ${fullName} ditambahkan.`);
          renderAdminUsersTable();
          return;
        }
      }
      const list = getLocalUsers();
      if (list.some((u) => u.email === email)) throw new Error('Email sudah terdaftar.');
      list.push({ id: Date.now(), fullName, email, department, role, status: 'active', password });
      saveLocalUsers(list);
      e.target.reset();
      showAdminFeedback(`Pengguna ${fullName} ditambahkan.`);
      renderAdminUsersTable();
    } catch (err) {
      showAdminFeedback(err.message, true);
    }
  });

  document.getElementById('btnSaveMenuConfig')?.addEventListener('click', async () => {
    const menus = Array.from(document.querySelectorAll('.admin-menu-row')).map((row) => ({
      key: row.getAttribute('data-menu-edit'),
      enabled: row.querySelector('.js-menu-enabled').checked,
      label: row.querySelector('.js-menu-label').value.trim()
    }));
    await persistAppConfig({ ...state.appConfig, menus }, 'Menu berhasil disimpan.');
  });

  document.getElementById('btnSavePermConfig')?.addEventListener('click', async () => {
    const nextConfig = {
      ...state.appConfig,
      rolePermissions: {
        admin: {
          canEditSpk: document.getElementById('permAdminSpk').checked,
          canEditActual: document.getElementById('permAdminActual').checked,
          canManageBom: document.getElementById('permAdminBom').checked,
          canExportPrint: document.getElementById('permAdminExport').checked
        },
        staff: {
          canEditSpk: document.getElementById('permStaffSpk').checked,
          canEditActual: document.getElementById('permStaffActual').checked,
          canManageBom: document.getElementById('permStaffBom').checked,
          canExportPrint: document.getElementById('permStaffExport').checked
        }
      },
      portal: {
        appTitle: document.getElementById('cfgAppTitle').value.trim() || DEFAULT_CLIENT_CONFIG.portal.appTitle,
        branchName: document.getElementById('cfgBranchName').value.trim() || DEFAULT_CLIENT_CONFIG.portal.branchName,
        allowSelfRegister: document.getElementById('cfgAllowRegister').checked
      },
      telegram: {
        botToken: (document.getElementById('cfgTelegramBotToken')?.value || '').trim(),
        chatId: (document.getElementById('cfgTelegramChatId')?.value || '').trim(),
        threadId: (document.getElementById('cfgTelegramThreadId')?.value || '').trim()
      }
    };
    await persistAppConfig(nextConfig, 'Hak akses, portal, dan setelan Telegram disimpan.');
  });

  document.getElementById('btnTestTelegram')?.addEventListener('click', async () => {
    const btn = document.getElementById('btnTestTelegram');
    const botToken = (document.getElementById('cfgTelegramBotToken')?.value || '').trim();
    const chatId = (document.getElementById('cfgTelegramChatId')?.value || '').trim();
    const threadId = (document.getElementById('cfgTelegramThreadId')?.value || '').trim();
    if (!botToken || !chatId) {
      showAdminFeedback('Isi Bot Token API dan Chat ID tujuan terlebih dahulu.', true);
      return;
    }
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Mengirim...';
    try {
      const resp = await fetch('/api/telegram/send-itr', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ isTest: true, botToken, chatId, threadId })
      });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || 'Gagal tes kirim Telegram.');
      showAdminFeedback(`Tes kirim Telegram berhasil (${data.sentTo} tujuan). Jangan lupa klik Simpan Hak Akses & Portal.`);
    } catch (err) {
      showAdminFeedback(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  // Escape closes any open modal
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    ['bomModal', 'bomDbModal', 'historyModal', 'masterAdminModal'].forEach((id) => {
      document.getElementById(id)?.classList.add('hidden');
    });
  });
}

async function bootApp() {
  initEvents();
  await loadAppConfig();
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  const rawUser = localStorage.getItem(AUTH_USER_KEY);
  if (token && rawUser) {
    try {
      const cached = JSON.parse(rawUser);
      if (window.location.protocol.startsWith('http') && !token.startsWith('local_')) {
        const resp = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
        const d = await resp.json();
        if (d.ok && d.user) {
          hideAppLoader();
          return enterDashboard(d.user);
        }
      }
      hideAppLoader();
      return enterDashboard(cached);
    } catch (e) {}
  }
  document.getElementById('authPortal').classList.remove('hidden');
  hideAppLoader();
}

document.addEventListener('DOMContentLoaded', bootApp);
