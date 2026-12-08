/* ============================================================================
   CALC3D STUDIO APP (PWA + SINCRONIZAÇÃO COM API REST LOCAL)
   ============================================================================ */

const LOCAL_CACHE_KEY = 'calc3d_pwa_cache_v2';
const LAST_SESSION_KEY = 'calc3d_last_session_v1';
const AUTH_SESSION_KEY = 'calc3d_auth_session_v1';
const LOCAL_USERS_KEY = 'calc3d_local_users_v1';
const GH_SYNC_KEY = 'calc3d_gh_sync_v1';
const MACHINE_PRESETS = {
  ender3: { label: 'Ender 3/V2', type: 'FDM', watts: 120, price: 1400, lifespanHours: 5000, maintPerHour: 0.30 },
  bambu_a1: { label: 'Bambu A1', type: 'FDM', watts: 95, price: 3600, lifespanHours: 8000, maintPerHour: 0.35 },
  bambu_x1c: { label: 'Bambu X1C', type: 'FDM', watts: 150, price: 9500, lifespanHours: 10000, maintPerHour: 0.50 },
  resina: { label: 'Resina', type: 'SLA', watts: 60, price: 2400, lifespanHours: 3000, maintPerHour: 0.60 }
};
const DEFAULT_GH_CONFIG = {
  repo: 'Miojo2204/calc3d-dados-privados',
  branch: 'main',
  path: 'data/accounts/miojo2204.json',
  token: '',
  autoPush: true
};

let authSession = loadAuthSession();
let ghConfig = loadGhConfig();
let authModalMode = 'login';
let ghPushDebounceTimer = null;
let serverAvailable = false;

function loadAuthSession() {
  try { return JSON.parse(localStorage.getItem(AUTH_SESSION_KEY) || 'null'); } catch { return null; }
}
function saveAuthSession(sess) {
  authSession = sess;
  if (sess) localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(sess));
  else localStorage.removeItem(AUTH_SESSION_KEY);
}
function loadGhConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(GH_SYNC_KEY) || '{}');
    // Auto-migra do repo público antigo para o repo privado
    if (saved.repo === 'Miojo2204/calc3d-studio') saved.repo = DEFAULT_GH_CONFIG.repo;
    return { ...DEFAULT_GH_CONFIG, ...saved };
  } catch {
    return { ...DEFAULT_GH_CONFIG };
  }
}
function cleanGhToken(t) {
  return String(t || '').trim().replace(/^Bearer\s+/i, '').replace(/^token\s+/i, '').replace(/\s+/g, '');
}

function saveGhConfig(cfg) {
  const cleaned = { ...DEFAULT_GH_CONFIG, ...cfg };
  if (cleaned.repo === 'Miojo2204/calc3d-studio') cleaned.repo = DEFAULT_GH_CONFIG.repo;
  cleaned.token = cleanGhToken(cleaned.token);
  ghConfig = cleaned;
  localStorage.setItem(GH_SYNC_KEY, JSON.stringify(ghConfig));
}
function getActiveCacheKey() {
  return authSession && authSession.username ? `calc3d_account_${authSession.username}` : LOCAL_CACHE_KEY;
}
function getAuthHeaders() {
  const h = { 'Content-Type': 'application/json' };
  if (authSession && authSession.token) h['Authorization'] = `Bearer ${authSession.token}`;
  return h;
}
async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach(b => bin += String.fromCharCode(b));
  return btoa(bin);
}
function base64ToUtf8(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// Lista completa de filamentos FDM (e resinas SLA) para seleção em dropdown
const FILAMENT_TYPES = [
  'PLA',
  'PLA+',
  'PLA Matte',
  'PLA Silk',
  'PLA-CF (Fibra de Carbono)',
  'PLA Madeira (Wood)',
  'PLA Brilha no Escuro',
  'PETG',
  'PETG-CF (Fibra de Carbono)',
  'ABS',
  'ASA',
  'TPU (Flexível 95A)',
  'TPU (Flexível 85A)',
  'Nylon (PA)',
  'PA-CF (Nylon Carbono)',
  'PC (Policarbonato)',
  'HIPS',
  'PVA (Suporte Solúvel)',
  'PP (Polipropileno)',
  'Resina Standard (SLA)',
  'Resina ABS-Like (SLA)',
  'Resina Flexível (SLA)'
];

const DEFAULT_PDF_CONFIG = {
  title: 'ORÇAMENTO COMERCIAL',
  accentColor: '#0284c7',
  showLogo: true,
  showPhoto: true,
  showClient: true,
  showLeadTime: true,
  showPix: true,
  showUnitPrice: true,
  showNotes: true,
  showTerms: true
};

const FALLBACK_STATE = {
  theme: 'dark',
  settings: {
    brand: 'Meu Estúdio 3D',
    whatsapp: '',
    social: '@meuestudio3d',
    pix: '',
    validityDays: 7,
    defaultKwh: 0.92,
    defaultLaborRate: 35,
    defaultFilamentCost: 100,
    minProfit: 3,
    defaultFailureRate: 5,
    defaultOverheadFixed: 0,
    defaultDirectTax: 0,
    logoDataUrl: '',
    terms: 'Pagamento: 50% na aprovação e 50% na entrega. Peças impressas em 3D podem apresentar leves linhas de camada características do processo.',
    waTemplate: 'Olá {cliente}! Segue o orçamento da *{marca}*:\n\n*Produto:* {projeto}\n*Quantidade:* {qtd} un.\n*Valor Unitário:* {unitario}\n*Total:* *{total}*\n*Prazo estimado:* {prazo} dia(s)\n\n{obs}',
    pdfConfig: structuredClone(DEFAULT_PDF_CONFIG)
  },
  printers: [
    { id: 'p1', name: 'Bambu Lab A1 / A1 Mini', type: 'FDM', watts: 140, price: 3200, lifespanHours: 4000, maintPerHour: 0.45, failureRate: 5 }
  ],
  inventory: [
    { id: 'm1', name: 'PLA Preto', type: 'PLA', brand: '3D Lab', color: '#1e293b', pricePerKg: 105, totalGrams: 1000, remainingGrams: 900 }
  ],
  channels: [
    { id: 'c1', name: 'Venda Direta (Pix)', feePct: 0, fixedFee: 0, taxPct: 0, extraShipping: 0 },
    { id: 'c2', name: 'Shopee (Padrão)', feePct: 14, fixedFee: 4, taxPct: 4, extraShipping: 0 }
  ],
  history: []
};

let state = loadLocalCache();
let calcMaterials = [];
let calcExtras = [];
let pricingMode = 'markup'; // 'markup' (Lucro Desejado %) | 'margin' (Margem Real %)
let currentThumbDataUrl = '';
let currentProductPhotoDataUrl = '';
let lastCalculation = null;
let deferredInstallPrompt = null;
let saveDebounceTimer = null;
let isHydratingInitial = true;

// ============================================================================
// TEMPO UNIFICADO (h:min) & SESSÃO DA CALCULADORA
// ============================================================================
function parsePrintTimeToHours(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 0;
  if (s.includes(':')) {
    const parts = s.split(':');
    const h = Math.max(0, parseInt(parts[0] || '0', 10) || 0);
    const m = Math.max(0, parseInt(parts[1] || '0', 10) || 0);
    return h + m / 60;
  }
  if (/[hm]/.test(s)) {
    const hm = s.match(/(\d+(?:[.,]\d+)?)\s*h/);
    const mm = s.match(/(\d+(?:[.,]\d+)?)\s*m/);
    const h = hm ? parseFloat(hm[1].replace(',', '.')) : 0;
    const m = mm ? parseFloat(mm[1].replace(',', '.')) : 0;
    return Math.max(0, h + m / 60);
  }
  const num = parseFloat(s.replace(',', '.'));
  return isFinite(num) && num > 0 ? num : 0;
}

function formatMinutesToHHMM(totalMinutes) {
  const mins = Math.max(0, Math.round(Number(totalMinutes) || 0));
  if (mins <= 0) return '';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

function formatSecondsToHHMM(seconds) {
  return formatMinutesToHHMM(Math.round((Number(seconds) || 0) / 60));
}

function normalizePrintTimeInput(el) {
  if (!el) return;
  const raw = el.value.trim();
  if (!raw) return;
  const hrs = parsePrintTimeToHours(raw);
  if (hrs > 0) {
    el.value = formatMinutesToHHMM(Math.round(hrs * 60));
  }
}

function captureCalcSessionSnapshot() {
  return {
    savedAt: new Date().toISOString(),
    projectName: document.getElementById('proj-name')?.value || '',
    printerId: document.getElementById('proj-printer')?.value || '',
    qty: document.getElementById('proj-qty')?.value || '',
    qtyMode: document.getElementById('proj-qty-mode')?.value || 'per_plate',
    printTime: document.getElementById('print-time')?.value || '',
    laborMinutes: document.getElementById('labor-minutes')?.value || '',
    profitPercent: document.getElementById('profit-percent')?.value || '100',
    pricingMode,
    rounding: document.getElementById('price-rounding')?.value || 'none',
    leadTime: document.getElementById('proj-leadtime')?.value || '',
    discount: document.getElementById('proj-discount')?.value || '',
    notes: document.getElementById('proj-notes')?.value || '',
    manualSwap: Boolean(document.getElementById('chk-manual-swap')?.checked),
    manualSwapFee: document.getElementById('manual-swap-fee')?.value || '5',
    materials: structuredClone(calcMaterials),
    extras: structuredClone(calcExtras)
  };
}

function hasMeaningfulSessionData(sn) {
  if (!sn) return false;
  const hasWeight = (sn.materials || []).some(m => (parseFloat(m.weightGrams) || 0) > 0 || (parseFloat(m.purgeGrams) || 0) > 0);
  const hasExtras = (sn.extras || []).some(ex => (parseFloat(ex.unitCost) || 0) > 0);
  return Boolean(
    (sn.projectName || '').trim() ||
    (sn.printTime || '').trim() ||
    (parseFloat(sn.laborMinutes) || 0) > 0 ||
    (sn.notes || '').trim() ||
    hasWeight ||
    hasExtras
  );
}

function saveLastSession() {
  if (isHydratingInitial) return;
  const sn = captureCalcSessionSnapshot();
  if (!hasMeaningfulSessionData(sn)) return;
  try {
    localStorage.setItem(LAST_SESSION_KEY, JSON.stringify(sn));
    updateRestoreSessionButton();
  } catch {}
}

function updateRestoreSessionButton() {
  const btn = document.getElementById('btn-restore-session');
  if (!btn) return;
  try {
    const raw = localStorage.getItem(LAST_SESSION_KEY);
    const sn = raw ? JSON.parse(raw) : null;
    btn.style.display = hasMeaningfulSessionData(sn) ? 'inline-flex' : 'none';
  } catch {
    btn.style.display = 'none';
  }
}

function restoreLastSession() {
  try {
    const raw = localStorage.getItem(LAST_SESSION_KEY);
    if (!raw) return showToast('Nenhuma sessão anterior salva.');
    const sn = JSON.parse(raw);
    document.getElementById('proj-name').value = sn.projectName || '';
    if (sn.printerId && state.printers.some(p => p.id === sn.printerId)) {
      document.getElementById('proj-printer').value = sn.printerId;
    }
    document.getElementById('proj-qty').value = sn.qty || '';
    document.getElementById('proj-qty-mode').value = sn.qtyMode || 'per_plate';
    document.getElementById('print-time').value = sn.printTime || '';
    document.getElementById('labor-minutes').value = sn.laborMinutes || '';
    document.getElementById('profit-percent').value = sn.profitPercent || '100';
    pricingMode = sn.pricingMode || 'markup';
    document.getElementById('price-rounding').value = sn.rounding || 'none';
    document.getElementById('proj-leadtime').value = sn.leadTime || '';
    document.getElementById('proj-discount').value = sn.discount || '';
    const dVal = Math.max(0, Math.min(50, parseFloat(sn.discount) || 0));
    document.getElementById('discount-slider').value = dVal;
    document.getElementById('discount-slider-badge').textContent = (parseFloat(sn.discount) || 0) + '%';
    document.getElementById('proj-notes').value = sn.notes || '';
    const chkSwap = document.getElementById('chk-manual-swap');
    if (chkSwap) chkSwap.checked = Boolean(sn.manualSwap);
    const feeEl = document.getElementById('manual-swap-fee');
    if (feeEl && sn.manualSwapFee != null) feeEl.value = sn.manualSwapFee;
    if (Array.isArray(sn.materials) && sn.materials.length > 0) {
      calcMaterials = structuredClone(sn.materials);
    }
    calcExtras = Array.isArray(sn.extras) ? structuredClone(sn.extras) : [];
    syncPricingModeUI();
    renderMaterialsRows();
    renderExtrasRows();
    recalculate();
    showToast('Valores da última sessão restaurados!');
  } catch (err) {
    showToast('Erro ao restaurar sessão: ' + err.message);
  }
}

function resetCalculatorFields(showFeedback = false) {
  document.getElementById('proj-name').value = '';
  document.getElementById('proj-qty').value = '';
  document.getElementById('print-time').value = '';
  document.getElementById('labor-minutes').value = '';
  document.getElementById('proj-leadtime').value = '';
  document.getElementById('proj-discount').value = '';
  document.getElementById('discount-slider').value = 0;
  document.getElementById('discount-slider-badge').textContent = '0%';
  document.getElementById('proj-notes').value = '';
  document.getElementById('slicer-info').classList.remove('visible');
  const chkSwap = document.getElementById('chk-manual-swap');
  if (chkSwap) chkSwap.checked = false;
  currentThumbDataUrl = '';
  currentProductPhotoDataUrl = '';
  const sp = state.inventory[0] || { id: '', name: 'PLA', pricePerKg: state.settings.defaultFilamentCost ?? 100 };
  calcMaterials = [{ spoolId: sp.id, label: sp.name, pricePerKg: sp.pricePerKg, weightGrams: '', purgeGrams: '', timeMinutes: '' }];
  calcExtras = [];
  renderMaterialsRows();
  renderExtrasRows();
  recalculate();
  if (showFeedback) showToast('Campos limpos!');
}

// ============================================================================
// UTILITÁRIOS & SINCRONIZAÇÃO COM SERVIDOR (/api/state)
// ============================================================================
const fmtBRL = (v) => (isFinite(v) ? v : 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtNum = (v, d = 1) => (isFinite(v) ? v : 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 9);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => t.classList.remove('show'), 2800);
}

function setSyncStatus(mode, text) {
  const pill = document.getElementById('sync-status');
  const label = document.getElementById('sync-text');
  if (!pill || !label) return;
  pill.classList.remove('offline', 'saving');
  if (mode === 'offline') pill.classList.add('offline');
  if (mode === 'saving') pill.classList.add('saving');
  label.textContent = text;
}

function mergeState(raw) {
  const base = structuredClone(FALLBACK_STATE);
  return {
    ...base,
    ...raw,
    settings: {
      ...base.settings,
      ...(raw.settings || {}),
      pdfConfig: { ...DEFAULT_PDF_CONFIG, ...((raw.settings && raw.settings.pdfConfig) || {}) }
    }
  };
}

function loadLocalCache() {
  try {
    const raw = localStorage.getItem(getActiveCacheKey());
    return raw ? mergeState(JSON.parse(raw)) : structuredClone(FALLBACK_STATE);
  } catch {
    return structuredClone(FALLBACK_STATE);
  }
}

function getEffectiveGhPath() {
  if (authSession && authSession.username) {
    return `data/accounts/${authSession.username}.json`;
  }
  return ghConfig.path || 'data/params.json';
}

function safeSaveLocalCache(key, obj) {
  try {
    localStorage.setItem(key, JSON.stringify(obj));
  } catch (e) {
    console.warn('Cache local cheio:', e);
  }
}

function compressImageDataUrl(dataUrl, maxDim = 640, quality = 0.78) {
  return new Promise((resolve) => {
    if (!dataUrl || !String(dataUrl).startsWith('data:image/')) return resolve(dataUrl || '');
    const img = new Image();
    img.onload = () => {
      try {
        let w = img.width, h = img.height;
        if (w > maxDim || h > maxDim) {
          const scale = Math.min(maxDim / w, maxDim / h);
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

let lastGhError = '';

async function fetchJsonFromGitHub(filePath) {
  lastGhError = '';
  if (!ghConfig.repo || !filePath) return null;
  const token = cleanGhToken(ghConfig.token);
  if (token) {
    const url = `https://api.github.com/repos/${ghConfig.repo}/contents/${filePath}?ref=${encodeURIComponent(ghConfig.branch)}`;
    // Accept raw+json suporta arquivos > 1 MB (sem o limite de base64 inline da Contents API)
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github.raw+json',
        'X-GitHub-Api-Version': '2022-11-28'
      },
      cache: 'no-store'
    });
    if (!res.ok) {
      if (res.status === 401) lastGhError = 'Token GitHub inválido ou expirado (401)';
      else if (res.status === 403) lastGhError = 'Sem permissão no repositório (403)';
      else if (res.status === 404) lastGhError = 'Arquivo não encontrado (404)';
      else lastGhError = 'HTTP ' + res.status;
      return null;
    }
    return await res.json();
  }
  const rawUrl = `https://raw.githubusercontent.com/${ghConfig.repo}/${ghConfig.branch}/${filePath}?t=${Date.now()}`;
  const res = await fetch(rawUrl, { cache: 'no-store' });
  if (!res.ok) {
    lastGhError = 'HTTP ' + res.status;
    return null;
  }
  return await res.json();
}

async function putJsonToGitHub(filePath, obj, commitMsg) {
  const token = cleanGhToken(ghConfig.token);
  if (!token || !ghConfig.repo) return { ok: false, error: 'Token não configurado' };
  const apiUrl = `https://api.github.com/repos/${ghConfig.repo}/contents/${filePath}`;
  let sha = undefined;
  const check = await fetch(`${apiUrl}?ref=${encodeURIComponent(ghConfig.branch)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    cache: 'no-store'
  });
  if (check.ok) {
    const existing = await check.json();
    sha = existing.sha;
  }
  const putRes = await fetch(apiUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      message: commitMsg,
      content: utf8ToBase64(JSON.stringify(obj, null, 2)),
      branch: ghConfig.branch,
      ...(sha ? { sha } : {})
    })
  });
  if (!putRes.ok) {
    const errBody = await putRes.json().catch(() => ({}));
    return { ok: false, error: errBody.message || 'HTTP ' + putRes.status };
  }
  return { ok: true };
}

async function pullFromGitHub(silent = false) {
  if (!ghConfig.repo) return false;
  try {
    setSyncStatus('saving', 'Baixando GitHub...');
    const targetPath = getEffectiveGhPath();
    let data = await fetchJsonFromGitHub(targetPath);
    if (!data && targetPath !== 'data/params.json') {
      data = await fetchJsonFromGitHub('data/params.json');
    }
    if (!data) throw new Error(lastGhError || 'Arquivo ainda não encontrado no repositório');
    state = mergeState(data);
    safeSaveLocalCache(getActiveCacheKey(), state);
    setSyncStatus(ghConfig.token ? 'online' : 'offline', ghConfig.token ? 'Nuvem GitHub ✓' : 'Só neste aparelho');
    if (!silent) showToast('Dados baixados do repositório GitHub!');
    return true;
  } catch (err) {
    if (!silent) showToast('Não foi possível baixar do GitHub: ' + err.message);
    return false;
  }
}

async function pushToGitHub(silent = false) {
  if (!ghConfig.token) {
    if (!silent) showToast('Informe seu GitHub Token na janela de Conta para salvar na nuvem.');
    return false;
  }
  try {
    setSyncStatus('saving', 'Salvando GitHub...');
    const targetPath = getEffectiveGhPath();
    const who = authSession?.username || 'padrao';
    const r = await putJsonToGitHub(targetPath, state, `Sync Calc3D Studio (${who})`);
    if (!r.ok) throw new Error(r.error);
    setSyncStatus('online', 'Nuvem GitHub ✓');
    if (!silent) showToast(`Conta sincronizada no GitHub (${targetPath})!`);
    return true;
  } catch (err) {
    setSyncStatus('offline', 'Erro GitHub');
    if (!silent) showToast('Erro ao salvar no GitHub: ' + err.message);
    return false;
  }
}

async function fetchStateFromServer(silent = false) {
  try {
    setSyncStatus('saving', 'Sincronizando...');
    const res = await fetch('/api/state', { headers: getAuthHeaders(), cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    serverAvailable = true;
    state = mergeState(await res.json());
    safeSaveLocalCache(getActiveCacheKey(), state);
    setSyncStatus('online', 'Sincronizado');
    if (!silent) showToast('Parâmetros sincronizados com o servidor!');
    return true;
  } catch {
    serverAvailable = false;
    // Fallback automático: baixar do repositório GitHub público!
    const okGh = await pullFromGitHub(true);
    if (okGh) {
      if (!silent) showToast('Sincronizado com o repositório GitHub!');
      return true;
    }
    setSyncStatus('offline', 'Modo Offline');
    if (!silent) showToast('Usando dados salvos localmente.');
    return false;
  }
}

function saveState() {
  safeSaveLocalCache(getActiveCacheKey(), state);
  refreshRawParamsEditor();
  clearTimeout(saveDebounceTimer);
  setSyncStatus('saving', 'Salvando...');
  saveDebounceTimer = setTimeout(async () => {
    let syncedLocal = false;
    if (serverAvailable || location.hostname === 'localhost' || location.hostname.startsWith('192.168.')) {
      try {
        const res = await fetch('/api/state', {
          method: 'PUT',
          headers: getAuthHeaders(),
          body: JSON.stringify(state)
        });
        if (res.ok) {
          serverAvailable = true;
          syncedLocal = true;
          setSyncStatus('online', 'Sincronizado');
        }
      } catch {
        serverAvailable = false;
      }
    }
    if (ghConfig.token && ghConfig.autoPush) {
      clearTimeout(ghPushDebounceTimer);
      ghPushDebounceTimer = setTimeout(() => pushToGitHub(true), 1200);
    } else if (!syncedLocal) {
      setSyncStatus('offline', 'Só neste aparelho');
    }
  }, 250);
}

// ============================================================================
// PARSER OFFLINE DE .3MF E .GCODE
// ============================================================================
async function readZipEntries(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  const bytes = new Uint8Array(arrayBuffer);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocdOffset = i; break; }
  }
  if (eocdOffset === -1) throw new Error('Arquivo .3MF inválido.');

  const cdCount = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  const entries = {};

  for (let i = 0; i < cdCount; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(cdOffset + 10, true);
    const compSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);
    const fileName = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    entries[fileName] = { method, compSize, localHeaderOffset };
    cdOffset += 46 + nameLen + extraLen + commentLen;
  }

  async function extractBytes(name) {
    const entry = entries[name];
    if (!entry) return null;
    const lh = entry.localHeaderOffset;
    const dataStart = lh + 30 + view.getUint16(lh + 26, true) + view.getUint16(lh + 28, true);
    const compressed = bytes.subarray(dataStart, dataStart + entry.compSize);
    if (entry.method === 0) return compressed;
    if (entry.method === 8) {
      const ds = new DecompressionStream('deflate-raw');
      const w = ds.writable.getWriter();
      w.write(compressed);
      w.close();
      return new Uint8Array(await new Response(ds.readable).arrayBuffer());
    }
    throw new Error('Método ZIP não suportado: ' + entry.method);
  }

  return {
    list: Object.keys(entries),
    getText: async (n) => { const b = await extractBytes(n); return b ? decoder.decode(b) : null; },
    getBytes: extractBytes
  };
}

function parseDurationToSeconds(str) {
  if (!str) return 0;
  const s = String(str).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(parseFloat(s));
  let total = 0;
  const d = s.match(/(\d+)\s*d/i), h = s.match(/(\d+)\s*h/i), m = s.match(/(\d+)\s*m(?!s)/i), sec = s.match(/(\d+)\s*s/i);
  if (d) total += parseInt(d[1], 10) * 86400;
  if (h) total += parseInt(h[1], 10) * 3600;
  if (m) total += parseInt(m[1], 10) * 60;
  if (sec) total += parseInt(sec[1], 10);
  return total;
}

function parseGcodeText(text, fileName) {
  const sample = text.slice(0, 80000) + '\n' + (text.length > 80000 ? text.slice(-80000) : '');
  let seconds = 0;
  let slicer = 'G-code';
  if (/BambuStudio/i.test(sample)) slicer = 'Bambu Studio';
  else if (/OrcaSlicer/i.test(sample)) slicer = 'OrcaSlicer';
  else if (/PrusaSlicer/i.test(sample)) slicer = 'PrusaSlicer';
  else if (/Cura_SteamEngine/i.test(sample)) slicer = 'Ultimaker Cura';

  const bTime = sample.match(/total estimated time:\s*(.+)/i);
  const pTime = sample.match(/estimated printing time[^=]*=\s*(.+)/i);
  const cTime = sample.match(/^;TIME:(\d+)/m);
  if (bTime) seconds = parseDurationToSeconds(bTime[1]);
  else if (pTime) seconds = parseDurationToSeconds(pTime[1]);
  else if (cTime) seconds = parseInt(cTime[1], 10);

  const weights = [];
  const multi = sample.match(/filament used \[g\]\s*=\s*([0-9.,\s]+)/i) || sample.match(/total filament weight \[g\]\s*:\s*([0-9.,\s]+)/i);
  if (multi) {
    multi[1].split(',').map(v => parseFloat(v.trim())).filter(v => v > 0).forEach((w, idx) => {
      weights.push({ label: `Filamento #${idx + 1}`, weightGrams: Number(w.toFixed(2)), purgeGrams: 0 });
    });
  } else {
    const cm = sample.match(/;Filament used:\s*([0-9.]+)m/i);
    if (cm) weights.push({ label: 'Filamento (Cura)', weightGrams: Number((parseFloat(cm[1]) * 2.98).toFixed(2)), purgeGrams: 0 });
  }

  const flush = sample.match(/flush.*?\[g\]\s*[:=]\s*([0-9.]+)/i);
  if (flush && weights.length > 0) weights[0].purgeGrams = Number(parseFloat(flush[1]).toFixed(2));

  return { slicer, projectName: fileName.replace(/\.(gcode|gco|g|3mf)$/i, ''), seconds, materials: weights, thumbDataUrl: '' };
}

async function parse3mfFile(file) {
  const zip = await readZipEntries(await file.arrayBuffer());
  let seconds = 0, materials = [], slicer = '.3MF', thumbDataUrl = '';

  const thumbName = zip.list.find(n => /Metadata\/plate_1\.png$/i.test(n) || /thumbnail.*\.png$/i.test(n));
  if (thumbName) {
    const b = await zip.getBytes(thumbName);
    if (b) {
      thumbDataUrl = await new Promise(res => {
        const fr = new FileReader();
        fr.onload = () => res(fr.result);
        fr.readAsDataURL(new Blob([b], { type: 'image/png' }));
      });
    }
  }

  const sliceInfo = zip.list.find(n => /Metadata\/slice_info\.config$/i.test(n));
  if (sliceInfo) {
    const xmlStr = await zip.getText(sliceInfo);
    if (xmlStr) {
      slicer = 'Bambu Studio / OrcaSlicer (.3MF)';
      const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');
      doc.querySelectorAll('metadata[key="prediction"]').forEach(el => seconds += parseInt(el.getAttribute('value') || '0', 10));
      doc.querySelectorAll('filament').forEach((f, idx) => {
        const g = parseFloat(f.getAttribute('used_g') || '0');
        if (g > 0) materials.push({ label: `${f.getAttribute('type') || 'PLA'} #${idx + 1}`, weightGrams: Number(g.toFixed(2)), purgeGrams: 0 });
      });
      if (materials.length === 0) {
        let tw = 0;
        doc.querySelectorAll('metadata[key="weight"]').forEach(el => tw += parseFloat(el.getAttribute('value') || '0'));
        if (tw > 0) materials.push({ label: 'Filamento .3MF', weightGrams: Number(tw.toFixed(2)), purgeGrams: 0 });
      }
    }
  }

  if (seconds === 0 && materials.length === 0) {
    const gc = zip.list.find(n => /\.gcode$/i.test(n));
    if (gc) {
      const p = parseGcodeText(await zip.getText(gc), file.name);
      return { ...p, slicer: p.slicer + ' (.3MF)', thumbDataUrl };
    }
  }

  return { slicer, projectName: file.name.replace(/\.3mf$/i, ''), seconds, materials, thumbDataUrl };
}

async function handleSlicerFile(file) {
  if (!file) return;
  try {
    const result = /\.3mf$/i.test(file.name) ? await parse3mfFile(file) : parseGcodeText(await file.text(), file.name);
    if (result.projectName) document.getElementById('proj-name').value = result.projectName;
    if (result.seconds > 0) {
      document.getElementById('print-time').value = formatSecondsToHHMM(result.seconds);
    }
    if (result.materials.length > 0) {
      const sp = state.inventory[0] || { id: '', pricePerKg: 115 };
      calcMaterials = result.materials.map(m => ({ spoolId: sp.id, label: m.label, pricePerKg: sp.pricePerKg, weightGrams: m.weightGrams, purgeGrams: m.purgeGrams || 0 }));
      renderMaterialsRows();
    }
    currentThumbDataUrl = result.thumbDataUrl ? await compressImageDataUrl(result.thumbDataUrl, 540, 0.78) : '';
    if (currentThumbDataUrl && !currentProductPhotoDataUrl) {
      currentProductPhotoDataUrl = currentThumbDataUrl;
    }
    const infoEl = document.getElementById('slicer-info');
    const totalG = result.materials.reduce((a, b) => a + b.weightGrams + (b.purgeGrams || 0), 0);
    infoEl.innerHTML = `
      ${currentThumbDataUrl ? `<img src="${currentThumbDataUrl}" class="dropzone-thumb" alt="Preview" />` : ''}
      <div>
        <div style="font-weight:700;color:var(--primary);">${esc(file.name)}</div>
        <div>${esc(result.slicer)} • <strong>${Math.floor(result.seconds / 3600)}h ${Math.round((result.seconds % 3600) / 60)}m</strong> • <strong>${fmtNum(totalG, 1)}g</strong></div>
      </div>`;
    infoEl.classList.add('visible');
    recalculate();
    showToast('Arquivo importado!');
  } catch (err) {
    showToast('Erro ao ler arquivo: ' + err.message);
  }
}

// ============================================================================
// MOTOR FINANCEIRO (USA ENERGIA & MÃO DE OBRA DAS CONFIGURAÇÕES)
// ============================================================================
function applyRounding(value, mode) {
  if (!isFinite(value) || value <= 0) return 0;
  if (mode === '0.5') return Math.ceil(value * 2) / 2;
  if (mode === '1') return Math.ceil(value);
  if (mode === '5') return Math.ceil(value / 5) * 5;
  if (mode === '90') return Math.floor(value) + 0.9;
  return value;
}

function calcMarketplacePrice(targetNet, ch, totalCost, rounding) {
  const pct = (ch.feePct + ch.taxPct) / 100;
  if (pct >= 0.99) return { valid: false, price: Infinity, netProfit: -Infinity };
  const price = applyRounding((targetNet + ch.fixedFee + ch.extraShipping) / (1 - pct), rounding);
  const fees = price * pct + ch.fixedFee + ch.extraShipping;
  return { valid: true, price, fees, netProfit: price - fees - totalCost };
}

function recalculate() {
  const s = state.settings;
  const printer = state.printers.find(p => p.id === document.getElementById('proj-printer').value) || state.printers[0];
  const qty = Math.max(1, parseInt(document.getElementById('proj-qty').value || '1', 10));
  const mult = document.getElementById('proj-qty-mode').value === 'per_unit' ? qty : 1;

  const rawPrintTime = document.getElementById('print-time')?.value || '';
  const parsedPrintHours = parsePrintTimeToHours(rawPrintTime);
  const manualSwapEnabled = calcMaterials.length > 1 && Boolean(document.getElementById('chk-manual-swap')?.checked);
  const manualSwapFee = Math.max(0, parseFloat(document.getElementById('manual-swap-fee')?.value || '0'));
  const swapCount = manualSwapEnabled ? Math.max(0, calcMaterials.length - 1) : 0;
  const manualSwapCost = swapCount * manualSwapFee;

  // Se troca manual (sem AMS) estiver ativa e houver tempos individuais preenchidos, usa a soma deles
  const sumMatMinutes = manualSwapEnabled
    ? calcMaterials.reduce((a, m) => a + Math.max(0, parseFloat(m.timeMinutes) || 0), 0)
    : 0;
  const basePrintHours = (manualSwapEnabled && sumMatMinutes > 0)
    ? (sumMatMinutes / 60)
    : parsedPrintHours;
  const totalPrintHours = basePrintHours * mult;
  const laborMinutes = Math.max(0, parseFloat(document.getElementById('labor-minutes').value || '0')) * mult;

  // Parâmetros vindos da aba Configurações e da Impressora selecionada
  const kwh = Math.max(0, Number(s.defaultKwh ?? 0.92));
  const watts = Math.max(0, Number(printer ? printer.watts : 150));
  const laborRate = Math.max(0, Number(s.defaultLaborRate ?? 35));
  const minProfit = Math.max(0, Number(s.minProfit ?? 0));
  const failureRate = Math.max(0, Number(s.defaultFailureRate ?? (printer ? printer.failureRate : 5)));
  const overheadFixed = Math.max(0, Number(s.defaultOverheadFixed ?? 0));
  const directTaxPct = Math.max(0, Number(s.defaultDirectTax ?? 0));

  const profitInput = Math.max(0, parseFloat(document.getElementById('profit-percent').value || '0'));
  const discountPct = Math.min(90, Math.max(0, parseFloat(document.getElementById('proj-discount').value || '0')));
  const roundingMode = document.getElementById('price-rounding').value;

  let totalWeightGrams = 0, materialCost = 0;
  calcMaterials.forEach(m => {
    const w = Math.max(0, parseFloat(m.weightGrams) || 0);
    const p = Math.max(0, parseFloat(m.purgeGrams) || 0);
    const priceKg = Math.max(0, parseFloat(m.pricePerKg) || 0);
    const g = (w + p) * mult;
    totalWeightGrams += g;
    materialCost += (g / 1000) * priceKg;
  });

  const energyCost = (watts / 1000) * totalPrintHours * kwh;
  const deprPerH = printer && printer.lifespanHours > 0 ? printer.price / printer.lifespanHours : 0;
  const machineCost = (deprPerH + (printer ? printer.maintPerHour : 0)) * totalPrintHours;
  const laborCost = (laborMinutes / 60) * laborRate;
  const extrasCost = calcExtras.reduce((a, ex) => a + Math.max(0, parseFloat(ex.qty) || 0) * Math.max(0, parseFloat(ex.unitCost) || 0), 0);
  const failureCost = (materialCost + energyCost + machineCost) * (failureRate / 100);
  const totalCost = materialCost + energyCost + machineCost + laborCost + extrasCost + manualSwapCost + failureCost + overheadFixed;

  const basePrice = pricingMode === 'markup'
    ? totalCost * (1 + profitInput / 100)
    : totalCost / (1 - Math.min(95, profitInput) / 100);

  const discounted = basePrice * (1 - discountPct / 100);
  const effectiveBeforeTax = (totalCost > 0 && minProfit > 0) ? Math.max(discounted, totalCost + minProfit) : discounted;
  const finalDirectPrice = totalCost > 0
    ? applyRounding(effectiveBeforeTax / Math.max(0.05, 1 - directTaxPct / 100), roundingMode)
    : 0;
  const directTaxValue = finalDirectPrice * (directTaxPct / 100);
  const netProfit = finalDirectPrice - directTaxValue - totalCost;
  const unitPrice = finalDirectPrice / qty;
  const realMarginPct = finalDirectPrice > 0 ? (netProfit / finalDirectPrice) * 100 : 0;
  const realMarkupPct = totalCost > 0 ? (netProfit / totalCost) * 100 : 0;
  const paybackUnits = printer && (netProfit / qty) > 0 ? Math.ceil(printer.price / (netProfit / qty)) : null;

  lastCalculation = {
    projectName: document.getElementById('proj-name').value.trim() || 'Peça 3D',
    clientName: (document.getElementById('pdf-client-name')?.value || '').trim(),
    printerName: printer ? printer.name : '-',
    qty, leadTime: parseInt(document.getElementById('proj-leadtime').value || '0', 10),
    notes: document.getElementById('proj-notes').value.trim(),
    totalWeightGrams, totalPrintHours, materialCost, energyCost, machineCost, laborCost,
    extrasCost, manualSwapCost, swapCount, failureCost, overheadFixed, totalCost, directTaxValue, finalDirectPrice,
    unitPrice, netProfit, realMarginPct, realMarkupPct, paybackUnits, roundingMode,
    targetNetRevenue: totalCost + Math.max(0, netProfit)
  };

  renderSummary(lastCalculation);
  renderMarketplacesTables(lastCalculation);
  saveLastSession();
}

function renderSummary(c) {
  document.getElementById('out-final-price').textContent = fmtBRL(c.finalDirectPrice);
  document.getElementById('out-unit-sub').textContent = `Unitário: ${fmtBRL(c.unitPrice)} • ${c.qty} un. • ${fmtNum(c.totalWeightGrams, 1)}g • ${fmtNum(c.totalPrintHours, 1)}h`;
  document.getElementById('out-total-cost').textContent = fmtBRL(c.totalCost);
  document.getElementById('out-net-profit').textContent = fmtBRL(c.netProfit);
  document.getElementById('out-margin-markup').textContent = `${fmtNum(c.realMarginPct, 1)}% / ${fmtNum(c.realMarkupPct, 0)}%`;
  document.getElementById('out-payback').textContent = c.paybackUnits ? `${c.paybackUnits} un.` : 'Sem lucro';

  const d = Math.max(0.01, c.finalDirectPrice);
  const segs = [
    [c.materialCost, '#38bdf8'], [c.energyCost, '#f59e0b'], [c.machineCost, '#a855f7'],
    [c.laborCost, '#ec4899'], [c.extrasCost + (c.manualSwapCost || 0) + c.failureCost + c.overheadFixed + c.directTaxValue, '#64748b'],
    [Math.max(0, c.netProfit), '#22c55e']
  ];
  document.getElementById('cost-bar').innerHTML = segs.map(([v, col]) => `<div style="width:${(v / d) * 100}%;background:${col};"></div>`).join('');
  document.getElementById('cost-breakdown').innerHTML = `
    <li><span>Material (${fmtNum(c.totalWeightGrams, 1)}g)</span><strong>${fmtBRL(c.materialCost)}</strong></li>
    <li><span>Energia (${fmtNum(c.totalPrintHours, 2)}h)</span><strong>${fmtBRL(c.energyCost)}</strong></li>
    <li><span>Máquina (Deprec. + Manut.)</span><strong>${fmtBRL(c.machineCost)}</strong></li>
    <li><span>Mão de Obra</span><strong>${fmtBRL(c.laborCost)}</strong></li>
    ${(c.manualSwapCost || 0) > 0 ? `<li><span>Troca Manual (${c.swapCount} troca${c.swapCount > 1 ? 's' : ''})</span><strong>${fmtBRL(c.manualSwapCost)}</strong></li>` : ''}
    <li><span>Extras + Risco + Fixos</span><strong>${fmtBRL(c.extrasCost + c.failureCost + c.overheadFixed)}</strong></li>
    ${c.directTaxValue > 0 ? `<li><span>Impostos</span><strong>${fmtBRL(c.directTaxValue)}</strong></li>` : ''}
    <li class="total-row"><span>Custo Total</span><span>${fmtBRL(c.totalCost)}</span></li>`;
}

// ============================================================================
// RENDERIZAÇÃO DE LINHAS, TABELAS & MODAIS
// ============================================================================
function syncManualSwapBar() {
  const bar = document.getElementById('manual-swap-bar');
  const chk = document.getElementById('chk-manual-swap');
  const feeWrap = document.getElementById('manual-swap-fee-wrap');
  const badge = document.getElementById('manual-swap-count-badge');
  if (!bar || !chk) return;
  const multi = calcMaterials.length > 1;
  bar.classList.toggle('visible', multi);
  if (!multi) chk.checked = false;
  const active = multi && chk.checked;
  bar.classList.toggle('active', active);
  if (feeWrap) feeWrap.style.display = active ? 'flex' : 'none';
  if (badge) {
    const swaps = Math.max(1, calcMaterials.length - 1);
    badge.textContent = `${swaps} troca${swaps > 1 ? 's' : ''}`;
  }
}

function renderMaterialsRows() {
  syncManualSwapBar();
  const container = document.getElementById('materials-list');
  const manualMode = calcMaterials.length > 1 && Boolean(document.getElementById('chk-manual-swap')?.checked);
  const formatSpoolOption = (s) => {
    const brandPart = s.brand && s.brand !== '-' ? ` • ${s.brand}` : '';
    return `${s.name}${brandPart} (${s.type})`;
  };
  const opts = (sel) => `<option value="">Selecionar filamento...</option>` + state.inventory.map(s => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(formatSpoolOption(s))}</option>`).join('');

  container.innerHTML = calcMaterials.map((m, idx) => {
    const sp = state.inventory.find(s => s.id === m.spoolId);
    const activeColor = sp?.color || '#64748b';
    const isPresetPrice = Boolean(sp && Number(m.pricePerKg) === Number(sp.pricePerKg));
    const swatchesHtml = state.inventory.map(s => `
      <button type="button" class="swatch-btn ${s.id === m.spoolId ? 'active' : ''}" data-spool-id="${s.id}" style="background:${esc(s.color || '#64748b')};" title="${esc(formatSpoolOption(s))}" aria-label="${esc(s.name)}"></button>
    `).join('');

    return `
    <div class="dynamic-row ${manualMode ? 'has-manual-time' : ''}" data-idx="${idx}">
      <div class="field">
        <label>Filamento</label>
        <div class="spool-select-wrap">
          <span class="spool-color-pill" style="background:${esc(activeColor)};" title="${esc(sp ? sp.name : 'Cor')}"></span>
          <select class="mat-spool">${opts(m.spoolId)}</select>
        </div>
      </div>
      <div class="field"><label>R$/kg</label><input type="number" class="mat-price ${isPresetPrice ? 'is-preset' : ''}" value="${m.pricePerKg === '' || m.pricePerKg == null ? '' : m.pricePerKg}" placeholder="R$/kg" title="${isPresetPrice ? 'Preço da predefinição (clique para editar)' : 'Preço personalizado'}" /></div>
      <div class="field"><label>Peso (g)</label><input type="number" step="0.1" class="mat-weight" value="${m.weightGrams === '' || m.weightGrams == null ? '' : m.weightGrams}" placeholder="Peso (g)" /></div>
      <div class="field"><label>Purga (g)</label><input type="number" step="0.1" class="mat-purge" value="${m.purgeGrams === '' || m.purgeGrams == null ? '' : m.purgeGrams}" placeholder="Purga (g)" /></div>
      ${manualMode ? `<div class="field"><label>Tempo (min)</label><input type="number" min="0" step="1" class="mat-time" value="${m.timeMinutes === '' || m.timeMinutes == null ? '' : m.timeMinutes}" placeholder="min" /></div>` : ''}
      <button class="btn btn-sm btn-danger mat-remove" ${calcMaterials.length <= 1 ? 'disabled' : ''}>✕</button>
      ${state.inventory.length ? `<div class="swatch-strip"><span style="font-size:0.71rem;color:var(--text-muted);margin-right:2px;">Cor:</span>${swatchesHtml}</div>` : ''}
    </div>`;
  }).join('');

  container.querySelectorAll('.dynamic-row').forEach(row => {
    const idx = parseInt(row.dataset.idx, 10);
    const selectEl = row.querySelector('.mat-spool');
    const priceInput = row.querySelector('.mat-price');
    const pillEl = row.querySelector('.spool-color-pill');

    const applySpoolSelection = (spoolId) => {
      const sp = state.inventory.find(s => s.id === spoolId);
      calcMaterials[idx].spoolId = spoolId;
      selectEl.value = spoolId;
      if (sp) {
        calcMaterials[idx].label = sp.name;
        calcMaterials[idx].pricePerKg = sp.pricePerKg;
        priceInput.value = sp.pricePerKg;
        priceInput.classList.add('is-preset');
        priceInput.title = 'Preço da predefinição (clique para editar)';
        if (pillEl) pillEl.style.background = sp.color || '#64748b';
      } else {
        priceInput.classList.remove('is-preset');
        priceInput.title = 'Preço personalizado';
        if (pillEl) pillEl.style.background = '#64748b';
      }
      row.querySelectorAll('.swatch-btn').forEach(b => b.classList.toggle('active', b.dataset.spoolId === spoolId));
      recalculate();
    };

    selectEl.addEventListener('change', e => applySpoolSelection(e.target.value));
    row.querySelectorAll('.swatch-btn').forEach(btn => {
      btn.addEventListener('click', () => applySpoolSelection(btn.dataset.spoolId));
    });
    priceInput.addEventListener('input', e => {
      const val = parseFloat(e.target.value) || 0;
      calcMaterials[idx].pricePerKg = val;
      const sp = state.inventory.find(s => s.id === calcMaterials[idx].spoolId);
      priceInput.classList.toggle('is-preset', Boolean(sp && Number(val) === Number(sp.pricePerKg)));
      recalculate();
    });
    row.querySelector('.mat-weight').addEventListener('input', e => { calcMaterials[idx].weightGrams = e.target.value === '' ? '' : (parseFloat(e.target.value) || 0); recalculate(); });
    row.querySelector('.mat-purge').addEventListener('input', e => { calcMaterials[idx].purgeGrams = e.target.value === '' ? '' : (parseFloat(e.target.value) || 0); recalculate(); });
    const timeEl = row.querySelector('.mat-time');
    if (timeEl) {
      timeEl.addEventListener('input', e => {
        calcMaterials[idx].timeMinutes = e.target.value === '' ? '' : Math.max(0, parseFloat(e.target.value) || 0);
        const totalM = calcMaterials.reduce((a, m) => a + (parseFloat(m.timeMinutes) || 0), 0);
        if (totalM > 0) {
          document.getElementById('print-time').value = formatMinutesToHHMM(totalM);
        }
        recalculate();
      });
    }
    row.querySelector('.mat-remove').addEventListener('click', () => {
      if (calcMaterials.length > 1) { calcMaterials.splice(idx, 1); renderMaterialsRows(); recalculate(); }
    });
  });
}

function renderExtrasRows() {
  const c = document.getElementById('extras-list');
  if (!calcExtras.length) { c.innerHTML = `<div class="help-text">Nenhum item extra.</div>`; return; }
  c.innerHTML = calcExtras.map((ex, idx) => `
    <div class="extra-row" data-idx="${idx}">
      <div class="field"><label>Item</label><input class="ex-name" value="${esc(ex.name)}" /></div>
      <div class="field"><label>Qtd</label><input type="number" class="ex-qty" value="${ex.qty}" /></div>
      <div class="field"><label>Unit. (R$)</label><input type="number" step="0.1" class="ex-cost" value="${ex.unitCost}" /></div>
      <button class="btn btn-sm btn-danger ex-remove">✕</button>
    </div>`).join('');
  c.querySelectorAll('.extra-row').forEach(r => {
    const idx = parseInt(r.dataset.idx, 10);
    r.querySelector('.ex-name').addEventListener('input', e => calcExtras[idx].name = e.target.value);
    r.querySelector('.ex-qty').addEventListener('input', e => { calcExtras[idx].qty = parseFloat(e.target.value) || 0; recalculate(); });
    r.querySelector('.ex-cost').addEventListener('input', e => { calcExtras[idx].unitCost = parseFloat(e.target.value) || 0; recalculate(); });
    r.querySelector('.ex-remove').addEventListener('click', () => { calcExtras.splice(idx, 1); renderExtrasRows(); recalculate(); });
  });
}

function renderPrinterSelect() {
  const sel = document.getElementById('proj-printer');
  const prev = sel.value;
  sel.innerHTML = state.printers.map(p => `<option value="${p.id}">${esc(p.name)} (${p.type})</option>`).join('');
  if (state.printers.some(p => p.id === prev)) sel.value = prev;
}

function renderMarketplacesTables(c) {
  document.getElementById('quick-marketplaces-body').innerHTML = state.channels.map(ch => {
    const r = calcMarketplacePrice(c.targetNetRevenue, ch, c.totalCost, c.roundingMode);
    return `<tr><td><strong>${esc(ch.name)}</strong></td><td>${ch.feePct + ch.taxPct}%${ch.fixedFee ? '+' + fmtBRL(ch.fixedFee) : ''}</td><td style="color:var(--primary);font-weight:700;">${r.valid ? fmtBRL(r.price) : '—'}</td><td style="color:var(--success);">${r.valid ? fmtBRL(r.netProfit) : '—'}</td></tr>`;
  }).join('');
  document.getElementById('marketplaces-table-body').innerHTML = state.channels.map(ch => {
    const r = calcMarketplacePrice(c.targetNetRevenue, ch, c.totalCost, c.roundingMode);
    return `<tr><td><strong>${esc(ch.name)}</strong></td><td>${ch.feePct}%</td><td>${fmtBRL(ch.fixedFee)}</td><td>${ch.taxPct}%</td><td>${fmtBRL(ch.extraShipping)}</td><td style="color:var(--primary);font-weight:700;">${r.valid ? fmtBRL(r.price) : '—'}</td><td style="color:var(--success);">${r.valid ? fmtBRL(r.netProfit) : '—'}</td><td><button class="btn btn-sm" onclick="openChannelModal('${ch.id}')">Editar</button> <button class="btn btn-sm btn-danger" onclick="deleteChannel('${ch.id}')">Excluir</button></td></tr>`;
  }).join('');
}

function renderPrintersTable() {
  document.getElementById('printers-table-body').innerHTML = state.printers.map(p => `
    <tr>
      <td><strong>${esc(p.name)}</strong></td>
      <td><span class="badge ${p.type === 'SLA' ? 'badge-amber' : 'badge-blue'}">${esc(p.type)}</span></td>
      <td>${p.watts}W</td><td>${fmtBRL(p.price)}</td><td>${p.lifespanHours}h</td>
      <td>${fmtBRL(p.lifespanHours > 0 ? p.price / p.lifespanHours : 0)}/h</td>
      <td>${fmtBRL(p.maintPerHour)}/h</td><td>${p.failureRate}%</td>
      <td><button class="btn btn-sm" onclick="openPrinterModal('${p.id}')">Editar</button> <button class="btn btn-sm btn-danger" onclick="deletePrinter('${p.id}')">Excluir</button></td>
    </tr>`).join('');
}

function renderInventoryTable() {
  document.getElementById('inventory-table-body').innerHTML = state.inventory.map(s => {
    const pct = s.totalGrams > 0 ? Math.min(100, Math.max(0, (s.remainingGrams / s.totalGrams) * 100)) : 0;
    const col = pct < 20 ? 'var(--danger)' : pct < 45 ? 'var(--warning)' : 'var(--success)';
    return `<tr>
      <td><span class="stock-color-badge" style="background:${esc(s.color)};"></span><strong>${esc(s.name)}</strong></td>
      <td><span class="badge badge-blue">${esc(s.type)}</span></td><td>${esc(s.brand)}</td>
      <td>${fmtBRL(s.pricePerKg)}</td><td>${fmtNum(s.remainingGrams, 0)}g / ${fmtNum(s.totalGrams, 0)}g</td>
      <td><div class="stock-bar-bg"><div class="stock-bar-fill" style="width:${pct}%;background:${col};"></div></div></td>
      <td><button class="btn btn-sm" onclick="openSpoolModal('${s.id}')">Editar</button> <button class="btn btn-sm btn-danger" onclick="deleteSpool('${s.id}')">Excluir</button></td>
    </tr>`;
  }).join('');
}

function renderProducts() {
  const q = (document.getElementById('history-search').value || '').toLowerCase();
  const list = state.history.filter(h => h.projectName.toLowerCase().includes(q) || (h.clientName || '').toLowerCase().includes(q));
  document.getElementById('dash-count').textContent = state.history.length;
  document.getElementById('dash-revenue').textContent = fmtBRL(state.history.reduce((a, b) => a + b.finalDirectPrice, 0));
  document.getElementById('dash-cost').textContent = fmtBRL(state.history.reduce((a, b) => a + b.totalCost, 0));
  document.getElementById('dash-profit').textContent = fmtBRL(state.history.reduce((a, b) => a + b.netProfit, 0));

  document.getElementById('history-table-body').innerHTML = list.length ? list.map(h => `
    <tr>
      <td>${new Date(h.createdAt).toLocaleDateString('pt-BR')}</td>
      <td><strong>${esc(h.projectName)}</strong></td><td>${esc(h.clientName || '—')}</td><td>${h.qty}</td>
      <td>${fmtNum(h.totalWeightGrams, 0)}g • ${fmtNum(h.totalPrintHours, 1)}h</td>
      <td>${fmtBRL(h.totalCost)}</td><td style="color:var(--primary);font-weight:700;">${fmtBRL(h.finalDirectPrice)}</td>
      <td style="color:var(--success);">${fmtBRL(h.netProfit)}</td>
      <td><button class="btn btn-sm" onclick="loadHistoryProject('${h.id}')">Abrir</button> <button class="btn btn-sm btn-danger" onclick="deleteHistoryProject('${h.id}')">Excluir</button></td>
    </tr>`).join('') : `<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:1.2rem;">Nenhum produto salvo ainda.</td></tr>`;
}

function renderApiTab() {
  const base = location.origin;
  const endpoints = [
    ['GET', '/api/params', 'Retorna todos os parâmetros (ajustes, impressoras, estoque, canais)'],
    ['GET / PUT', '/api/state', 'Lê ou substitui o estado completo salvo em data/params.json'],
    ['PATCH', '/api/settings', 'Atualiza energia, hora técnica, marca ou opções de PDF'],
    ['GET / POST / PUT / DELETE', '/api/printers', 'CRUD completo de impressoras'],
    ['GET / POST / PUT / DELETE', '/api/inventory', 'CRUD completo de filamentos/resinas'],
    ['GET / POST / PUT / DELETE', '/api/channels', 'CRUD completo de marketplaces e taxas'],
    ['POST', '/api/calculate', 'Envia peso e tempo e retorna preço e marketplaces calculados']
  ];
  document.getElementById('api-endpoints-list').innerHTML = endpoints.map(([m, p, d]) => `
    <div class="endpoint-item">
      <div><span class="badge badge-blue">${m}</span> <code style="margin-left:6px;">${base}${p}</code><div class="help-text">${d}</div></div>
      <button class="btn btn-sm" onclick="navigator.clipboard?.writeText('${base}${p}');showToast('URL copiada!')">Copiar URL</button>
    </div>`).join('');
  refreshRawParamsEditor();
}

function refreshRawParamsEditor() {
  const el = document.getElementById('raw-params-editor');
  if (!el) return;
  el.value = JSON.stringify({ settings: state.settings, printers: state.printers, inventory: state.inventory, channels: state.channels }, null, 2);
}

// ============================================================================
// MODAIS CRUD (COM SELECT DE FILAMENTOS FDM)
// ============================================================================
function openModal(t, html) {
  document.getElementById('modal-title').textContent = t;
  document.getElementById('modal-body').innerHTML = html;
  document.getElementById('modal-backdrop').classList.add('open');
}
function closeModal() { document.getElementById('modal-backdrop').classList.remove('open'); }

window.openChannelModal = (id = null) => {
  const ch = state.channels.find(c => c.id === id) || { name: '', feePct: 15, fixedFee: 4, taxPct: 4, extraShipping: 0 };
  openModal(id ? 'Editar Canal' : 'Novo Canal', `
    <div class="form-grid">
      <div class="field" style="grid-column:span 2;"><label>Nome</label><input id="m-ch-name" value="${esc(ch.name)}" /></div>
      <div class="field"><label>Comissão (%)</label><input type="number" step="0.1" id="m-ch-fee" value="${ch.feePct}" /></div>
      <div class="field"><label>Taxa Fixa (R$)</label><input type="number" step="0.1" id="m-ch-fixed" value="${ch.fixedFee}" /></div>
      <div class="field"><label>Imposto (%)</label><input type="number" step="0.1" id="m-ch-tax" value="${ch.taxPct}" /></div>
      <div class="field"><label>Frete/Extra (R$)</label><input type="number" step="0.5" id="m-ch-ship" value="${ch.extraShipping}" /></div>
    </div>
    <div style="margin-top:1rem;text-align:right;"><button class="btn btn-primary" onclick="saveChannel('${id || ''}')">Salvar</button></div>`);
};
window.saveChannel = (id) => {
  const d = { id: id || uid('ch'), name: document.getElementById('m-ch-name').value.trim() || 'Canal', feePct: +document.getElementById('m-ch-fee').value || 0, fixedFee: +document.getElementById('m-ch-fixed').value || 0, taxPct: +document.getElementById('m-ch-tax').value || 0, extraShipping: +document.getElementById('m-ch-ship').value || 0 };
  if (id) state.channels[state.channels.findIndex(c => c.id === id)] = d; else state.channels.push(d);
  saveState(); closeModal(); recalculate(); showToast('Canal salvo!');
};
window.deleteChannel = (id) => {
  if (state.channels.length <= 1) return showToast('Mantenha pelo menos 1 canal.');
  state.channels = state.channels.filter(c => c.id !== id);
  saveState(); recalculate();
};

window.openPrinterModal = (id = null) => {
  const p = state.printers.find(x => x.id === id) || { name: '', type: 'FDM', watts: 150, price: 3000, lifespanHours: 4000, maintPerHour: 0.5, failureRate: 8 };
  openModal(id ? 'Editar Impressora' : 'Nova Impressora', `
    <div class="form-grid">
      <div class="field" style="grid-column:span 2;"><label>Modelo</label><input id="m-pr-name" value="${esc(p.name)}" /></div>
      <div class="field"><label>Tipo</label><select id="m-pr-type"><option value="FDM" ${p.type === 'FDM' ? 'selected' : ''}>FDM (Filamento)</option><option value="SLA" ${p.type === 'SLA' ? 'selected' : ''}>SLA (Resina)</option></select></div>
      <div class="field"><label>Watts</label><input type="number" id="m-pr-watts" value="${p.watts}" /></div>
      <div class="field"><label>Compra (R$)</label><input type="number" id="m-pr-price" value="${p.price}" /></div>
      <div class="field"><label>Vida Útil (h)</label><input type="number" id="m-pr-life" value="${p.lifespanHours}" /></div>
      <div class="field"><label>Manut. (R$/h)</label><input type="number" step="0.05" id="m-pr-maint" value="${p.maintPerHour}" /></div>
      <div class="field"><label>Falha (%)</label><input type="number" id="m-pr-fail" value="${p.failureRate}" /></div>
    </div>
    <div style="margin-top:1rem;text-align:right;"><button class="btn btn-primary" onclick="savePrinter('${id || ''}')">Salvar</button></div>`);
};
window.savePrinter = (id) => {
  const d = { id: id || uid('pr'), name: document.getElementById('m-pr-name').value.trim() || 'Impressora', type: document.getElementById('m-pr-type').value, watts: +document.getElementById('m-pr-watts').value || 0, price: +document.getElementById('m-pr-price').value || 0, lifespanHours: +document.getElementById('m-pr-life').value || 1000, maintPerHour: +document.getElementById('m-pr-maint').value || 0, failureRate: +document.getElementById('m-pr-fail').value || 0 };
  if (id) state.printers[state.printers.findIndex(x => x.id === id)] = d; else state.printers.push(d);
  saveState(); closeModal(); renderPrintersTable(); renderPrinterSelect(); recalculate(); showToast('Impressora salva!');
};
window.deletePrinter = (id) => {
  if (state.printers.length <= 1) return showToast('Mantenha pelo menos 1 impressora.');
  state.printers = state.printers.filter(x => x.id !== id);
  saveState(); renderPrintersTable(); renderPrinterSelect(); recalculate();
};

window.openSpoolModal = (id = null) => {
  const s = state.inventory.find(x => x.id === id) || { name: '', type: 'PLA', brand: '', color: '#38bdf8', pricePerKg: 115, totalGrams: 1000, remainingGrams: 1000 };
  const typeOpts = FILAMENT_TYPES.map(t => `<option value="${esc(t)}" ${s.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const presetColors = ['#111827','#f8fafc','#94a3b8','#ef4444','#f97316','#eab308','#22c55e','#06b6d4','#2563eb','#8b5cf6','#ec4899','#92400e'];
  const presetBtns = presetColors.map(col => `<button type="button" class="swatch-btn" style="background:${col};" onclick="document.getElementById('m-sp-color').value='${col}'"></button>`).join('');
  openModal(id ? 'Editar Filamento' : 'Novo Filamento', `
    <div class="form-grid">
      <div class="field" style="grid-column:span 2;"><label>Nome / Cor do Carretel</label><input id="m-sp-name" value="${esc(s.name)}" placeholder="Ex: PLA+ Azul Royal" /></div>
      <div class="field"><label>Tipo de Filamento</label><select id="m-sp-type">${typeOpts}</select></div>
      <div class="field"><label>Marca</label><input id="m-sp-brand" value="${esc(s.brand)}" placeholder="Ex: 3D Lab, Voolt3D, Bambu" /></div>
      <div class="field" style="grid-column:span 2;">
        <label>Cor Visual do Filamento</label>
        <div style="display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;">
          <input type="color" id="m-sp-color" value="${esc(s.color)}" style="width:52px;height:38px;padding:2px;flex-shrink:0;" />
          <div class="color-preset-row" style="margin:0;">${presetBtns}</div>
        </div>
      </div>
      <div class="field"><label>Preço (R$/kg)</label><input type="number" id="m-sp-price" value="${s.pricePerKg}" /></div>
      <div class="field"><label>Peso Total (g)</label><input type="number" id="m-sp-total" value="${s.totalGrams}" /></div>
      <div class="field"><label>Restante (g)</label><input type="number" id="m-sp-rem" value="${s.remainingGrams}" /></div>
    </div>
    <div style="margin-top:1rem;text-align:right;"><button class="btn btn-primary" onclick="saveSpool('${id || ''}')">Salvar Filamento</button></div>`);
};
window.saveSpool = (id) => {
  const typeVal = document.getElementById('m-sp-type').value;
  const d = { id: id || uid('sp'), name: document.getElementById('m-sp-name').value.trim() || typeVal, type: typeVal, brand: document.getElementById('m-sp-brand').value.trim() || '-', color: document.getElementById('m-sp-color').value, pricePerKg: +document.getElementById('m-sp-price').value || 0, totalGrams: +document.getElementById('m-sp-total').value || 1000, remainingGrams: +document.getElementById('m-sp-rem').value || 0 };
  if (id) state.inventory[state.inventory.findIndex(x => x.id === id)] = d; else state.inventory.push(d);
  saveState(); closeModal(); renderInventoryTable(); renderMaterialsRows(); recalculate(); showToast('Filamento salvo!');
};
window.deleteSpool = (id) => {
  state.inventory = state.inventory.filter(x => x.id !== id);
  saveState(); renderInventoryTable(); renderMaterialsRows();
};

// ============================================================================
// EDITOR DE PDF & FINALIZAÇÃO (FOTO DO PRODUTO, LOGO, CLIENTE E CHECKBOXES)
// ============================================================================
function updatePdfPhotoPreview() {
  const box = document.getElementById('pdf-photo-preview-box');
  const img = document.getElementById('pdf-photo-preview-img');
  if (currentProductPhotoDataUrl) {
    img.src = currentProductPhotoDataUrl;
    box.style.display = 'flex';
  } else {
    box.style.display = 'none';
  }
}

function openPdfEditorModal() {
  const cfg = { ...DEFAULT_PDF_CONFIG, ...(state.settings.pdfConfig || {}) };
  document.getElementById('pdf-doc-title').value = cfg.title;
  document.getElementById('pdf-accent-color').value = cfg.accentColor;
  document.getElementById('pdf-chk-logo').checked = !!cfg.showLogo;
  document.getElementById('pdf-chk-photo').checked = !!cfg.showPhoto;
  document.getElementById('pdf-chk-client').checked = !!cfg.showClient;
  document.getElementById('pdf-chk-leadtime').checked = !!cfg.showLeadTime;
  document.getElementById('pdf-chk-pix').checked = !!cfg.showPix;
  document.getElementById('pdf-chk-unit').checked = !!cfg.showUnitPrice;
  document.getElementById('pdf-chk-notes').checked = !!cfg.showNotes;
  document.getElementById('pdf-chk-terms').checked = !!cfg.showTerms;
  document.getElementById('pdf-chk-internal').checked = false;

  document.getElementById('pdf-logo-status').textContent = state.settings.logoDataUrl
    ? 'Logo do estúdio carregada ✓'
    : 'Nenhuma logo carregada ainda';

  updatePdfPhotoPreview();
  document.getElementById('pdf-modal-backdrop').classList.add('open');
}

function closePdfEditorModal() {
  document.getElementById('pdf-modal-backdrop').classList.remove('open');
}

function getCurrentPdfOptions() {
  return {
    clientName: document.getElementById('pdf-client-name').value.trim(),
    title: document.getElementById('pdf-doc-title').value.trim() || 'ORÇAMENTO COMERCIAL',
    accentColor: document.getElementById('pdf-accent-color').value || '#0284c7',
    showLogo: document.getElementById('pdf-chk-logo').checked,
    showPhoto: document.getElementById('pdf-chk-photo').checked,
    showClient: document.getElementById('pdf-chk-client').checked,
    showLeadTime: document.getElementById('pdf-chk-leadtime').checked,
    showPix: document.getElementById('pdf-chk-pix').checked,
    showUnitPrice: document.getElementById('pdf-chk-unit').checked,
    showNotes: document.getElementById('pdf-chk-notes').checked,
    showTerms: document.getElementById('pdf-chk-terms').checked,
    includeInternal: document.getElementById('pdf-chk-internal').checked
  };
}

function generateQuoteHtml(opts = null) {
  const c = lastCalculation, s = state.settings;
  const o = opts || { ...DEFAULT_PDF_CONFIG, ...(s.pdfConfig || {}), clientName: document.getElementById('pdf-client-name')?.value.trim() || '', includeInternal: false };
  const accent = esc(o.accentColor || '#0284c7');

  const logoHtml = (o.showLogo && s.logoDataUrl)
    ? `<img src="${s.logoDataUrl}" style="max-height:58px;max-width:165px;object-fit:contain;" />`
    : '';

  const photoHtml = (o.showPhoto && currentProductPhotoDataUrl)
    ? `<div style="margin:14px 0;text-align:center;"><img src="${currentProductPhotoDataUrl}" style="max-width:100%;max-height:260px;border-radius:10px;border:1px solid #e2e8f0;object-fit:contain;" /></div>`
    : '';

  const metaParts = [];
  if (o.showClient && o.clientName) metaParts.push(`<strong>Cliente:</strong> ${esc(o.clientName)}`);
  if (o.showLeadTime) metaParts.push(`<strong>Prazo estimado:</strong> ${c.leadTime} dia(s) úteis`);

  const internalBlock = o.includeInternal ? `
    <h3 style="margin-top:22px;border-bottom:1px solid #cbd5e1;padding-bottom:6px;">Ficha Técnica &amp; Custos Internos</h3>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <tr><td style="padding:5px;">Impressora</td><td style="text-align:right;">${esc(c.printerName)}</td></tr>
      <tr><td style="padding:5px;">Peso / Tempo</td><td style="text-align:right;">${fmtNum(c.totalWeightGrams, 1)}g • ${fmtNum(c.totalPrintHours, 2)}h</td></tr>
      <tr><td style="padding:5px;">Material</td><td style="text-align:right;">${fmtBRL(c.materialCost)}</td></tr>
      <tr><td style="padding:5px;">Energia + Máquina</td><td style="text-align:right;">${fmtBRL(c.energyCost + c.machineCost)}</td></tr>
      <tr><td style="padding:5px;">Mão de Obra + Extras + Risco</td><td style="text-align:right;">${fmtBRL(c.laborCost + c.extrasCost + c.failureCost + c.overheadFixed)}</td></tr>
      <tr><td style="padding:5px;font-weight:700;">Custo Total</td><td style="text-align:right;font-weight:700;">${fmtBRL(c.totalCost)}</td></tr>
      <tr style="color:#15803d;font-weight:700;"><td style="padding:5px;">Lucro Líquido (${fmtNum(c.realMarginPct, 1)}% margem)</td><td style="text-align:right;">${fmtBRL(c.netProfit)}</td></tr>
    </table>` : '';

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"/><title>${esc(o.title)} - ${esc(c.projectName)}</title>
  <style>
    body{font-family:'Segoe UI',Arial,sans-serif;color:#0f172a;padding:28px;background:#fff}
    .box{max-width:760px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;padding:26px}
    .top{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid ${accent};padding-bottom:14px;margin-bottom:18px;gap:12px}
    table.i{width:100%;border-collapse:collapse;margin:16px 0}
    table.i th{background:#f1f5f9;text-align:left;padding:9px;font-size:12px;text-transform:uppercase;color:#475569}
    table.i td{padding:11px 9px;border-bottom:1px solid #e2e8f0;font-size:14px}
    .tot{background:#f8fafc;border:2px solid ${accent};border-radius:10px;padding:15px;display:flex;justify-content:space-between;align-items:center}
    @media print{body{padding:0}.box{border:none}}
  </style></head>
  <body><div class="box">
    <div class="top">
      <div style="display:flex;gap:14px;align-items:center;">
        ${logoHtml}
        <div>
          <div style="font-size:21px;font-weight:800;color:${accent};">${esc(s.brand)}</div>
          <div style="font-size:12px;color:#475569;">${esc(s.social)} ${s.whatsapp ? '• WhatsApp: ' + esc(s.whatsapp) : ''}</div>
        </div>
      </div>
      <div style="text-align:right;font-size:12px;color:#475569;">
        <strong style="color:${accent};font-size:13px;">${esc(o.title)}</strong><br/>
        Data: ${new Date().toLocaleDateString('pt-BR')}<br/>
        Validade: ${s.validityDays} dias
      </div>
    </div>

    ${metaParts.length ? `<div style="font-size:14px;margin-bottom:12px;">${metaParts.join(' &nbsp;|&nbsp; ')}</div>` : ''}
    ${photoHtml}

    <table class="i">
      <thead>
        <tr>
          <th>Produto</th>
          <th>Qtd</th>
          ${o.showUnitPrice ? '<th>Unitário</th>' : ''}
          <th style="text-align:right;">Subtotal</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <strong>${esc(c.projectName)}</strong>
            ${(o.showNotes && c.notes) ? `<div style="font-size:12px;color:#475569;margin-top:4px;">${esc(c.notes)}</div>` : ''}
          </td>
          <td>${c.qty}</td>
          ${o.showUnitPrice ? `<td>${fmtBRL(c.unitPrice)}</td>` : ''}
          <td style="text-align:right;font-weight:700;">${fmtBRL(c.finalDirectPrice)}</td>
        </tr>
      </tbody>
    </table>

    <div class="tot">
      <div>
        <div style="font-size:12px;color:#475569;text-transform:uppercase;">Valor Total</div>
        ${(o.showPix && s.pix) ? `<div style="font-size:12px;color:${accent};margin-top:3px;">Chave Pix: <strong>${esc(s.pix)}</strong></div>` : ''}
      </div>
      <div style="font-size:25px;font-weight:800;color:${accent};">${fmtBRL(c.finalDirectPrice)}</div>
    </div>

    ${internalBlock}
    ${(o.showTerms && s.terms) ? `<div style="margin-top:20px;font-size:12px;color:#64748b;border-top:1px solid #e2e8f0;padding-top:10px;">${esc(s.terms)}</div>` : ''}
  </div></body></html>`;
}

function downloadFile(content, name, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = name;
  a.click();
}

function sendWhatsApp() {
  const c = lastCalculation, s = state.settings;
  const client = (document.getElementById('pdf-client-name')?.value || '').trim() || 'tudo bem';
  const msg = s.waTemplate
    .replaceAll('{marca}', s.brand)
    .replaceAll('{cliente}', client)
    .replaceAll('{projeto}', c.projectName)
    .replaceAll('{qtd}', c.qty)
    .replaceAll('{unitario}', fmtBRL(c.unitPrice))
    .replaceAll('{total}', fmtBRL(c.finalDirectPrice))
    .replaceAll('{prazo}', c.leadTime)
    .replaceAll('{obs}', c.notes ? 'Obs: ' + c.notes : '');
  navigator.clipboard?.writeText(msg).catch(() => {});
  const ph = (s.whatsapp || '').replace(/\D/g, '');
  window.open(ph ? `https://wa.me/${ph}?text=${encodeURIComponent(msg)}` : `https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
}

function checkClientQuoteHash() {
  if (!location.hash.startsWith('#orcamento=')) return false;
  try {
    const data = JSON.parse(decodeURIComponent(escape(atob(location.hash.slice('#orcamento='.length)))));
    document.getElementById('app-shell').style.display = 'none';
    const v = document.getElementById('client-quote-view');
    v.classList.add('active');
    v.innerHTML = `<div class="card"><div class="card-header"><div><strong style="font-size:1.25rem;color:var(--primary);">${esc(data.brand)}</strong><div class="help-text">${esc(data.social || '')}</div></div><div class="help-text">${esc(data.date)}</div></div>
      <div class="price-hero"><div class="label">${esc(data.projectName)} (${data.qty} un.)</div><div class="value">${fmtBRL(data.totalPrice)}</div><div class="sub">Unitário: ${fmtBRL(data.unitPrice)} • Prazo: ${data.leadTime} dia(s)</div></div>
      ${data.notes ? `<p style="margin-bottom:0.8rem;">${esc(data.notes)}</p>` : ''}
      ${data.pix ? `<p style="margin-bottom:0.8rem;"><strong>Pix:</strong> <code>${esc(data.pix)}</code></p>` : ''}
      <div class="btn-group"><button class="btn btn-primary" onclick="window.print()">Imprimir / PDF</button><a class="btn" href="/" onclick="location.hash='';location.reload();">Abrir App</a></div></div>`;
    return true;
  } catch { return false; }
}

// ============================================================================
// PRODUTOS SALVOS (ANTIGO HISTÓRICO)
// ============================================================================
function saveProjectToProducts() {
  const c = lastCalculation;
  if (document.getElementById('chk-deduct-stock').checked) {
    const mult = document.getElementById('proj-qty-mode').value === 'per_unit' ? c.qty : 1;
    calcMaterials.forEach(m => {
      const sp = state.inventory.find(x => x.id === m.spoolId);
      if (sp) sp.remainingGrams = Math.max(0, sp.remainingGrams - ((parseFloat(m.weightGrams) || 0) + (parseFloat(m.purgeGrams) || 0)) * mult);
    });
    renderInventoryTable();
  }
  state.history.unshift({
    id: uid('prod'),
    createdAt: new Date().toISOString(),
    ...c,
    clientName: (document.getElementById('pdf-client-name')?.value || '').trim(),
    snapshot: {
      printerId: document.getElementById('proj-printer').value,
      qtyMode: document.getElementById('proj-qty-mode').value,
      discount: document.getElementById('proj-discount').value,
      printTime: document.getElementById('print-time').value.trim(),
      hours: Math.floor(c.totalPrintHours),
      minutes: Math.round((c.totalPrintHours % 1) * 60),
      laborMinutes: document.getElementById('labor-minutes').value,
      profitPercent: document.getElementById('profit-percent').value,
      rounding: document.getElementById('price-rounding').value,
      pricingMode,
      materials: structuredClone(calcMaterials),
      extras: structuredClone(calcExtras),
      productPhoto: currentProductPhotoDataUrl || ''
    }
  });
  saveState(); renderProducts(); showToast('Salvo na aba Produtos!');
}

window.loadHistoryProject = (id) => {
  const h = state.history.find(x => x.id === id);
  if (!h || !h.snapshot) return;
  const sn = h.snapshot;
  document.getElementById('proj-name').value = h.projectName;
  document.getElementById('pdf-client-name').value = h.clientName || '';
  document.getElementById('proj-qty').value = h.qty;
  document.getElementById('proj-leadtime').value = h.leadTime || 3;
  document.getElementById('proj-notes').value = h.notes || '';
  if (state.printers.some(p => p.id === sn.printerId)) document.getElementById('proj-printer').value = sn.printerId;
  document.getElementById('proj-qty-mode').value = sn.qtyMode;
  document.getElementById('proj-discount').value = sn.discount || 0;
  document.getElementById('discount-slider').value = Math.min(50, sn.discount || 0);
  document.getElementById('discount-slider-badge').textContent = (sn.discount || 0) + '%';
  document.getElementById('print-time').value = sn.printTime || formatMinutesToHHMM((parseFloat(sn.hours) || 0) * 60 + (parseFloat(sn.minutes) || 0));
  document.getElementById('labor-minutes').value = sn.laborMinutes || '';
  document.getElementById('profit-percent').value = sn.profitPercent;
  document.getElementById('price-rounding').value = sn.rounding || 'none';
  pricingMode = sn.pricingMode || 'markup';
  calcMaterials = structuredClone(sn.materials);
  calcExtras = structuredClone(sn.extras);
  currentProductPhotoDataUrl = sn.productPhoto || '';
  syncPricingModeUI();
  renderMaterialsRows(); renderExtrasRows(); recalculate(); switchTab('calc');
  showToast('Produto carregado na calculadora!');
};

window.deleteHistoryProject = (id) => {
  state.history = state.history.filter(x => x.id !== id);
  saveState(); renderProducts();
};

// ============================================================================
// NAVEGAÇÃO, SLIDERS, CONFIGURAÇÕES & INICIALIZAÇÃO
// ============================================================================
function switchTab(tabId) {
  document.querySelectorAll('#main-tabs button, #mobile-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + tabId));
  if (tabId === 'api') renderApiTab();
}

function syncPricingModeUI() {
  document.querySelectorAll('#pricing-mode-toggle button').forEach(b => b.classList.toggle('active', b.dataset.mode === pricingMode));
  const slider = document.getElementById('profit-slider');
  const num = document.getElementById('profit-percent');
  if (pricingMode === 'markup') {
    document.getElementById('profit-label').textContent = 'Lucro Desejado sobre Custo (%)';
    slider.max = 400;
    slider.step = 5;
  } else {
    document.getElementById('profit-label').textContent = 'Margem Real sobre Venda (%)';
    slider.max = 90;
    slider.step = 1;
    if (+num.value > 90) num.value = 50;
  }
  slider.value = Math.min(+slider.max, Math.max(0, +num.value || 0));
  document.getElementById('profit-slider-badge').textContent = (+num.value || 0) + '%';
}

function loadSelectedPrinterToSettingsUI() {
  const sel = document.getElementById('set-printer-select');
  if (!sel || !state.printers.length) return;
  const prev = sel.value || document.getElementById('proj-printer')?.value;
  sel.innerHTML = state.printers.map(p => `<option value="${p.id}">${esc(p.name)} (${p.type})</option>`).join('');
  if (state.printers.some(p => p.id === prev)) sel.value = prev;
  const p = state.printers.find(x => x.id === sel.value) || state.printers[0];
  if (!p) return;
  document.getElementById('set-printer-watts').value = p.watts ?? 95;
  document.getElementById('set-printer-price').value = p.price ?? 3600;
  document.getElementById('set-printer-life').value = p.lifespanHours ?? 8000;
  document.getElementById('set-printer-maint').value = p.maintPerHour ?? 0.35;
}

function loadSettingsToUI() {
  const s = state.settings;
  loadSelectedPrinterToSettingsUI();
  document.getElementById('set-kwh').value = s.defaultKwh ?? 0.92;
  document.getElementById('set-default-kg').value = s.defaultFilamentCost ?? 100;
  document.getElementById('set-min-profit').value = s.minProfit ?? 3;
  document.getElementById('set-labor-rate').value = s.defaultLaborRate ?? 35;
  document.getElementById('set-failure-rate').value = s.defaultFailureRate ?? 5;
  document.getElementById('set-overhead-fixed').value = s.defaultOverheadFixed ?? 0;
  document.getElementById('set-direct-tax').value = s.defaultDirectTax ?? 0;

  document.getElementById('set-brand').value = s.brand || '';
  document.getElementById('set-whatsapp').value = s.whatsapp || '';
  document.getElementById('set-social').value = s.social || '';
  document.getElementById('set-pix').value = s.pix || '';
  document.getElementById('set-validity').value = s.validityDays || 7;
  document.getElementById('set-terms').value = s.terms || '';
  document.getElementById('set-wa-template').value = s.waTemplate || '';
}

function saveOpsAndMachineSettings(showFeedback = false) {
  const selId = document.getElementById('set-printer-select')?.value;
  const pIdx = state.printers.findIndex(x => x.id === selId);
  if (pIdx >= 0) {
    state.printers[pIdx].watts = Math.max(0, +document.getElementById('set-printer-watts').value || 0);
    state.printers[pIdx].price = Math.max(0, +document.getElementById('set-printer-price').value || 0);
    state.printers[pIdx].lifespanHours = Math.max(100, +document.getElementById('set-printer-life').value || 1000);
    state.printers[pIdx].maintPerHour = Math.max(0, +document.getElementById('set-printer-maint').value || 0);
  }
  state.settings.defaultKwh = Math.max(0, +document.getElementById('set-kwh').value || 0);
  state.settings.defaultFilamentCost = Math.max(0, +document.getElementById('set-default-kg').value || 0);
  state.settings.minProfit = Math.max(0, +document.getElementById('set-min-profit').value || 0);
  state.settings.defaultLaborRate = Math.max(0, +document.getElementById('set-labor-rate').value || 0);
  state.settings.defaultFailureRate = Math.max(0, +document.getElementById('set-failure-rate').value || 0);
  state.settings.defaultOverheadFixed = Math.max(0, +document.getElementById('set-overhead-fixed').value || 0);
  state.settings.defaultDirectTax = Math.max(0, +document.getElementById('set-direct-tax').value || 0);
  saveState();
  renderPrintersTable();
  renderPrinterSelect();
  recalculate();
  if (showFeedback) showToast('Perfil da máquina e parâmetros salvos!');
}

function hydrateAllUI() {
  document.documentElement.setAttribute('data-theme', state.theme || 'dark');
  renderPrinterSelect();
  loadSettingsToUI();
  const sp = state.inventory[0] || { id: '', name: 'PLA', pricePerKg: state.settings.defaultFilamentCost ?? 100 };
  if (calcMaterials.length === 0) {
    calcMaterials = [{ spoolId: sp.id, label: sp.name, pricePerKg: sp.pricePerKg, weightGrams: '', purgeGrams: '', timeMinutes: '' }];
  }
  renderPrintersTable();
  renderInventoryTable();
  renderMaterialsRows();
  renderExtrasRows();
  renderProducts();
  renderApiTab();
  syncPricingModeUI();
  updateRestoreSessionButton();
  recalculate();
}

// ============================================================================
// SISTEMA DE CONTAS (LOGIN / CADASTRO / SAIR) & MODAL GITHUB SYNC
// ============================================================================
function updateAccountUI() {
  const btn = document.getElementById('btn-account-modal');
  const loggedBox = document.getElementById('account-logged-in-box');
  const authBox = document.getElementById('account-auth-box');
  if (authSession && authSession.username) {
    if (btn) btn.textContent = `Conta: @${authSession.username}`;
    if (loggedBox) {
      loggedBox.style.display = 'block';
      document.getElementById('acc-display-name').textContent = authSession.displayName || authSession.username;
      document.getElementById('acc-username').textContent = '@' + authSession.username;
    }
    if (authBox) authBox.style.display = 'none';
  } else {
    if (btn) btn.textContent = 'Entrar / Conta';
    if (loggedBox) loggedBox.style.display = 'none';
    if (authBox) authBox.style.display = 'block';
  }

  const badge = document.getElementById('gh-sync-badge');
  if (badge) {
    badge.textContent = ghConfig.token ? 'Leitura + Escrita Ativa' : 'Leitura Pública Ativa';
  }
}

function openAccountModal() {
  updateAccountUI();
  document.getElementById('gh-repo').value = ghConfig.repo;
  document.getElementById('gh-branch').value = ghConfig.branch;
  document.getElementById('gh-path').value = getEffectiveGhPath();
  document.getElementById('gh-token').value = ghConfig.token;
  document.getElementById('gh-auto-push').checked = !!ghConfig.autoPush;
  document.getElementById('auth-feedback').textContent = '';
  document.getElementById('account-modal-backdrop').classList.add('open');
}

function closeAccountModal() {
  document.getElementById('account-modal-backdrop').classList.remove('open');
}

async function handleAuthSubmit() {
  const username = (document.getElementById('auth-username').value || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  const password = document.getElementById('auth-password').value || '';
  const displayName = (document.getElementById('auth-display-name').value || '').trim() || username;
  const fb = document.getElementById('auth-feedback');

  if (username.length < 3 || password.length < 4) {
    fb.textContent = 'Usuário (mín. 3 letras) e senha (mín. 4 caracteres).';
    return;
  }

  // 1. Tenta autenticar no servidor local primeiro (se disponível)
  if (serverAvailable) {
    try {
      const endpoint = authModalMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, displayName })
      });
      const data = await res.json();
      if (!res.ok) { fb.textContent = data.error || 'Erro ao autenticar.'; return; }
      saveAuthSession({ username: data.user.username, displayName: data.user.displayName, token: data.token });
      await fetchStateFromServer(true);
      hydrateAllUI();
      updateAccountUI();
      closeAccountModal();
      showToast(`Bem-vindo, ${data.user.displayName}!`);
      return;
    } catch {
      serverAvailable = false;
    }
  }

  // 2. Fallback: Contas no navegador + Repositório GitHub (data/accounts/users.json)
  const localUsers = JSON.parse(localStorage.getItem(LOCAL_USERS_KEY) || '{}');
  const remoteUsers = (await fetchJsonFromGitHub('data/accounts/users.json')) || {};
  const users = { ...remoteUsers, ...localUsers };
  const pwHash = await sha256Hex(`${username}:${password}:calc3d`);

  if (authModalMode === 'register') {
    if (users[username]) { fb.textContent = 'Este usuário já existe. Use "Entrar".'; return; }
    users[username] = { username, displayName, hash: pwHash, createdAt: new Date().toISOString() };
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
    saveAuthSession({ username, displayName, token: '' });
    state = loadLocalCache();
    state.settings.brand = displayName;
    saveState();
    if (ghConfig.token) {
      await putJsonToGitHub('data/accounts/users.json', users, `Register account ${username}`);
      await pushToGitHub(true);
    }
    hydrateAllUI();
    updateAccountUI();
    closeAccountModal();
    showToast(ghConfig.token ? `Conta @${username} criada e salva na nuvem!` : `Conta @${username} criada! Cole o Token GitHub para sincronizar no celular.`);
  } else {
    const u = users[username];
    if (!u || u.hash !== pwHash) { fb.textContent = 'Usuário ou senha incorretos.'; return; }
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
    saveAuthSession({ username: u.username, displayName: u.displayName, token: '' });
    state = loadLocalCache();
    await pullFromGitHub(true);
    hydrateAllUI();
    updateAccountUI();
    closeAccountModal();
    showToast(`Conectado como @${u.username}!`);
  }
}

function toBase64Url(str) {
  return utf8ToBase64(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64url) {
  let b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  return base64ToUtf8(b64);
}

function syncGhConfigFromInputs() {
  const repoEl = document.getElementById('gh-repo');
  if (!repoEl) return;
  saveGhConfig({
    repo: repoEl.value.trim() || DEFAULT_GH_CONFIG.repo,
    branch: document.getElementById('gh-branch').value.trim() || 'main',
    path: document.getElementById('gh-path').value.trim() || DEFAULT_GH_CONFIG.path,
    token: document.getElementById('gh-token').value.trim(),
    autoPush: document.getElementById('gh-auto-push').checked
  });
}

function buildPhonePairingUrl() {
  syncGhConfigFromInputs();
  const payload = {
    s: authSession ? { username: authSession.username, displayName: authSession.displayName, token: authSession.token || '' } : null,
    g: { repo: ghConfig.repo, branch: ghConfig.branch, path: getEffectiveGhPath(), token: ghConfig.token, autoPush: ghConfig.autoPush }
  };
  const b64url = toBase64Url(JSON.stringify(payload));
  // Se estiver aberto em localhost/file://, usa automaticamente o link público do GitHub Pages para abrir no celular!
  const isLocalOrFile = location.protocol === 'file:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  const baseUrl = isLocalOrFile ? 'https://miojo2204.github.io/calc3d-studio/' : `${location.origin}${location.pathname}`;
  return `${baseUrl}#conectar=${b64url}`;
}

async function checkPhonePairingHash() {
  if (!location.hash.startsWith('#conectar=')) return false;
  try {
    const raw = location.hash.slice('#conectar='.length).trim();
    const jsonStr = raw.includes('%') ? base64ToUtf8(decodeURIComponent(raw)) : fromBase64Url(raw);
    const data = JSON.parse(jsonStr);
    if (data.g) saveGhConfig(data.g);
    if (data.s) saveAuthSession(data.s);
    // Remove o hash da barra de endereços imediatamente por segurança
    history.replaceState(null, '', location.pathname + location.search);
    updateAccountUI();
    const ok = await pullFromGitHub(true);
    if (ok) {
      showToast(authSession?.username ? `Conectado à conta @${authSession.username} (Nuvem GitHub ✓)` : 'Sincronização conectada!');
    } else {
      setSyncStatus('offline', 'Erro Token/Rede');
      showToast('Erro ao sincronizar: ' + (lastGhError || 'verifique o token GitHub'));
    }
    return ok;
  } catch (e) {
    console.error('Erro ao parear:', e);
    showToast('Link de pareamento inválido.');
    return false;
  }
}

async function handleLogout() {
  if (serverAvailable && authSession?.token) {
    fetch('/api/auth/logout', { method: 'POST', headers: getAuthHeaders() }).catch(() => {});
  }
  saveAuthSession(null);
  state = loadLocalCache();
  const pairedOk = await checkPhonePairingHash();
  if (!pairedOk) {
    await fetchStateFromServer(true);
  }
  hydrateAllUI();
  updateAccountUI();
  isHydratingInitial = false;

  window.addEventListener('hashchange', async () => {
    if (location.hash.startsWith('#conectar=')) {
      if (await checkPhonePairingHash()) {
        hydrateAllUI();
        updateAccountUI();
      }
    }
  });

  // Re-sincronizar automaticamente ao voltar para a aba/app no celular ou PC
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible') {
      if (await fetchStateFromServer(true)) hydrateAllUI();
    }
  });
  document.getElementById('sync-status').style.cursor = 'pointer';
  document.getElementById('sync-status').addEventListener('click', openAccountModal);
  updateAccountUI();
  showToast('Você saiu da conta.');
}

async function init() {
  if (checkClientQuoteHash()) return;

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    document.getElementById('btn-install-pwa').style.display = 'inline-flex';
  });
  document.getElementById('btn-install-pwa').addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    document.getElementById('btn-install-pwa').style.display = 'none';
  });

  const pairedOk = await checkPhonePairingHash();
  if (!pairedOk) {
    await fetchStateFromServer(true);
  }
  hydrateAllUI();
  updateAccountUI();
  isHydratingInitial = false;

  window.addEventListener('hashchange', async () => {
    if (location.hash.startsWith('#conectar=')) {
      if (await checkPhonePairingHash()) {
        hydrateAllUI();
        updateAccountUI();
      }
    }
  });

  // Re-sincronizar automaticamente ao voltar para a aba/app no celular ou PC
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible') {
      if (await fetchStateFromServer(true)) hydrateAllUI();
    }
  });
  document.getElementById('sync-status').style.cursor = 'pointer';
  document.getElementById('sync-status').addEventListener('click', openAccountModal);

  // Abas (Desktop + Mobile)
  document.querySelectorAll('#main-tabs button, #mobile-tabs button').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('btn-sync-now').addEventListener('click', async () => {
    if (await fetchStateFromServer(false)) hydrateAllUI();
  });

  document.getElementById('btn-theme').addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    saveState();
  });

  // Dropzone .3MF / .GCODE
  const dz = document.getElementById('slicer-dropzone'), fi = document.getElementById('slicer-file-input');
  dz.addEventListener('click', () => fi.click());
  fi.addEventListener('change', e => handleSlicerFile(e.target.files[0]));
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('dragover'); handleSlicerFile(e.dataTransfer.files[0]); });

  // Inputs da calculadora
  ['proj-name', 'proj-printer', 'proj-qty', 'proj-qty-mode', 'proj-leadtime', 'print-time', 'labor-minutes', 'price-rounding', 'proj-notes']
    .forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', recalculate);
      el.addEventListener('change', recalculate);
    });
  document.getElementById('print-time')?.addEventListener('blur', e => {
    normalizePrintTimeInput(e.target);
    recalculate();
  });

  // Sincronização bidirecional Slider <-> Input <-> Chips de Lucro Desejado
  const profitNum = document.getElementById('profit-percent');
  const profitSlider = document.getElementById('profit-slider');
  const profitBadge = document.getElementById('profit-slider-badge');
  const syncProfitChips = (val) => {
    document.querySelectorAll('#profit-quick-chips .chip').forEach(ch => {
      ch.classList.toggle('active', Number(ch.dataset.profit) === Number(val));
    });
  };
  profitSlider.addEventListener('input', () => {
    profitNum.value = profitSlider.value;
    profitBadge.textContent = profitSlider.value + '%';
    syncProfitChips(profitSlider.value);
    recalculate();
  });
  profitNum.addEventListener('input', () => {
    const val = Math.max(0, +profitNum.value || 0);
    profitSlider.value = Math.min(+profitSlider.max, val);
    profitBadge.textContent = val + '%';
    syncProfitChips(val);
    recalculate();
  });
  document.querySelectorAll('#profit-quick-chips .chip').forEach(ch => {
    ch.addEventListener('click', () => {
      const val = Number(ch.dataset.profit);
      profitNum.value = val;
      profitSlider.value = Math.min(+profitSlider.max, val);
      profitBadge.textContent = val + '%';
      syncProfitChips(val);
      recalculate();
    });
  });

  // Stepper visual de quantidade (- / +)
  const qtyInput = document.getElementById('proj-qty');
  document.getElementById('btn-qty-minus')?.addEventListener('click', () => {
    qtyInput.value = Math.max(1, (parseInt(qtyInput.value, 10) || 1) - 1);
    recalculate();
  });
  document.getElementById('btn-qty-plus')?.addEventListener('click', () => {
    qtyInput.value = (parseInt(qtyInput.value, 10) || 1) + 1;
    recalculate();
  });

  // Sincronização bidirecional Slider <-> Input de Desconto
  const discNum = document.getElementById('proj-discount');
  const discSlider = document.getElementById('discount-slider');
  const discBadge = document.getElementById('discount-slider-badge');
  discSlider.addEventListener('input', () => {
    discNum.value = discSlider.value;
    discBadge.textContent = discSlider.value + '%';
    recalculate();
  });
  discNum.addEventListener('input', () => {
    const val = Math.max(0, Math.min(90, +discNum.value || 0));
    discSlider.value = Math.min(50, val);
    discBadge.textContent = val + '%';
    recalculate();
  });

  document.querySelectorAll('#pricing-mode-toggle button').forEach(b => b.addEventListener('click', () => {
    pricingMode = b.dataset.mode;
    syncPricingModeUI();
    recalculate();
  }));

  document.getElementById('btn-add-material').addEventListener('click', () => {
    const sp = state.inventory[calcMaterials.length % Math.max(1, state.inventory.length)] || state.inventory[0] || { id: '', name: 'PLA', pricePerKg: state.settings.defaultFilamentCost ?? 100 };
    calcMaterials.push({ spoolId: sp.id, label: sp.name, pricePerKg: sp.pricePerKg, weightGrams: '', purgeGrams: '', timeMinutes: '' });
    renderMaterialsRows(); recalculate();
  });
  document.getElementById('chk-manual-swap')?.addEventListener('change', () => {
    renderMaterialsRows();
    recalculate();
  });
  document.getElementById('manual-swap-fee')?.addEventListener('input', recalculate);
  document.getElementById('btn-add-extra').addEventListener('click', () => { calcExtras.push({ name: 'Extra', qty: 1, unitCost: 1 }); renderExtrasRows(); recalculate(); });
  document.getElementById('btn-reset-calc').addEventListener('click', () => resetCalculatorFields(true));
  document.getElementById('btn-restore-session')?.addEventListener('click', restoreLastSession);

  // Ações de Finalização & Produtos
  document.getElementById('btn-save-project').addEventListener('click', saveProjectToProducts);
  document.getElementById('btn-export-whatsapp').addEventListener('click', sendWhatsApp);
  document.getElementById('btn-share-link').addEventListener('click', () => {
    const c = lastCalculation, s = state.settings;
    const b64 = btoa(unescape(encodeURIComponent(JSON.stringify({ brand: s.brand, social: s.social, pix: s.pix, date: new Date().toLocaleDateString('pt-BR'), projectName: c.projectName, qty: c.qty, unitPrice: c.unitPrice, totalPrice: c.finalDirectPrice, leadTime: c.leadTime, notes: c.notes }))));
    const url = `${location.origin}/#orcamento=${b64}`;
    navigator.clipboard?.writeText(url).then(() => showToast('Link do cliente copiado!')).catch(() => prompt('Copie o link:', url));
  });

  // Modal Editor de PDF
  document.getElementById('btn-open-pdf-editor').addEventListener('click', openPdfEditorModal);
  document.getElementById('pdf-modal-close').addEventListener('click', closePdfEditorModal);
  document.getElementById('pdf-modal-backdrop').addEventListener('click', e => { if (e.target.id === 'pdf-modal-backdrop') closePdfEditorModal(); });

  document.getElementById('pdf-product-photo-input').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const fr = new FileReader();
    fr.onload = async () => {
      currentProductPhotoDataUrl = await compressImageDataUrl(fr.result, 640, 0.78);
      updatePdfPhotoPreview();
      showToast('Foto do produto otimizada e adicionada ao PDF!');
    };
    fr.readAsDataURL(f);
  });
  document.getElementById('btn-use-3mf-thumb').addEventListener('click', () => {
    if (!currentThumbDataUrl) return showToast('Importe um arquivo .3MF com miniatura primeiro.');
    currentProductPhotoDataUrl = currentThumbDataUrl;
    updatePdfPhotoPreview();
    showToast('Miniatura do .3MF selecionada!');
  });
  document.getElementById('btn-clear-product-photo').addEventListener('click', () => {
    currentProductPhotoDataUrl = '';
    updatePdfPhotoPreview();
  });
  document.getElementById('pdf-studio-logo-input').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const fr = new FileReader();
    fr.onload = async () => {
      state.settings.logoDataUrl = await compressImageDataUrl(fr.result, 480, 0.85);
      saveState();
      document.getElementById('pdf-logo-status').textContent = 'Logo do estúdio atualizada ✓';
      showToast('Logo do estúdio salva!');
    };
    fr.readAsDataURL(f);
  });
  document.getElementById('pdf-btn-save-prefs').addEventListener('click', () => {
    const o = getCurrentPdfOptions();
    state.settings.pdfConfig = {
      title: o.title, accentColor: o.accentColor, showLogo: o.showLogo, showPhoto: o.showPhoto,
      showClient: o.showClient, showLeadTime: o.showLeadTime, showPix: o.showPix,
      showUnitPrice: o.showUnitPrice, showNotes: o.showNotes, showTerms: o.showTerms
    };
    saveState();
    showToast('Preferências do PDF salvas!');
  });
  document.getElementById('pdf-btn-generate').addEventListener('click', () => {
    const w = window.open('', '_blank', 'width=860,height=740');
    if (!w) return showToast('Permita pop-ups para gerar o PDF.');
    w.document.write(generateQuoteHtml(getCurrentPdfOptions()));
    w.document.close();
    setTimeout(() => w.print(), 300);
  });
  document.getElementById('pdf-btn-download-html').addEventListener('click', () => {
    downloadFile(generateQuoteHtml(getCurrentPdfOptions()), 'orcamento-3d.html', 'text/html;charset=utf-8;');
    showToast('HTML do orçamento baixado!');
  });
  document.getElementById('pdf-btn-whatsapp').addEventListener('click', sendWhatsApp);

  // CRUD & Modal
  document.getElementById('btn-new-channel').addEventListener('click', () => openChannelModal(null));
  document.getElementById('btn-new-printer').addEventListener('click', () => openPrinterModal(null));
  document.getElementById('btn-new-spool').addEventListener('click', () => openSpoolModal(null));
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-backdrop').addEventListener('click', e => { if (e.target.id === 'modal-backdrop') closeModal(); });

  // Produtos (antigo Histórico)
  document.getElementById('history-search').addEventListener('input', renderProducts);
  document.getElementById('btn-export-csv').addEventListener('click', () => {
    if (!state.history.length) return showToast('Nenhum produto salvo.');
    const rows = state.history.map(h => [new Date(h.createdAt).toLocaleDateString('pt-BR'), `"${h.projectName}"`, `"${h.clientName || ''}"`, h.qty, h.totalWeightGrams.toFixed(1).replace('.', ','), h.totalCost.toFixed(2).replace('.', ','), h.finalDirectPrice.toFixed(2).replace('.', ','), h.netProfit.toFixed(2).replace('.', ',')].join(';'));
    downloadFile('\uFEFFData;Produto;Cliente;Qtd;Peso(g);Custo;Venda;Lucro\r\n' + rows.join('\r\n'), 'produtos-calc3d.csv', 'text/csv;charset=utf-8;');
  });

  // Aba API & Editor JSON
  document.getElementById('btn-test-api-params').addEventListener('click', async () => {
    const out = document.getElementById('api-test-output');
    out.style.display = 'block';
    try { out.textContent = JSON.stringify(await (await fetch('/api/params')).json(), null, 2); }
    catch (e) { out.textContent = 'Erro: ' + e.message; }
  });
  document.getElementById('btn-reload-json').addEventListener('click', async () => { if (await fetchStateFromServer(false)) hydrateAllUI(); });
  document.getElementById('btn-apply-json').addEventListener('click', () => {
    try {
      const parsed = JSON.parse(document.getElementById('raw-params-editor').value);
      if (!parsed.settings || !parsed.printers || !parsed.channels) throw new Error('JSON precisa conter settings, printers e channels.');
      state.settings = { ...state.settings, ...parsed.settings };
      state.printers = parsed.printers;
      state.inventory = parsed.inventory || state.inventory;
      state.channels = parsed.channels;
      saveState(); hydrateAllUI(); showToast('Parâmetros JSON salvos!');
    } catch (err) { showToast('JSON inválido: ' + err.message); }
  });

  // Configurações: Perfil da Máquina, Presets & Parâmetros de Negócio (com auto-save)
  document.getElementById('set-printer-select')?.addEventListener('change', () => {
    const selId = document.getElementById('set-printer-select').value;
    const p = state.printers.find(x => x.id === selId);
    if (!p) return;
    document.getElementById('set-printer-watts').value = p.watts ?? 95;
    document.getElementById('set-printer-price').value = p.price ?? 3600;
    document.getElementById('set-printer-life').value = p.lifespanHours ?? 8000;
    document.getElementById('set-printer-maint').value = p.maintPerHour ?? 0.35;
    document.querySelectorAll('#machine-presets .preset-pill').forEach(b => b.classList.remove('active'));
  });
  document.querySelectorAll('#machine-presets .preset-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      const preset = MACHINE_PRESETS[btn.dataset.preset];
      if (!preset) return;
      document.querySelectorAll('#machine-presets .preset-pill').forEach(b => b.classList.toggle('active', b === btn));
      document.getElementById('set-printer-watts').value = preset.watts;
      document.getElementById('set-printer-price').value = preset.price;
      document.getElementById('set-printer-life').value = preset.lifespanHours;
      document.getElementById('set-printer-maint').value = preset.maintPerHour;
      const selId = document.getElementById('set-printer-select')?.value;
      const pIdx = state.printers.findIndex(x => x.id === selId);
      if (pIdx >= 0) state.printers[pIdx].type = preset.type;
      saveOpsAndMachineSettings(false);
      showToast(`Preset "${preset.label}" aplicado!`);
    });
  });
  ['set-printer-watts', 'set-printer-price', 'set-printer-life', 'set-printer-maint', 'set-kwh', 'set-default-kg', 'set-min-profit', 'set-labor-rate', 'set-failure-rate', 'set-overhead-fixed', 'set-direct-tax']
    .forEach(id => {
      document.getElementById(id)?.addEventListener('change', () => saveOpsAndMachineSettings(false));
    });
  document.getElementById('btn-save-ops-settings').addEventListener('click', () => saveOpsAndMachineSettings(true));

  // Configurações: Dados da Loja
  document.getElementById('set-logo-file').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const fr = new FileReader();
    fr.onload = async () => {
      state.settings.logoDataUrl = await compressImageDataUrl(fr.result, 480, 0.85);
      saveState();
      showToast('Logo salva!');
    };
    fr.readAsDataURL(f);
  });
  document.getElementById('btn-save-settings').addEventListener('click', () => {
    state.settings.brand = document.getElementById('set-brand').value.trim() || 'Meu Estúdio 3D';
    state.settings.whatsapp = document.getElementById('set-whatsapp').value.trim();
    state.settings.social = document.getElementById('set-social').value.trim();
    state.settings.pix = document.getElementById('set-pix').value.trim();
    state.settings.validityDays = +document.getElementById('set-validity').value || 7;
    state.settings.terms = document.getElementById('set-terms').value.trim();
    state.settings.waTemplate = document.getElementById('set-wa-template').value;
    saveState(); recalculate(); showToast('Dados do estúdio salvos!');
  });

  // Segurança de Dados: Backup & Restaurar
  document.getElementById('btn-backup-export').addEventListener('click', () => {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(JSON.stringify(state, null, 2), `backup-calc3d-${stamp}.json`, 'application/json');
    showToast('Backup baixado com sucesso!');
  });
  document.getElementById('input-backup-import').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      state = mergeState(JSON.parse(await f.text()));
      saveState();
      hydrateAllUI();
      showToast('Backup restaurado e sincronizado!');
    } catch (err) {
      showToast('Erro ao restaurar arquivo: ' + err.message);
    } finally {
      e.target.value = '';
    }
  });

  // Atalhos de Teclado no PC (Esc fecha modais, Ctrl+S salva, Alt+1..7 alterna abas)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const m1 = document.getElementById('modal-backdrop');
      const m2 = document.getElementById('pdf-modal-backdrop');
      const m3 = document.getElementById('account-modal-backdrop');
      if (m1?.classList.contains('open')) { closeModal(); e.preventDefault(); return; }
      if (m2?.classList.contains('open')) { closePdfEditorModal(); e.preventDefault(); return; }
      if (m3?.classList.contains('open')) { closeAccountModal(); e.preventDefault(); return; }
      if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
        document.activeElement.blur();
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      const activeTab = document.querySelector('.tab-panel.active')?.id || '';
      if (activeTab === 'tab-settings') {
        saveOpsAndMachineSettings(true);
      } else if (activeTab === 'tab-calc') {
        saveProjectToProducts();
      } else {
        saveState();
        showToast('Dados salvos e sincronizados!');
      }
      return;
    }

    if (e.altKey && !e.ctrlKey && !e.metaKey && /^[1-7]$/.test(e.key)) {
      const tabOrder = ['calc', 'marketplaces', 'printers', 'inventory', 'products', 'api', 'settings'];
      const target = tabOrder[parseInt(e.key, 10) - 1];
      if (target) {
        e.preventDefault();
        switchTab(target);
      }
    }
  });

  // Contas & Sincronização GitHub
  updateAccountUI();
  document.getElementById('btn-account-modal').addEventListener('click', openAccountModal);
  document.getElementById('account-modal-close').addEventListener('click', closeAccountModal);
  document.getElementById('account-modal-backdrop').addEventListener('click', e => { if (e.target.id === 'account-modal-backdrop') closeAccountModal(); });

  document.querySelectorAll('#auth-mode-toggle button').forEach(b => b.addEventListener('click', () => {
    authModalMode = b.dataset.auth;
    document.querySelectorAll('#auth-mode-toggle button').forEach(x => x.classList.toggle('active', x.dataset.auth === authModalMode));
    document.getElementById('auth-display-field').style.display = authModalMode === 'register' ? 'flex' : 'none';
    document.getElementById('btn-auth-submit').textContent = authModalMode === 'register' ? 'Criar Minha Conta' : 'Entrar na Conta';
    document.getElementById('auth-feedback').textContent = '';
  }));
  document.getElementById('btn-auth-submit').addEventListener('click', handleAuthSubmit);
  document.getElementById('btn-logout').addEventListener('click', handleLogout);

  document.getElementById('btn-gh-save-cfg').addEventListener('click', () => {
    saveGhConfig({
      repo: document.getElementById('gh-repo').value.trim() || DEFAULT_GH_CONFIG.repo,
      branch: document.getElementById('gh-branch').value.trim() || 'main',
      path: document.getElementById('gh-path').value.trim() || 'data/params.json',
      token: document.getElementById('gh-token').value.trim(),
      autoPush: document.getElementById('gh-auto-push').checked
    });
    updateAccountUI();
    showToast('Configurações do GitHub salvas!');
  });
  document.getElementById('btn-gh-pull').addEventListener('click', async () => {
    saveGhConfig({
      repo: document.getElementById('gh-repo').value.trim() || DEFAULT_GH_CONFIG.repo,
      branch: document.getElementById('gh-branch').value.trim() || 'main',
      path: document.getElementById('gh-path').value.trim() || 'data/params.json',
      token: document.getElementById('gh-token').value.trim(),
      autoPush: document.getElementById('gh-auto-push').checked
    });
    if (await pullFromGitHub(false)) hydrateAllUI();
  });
  document.getElementById('btn-gh-push').addEventListener('click', async () => {
    saveGhConfig({
      repo: document.getElementById('gh-repo').value.trim() || DEFAULT_GH_CONFIG.repo,
      branch: document.getElementById('gh-branch').value.trim() || 'main',
      path: document.getElementById('gh-path').value.trim() || 'data/params.json',
      token: document.getElementById('gh-token').value.trim(),
      autoPush: document.getElementById('gh-auto-push').checked
    });
    await pushToGitHub(false);
  });

  // Pareamento em 1 toque para o celular
  document.getElementById('btn-pair-phone-link').addEventListener('click', () => {
    const url = buildPhonePairingUrl();
    navigator.clipboard?.writeText(url).then(() => showToast('Link de pareamento copiado! Cole no seu WhatsApp e abra no celular.')).catch(() => prompt('Copie e abra no celular:', url));
  });
  document.getElementById('btn-pair-phone-wa').addEventListener('click', () => {
    const url = buildPhonePairingUrl();
    navigator.clipboard?.writeText(url).catch(() => {});
    const ph = (state.settings.whatsapp || '').replace(/\D/g, '');
    const msg = `Abrir minha conta Calc3D Studio no celular:\n${url}`;
    const waLink = ph
      ? `https://api.whatsapp.com/send?phone=${ph}&text=${encodeURIComponent(msg)}`
      : `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
    showToast('Link copiado e abrindo WhatsApp...');
    window.open(waLink, '_blank');
  });
}

init();
