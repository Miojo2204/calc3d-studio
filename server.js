/**
 * Calc3D Studio — Servidor Local & API REST (Node.js Puro, Zero Dependências)
 *
 * Serve o PWA instalável (pasta /public) e expõe endpoints REST para ler, editar
 * e sincronizar todos os parâmetros (impressoras, estoque, canais, ajustes e histórico)
 * em tempo real entre PC e celular na mesma rede Wi-Fi.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = process.env.PORT || 3030;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'params.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

// --- Persistência em disco (data/params.json) ---
function readData() {
  if (!fs.existsSync(DATA_FILE)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const empty = { theme: 'dark', settings: {}, printers: [], inventory: [], channels: [], history: [] };
    fs.writeFileSync(DATA_FILE, JSON.stringify(empty, null, 2), 'utf8');
    return empty;
  }
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function writeData(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = DATA_FILE + '.tmp';
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, DATA_FILE);
}

// --- Utilitários HTTP ---
function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 10 * 1024 * 1024) { // limite 10MB
        req.destroy();
        reject(new Error('Payload muito grande'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

// --- Cálculo via API (útil para automações, scripts ou outros apps) ---
function calculateViaApi(input, state) {
  const printer = state.printers.find(p => p.id === input.printerId) || state.printers[0] || { watts: 150, price: 3000, lifespanHours: 4000, maintPerHour: 0.5, failureRate: 5 };
  const qty = Math.max(1, Number(input.qty || 1));
  const printHours = Math.max(0, Number(input.printHours || 0));
  const weightGrams = Math.max(0, Number(input.weightGrams || 0));
  const pricePerKg = Math.max(0, Number(input.pricePerKg ?? (state.inventory[0]?.pricePerKg || 120)));
  const kwh = Math.max(0, Number(input.kwh ?? state.settings.defaultKwh ?? 0.92));
  const laborHours = Math.max(0, Number(input.laborMinutes || 0)) / 60;
  const laborRate = Math.max(0, Number(input.laborRate ?? state.settings.defaultLaborRate ?? 35));
  const extrasCost = Math.max(0, Number(input.extrasCost || 0));
  const failureRate = Math.max(0, Number(input.failureRate ?? printer.failureRate ?? 5));
  const profitPct = Math.max(0, Number(input.profitPct ?? 100));
  const mode = input.pricingMode === 'margin' ? 'margin' : 'markup';

  const materialCost = (weightGrams / 1000) * pricePerKg;
  const energyCost = (printer.watts / 1000) * printHours * kwh;
  const machineCost = ((printer.price / Math.max(1, printer.lifespanHours)) + printer.maintPerHour) * printHours;
  const laborCost = laborHours * laborRate;
  const failureCost = (materialCost + energyCost + machineCost) * (failureRate / 100);
  const totalCost = materialCost + energyCost + machineCost + laborCost + extrasCost + failureCost;

  const directPrice = mode === 'margin'
    ? totalCost / (1 - Math.min(95, profitPct) / 100)
    : totalCost * (1 + profitPct / 100);

  const netProfit = directPrice - totalCost;

  const marketplaces = state.channels.map(ch => {
    const pct = (ch.feePct + ch.taxPct) / 100;
    const price = pct >= 0.99 ? null : (directPrice + ch.fixedFee + ch.extraShipping) / (1 - pct);
    return {
      id: ch.id,
      name: ch.name,
      price: price !== null ? Number(price.toFixed(2)) : null,
      unitPrice: price !== null ? Number((price / qty).toFixed(2)) : null,
      netProfit: Number(netProfit.toFixed(2))
    };
  });

  return {
    totalCost: Number(totalCost.toFixed(2)),
    directPrice: Number(directPrice.toFixed(2)),
    unitPrice: Number((directPrice / qty).toFixed(2)),
    netProfit: Number(netProfit.toFixed(2)),
    breakdown: {
      materialCost: Number(materialCost.toFixed(2)),
      energyCost: Number(energyCost.toFixed(2)),
      machineCost: Number(machineCost.toFixed(2)),
      laborCost: Number(laborCost.toFixed(2)),
      extrasCost: Number(extrasCost.toFixed(2)),
      failureCost: Number(failureCost.toFixed(2))
    },
    marketplaces
  };
}

// --- Roteador API ---
async function handleApi(req, res, urlObj) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  const pathname = urlObj.pathname;
  const parts = pathname.split('/').filter(Boolean); // ['api', resource, id?]
  const resource = parts[1];
  const itemId = parts[2];

  try {
    const state = readData();

    // GET /api/health
    if (resource === 'health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, time: new Date().toISOString(), file: DATA_FILE });
    }

    // GET / PUT /api/state (estado completo)
    if (resource === 'state') {
      if (req.method === 'GET') return sendJson(res, 200, state);
      if (req.method === 'PUT') {
        const body = await readJsonBody(req);
        if (!body || typeof body !== 'object') return sendJson(res, 400, { error: 'Estado inválido' });
        writeData(body);
        return sendJson(res, 200, { ok: true, savedAt: new Date().toISOString() });
      }
    }

    // GET /api/params (apenas parâmetros sem histórico)
    if (resource === 'params' && req.method === 'GET') {
      return sendJson(res, 200, {
        settings: state.settings,
        printers: state.printers,
        inventory: state.inventory,
        channels: state.channels
      });
    }

    // GET / PATCH /api/settings
    if (resource === 'settings') {
      if (req.method === 'GET') return sendJson(res, 200, state.settings);
      if (req.method === 'PATCH' || req.method === 'PUT') {
        const patch = await readJsonBody(req);
        state.settings = { ...state.settings, ...patch };
        writeData(state);
        return sendJson(res, 200, state.settings);
      }
    }

    // POST /api/calculate
    if (resource === 'calculate' && req.method === 'POST') {
      const input = await readJsonBody(req);
      return sendJson(res, 200, calculateViaApi(input, state));
    }

    // CRUD genérico para coleções: printers, inventory, channels, history
    if (['printers', 'inventory', 'channels', 'history'].includes(resource)) {
      const list = state[resource] || [];
      if (req.method === 'GET') {
        if (itemId) {
          const found = list.find(x => x.id === itemId);
          return found ? sendJson(res, 200, found) : sendJson(res, 404, { error: 'Item não encontrado' });
        }
        return sendJson(res, 200, list);
      }
      if (req.method === 'POST') {
        const item = await readJsonBody(req);
        if (!item.id) item.id = resource.slice(0, 2) + '_' + Date.now().toString(36);
        if (resource === 'history') list.unshift(item);
        else list.push(item);
        state[resource] = list;
        writeData(state);
        return sendJson(res, 201, item);
      }
      if ((req.method === 'PUT' || req.method === 'PATCH') && itemId) {
        const patch = await readJsonBody(req);
        const idx = list.findIndex(x => x.id === itemId);
        if (idx === -1) return sendJson(res, 404, { error: 'Item não encontrado' });
        list[idx] = { ...list[idx], ...patch, id: itemId };
        state[resource] = list;
        writeData(state);
        return sendJson(res, 200, list[idx]);
      }
      if (req.method === 'DELETE' && itemId) {
        const before = list.length;
        state[resource] = list.filter(x => x.id !== itemId);
        if (state[resource].length === before) return sendJson(res, 404, { error: 'Item não encontrado' });
        writeData(state);
        return sendJson(res, 200, { ok: true, deletedId: itemId });
      }
    }

    return sendJson(res, 404, { error: 'Endpoint não encontrado' });
  } catch (err) {
    return sendJson(res, 500, { error: err.message });
  }
}

// --- Servidor de arquivos estáticos (PWA) ---
function serveStatic(req, res, urlObj) {
  let reqPath = urlObj.pathname === '/' ? '/index.html' : urlObj.pathname;
  const safePath = path.normalize(reqPath).replace(/^(\.\.[\/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);

  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Arquivo não encontrado');
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' || ext === '.js' ? 'no-cache' : 'public, max-age=3600'
    });
    res.end(content);
  });
}

function getLocalIPs() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address);
    }
  }
  return ips;
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (urlObj.pathname.startsWith('/api/')) {
    return handleApi(req, res, urlObj);
  }
  return serveStatic(req, res, urlObj);
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalIPs();
  console.log('====================================================');
  console.log('  Calc3D Studio App + API REST rodando!');
  console.log('====================================================');
  console.log(`  No PC:      http://localhost:${PORT}`);
  ips.forEach(ip => console.log(`  No Celular: http://${ip}:${PORT}`));
  console.log(`  API Params: http://localhost:${PORT}/api/params`);
  console.log(`  Dados JSON: ${DATA_FILE}`);
  console.log('====================================================');
});
