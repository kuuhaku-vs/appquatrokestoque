// Defeitos de Malha — consulta os rolos (SZ5) de uma OP/partida no Protheus e deixa indicar o defeito de cada RG.
// Usa a mesma API (genericQuery), o mesmo config.js e o mesmo login do NOVA: quem já entrou no NOVA neste aparelho já entra aqui.
(function () {
'use strict';
const CFG = window.NOVA_CONFIG || {};
const $ = id => document.getElementById(id);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* */ } }
};
const SS = {
  get(k, d) { try { const v = sessionStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } },
  del(k) { try { sessionStorage.removeItem(k); } catch { /* */ } }
};

// Lista de defeitos (mesmos do NOVA + "SEM DEFEITO"). Pode ser trocada no config.js com defeitos: [...]
const DEFECTS = Array.isArray(CFG.defeitos) && CFG.defeitos.length ? CFG.defeitos : ['SEM DEFEITO', 'BARRAMENTO', 'QUEBRADURA', 'MANCHAS', 'SUJA', 'FURO', 'GRAMATURA', 'LARGURA', 'TONALIDADE', 'OUTROS'];
// Campo do cadastro de produto (SB1) com a cor. Vazio = mostra a descrição do produto (B1_DESC).
const CAMPO_COR = String(CFG.campoCor || '').trim().toUpperCase();

const TENANT = CFG.tenantId || '01,14';
const apiBase = () => String(CFG.apiUrl || LS.get('nova_api_url', '') || '').trim().replace(/\/+$/, '');
const queryUrl = () => { const b = apiBase(); return /genericQuery$/i.test(b) ? b : b + '/api/framework/v1/genericQuery'; };
const err = (message, status) => Object.assign(new Error(message), { status });

/* ---------------- sessão (mesma chave do NOVA) ---------------- */
const AUTH_KEY = 'nova_auth_v1', REMEMBER_MS = 30 * 864e5, SESSION_MS = 8 * 36e5;
function loadAuth() {
  const a = LS.get(AUTH_KEY, null) || SS.get(AUTH_KEY, null);
  if (!a || !a.authorization) return null;
  if (a.expiresAt && a.expiresAt < Date.now()) { clearAuth(); return null; }
  return a;
}
function clearAuth() { LS.del(AUTH_KEY); SS.del(AUTH_KEY); }
function saveAuth(a, remember) { clearAuth(); (remember ? LS : SS).set(AUTH_KEY, a); }

/* ---------------- API Protheus ---------------- */
function field(obj, name) {
  if (!obj || typeof obj !== 'object') return '';
  const n = x => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
  const k = Object.keys(obj).find(k => n(k) === n(name));
  return k === undefined ? '' : obj[k];
}
const txt = v => String(v ?? '').trim();
function num(v) {
  if (typeof v === 'number') return v;
  let s = txt(v).replace(/\s/g, ''); if (!s) return 0;
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else s = s.replace(',', '.');
  const n = Number(s); return Number.isFinite(n) ? n : 0;
}
function rowsFrom(d, depth = 0) {
  if (Array.isArray(d)) return d;
  if (!d || typeof d !== 'object' || depth > 6) return [];
  for (const k of ['items', 'Items', 'rows', 'records', 'results']) if (Array.isArray(d[k])) return d[k];
  for (const k of ['data', 'result', 'response', 'content']) if (d[k] && typeof d[k] === 'object') { const f = rowsFrom(d[k], depth + 1); if (f.length || Array.isArray(d[k])) return f; }
  return [];
}
const hasNext = d => { const m = [d, d && d.data, d && d.result].find(x => x && typeof x === 'object' && !Array.isArray(x)) || {}; const h = m.hasNext ?? m.hasnext; return h === true || /^(true|1)$/i.test(String(h)); };

async function rawQuery(authorization, params, timeoutMs = 60000) {
  if (!apiBase()) throw err('Endereço da API do Protheus não configurado.', 400);
  const u = new URL(queryUrl()); Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, String(v)));
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeoutMs);
  let r;
  try { r = await fetch(u.toString().replace(/\+/g, '%20'), { mode: 'cors', credentials: 'omit', cache: 'no-store', headers: { Authorization: authorization, tenantId: TENANT }, signal: ctl.signal }); }
  catch (e) { throw err(e.name === 'AbortError' ? 'O Protheus demorou demais para responder. Tente de novo.' : 'Não foi possível falar com o Protheus. Confira a internet.', 502); }
  finally { clearTimeout(t); }
  const raw = await r.text(); let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { /* */ }
  if (r.status === 401 || r.status === 403) throw err(`Protheus recusou o acesso (HTTP ${r.status}). Entre novamente.`, r.status);
  if (!r.ok) throw err(`Protheus respondeu HTTP ${r.status}: ${raw.slice(0, 300)}`, r.status);
  return data;
}
async function queryAll(params, maxPages = 20) {
  const a = loadAuth(); if (!a) throw err('Sessão expirada. Entre novamente.', 401);
  const out = [], size = 100;
  for (let page = 1; page <= maxPages; page++) {
    let d;
    try { d = await rawQuery(a.authorization, { ...params, pagesize: size, page }); }
    catch (e) { if (e.status === 401 || e.status === 403) { clearAuth(); showLogin(); } throw e; }
    const rows = rowsFrom(d); out.push(...rows);
    if (rows.length < size && !hasNext(d)) break;
    if (!rows.length) break;
  }
  return out;
}

/* ---------------- defeitos (neste aparelho + Planilha Google) ---------------- */
// marks: { RG: { rg, produto, cor, op, partida, peso, defeitos: [..], outros, obs, usuario, data } }
const MARK_KEY = 'defeitos_malha_v2', PEND_KEY = 'defeitos_pendentes_v1';
const OK_LABEL = 'SEM DEFEITO';
function marks() {
  let m = LS.get(MARK_KEY, null);
  if (!m) {   // migra a versão 1 (um defeito por RG)
    m = {}; const old = LS.get('defeitos_malha_v1', {});
    Object.values(old).forEach(o => { if (o && o.rg) m[o.rg] = { ...o, defeitos: o.defeito ? [o.defeito] : [], outros: '' }; });
    LS.set(MARK_KEY, m);
  }
  return m;
}
const defText = s => (s.defeitos || []).map(d => d === 'OUTROS' && s.outros ? `OUTROS: ${s.outros}` : d).join(', ');
function parseDefText(t) {
  const out = { defeitos: [], outros: '' };
  String(t || '').split(/\s*,\s*/).map(x => x.trim()).filter(Boolean).forEach(x => {
    const m = x.match(/^OUTROS\s*:\s*(.*)$/i);
    if (m) { out.defeitos.push('OUTROS'); out.outros = m[1]; } else out.defeitos.push(x.toUpperCase());
  });
  return out;
}
const isBad = s => !!s && (s.defeitos || []).some(d => d !== OK_LABEL);
const isGood = s => !!s && (s.defeitos || []).length === 1 && s.defeitos[0] === OK_LABEL;

function setMark(roll, defeitos, outros, obs) {
  const all = marks(), user = (loadAuth() || {}).username || '';
  const rec = { rg: roll.rg, produto: roll.code, cor: roll.cor, op: roll.op, partida: roll.partida, peso: roll.peso,
    defeitos, outros: defeitos.includes('OUTROS') ? outros : '', obs, usuario: user, data: new Date().toLocaleString('pt-BR') };
  if (!defeitos.length && !obs) delete all[roll.rg]; else all[roll.rg] = rec;
  LS.set(MARK_KEY, all);
  const p = LS.get(PEND_KEY, {});
  p[roll.rg] = { rg: rec.rg, produto: rec.produto, cor: rec.cor, op: rec.op, partida: rec.partida, peso: String(rec.peso),
    defeito: defeitos.length || obs ? defText(rec) : '', observacao: defeitos.length || obs ? obs : '', usuario: user, data: rec.data };
  LS.set(PEND_KEY, p);
  scheduleSync();
}

/* ---- Planilha Google (Apps Script, mesmo jeito das Pastas do NOVA) ---- */
const sheetUrl = () => String(CFG.defeitosUrl || LS.get('defeitos_url', '') || '').trim();
const sheetKey = () => String(LS.get('defeitos_key', '') || CFG.defeitosChave || LS.get('nova_pastas_key', '') || '');
const sheetOn = () => !!(sheetUrl() && sheetKey());
async function remote(action, data = {}, url = sheetUrl(), key = sheetKey()) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 30000);
  let r;
  try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, key, user: (loadAuth() || {}).username || '', ...data }), redirect: 'follow', cache: 'no-store', signal: ctl.signal }); }
  catch (e) { throw err(e.name === 'AbortError' ? 'A planilha não respondeu em 30 segundos.' : (navigator.onLine === false ? 'Sem internet no aparelho.' : 'A planilha não deixou o site entrar. No Apps Script, confira em Implantar → Gerenciar implantações: tipo App da Web, Executar como “Eu” e Quem pode acessar “Qualquer pessoa”.')); }
  finally { clearTimeout(t); }
  let j; try { j = await r.json(); } catch { throw err('A planilha respondeu de um jeito inesperado. Confira o URL do app da Web.'); }
  if (!j || !j.ok) throw err((j && j.error) || 'Falha ao falar com a planilha.');
  return j;
}
let syncTimer = null, syncing = false, lastSync = null, lastSyncErr = '';
function scheduleSync(ms = 700) { clearTimeout(syncTimer); syncTimer = setTimeout(flush, ms); syncStatus(); }
async function flush() {
  if (syncing || !sheetOn()) return syncStatus();
  const p = LS.get(PEND_KEY, {}), items = Object.values(p);
  if (!items.length) return syncStatus();
  syncing = true; syncStatus();
  try {
    await remote('save', { items });
    const now = LS.get(PEND_KEY, {});   // tira só o que não mudou enquanto enviava
    items.forEach(it => { if (now[it.rg] && JSON.stringify(now[it.rg]) === JSON.stringify(it)) delete now[it.rg]; });
    LS.set(PEND_KEY, now); lastSync = new Date(); lastSyncErr = '';
  } catch (e) { lastSyncErr = e.message; }
  finally { syncing = false; syncStatus(); if (Object.keys(LS.get(PEND_KEY, {})).length && !lastSyncErr) scheduleSync(300); }
}
function syncStatus() {
  const n = Object.keys(LS.get(PEND_KEY, {})).length, pill = $('syncPill'), fb = $('footbar'), ft = $('footText'), rb = $('retryBtn');
  if (!loadAuth()) { pill.classList.add('hidden'); fb.classList.add('hidden'); return; }
  pill.classList.remove('hidden'); fb.classList.remove('hidden'); rb.classList.add('hidden');
  let cls, short, long;
  if (!sheetOn()) { cls = 'off'; short = 'Planilha desconectada'; long = n ? `${n} RG(s) salvos só neste aparelho. Conecte a planilha em ⚙ Planilha.` : 'Planilha Google não conectada (⚙ Planilha). Os defeitos ficam só neste aparelho.'; }
  else if (syncing) { cls = 'pend'; short = 'Enviando…'; long = `Enviando ${n} alteração(ões) para a planilha…`; }
  else if (n) { cls = 'pend'; short = `${n} pendente(s)`; long = `${n} alteração(ões) aguardando envio${lastSyncErr ? ' — ' + lastSyncErr : ''}`; rb.classList.remove('hidden'); }
  else { cls = 'ok'; short = 'Planilha em dia'; long = lastSync ? `Tudo salvo na planilha às ${lastSync.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : 'Planilha Google conectada'; }
  pill.className = 'pill ' + cls; pill.textContent = short;
  fb.className = 'footbar ' + cls; ft.textContent = long;
}
// Traz da planilha o que já foi indicado para os RGs na tela (outros aparelhos). O que está pendente aqui vale mais.
async function pullFromSheet(rolls) {
  if (!sheetOn() || !rolls.length) return;
  try {
    const j = await remote('list', { rgs: rolls.map(r => r.rg) });
    const all = marks(), pend = LS.get(PEND_KEY, {});
    (j.rows || []).forEach(x => {
      const rg = String(x.rg || '').toUpperCase(); if (!rg || pend[rg]) return;
      const d = parseDefText(x.defeito);
      all[rg] = { rg, produto: x.produto, cor: x.cor, op: x.op, partida: x.partida, peso: num(x.peso), defeitos: d.defeitos, outros: d.outros, obs: x.observacao || '', usuario: x.usuario, data: x.data_hora };
    });
    LS.set(MARK_KEY, all);
  } catch (e) { message(`Não foi possível ler a planilha: ${e.message}`, 'error'); }
}

/* ---------------- tela ---------------- */
function message(text, kind) {
  const m = $('msg'); if (!text) { m.classList.add('hidden'); return; }
  $('msgText').textContent = text; m.className = 'strip' + (kind ? ' ' + kind : '');
}
$('msgClose').addEventListener('click', () => message(''));
function showLogin() {
  $('loginView').classList.remove('hidden'); $('appView').classList.add('hidden');
  ['avatar', 'sheetBtn'].forEach(id => $(id).classList.add('hidden'));
  $('apiRow').classList.toggle('hidden', !!CFG.apiUrl);
  if (!CFG.apiUrl) $('apiUrl').value = LS.get('nova_api_url', '');
  syncStatus();
}
function showApp() {
  const a = loadAuth(); if (!a) return showLogin();
  $('loginView').classList.add('hidden'); $('appView').classList.remove('hidden');
  ['avatar', 'sheetBtn'].forEach(id => $(id).classList.remove('hidden'));
  $('avatar').textContent = a.username.slice(0, 2).toUpperCase(); $('avatar').title = `${a.username} — clique para sair`;
  syncStatus(); scheduleSync(100);
  if (sheetOn()) remote('ping').catch(e => { lastSyncErr = e.message; syncStatus(); message(`Planilha Google: ${e.message}`, 'error'); });
  renderRecent();
  if (!mobile()) $('op').focus();
}

$('loginForm').addEventListener('submit', async e => {
  e.preventDefault(); message('');
  const btn = $('loginBtn'); btn.disabled = true; btn.textContent = 'Entrando…';
  try {
    if (!CFG.apiUrl) { const u = $('apiUrl').value.trim(); if (!/^https:\/\//i.test(u)) throw err('O endereço precisa começar com https://'); LS.set('nova_api_url', u); }
    const username = $('username').value.trim(), password = $('password').value;
    const authorization = 'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(`${username}:${password}`)));
    try { await rawQuery(authorization, { tables: 'SBM', fields: 'BM_GRUPO', pagesize: 1, page: 1 }, 30000); }
    catch (x) { if (x.status === 401) throw err('Usuário ou senha inválidos.'); if (x.status === 403) throw err('Usuário sem permissão de consulta no Protheus.'); if (x.status === 502 && !x.message.includes('HTTP')) throw x; }
    const remember = $('remember').checked;
    saveAuth({ username, authorization, remember, expiresAt: Date.now() + (remember ? REMEMBER_MS : SESSION_MS) }, remember);
    $('password').value = ''; showApp();
  } catch (x) { message(x.message, 'error'); }
  finally { btn.disabled = false; btn.textContent = 'Entrar'; }
});
$('avatar').addEventListener('click', () => {
  const n = Object.keys(LS.get(PEND_KEY, {})).length;
  if (!confirm(n ? `Há ${n} alteração(ões) ainda não enviadas à planilha (continuam guardadas neste aparelho). Sair mesmo assim?` : 'Sair do Protheus neste aparelho?')) return;
  clearAuth(); current = []; $('resultView').classList.add('hidden'); showLogin();
});

const clean = v => txt(v).toUpperCase().replace(/'/g, '').replace(/[^A-Z0-9]/g, '').slice(0, 20);
let current = [];

async function searchRolls(op, partida, onlyWeight) {
  const fields = 'Z5_PROD,Z5_SERIE,Z5_NUMERO,Z5_PESOATU,Z5_OP,Z5_PARTIDA,Z5_ALMOXA,Z5_ENDEREC';
  const where = mode => [onlyWeight && 'Z5_PESOATU > 0',
    mode === 'prefixo' ? `Z5_OP LIKE '${op}%'` : `Z5_OP LIKE '%${op}%'`,
    partida && (mode === 'prefixo' ? `Z5_PARTIDA LIKE '${partida}%'` : `Z5_PARTIDA LIKE '%${partida}%'`)].filter(Boolean).join(' AND ');
  let rows = await queryAll({ tables: 'SZ5', fields, where: where('prefixo') });
  if (!rows.length) rows = await queryAll({ tables: 'SZ5', fields, where: where('contem') });
  const codes = [...new Set(rows.map(r => txt(field(r, 'Z5_PROD')).toUpperCase()).filter(Boolean))].slice(0, 50);
  const info = new Map();
  if (codes.length) {
    const inList = `B1_COD IN (${codes.map(c => `'${c}'`).join(',')})`;
    let sb1 = [];
    try { sb1 = await queryAll({ tables: 'SB1', fields: 'B1_COD,B1_DESC' + (CAMPO_COR ? ',' + CAMPO_COR : ''), where: inList }, 2); }
    catch (e) { if (e.status === 401 || e.status === 403) throw e; if (CAMPO_COR) try { sb1 = await queryAll({ tables: 'SB1', fields: 'B1_COD,B1_DESC', where: inList }, 2); } catch { /* sem descrição */ } }
    sb1.forEach(p => info.set(txt(field(p, 'B1_COD')).toUpperCase(), { desc: txt(field(p, 'B1_DESC')), cor: CAMPO_COR ? txt(field(p, CAMPO_COR)) : '' }));
  }
  const seen = new Set();
  return rows.map(r => {
    const code = txt(field(r, 'Z5_PROD')).toUpperCase(), i = info.get(code) || {};
    return { rg: (txt(field(r, 'Z5_SERIE')) + txt(field(r, 'Z5_NUMERO'))).toUpperCase(), peso: num(field(r, 'Z5_PESOATU')), code, cor: i.cor || i.desc || '',
      op: txt(field(r, 'Z5_OP')), partida: txt(field(r, 'Z5_PARTIDA')) };
  }).filter(r => { const k = r.rg + '|' + r.code; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.rg.localeCompare(b.rg, 'pt-BR', { numeric: true }));
}

const kg = n => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function tokens(box, s) {
  box.textContent = '';
  const list = (s && s.defeitos) || [];
  if (!list.length) { box.append('Selecione…'); return; }
  list.forEach(d => { const t = document.createElement('span'); t.className = 'token' + (d === OK_LABEL ? ' ok' : ''); t.textContent = d === 'OUTROS' && s.outros ? `OUTROS: ${s.outros}` : d; box.append(t); });
}
function render() {
  const tb = $('rows'); tb.textContent = '';
  const m = marks();
  current.forEach(r => {
    const tr = document.createElement('tr'), s = m[r.rg];
    const td = (text, cls) => { const c = document.createElement('td'); c.textContent = text; if (cls) c.className = cls; tr.append(c); return c; };
    td(r.rg || '—', 'rg');
    td(kg(r.peso), 'num' + (r.peso ? '' : ' zero'));
    td(r.code, 'code');
    td(r.cor || '—', 'cor');
    const box = document.createElement('button'); box.type = 'button'; box.className = 'mcb'; tokens(box, s);
    box.addEventListener('click', () => openPop(box, r.rg, marks()[r.rg], (defs, outros) => {
      setMark(r, defs, outros, (marks()[r.rg] || {}).obs || obs.value.trim()); refreshRow(); }));
    const c1 = document.createElement('td'); c1.className = 'def'; c1.append(box); tr.append(c1);
    const obs = document.createElement('input'); obs.placeholder = 'Observação (opcional)'; obs.value = (s && s.obs) || ''; obs.maxLength = 200;
    obs.addEventListener('change', () => { const cur = marks()[r.rg] || {}; setMark(r, cur.defeitos || [], cur.outros || '', obs.value.trim()); refreshRow(); });
    const c2 = document.createElement('td'); c2.className = 'obs'; c2.append(obs); tr.append(c2);
    const refreshRow = () => { const cur = marks()[r.rg]; tokens(box, cur); tr.classList.toggle('bad', isBad(cur)); tr.classList.toggle('good', isGood(cur)); totals(); };
    tr.classList.toggle('bad', isBad(s)); tr.classList.toggle('good', isGood(s));
    tb.append(tr);
  });
  $('empty').classList.toggle('hidden', current.length > 0);
  totals();
}
function totals() {
  const m = marks(), w = current.reduce((t, r) => t + r.peso, 0);
  const bad = current.filter(r => isBad(m[r.rg])), badW = bad.reduce((t, r) => t + r.peso, 0);
  const done = current.filter(r => m[r.rg] && m[r.rg].defeitos && m[r.rg].defeitos.length).length;
  $('kRolls').textContent = current.length; $('kWeight').textContent = kg(w);
  $('kBad').textContent = bad.length; $('kBadW').textContent = kg(badW);
  $('tblTitle').textContent = `Rolos (${current.length})`;
  $('tblSub').textContent = `${done} de ${current.length} avaliados`;
}

/* ---- popover de seleção múltipla ---- */
let popCb = null;
function openPop(anchor, title, s, cb) {
  popCb = cb; $('popTitle').textContent = title;
  const sel = new Set((s && s.defeitos) || []), list = $('popList'); list.textContent = '';
  const extra = [...sel].filter(d => !DEFECTS.includes(d));
  [...DEFECTS, ...extra].forEach(d => {
    const l = document.createElement('label'), i = document.createElement('input');
    i.type = 'checkbox'; i.value = d; i.checked = sel.has(d);
    i.addEventListener('change', () => {
      if (i.checked && d === OK_LABEL) list.querySelectorAll('input').forEach(x => { if (x !== i) x.checked = false; });
      if (i.checked && d !== OK_LABEL) { const ok = list.querySelector(`input[value="${OK_LABEL}"]`); if (ok) ok.checked = false; }
      outrosRow();
    });
    l.append(i, document.createTextNode(d)); list.append(l);
  });
  $('popOutros').value = (s && s.outros) || '';
  const outrosRow = () => $('popOutrosRow').classList.toggle('hidden', !list.querySelector('input[value="OUTROS"]:checked'));
  outrosRow();
  const pop = $('pop'); pop.classList.remove('hidden');
  if (mobile()) { $('popBack').classList.remove('hidden'); pop.style.top = pop.style.left = ''; return; }
  const r = anchor.getBoundingClientRect(), h = pop.offsetHeight, w = pop.offsetWidth;
  let top = r.bottom + 4; if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 4);
  pop.style.top = top + 'px'; pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
}
const mobile = () => matchMedia('(max-width:760px)').matches;
function closePop() { $('pop').classList.add('hidden'); $('popBack').classList.add('hidden'); popCb = null; }
$('popBack').addEventListener('click', closePop);
$('popClose').addEventListener('click', closePop);
$('popClear').addEventListener('click', () => $('popList').querySelectorAll('input').forEach(x => { x.checked = false; }));
$('popOk').addEventListener('click', () => {
  const defs = [...$('popList').querySelectorAll('input:checked')].map(x => x.value), outros = $('popOutros').value.trim();
  if (defs.includes('OUTROS') && !outros) { $('popOutros').focus(); return message('Descreva o defeito em “Outros”.', 'error'); }
  const cb = popCb; closePop(); message(''); if (cb) cb(defs, outros);
});
document.addEventListener('mousedown', e => { if (!$('pop').classList.contains('hidden') && !$('pop').contains(e.target) && !e.target.closest('.mcb') && e.target.id !== 'bulkBtn') closePop(); });
addEventListener('keydown', e => { if (e.key === 'Escape') { closePop(); $('dlg').classList.add('hidden'); } });

$('bulkBtn').addEventListener('click', e => {
  if (!current.length) return;
  openPop(e.currentTarget, `Todos os ${current.length} rolos`, null, (defs, outros) => {
    if (!confirm(defs.length ? `Indicar "${defs.join(', ')}" nos ${current.length} rolo(s)? (substitui o que já estava marcado)` : `Limpar os defeitos dos ${current.length} rolo(s)?`)) return;
    const m = marks(); current.forEach(r => setMark(r, defs, outros, (m[r.rg] || {}).obs || '')); render();
  });
});

$('searchForm').addEventListener('submit', async e => {
  e.preventDefault(); message(''); closePop();
  const op = clean($('op').value), partida = clean($('partida').value);
  if (op.length < 3) return message('Digite pelo menos 3 caracteres da OP.', 'error');
  const btn = $('searchBtn'); btn.disabled = true; btn.querySelector('span').textContent = 'Buscando…';
  try {
    current = await searchRolls(op, partida, $('onlyWeight').checked);
    await pullFromSheet(current);
    $('resultView').classList.remove('hidden');
    render(); addRecent(op, partida);
    if (mobile()) $('resultView').scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.activeElement && document.activeElement.blur && document.activeElement.blur();
  } catch (x) { message(x.message, 'error'); }
  finally { btn.disabled = false; btn.querySelector('span').textContent = 'Buscar rolos'; }
});
const REC_KEY = 'defeitos_recentes_v1';
function addRecent(op, partida) {
  const l = LS.get(REC_KEY, []).filter(x => !(x.op === op && x.partida === partida));
  l.unshift({ op, partida }); LS.set(REC_KEY, l.slice(0, 6)); renderRecent();
}
function renderRecent() {
  const box = $('recent'), l = LS.get(REC_KEY, []); box.textContent = '';
  box.classList.toggle('hidden', !l.length); if (!l.length) return;
  const t = document.createElement('span'); t.textContent = 'Recentes:'; box.append(t);
  l.forEach(x => {
    const c = document.createElement('button'); c.type = 'button'; c.className = 'chip';
    c.append(`OP ${x.op}`); if (x.partida) { const sm = document.createElement('small'); sm.textContent = ` · P ${x.partida}`; c.append(sm); }
    c.addEventListener('click', () => { $('op').value = x.op; $('partida').value = x.partida || ''; $('searchForm').requestSubmit(); });
    box.append(c);
  });
}
$('op').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('partida').focus(); } });
$('clearBtn').addEventListener('click', () => { $('op').value = ''; $('partida').value = ''; current = []; $('resultView').classList.add('hidden'); message(''); $('op').focus(); });

$('exportBtn').addEventListener('click', () => {
  const m = marks(), esc = v => /[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const lines = ['rg;peso;produto;cor;op;partida;defeitos;observacao;usuario;data',
    ...current.map(r => { const s = m[r.rg] || {}; return [r.rg, String(r.peso).replace('.', ','), r.code, r.cor, r.op, r.partida, defText(s), s.obs || '', s.usuario || '', s.data || ''].map(esc).join(';'); })];
  const blob = new Blob(['﻿' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `DEFEITOS_OP_${clean($('op').value)}${$('partida').value ? '_P' + clean($('partida').value) : ''}.csv`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
});

/* ---- diálogo da planilha ---- */
$('sheetBtn').addEventListener('click', () => {
  $('dlgUrlRow').classList.toggle('hidden', !!CFG.defeitosUrl);
  $('dlgUrl').value = sheetUrl(); $('dlgKey').value = sheetKey();
  $('dlgStatus').textContent = sheetOn() ? 'Conectada' + (CFG.defeitosUrl && CFG.defeitosChave ? ' (configurada para todos os aparelhos).' : '.') : 'Não conectada.';
  $('dlg').classList.remove('hidden');
});
$('dlgCancel').addEventListener('click', () => $('dlg').classList.add('hidden'));
$('dlgOk').addEventListener('click', async () => {
  const url = CFG.defeitosUrl || $('dlgUrl').value.trim(), key = $('dlgKey').value.trim();
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) return ($('dlgStatus').textContent = 'Cole o URL do app da Web (começa com https://script.google.com/).');
  if (!key) return ($('dlgStatus').textContent = 'Informe o código da equipe.');
  const b = $('dlgOk'); b.disabled = true; $('dlgStatus').textContent = 'Testando…';
  try {
    const j = await remote('ping', {}, url, key);
    if (!CFG.defeitosUrl) LS.set('defeitos_url', url); LS.set('defeitos_key', key);
    $('dlg').classList.add('hidden'); message(`Planilha “${j.sheet || 'Google'}” conectada. Os defeitos serão gravados nela.`, 'success');
    scheduleSync(50);
  } catch (e) { $('dlgStatus').textContent = e.message; }
  finally { b.disabled = false; }
});
$('retryBtn').addEventListener('click', () => { lastSyncErr = ''; flush(); });
addEventListener('online', () => scheduleSync(200));
setInterval(() => { if (Object.keys(LS.get(PEND_KEY, {})).length) flush(); }, 60000);

/* ---------------- aba: rolos com defeito ---------------- */
function option(sel, value, label) { const o = document.createElement('option'); o.value = value; o.textContent = label; sel.append(o); }
let listRows = [], listLoaded = false, listLoading = false;
function parseDate(t) {
  const m = String(t || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})\D+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  return m ? new Date(+m[3], m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)).getTime() : 0;
}
function fromSheet(x) {
  const d = parseDefText(x.defeito);
  return { rg: String(x.rg || '').toUpperCase(), produto: x.produto || '', cor: x.cor || '', op: x.op || '', partida: x.partida || '', peso: num(x.peso),
    defeitos: d.defeitos, outros: d.outros, obs: x.observacao || '', usuario: x.usuario || '', data: x.data_hora || x.data || '' };
}
async function loadList(force) {
  if (listLoading || (listLoaded && !force)) return renderList();
  listLoading = true; $('lReload').disabled = true; $('lReload').textContent = 'Carregando…';
  const byRg = new Map();
  try {
    if (sheetOn()) {
      let rows;
      try { rows = (await remote('listAll')).rows || []; }
      catch (e) {
        if (!/desconhecida/i.test(e.message)) throw e;
        // script antigo (sem listAll): lê por OP começando com 0–9
        rows = [];
        for (const d of '0123456789') rows.push(...((await remote('list', { op: d })).rows || []));
      }
      rows.forEach(x => { const r = fromSheet(x); if (r.rg) byRg.set(r.rg, r); });
    } else {
      Object.values(marks()).forEach(r => byRg.set(r.rg, { ...r, produto: r.produto, obs: r.obs || '' }));
      message('Planilha não conectada: mostrando só o que foi indicado neste aparelho.', 'error');
    }
    // o que ainda está pendente neste aparelho vale mais que a planilha
    Object.values(LS.get(PEND_KEY, {})).forEach(x => { const r = fromSheet(x); if (!x.defeito && !x.observacao) byRg.delete(r.rg); else byRg.set(r.rg, r); });
    listRows = [...byRg.values()].filter(isBad).sort((a, b) => parseDate(b.data) - parseDate(a.data));
    listLoaded = true;
  } catch (e) { message(`Não foi possível carregar os rolos com defeito: ${e.message}`, 'error'); }
  finally { listLoading = false; $('lReload').disabled = false; $('lReload').textContent = '↻ Atualizar'; }
  fillDefFilter(); renderList();
}
function fillDefFilter() {
  const sel = $('lDef'), cur = sel.value, all = new Set(DEFECTS.filter(d => d !== OK_LABEL));
  listRows.forEach(r => r.defeitos.forEach(d => d !== OK_LABEL && all.add(d)));
  sel.textContent = ''; option(sel, '', 'Todos os defeitos'); [...all].forEach(d => option(sel, d, d)); sel.value = cur;
}
const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
function filteredList() {
  const q = norm($('lQ').value).trim(), def = $('lDef').value, days = +$('lPer').value;
  const since = days ? new Date(new Date().setHours(0, 0, 0, 0) - (days - 1) * 864e5).getTime() : 0;
  return listRows.filter(r => (!def || r.defeitos.includes(def)) && (!since || parseDate(r.data) >= since)
    && (!q || q.split(/\s+/).every(w => norm([r.rg, r.op, r.partida, r.produto, r.cor, defText(r), r.obs, r.usuario].join(' ')).includes(w))));
}
function renderList() {
  const rows = filteredList(), tb = $('lRows'); tb.textContent = '';
  rows.forEach(r => {
    const tr = document.createElement('tr'); tr.className = 'bad';
    const td = (text, cls, label) => { const c = document.createElement('td'); c.textContent = text; if (cls) c.className = cls; if (label) c.dataset.l = label; tr.append(c); return c; };
    td(r.data || '—', 'dt'); td(r.rg, 'rg'); td(r.op, 'l-op', 'OP'); td(r.partida || '—', 'l-pt', 'Partida');
    td(r.produto, 'code'); td(r.cor || '—', 'cor'); td(kg(r.peso), 'num');
    const c = td('', 'l-tok'); const box = document.createElement('div'); box.className = 'tokens'; tokens(box, r); c.append(box);
    td(r.obs || '', 'l-obs'); td(r.usuario || '', 'l-user', 'Por');
    tb.append(tr);
  });
  $('lEmpty').classList.toggle('hidden', rows.length > 0);
  const w = rows.reduce((t, r) => t + r.peso, 0), cnt = {};
  rows.forEach(r => r.defeitos.forEach(d => { if (d !== OK_LABEL) cnt[d] = (cnt[d] || 0) + 1; }));
  const top = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
  $('lkRolls').textContent = rows.length; $('lkW').textContent = kg(w);
  $('lkOps').textContent = new Set(rows.map(r => r.op)).size;
  $('lkTop').textContent = top ? `${top[0]} (${top[1]})` : '—';
  $('lTitle').textContent = `Rolos com defeito (${rows.length})`;
  $('lSub').textContent = rows.length === listRows.length ? 'Mais recentes primeiro' : `Filtrados de ${listRows.length}`;
  const b = $('tabCount'); b.textContent = listRows.length; b.classList.toggle('hidden', !listRows.length);
}
['lQ', 'lDef', 'lPer'].forEach(id => $(id).addEventListener('input', renderList));
$('lReload').addEventListener('click', () => loadList(true));

function loadScript(src) { return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Não foi possível carregar o gerador de Excel.')); document.head.append(s); }); }
$('lExport').addEventListener('click', async () => {
  const rows = filteredList();
  if (!rows.length) return message('Não há rolos para exportar com esses filtros.', 'error');
  const btn = $('lExport'); btn.disabled = true;
  const data = rows.map(r => ({ 'Data': r.data, 'RG': r.rg, 'OP': r.op, 'Partida': r.partida, 'Produto': r.produto, 'Cor': r.cor, 'Peso (kg)': Math.round(r.peso * 100) / 100,
    'Defeitos': defText(r), 'Observação': r.obs, 'Usuário': r.usuario }));
  const stamp = new Date().toISOString().slice(0, 10);
  try {
    if (!window.XLSX) await loadScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
    const ws = XLSX.utils.json_to_sheet(data);
    ws['!cols'] = [18, 12, 14, 9, 16, 34, 10, 34, 30, 12].map(w => ({ wch: w }));
    ws['!autofilter'] = { ref: ws['!ref'] };
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Rolos com defeito');
    // resumo por defeito
    const cnt = {}; rows.forEach(r => r.defeitos.forEach(d => { if (d === OK_LABEL) return; const c = cnt[d] = cnt[d] || { 'Defeito': d, 'Rolos': 0, 'Peso (kg)': 0 }; c['Rolos']++; c['Peso (kg)'] = Math.round((c['Peso (kg)'] + r.peso) * 100) / 100; }));
    const ws2 = XLSX.utils.json_to_sheet(Object.values(cnt).sort((a, b) => b['Rolos'] - a['Rolos'])); ws2['!cols'] = [{ wch: 24 }, { wch: 8 }, { wch: 12 }];
    XLSX.utils.book_append_sheet(wb, ws2, 'Resumo por defeito');
    XLSX.writeFile(wb, `ROLOS_COM_DEFEITO_${stamp}.xlsx`);
  } catch (e) {
    // sem internet para o gerador: CSV (abre no Excel)
    const esc = v => /[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    const head = Object.keys(data[0]);
    const csv = [head.join(';'), ...data.map(o => head.map(h => esc(typeof o[h] === 'number' ? String(o[h]).replace('.', ',') : o[h] ?? '')).join(';'))].join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv + '\r\n'], { type: 'text/csv;charset=utf-8' }));
    a.download = `ROLOS_COM_DEFEITO_${stamp}.csv`; document.body.append(a); a.click(); a.remove();
    message('Gerado em CSV (abre no Excel), porque o gerador de .xlsx não carregou.', 'error');
  } finally { btn.disabled = false; }
});

document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('on', x === t));
  const lista = t.dataset.tab === 'lista';
  $('tab-indicar').classList.toggle('hidden', lista); $('tab-lista').classList.toggle('hidden', !lista);
  closePop(); scrollTo(0, 0);
  if (lista) { flush(); loadList(true); }
}));

loadAuth() ? showApp() : showLogin();
})();
