// PhishHunter — Background Service Worker v2
// Roda em segundo plano mesmo com o popup fechado.
// Usa chrome.storage.session para estado do scan e keepAlive para
// evitar que o service worker seja suspenso pelo Chrome.

'use strict';

const SCAN_TIMEOUT   = 8000;
const MAX_CONCURRENT = 5;

const COMMON_SUBDOMAINS = [
  'www','app','m','mobile','api','secure','portal',
  'loja','shop','pagamento','checkout','login','acesso',
  'cliente','conta','area','meu','minha',
];

// ─── keepAlive — impede suspensão do service worker ──────────────────────────
// O Chrome suspende service workers inativos após ~30s.
// Enquanto um scan estiver rodando, fazemos um ping periódico para nos manter vivos.
let keepAliveInterval = null;

function startKeepAlive() {
  if (keepAliveInterval) return;
  keepAliveInterval = setInterval(() => {
    // Qualquer acesso ao chrome.storage é suficiente para resetar o timer de suspensão
    chrome.storage.session.get('_ka', () => {
      chrome.storage.session.set({ _ka: Date.now() });
    });
  }, 20000); // a cada 20s (bem abaixo do limite de 30s)
}

function stopKeepAlive() {
  if (keepAliveInterval) { clearInterval(keepAliveInterval); keepAliveInterval = null; }
}

// ─── Listeners ────────────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'START_SCAN') {
    handleStartScan(msg.payload, sendResponse);
    return true; // async
  }
  if (msg.type === 'CANCEL_SCAN') {
    cancelScan(msg.scanId);
    sendResponse({ ok: true });
  }
  if (msg.type === 'GET_SCAN_STATUS') {
    chrome.storage.session.get('activeScan', (d) => {
      const scan = d.activeScan;
      if (scan && scan.id === msg.scanId) sendResponse(scan);
      else sendResponse(null);
    });
    return true;
  }
  if (msg.type === 'GET_ACTIVE_SCAN') {
    chrome.storage.session.get('activeScan', (d) => sendResponse(d.activeScan || null));
    return true;
  }
});

// Quando o service worker reinicia (ex: após suspensão), verifica se havia scan em curso
chrome.runtime.onStartup.addListener(recoverInterruptedScan);
self.addEventListener('activate', recoverInterruptedScan);

async function recoverInterruptedScan() {
  const { activeScan } = await sessionGet('activeScan');
  if (activeScan && activeScan.status === 'running') {
    // Scan foi interrompido — marca como erro e persiste
    activeScan.status = 'interrupted';
    await sessionSet('activeScan', activeScan);
    persistScanResult(activeScan);
  }
}

// ─── Iniciar varredura ────────────────────────────────────────────────────────
async function handleStartScan({ urls, wordlist, subdomainList, options }, sendResponse) {
  const scanId = `scan_${Date.now()}_${Math.random().toString(36).slice(2,7)}`;

  const scan = {
    id: scanId, status: 'running',
    startedAt: Date.now(),
    total: 0, checked: 0,
    found: [], errors: [],
    cancelled: false,
    urls,       // guarda para recuperação
    wordlist,
    subdomainList,
    options,
  };

  await sessionSet('activeScan', scan);
  sendResponse({ scanId });
  startKeepAlive();

  // Atualiza badge para indicar scan ativo
  chrome.action.setBadgeText({ text: '…' });
  chrome.action.setBadgeBackgroundColor({ color: '#00b87a' });

  try {
    await runScan(scan);
  } catch (e) {
    scan.status = 'error';
    scan.error  = e.message;
  } finally {
    if (scan.status === 'running') scan.status = 'done';
    stopKeepAlive();

    // Badge final — vermelho se encontrou algo, limpo se não
    if (scan.found.length > 0) {
      chrome.action.setBadgeText({ text: String(scan.found.length) });
      chrome.action.setBadgeBackgroundColor({ color: '#ff4d6d' });
    } else {
      chrome.action.setBadgeText({ text: '' });
    }

    await sessionSet('activeScan', scan);
    await persistScanResult(scan);
    chrome.runtime.sendMessage({ type: 'SCAN_UPDATE', scan }).catch(() => {});
  }
}

// ─── Executar varredura ───────────────────────────────────────────────────────
async function runScan(scan) {
  const { urls, wordlist, subdomainList, options } = scan;
  const subs = subdomainList?.length ? subdomainList : COMMON_SUBDOMAINS;

  const COMPOUND_TLDS = [
    'com.br','net.br','org.br','gov.br','edu.br','mil.br',
    'br.com','co.uk','co.jp','co.nz','co.za','com.au',
    'org.uk','me.uk','net.uk',
  ];

  // Constrói lista de targets com apex-domain correto
  const allTargets = [];
  for (const rawUrl of urls) {
    const base = normalizeUrl(rawUrl);
    if (!base) { scan.errors.push({ url: rawUrl, error: 'URL inválida' }); continue; }
    allTargets.push({ base, subdomain: null });

    if (options.subdomains) {
      const parsed   = new URL(base);
      const hostname = parsed.hostname;
      const matchedTld = COMPOUND_TLDS.find(tld => hostname.endsWith('.' + tld));
      let apexDomain;
      if (matchedTld) {
        const prefix = hostname.slice(0, hostname.length - matchedTld.length - 1);
        apexDomain = prefix.split('.').slice(-1)[0] + '.' + matchedTld;
      } else {
        apexDomain = hostname.split('.').slice(-2).join('.');
      }
      for (const sub of subs) {
        const subHost = `${sub}.${apexDomain}`;
        if (subHost !== hostname)
          allTargets.push({ base: `${parsed.protocol}//${subHost}`, subdomain: sub });
      }
      if (hostname !== apexDomain) {
        const apexBase = `${parsed.protocol}//${apexDomain}`;
        if (!allTargets.find(t => t.base === apexBase))
          allTargets.push({ base: apexBase, subdomain: null });
      }
    }
  }

  scan.total = allTargets.length * (wordlist.length + 1);
  await sessionSet('activeScan', scan);

  for (const { base, subdomain } of allTargets) {
    if (scan.cancelled) return;

    // ── Catch-all detection ──────────────────────────────────────────────────
    const catchAll = await isCatchAll(base, options);
    if (catchAll) {
      scan.checked += wordlist.length + 1;
      await sessionSet('activeScan', scan);
      chrome.runtime.sendMessage({ type: 'SCAN_PROGRESS', scan }).catch(() => {});
      continue;
    }
    // ────────────────────────────────────────────────────────────────────────

    const paths = ['', ...wordlist];
    const jobs  = paths.map(path => ({
      base, subdomain, path,
      pathLabel: path ? `/${path}` : '/',
      fullUrl:   path ? `${base}/${path}` : base,
    }));

    for (let i = 0; i < jobs.length; i += MAX_CONCURRENT) {
      if (scan.cancelled) return;
      const batch   = jobs.slice(i, i + MAX_CONCURRENT);
      const results = await Promise.allSettled(batch.map(j => probeUrl(j.fullUrl, options)));

      for (let k = 0; k < batch.length; k++) {
        scan.checked++;
        const job = batch[k];
        const res = results[k];
        if (res.status === 'fulfilled' && res.value) {
          const probe = res.value;
          const ok    = probe.status === 200 || (options.include3xx && probe.redirected);
          if (ok) {
            scan.found.push({
              url: job.fullUrl, base: job.base,
              subdomain: job.subdomain || null,
              path: job.path, pathLabel: job.pathLabel,
              status: probe.status, title: probe.title,
              redirectedTo: probe.redirectedTo,
              contentType:  probe.contentType,
              ts: Date.now(),
            });
            chrome.action.setBadgeText({ text: String(scan.found.length) });
            chrome.action.setBadgeBackgroundColor({ color: '#ff4d6d' });
          }
        } else if (res.status === 'rejected') {
          scan.errors.push({ url: job.fullUrl, error: res.reason?.message || 'Erro de rede' });
        }
        if (scan.checked % 15 === 0 || scan.checked === scan.total) {
          await sessionSet('activeScan', scan);
          chrome.runtime.sendMessage({ type: 'SCAN_PROGRESS', scan }).catch(() => {});
        }
      }
    }
  }
}

// ─── Catch-all detection ──────────────────────────────────────────────────────
async function isCatchAll(base, options) {
  const rand = () => Math.random().toString(36).slice(2, 10);
  try {
    const [r1, r2] = await Promise.all([
      probeUrl(`${base}/${rand()}-${rand()}`, { ...options, useHead: true }),
      probeUrl(`${base}/${rand()}/phishhunter-test`, { ...options, useHead: true }),
    ]);
    return r1?.status === 200 && r2?.status === 200;
  } catch (_) { return false; }
}

// ─── Persiste resultado final no storage local (histórico) ───────────────────
async function persistScanResult(scan) {
  return new Promise(resolve => {
    chrome.storage.local.get('scanHistory', ({ scanHistory }) => {
      const history = scanHistory || [];
      history.unshift({
        ts:      Date.now(),
        found:   scan.found?.length || 0,
        checked: scan.checked || 0,
        total:   scan.total   || 0,
        status:  scan.status,
        results: scan.found   || [],
      });
      const trimmed = history.slice(0, 50);
      chrome.storage.local.set({ scanHistory: trimmed, lastResults: scan.found || [] }, resolve);
    });
  });
}

// ─── Cancelar ────────────────────────────────────────────────────────────────
async function cancelScan(scanId) {
  const { activeScan } = await sessionGet('activeScan');
  if (activeScan && activeScan.id === scanId) {
    activeScan.cancelled = true;
    activeScan.status    = 'cancelled';
    await sessionSet('activeScan', activeScan);
    stopKeepAlive();
    chrome.action.setBadgeText({ text: '' });
  }
}

// ─── Probe ───────────────────────────────────────────────────────────────────
async function probeUrl(url, options = {}) {
  const controller = new AbortController();
  const timer      = setTimeout(() => controller.abort(), SCAN_TIMEOUT);
  try {
    const response = await fetch(url, {
      method:  options.useHead ? 'HEAD' : 'GET',
      signal:  controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept':     'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    clearTimeout(timer);

    let title = '', contentType = response.headers.get('content-type') || '';
    if (!options.useHead && contentType.includes('text/html') && response.status === 200) {
      try {
        const text  = await response.text();
        const match = text.match(/<title[^>]*>([^<]{1,200})<\/title>/i);
        title = match ? match[1].trim() : '';
      } catch (_) {}
    }
    return { status: response.status, redirected: response.redirected,
             redirectedTo: response.redirected ? response.url : null, title, contentType };
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') throw new Error('Timeout');
    throw e;
  }
}

// ─── Utilitários ─────────────────────────────────────────────────────────────
function normalizeUrl(raw) {
  try {
    let url = raw.trim();
    if (!url.startsWith('http')) url = 'https://' + url;
    const p = new URL(url);
    return `${p.protocol}//${p.host}`;
  } catch (_) { return null; }
}

// chrome.storage.session helpers (RAM — limpa ao fechar o browser, perfeito para estado de scan)
function sessionGet(key) {
  return new Promise(resolve => chrome.storage.session.get(key, resolve));
}
function sessionSet(key, value) {
  return new Promise(resolve => chrome.storage.session.set({ [key]: value }, resolve));
}
