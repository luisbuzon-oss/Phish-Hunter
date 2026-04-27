// PhishHunter — Popup Controller v2
'use strict';

// ─── Estado ───────────────────────────────────────────────────────────────────
let currentScanId = null;
let currentResults = [];
let scanPollingInterval = null;

// ─── Init ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  setupTabs();
  setupChips();
  setupWordlist();
  setupScanButtons();
  setupResultActions();
  setupHistory();
  await loadWordlist();
  await loadHistory();
  await restoreLastResults(); // FIX #3

  // Reconecta a um scan que está rodando em segundo plano
  await reconnectToActiveScan();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'SCAN_PROGRESS') updateProgress(msg.scan);
  if (msg.type === 'SCAN_UPDATE')   finalizeScan(msg.scan);
});

// Reconecta ao scan em andamento quando o popup é reaberto
async function reconnectToActiveScan() {
  chrome.runtime.sendMessage({ type: 'GET_ACTIVE_SCAN' }, (scan) => {
    if (!scan || scan.status !== 'running') return;

    // Havia um scan rodando — reconecta à UI
    currentScanId = scan.id;
    showProgress(true);
    updateProgress(scan);
    document.getElementById('btnScan').disabled = true;
    document.getElementById('btnCancel').style.display = 'block';

    // Polling para acompanhar o progresso
    scanPollingInterval = setInterval(pollScan, 1500);

    // Banner informativo
    showStatusBanner('🔄 Varredura em andamento em segundo plano…', 'info');
  });
}

// ─── Tabs ─────────────────────────────────────────────────────────────────────
function setupTabs() {
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
    });
  });
}

// ─── Chips ────────────────────────────────────────────────────────────────────
function setupChips() {
  ['head', '3xx', 'https', 'subdomains'].forEach(id => {
    const chip  = document.getElementById(`chip-${id}`);
    const input = document.getElementById(`opt-${id}`);
    if (!chip || !input) return;
    chip.addEventListener('click', () => chip.classList.toggle('checked', input.checked));
    input.addEventListener('change', () => chip.classList.toggle('checked', input.checked));
  });
  ['wl-builtin', 'wl-custom', 'wl-none'].forEach(id => {
    const radio = document.getElementById(id);
    const chip  = document.getElementById(`chip-${id}`);
    if (!radio || !chip) return;
    radio.addEventListener('change', () => {
      document.querySelectorAll('[id^="chip-wl-"]').forEach(c => c.classList.remove('checked'));
      if (radio.checked) chip.classList.add('checked');
    });
  });
}

// ─── Scan ─────────────────────────────────────────────────────────────────────
function setupScanButtons() {
  document.getElementById('btnScan').addEventListener('click', startScan);
  document.getElementById('btnCancel').addEventListener('click', cancelScan);
}

async function startScan() {
  const raw = document.getElementById('urlInput').value.trim();
  if (!raw) { flashInput('urlInput', 'Insira pelo menos uma URL'); return; }

  const urls = raw.split('\n').map(u => u.trim()).filter(Boolean);
  if (!urls.length) return;

  // FIX #1 — sempre usa a wordlist salva no storage
  const wordlist    = await getWordlist();
  const subdomains  = await getSubdomainList(); // subdomain wordlist do storage

  const options = {
    useHead:    document.getElementById('opt-head').checked,
    include3xx: document.getElementById('opt-3xx').checked,
    forceHttps: document.getElementById('opt-https').checked,
    subdomains: document.getElementById('opt-subdomains').checked, // FIX #4
  };

  currentResults = [];
  renderResults([]);
  showProgress(true);
  updateProgressUI({ checked: 0, total: 0, found: [] });
  document.getElementById('btnScan').disabled = true;
  document.getElementById('btnCancel').style.display = 'block';
  const banner = document.getElementById('restoredBanner');
  if (banner) banner.style.display = 'none';

  chrome.runtime.sendMessage(
    { type: 'START_SCAN', payload: { urls, wordlist, subdomainList: subdomains, options } },
    (resp) => {
      if (chrome.runtime.lastError || !resp) {
        // Background indisponível — fallback inline
        runScanInline(urls, wordlist, subdomains, options);
        return;
      }
      currentScanId = resp.scanId;
      showStatusBanner('🔄 Varredura rodando em segundo plano. Pode fechar o popup.', 'info');
      scanPollingInterval = setInterval(pollScan, 1500);
    }
  );
}

async function pollScan() {
  if (!currentScanId) return;
  chrome.runtime.sendMessage({ type: 'GET_ACTIVE_SCAN' }, (scan) => {
    if (!scan || scan.id !== currentScanId) return;
    updateProgress(scan);
    if (scan.status !== 'running') {
      clearInterval(scanPollingInterval);
      finalizeScan(scan);
    }
  });
}

function cancelScan() {
  if (currentScanId) chrome.runtime.sendMessage({ type: 'CANCEL_SCAN', scanId: currentScanId });
  clearInterval(scanPollingInterval);
  resetScanUI();
}

function updateProgress(scan) {
  const pct = scan.total > 0 ? (scan.checked / scan.total) * 100 : 0;
  updateProgressUI({
    checked: scan.checked, total: scan.total, found: scan.found, pct,
    status: scan.found.length > 0
      ? `⚠️ ${scan.found.length} path(s) ativo(s)`
      : `Verificando... (${scan.errors?.length || 0} erros)`,
  });
  if (scan.found?.length > 0) { currentResults = scan.found; renderResults(groupResultsByDomain(scan.found)); }
}

function finalizeScan(scan) {
  clearInterval(scanPollingInterval);
  currentResults = scan.found || [];
  renderResults(groupResultsByDomain(currentResults));
  showProgress(false);
  resetScanUI();
  persistResults(currentResults); // FIX #3
  loadHistory(); // recarrega histórico (background já salvou)
  clearStatusBanner();
  if (currentResults.length > 0) document.querySelector('[data-tab="results"]').click();
}

function resetScanUI() {
  document.getElementById('btnScan').disabled = false;
  document.getElementById('btnCancel').style.display = 'none';
  currentScanId = null;
}

// ─── Scan inline ──────────────────────────────────────────────────────────────
async function runScanInline(urls, wordlist, subdomainList, options) {
  const found  = [];
  const errors = [];
  const allTargets = buildTargetList(urls, options, subdomainList);
  const total  = allTargets.length * (wordlist.length + 1);
  let checked  = 0;

  for (const { base, subdomain } of allTargets) {
    // ── Detecção de catch-all (falso positivo) ──────────────────────────────
    // Testa um path aleatório improvável. Se retornar 200, o servidor responde
    // 200 para tudo — não é um resultado real.
    const catchAll = await isCatchAll(base, options);
    if (catchAll) {
      // Pula todos os paths deste target, contabilizando como verificados
      checked += wordlist.length + 1;
      updateProgressUI({
        checked, total, found, pct: (checked / total) * 100,
        status: `⚪ ${new URL(base).hostname} ignorado (catch-all)`,
      });
      await sleep(10);
      continue;
    }
    // ────────────────────────────────────────────────────────────────────────

    const paths = ['', ...wordlist];
    for (const path of paths) {
      const fullUrl = path ? `${base}/${path}` : base;
      checked++;
      try {
        const result = await probeUrl(fullUrl, options);
        const ok = result && (
          result.status === 200 ||
          (options.include3xx && (result.status === 301 || result.status === 302 || result.redirected))
        );
        if (ok) {
          found.push({
            url: fullUrl, base, subdomain: subdomain || null,
            path, pathLabel: path ? `/${path}` : '/',
            status: result.status, title: result.title || '',
            redirectedTo: result.redirectedTo, contentType: result.contentType || '',
            ts: Date.now(),
          });
        }
      } catch (e) { errors.push({ url: fullUrl, error: e.message }); }

      if (checked % 5 === 0 || checked === total) {
        updateProgressUI({
          checked, total, found, pct: (checked / total) * 100,
          status: found.length > 0 ? `⚠️ ${found.length} ativo(s)` : `Verificando ${base}${path?'/'+path:''}...`,
        });
        if (found.length > 0) renderResults(groupResultsByDomain(found));
        await sleep(10);
      }
    }
  }

  currentResults = found;
  renderResults(groupResultsByDomain(found));
  showProgress(false);
  resetScanUI();
  persistResults(found);
  // Salva no histórico (fallback inline — background não foi usado)
  const history = await storageGet('scanHistory') || [];
  history.unshift({ ts: Date.now(), found: found.length, checked, total, status: 'done', results: found });
  await storageSet('scanHistory', history.slice(0, 50));
  loadHistory();
  if (found.length > 0) document.querySelector('[data-tab="results"]').click();
}

// FIX #4 — subdomínios comuns
const COMMON_SUBDOMAINS = [
  'www', 'app', 'm', 'mobile', 'api', 'secure', 'portal',
  'loja', 'shop', 'pagamento', 'checkout', 'login', 'acesso',
  'cliente', 'conta', 'area', 'meu', 'minha',
];

function buildTargetList(urls, options, subdomainList) {
  const subs    = subdomainList && subdomainList.length ? subdomainList : COMMON_SUBDOMAINS;
  const targets = [];

  const COMPOUND_TLDS = [
    'com.br','net.br','org.br','gov.br','edu.br','mil.br',
    'br.com','co.uk','co.jp','co.nz','co.za','com.au',
    'org.uk','me.uk','net.uk',
  ];

  for (const rawUrl of urls) {
    const base = normalizeUrl(rawUrl, options.forceHttps);
    if (!base) continue;
    targets.push({ base, subdomain: null });

    if (options.subdomains) {
      const parsed   = new URL(base);
      const hostname = parsed.hostname;

      // Calcula o apex domain (sem subdomínio)
      const matchedTld = COMPOUND_TLDS.find(tld => hostname.endsWith('.' + tld));
      let apexDomain;
      if (matchedTld) {
        const prefix = hostname.slice(0, hostname.length - matchedTld.length - 1);
        const labels = prefix.split('.');
        apexDomain = labels[labels.length - 1] + '.' + matchedTld;
      } else {
        const parts = hostname.split('.');
        apexDomain = parts.slice(-2).join('.');
      }

      // Sempre usa o apex para gerar subdomínios,
      // independente de o usuário ter digitado www.dominio.com ou apenas dominio.com
      for (const sub of subs) {
        const subHost = `${sub}.${apexDomain}`;
        // Não duplica o target que já foi adicionado como raiz
        if (subHost !== hostname) {
          targets.push({ base: `${parsed.protocol}//${subHost}`, subdomain: sub });
        }
      }

      // Se o usuário digitou com www mas o apex ainda não está na lista, adiciona
      if (hostname !== apexDomain) {
        const apexBase = `${parsed.protocol}//${apexDomain}`;
        if (!targets.find(t => t.base === apexBase)) {
          targets.push({ base: apexBase, subdomain: null });
        }
      }
    }
  }
  return targets;
}

// ─── Agrupamento ──────────────────────────────────────────────────────────────
function groupResultsByDomain(results) {
  const map = new Map();
  for (const r of results) {
    const key = getRootDomain(r.base);
    if (!map.has(key)) map.set(key, { rootDomain: key, paths: [] });
    map.get(key).paths.push(r);
  }
  return [...map.values()];
}

function getRootDomain(base) {
  try { return new URL(base).hostname; } catch (_) { return base; }
}

// ─── Progress UI ──────────────────────────────────────────────────────────────
function showProgress(v) { document.getElementById('progressSection').classList.toggle('visible', v); }

function updateProgressUI({ checked, total, found, pct, status }) {
  document.getElementById('progressCount').textContent = `${checked} / ${total || '?'}`;
  document.getElementById('progressFill').style.width  = `${Math.min(pct || 0, 100)}%`;
  if (status) document.getElementById('progressStatus').textContent = status;
  const countEl = document.getElementById('foundCount');
  if (found?.length > 0) {
    countEl.textContent = `⚠️ ${found.length} ativo${found.length > 1 ? 's' : ''}`;
    countEl.className = 'found-count has-results';
  } else {
    countEl.textContent = '0 encontrados';
    countEl.className = 'found-count no-results';
  }
}

// ─── Render Results ───────────────────────────────────────────────────────────
function renderResults(groups) {
  const list      = document.getElementById('resultsList');
  const actionsEl = document.getElementById('resultsActions');
  const countEl   = document.getElementById('foundCount');

  if (!groups || groups.length === 0) {
    list.innerHTML = `<div class="empty-state"><div class="empty-icon">🛡️</div><div class="empty-text">Nenhuma URL ativa encontrada.<br>Execute uma varredura na aba anterior.</div></div>`;
    actionsEl.style.display = 'none';
    countEl.textContent = '0 encontrados';
    countEl.className = 'found-count no-results';
    return;
  }

  const totalPaths = groups.reduce((n, g) => n + (g.paths ? g.paths.length : 1), 0);
  countEl.textContent = `⚠️ ${totalPaths} path${totalPaths > 1 ? 's' : ''} ativo${totalPaths > 1 ? 's' : ''}`;
  countEl.className = 'found-count has-results';
  actionsEl.style.display = 'block';
  list.innerHTML = '';

  groups.forEach(group => {
    const paths = group.paths || [group];
    const domainLabel = (group.rootDomain || '').replace(/^https?:\/\//, '');
    const card   = document.createElement('div'); card.className = 'domain-card';
    const header = document.createElement('div'); header.className = 'domain-header';
    header.innerHTML = `<span class="domain-icon">🔴</span><span class="domain-name">${escHtml(domainLabel)}</span><span class="domain-count">${paths.length} path${paths.length>1?'s':''}</span>`;
    card.appendChild(header);

    const pathsList = document.createElement('div'); pathsList.className = 'paths-list';
    paths.forEach(r => {
      const flatIdx = currentResults.findIndex(x => x.url === r.url);
      const label   = r.pathLabel || (r.path ? '/'+r.path : '/');
      const row     = document.createElement('div'); row.className = 'path-row';
      const left    = document.createElement('div'); left.className = 'path-row-left';

      const stTag = document.createElement('span');
      stTag.className = `path-tag tag-${r.status}`; stTag.textContent = r.status;

      const link = document.createElement('a');
      link.className = 'path-link'; link.href = r.url; link.target = '_blank'; link.title = r.url;
      link.textContent = label;
      link.addEventListener('click', e => { e.preventDefault(); chrome.tabs.create({ url: r.url, active: false }); });

      left.appendChild(stTag);
      if (r.subdomain) { const sb = document.createElement('span'); sb.className='sub-badge'; sb.textContent=r.subdomain; left.appendChild(sb); }
      left.appendChild(link);
      if (r.title) { const ts = document.createElement('span'); ts.className='path-title'; ts.title=r.title; ts.textContent=truncate(r.title,38); left.appendChild(ts); }

      const acts = document.createElement('div'); acts.className = 'path-row-actions';
      const b1 = makeIconBtn('📋', 'Copiar URL', () => { navigator.clipboard.writeText(r.url).then(() => { b1.textContent='✓'; setTimeout(()=>{b1.textContent='📋';},1400); }); });
      const b2 = makeIconBtn('🔗', 'Abrir',      () => chrome.tabs.create({ url: r.url, active: false }));
      const b3 = makeIconBtn('📝', 'Evidência',  () => {
        const t = currentResults[flatIdx>=0?flatIdx:0]||r;
        navigator.clipboard.writeText([
          `[PhishHunter] Evidência de Site Falso`,
          `URL Ativa:   ${t.url}`,
          `Domínio:     ${t.base}`,
          t.subdomain?`Subdomínio:  ${t.subdomain}`:'',
          `Caminho:     ${t.pathLabel||'/'+t.path}`,
          `Status HTTP: ${t.status}`,
          t.title?`Título:      "${t.title}"`:'',
          t.redirectedTo?`Redireciona: ${t.redirectedTo}`:'',
          `Detectado:   ${new Date(t.ts).toLocaleString('pt-BR')}`,
        ].filter(Boolean).join('\n')).then(()=>{ b3.textContent='✓'; setTimeout(()=>{b3.textContent='📝';},1400); });
      });
      [b1,b2,b3].forEach(b => acts.appendChild(b));
      row.appendChild(left); row.appendChild(acts);
      pathsList.appendChild(row);
    });
    card.appendChild(pathsList);
    list.appendChild(card);
  });
}

function makeIconBtn(icon, title, onClick) {
  const btn = document.createElement('button');
  btn.className='icon-btn'; btn.title=title; btn.textContent=icon;
  btn.addEventListener('click', onClick);
  return btn;
}

function escHtml(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ─── Status banner (segundo plano) ───────────────────────────────────────────
function showStatusBanner(msg, type = 'info') {
  let banner = document.getElementById('statusBanner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'statusBanner';
    // Insere no topo do scan panel
    const scanBody = document.querySelector('#tab-scan .panel-body');
    if (scanBody) scanBody.prepend(banner);
  }
  banner.textContent = msg;
  banner.className   = `status-banner status-banner-${type}`;
  banner.style.display = 'flex';
}

function clearStatusBanner() {
  const banner = document.getElementById('statusBanner');
  if (banner) banner.style.display = 'none';
}

// ─── FIX #3 — Persistência de resultados ─────────────────────────────────────
async function persistResults(results) { await storageSet('lastResults', results); }

async function restoreLastResults() {
  const saved = await storageGet('lastResults');
  if (saved && saved.length > 0) {
    currentResults = saved;
    renderResults(groupResultsByDomain(saved));
    const banner = document.getElementById('restoredBanner');
    if (banner) banner.style.display = 'flex';
  }
}

// ─── Result Actions ───────────────────────────────────────────────────────────
function setupResultActions() {
  document.getElementById('btnExportCSV').addEventListener('click', exportCSV);
  document.getElementById('btnExportJSON').addEventListener('click', exportJSON);
  document.getElementById('btnCopyAll').addEventListener('click', copyAllUrls);
  document.getElementById('btnClearResults')?.addEventListener('click', () => {
    currentResults = [];
    storageSet('lastResults', []);
    renderResults([]);
    const banner = document.getElementById('restoredBanner');
    if (banner) banner.style.display = 'none';
  });
}

function exportCSV() {
  if (!currentResults.length) return;
  const header = 'URL,Base,Subdomínio,Path,Status,Título,Redirecionamento,Data\n';
  const rows = currentResults.map(r =>
    `"${r.url}","${r.base}","${r.subdomain||''}","${r.pathLabel||'/'+r.path}","${r.status}","${(r.title||'').replace(/"/g,'""')}","${r.redirectedTo||''}","${new Date(r.ts).toLocaleString('pt-BR')}"`
  ).join('\n');
  downloadFile('phishhunter_resultados.csv', 'text/csv', header + rows);
}

function exportJSON() {
  if (!currentResults.length) return;
  downloadFile('phishhunter_resultados.json', 'application/json', JSON.stringify(currentResults, null, 2));
}

function copyAllUrls() {
  navigator.clipboard.writeText(currentResults.map(r => r.url).join('\n'))
    .then(() => flashButton('btnCopyAll', '✓ Copiado!'));
}

// ─── FIX #1 — Wordlist sempre salva no storage ────────────────────────────────
function setupWordlist() {
  // Sub-tab switching
  document.querySelectorAll('.wl-subtab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.wl-subtab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.wl-panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`wl-panel-${tab.dataset.wl}`).classList.add('active');
    });
  });

  // Paths wordlist
  document.getElementById('btnWlSave').addEventListener('click', saveWordlist);
  document.getElementById('btnWlReset').addEventListener('click', resetWordlist);
  document.getElementById('btnWlImport').addEventListener('click', () => document.getElementById('wlFileInput').click());
  document.getElementById('wlFileInput').addEventListener('change', importWordlist);
  document.getElementById('wordlistEditor').addEventListener('input', updateWlStats);

  // Subdomains wordlist
  document.getElementById('btnSubSave').addEventListener('click', saveSubdomainList);
  document.getElementById('btnSubReset').addEventListener('click', resetSubdomainList);
  document.getElementById('btnSubImport').addEventListener('click', () => document.getElementById('subFileInput').click());
  document.getElementById('subFileInput').addEventListener('change', importSubdomainList);
  document.getElementById('subdomainEditor').addEventListener('input', updateSubStats);
}

async function loadWordlist() {
  const saved = await storageGet('customWordlist');
  if (saved) {
    document.getElementById('wordlistEditor').value = saved;
  } else {
    const def = PHISHING_WORDLIST.join('\n');
    document.getElementById('wordlistEditor').value = def;
    await storageSet('customWordlist', def);
  }
  updateWlStats();
  await loadSubdomainList();
}

async function loadSubdomainList() {
  const saved = await storageGet('customSubdomains');
  if (saved) {
    document.getElementById('subdomainEditor').value = saved;
  } else {
    const def = COMMON_SUBDOMAINS.join('\n');
    document.getElementById('subdomainEditor').value = def;
    await storageSet('customSubdomains', def);
  }
  updateSubStats();
}

function saveWordlist() {
  const val = document.getElementById('wordlistEditor').value.trim();
  storageSet('customWordlist', val);
  flashButton('btnWlSave', '✓ Salvo!');
  updateWlStats();
}

function saveSubdomainList() {
  const val = document.getElementById('subdomainEditor').value.trim();
  storageSet('customSubdomains', val);
  flashButton('btnSubSave', '✓ Salvo!');
  updateSubStats();
}

function resetWordlist() {
  const def = PHISHING_WORDLIST.join('\n');
  document.getElementById('wordlistEditor').value = def;
  storageSet('customWordlist', def);
  updateWlStats();
  flashButton('btnWlReset', '✓ Resetado!');
}

function resetSubdomainList() {
  const def = COMMON_SUBDOMAINS.join('\n');
  document.getElementById('subdomainEditor').value = def;
  storageSet('customSubdomains', def);
  updateSubStats();
  flashButton('btnSubReset', '✓ Resetado!');
}

function importWordlist(e) {
  const file = e.target.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => { document.getElementById('wordlistEditor').value = ev.target.result; updateWlStats(); };
  reader.readAsText(file); e.target.value = '';
}

function importSubdomainList(e) {
  const file = e.target.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => { document.getElementById('subdomainEditor').value = ev.target.result; updateSubStats(); };
  reader.readAsText(file); e.target.value = '';
}

function updateWlStats() {
  const n = document.getElementById('wordlistEditor').value.split('\n').map(l=>l.trim()).filter(Boolean).length;
  document.getElementById('wlStats').textContent = `${n} entradas`;
}

function updateSubStats() {
  const n = document.getElementById('subdomainEditor').value.split('\n').map(l=>l.trim()).filter(Boolean).length;
  document.getElementById('wlSubStats').textContent = `${n} entradas`;
}

async function getWordlist() {
  const saved = await storageGet('customWordlist');
  if (saved) return saved.split('\n').map(l => l.trim()).filter(Boolean);
  return [...PHISHING_WORDLIST];
}

async function getSubdomainList() {
  const saved = await storageGet('customSubdomains');
  if (saved) return saved.split('\n').map(l => l.trim()).filter(Boolean);
  return [...COMMON_SUBDOMAINS];
}

// ─── FIX #2 — History com detalhes expansíveis ───────────────────────────────
function setupHistory() {
  document.getElementById('btnClearHistory').addEventListener('click', () => {
    storageSet('scanHistory', []); renderHistory([]);
  });
}

async function loadHistory() {
  renderHistory(await storageGet('scanHistory') || []);
}

// saveToHistory removido — o background.js persiste o histórico diretamente no storage.

function renderHistory(history) {
  const list = document.getElementById('historyList');
  if (!history || !history.length) {
    list.innerHTML = `<div class="empty-state"><div class="empty-icon">📂</div><div class="empty-text">Nenhuma varredura no histórico ainda.</div></div>`;
    return;
  }
  list.innerHTML = '';

  history.forEach(h => {
    const results = h.results || [];
    const groups  = groupResultsByDomain(results);
    const item    = document.createElement('div'); item.className = 'history-item-wrap';
    const header  = document.createElement('div'); header.className = 'history-item';
    header.innerHTML = `
      <div class="history-dot ${h.found > 0 ? 'danger' : 'safe'}"></div>
      <div class="history-info">
        <div class="history-url">${new Date(h.ts).toLocaleString('pt-BR')}</div>
        <div class="history-meta">${h.checked}/${h.total} verificados · ${h.found} ativo${h.found!==1?'s':''}</div>
      </div>
      ${h.found > 0 ? `<span class="history-badge">⚠️ ${h.found}</span><span class="history-chevron">▾</span>` : ''}`;

    const details = document.createElement('div'); details.className = 'history-details collapsed';

    if (results.length > 0) {
      groups.forEach(group => {
        const gEl = document.createElement('div'); gEl.className = 'history-group';
        const gH  = document.createElement('div'); gH.className = 'history-group-header';
        gH.textContent = group.rootDomain || '';
        gEl.appendChild(gH);

        group.paths.forEach(r => {
          const pRow = document.createElement('div'); pRow.className = 'history-path-row';
          const lbl  = document.createElement('span'); lbl.className=`path-tag tag-${r.status}`; lbl.textContent=r.status;
          const a    = document.createElement('a'); a.className='history-path-link'; a.href=r.url; a.title=r.url;
          a.textContent = r.pathLabel || (r.path ? '/'+r.path : '/');
          a.addEventListener('click', e => { e.preventDefault(); chrome.tabs.create({ url: r.url, active: false }); });
          const cpBtn = makeIconBtn('📋','Copiar',()=>{
            navigator.clipboard.writeText(r.url).then(()=>{ cpBtn.textContent='✓'; setTimeout(()=>{cpBtn.textContent='📋';},1200); });
          });
          pRow.appendChild(lbl);
          if (r.subdomain) { const sb=document.createElement('span'); sb.className='sub-badge'; sb.textContent=r.subdomain; pRow.appendChild(sb); }
          pRow.appendChild(a); pRow.appendChild(cpBtn);
          if (r.title) { const t=document.createElement('span'); t.className='path-title'; t.textContent=truncate(r.title,32); pRow.appendChild(t); }
          gEl.appendChild(pRow);
        });
        details.appendChild(gEl);
      });

      const loadBtn = document.createElement('button');
      loadBtn.className='btn btn-ghost btn-sm history-load-btn';
      loadBtn.textContent='↩ Carregar nos Resultados';
      loadBtn.addEventListener('click', () => {
        currentResults = results; persistResults(results);
        renderResults(groupResultsByDomain(results));
        document.querySelector('[data-tab="results"]').click();
      });
      details.appendChild(loadBtn);

      const chevron = header.querySelector('.history-chevron');
      header.addEventListener('click', () => {
        const c = details.classList.toggle('collapsed');
        if (chevron) chevron.textContent = c ? '▾' : '▴';
      });
    }

    item.appendChild(header); item.appendChild(details);
    list.appendChild(item);
  });
}

// ─── Detecção de catch-all ────────────────────────────────────────────────────
// Testa dois paths aleatórios improváveis. Se ambos retornarem 200,
// o servidor responde 200 para tudo — resultados seriam falso-positivos.
async function isCatchAll(base, options) {
  const rand = () => Math.random().toString(36).slice(2, 10);
  try {
    const [r1, r2] = await Promise.all([
      probeUrl(`${base}/${rand()}-${rand()}`, { ...options, useHead: true }),
      probeUrl(`${base}/${rand()}/phishhunter-test`, { ...options, useHead: true }),
    ]);
    return r1?.status === 200 && r2?.status === 200;
  } catch (_) {
    return false;
  }
}

// ─── Probe ────────────────────────────────────────────────────────────────────
async function probeUrl(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(url, { method: options.useHead ? 'HEAD' : 'GET', signal: controller.signal, redirect: 'follow' });
    clearTimeout(timer);
    let title = '', ct = resp.headers.get('content-type') || '';
    if (!options.useHead && ct.includes('text/html') && resp.status === 200) {
      try { const tx = await resp.text(); const m = tx.match(/<title[^>]*>([^<]{1,200})<\/title>/i); title = m?m[1].trim():''; } catch(_){}
    }
    return { status: resp.status, redirected: resp.redirected, redirectedTo: resp.redirected?resp.url:null, title, contentType: ct };
  } catch (e) { clearTimeout(timer); if (e.name==='AbortError') throw new Error('Timeout'); throw e; }
}

// ─── Utils ────────────────────────────────────────────────────────────────────
function normalizeUrl(raw, forceHttps = true) {
  try {
    let url = raw.trim();
    if (!url.startsWith('http')) url = (forceHttps?'https':'http') + '://' + url;
    const p = new URL(url); return `${p.protocol}//${p.host}`;
  } catch (_) { return null; }
}
function truncate(str, len) { return str && str.length > len ? str.slice(0,len)+'…' : str||''; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function downloadFile(name, type, content) {
  const b = new Blob([content],{type}), u = URL.createObjectURL(b), a = document.createElement('a');
  a.href=u; a.download=name; a.click(); URL.revokeObjectURL(u);
}
function flashInput(id, msg) {
  const el=document.getElementById(id), orig=el.placeholder;
  el.placeholder='⚠️ '+msg; el.style.borderColor='var(--danger)';
  setTimeout(()=>{el.placeholder=orig;el.style.borderColor='';},2000);
}
function flashButton(id, text) {
  const btn=document.getElementById(id); if(!btn) return;
  const orig=btn.textContent; btn.textContent=text; setTimeout(()=>{btn.textContent=orig;},1500);
}
function storageGet(key) { return new Promise(r => chrome.storage.local.get(key, d => r(d[key]??null))); }
function storageSet(key, value) { return new Promise(r => chrome.storage.local.set({[key]:value}, r)); }
