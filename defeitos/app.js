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

/* ---------------- defeitos salvos neste aparelho (por RG) ---------------- */
const MARK_KEY = 'defeitos_malha_v1';
const marks = () => LS.get(MARK_KEY, {});
function saveMark(roll, defeito, obs) {
  const all = marks();
  if (!defeito && !obs) delete all[roll.rg];
  else all[roll.rg] = { rg: roll.rg, produto: roll.code, cor: roll.cor, op: roll.op, partida: roll.partida, peso: roll.peso, defeito, obs, usuario: (loadAuth() || {}).username || '', data: new Date().toLocaleString('pt-BR') };
  LS.set(MARK_KEY, all);
}

/* ---------------- tela ---------------- */
function message(text, isError) { const m = $('msg'); if (!text) { m.classList.add('hidden'); return; } m.textContent = text; m.className = 'msg' + (isError ? ' error' : ''); }
function showLogin() {
  $('loginView').classList.remove('hidden'); $('appView').classList.add('hidden');
  $('logoutBtn').classList.add('hidden'); $('userName').textContent = '';
  $('apiRow').classList.toggle('hidden', !!CFG.apiUrl);
  if (!CFG.apiUrl) $('apiUrl').value = LS.get('nova_api_url', '');
}
function showApp() {
  const a = loadAuth(); if (!a) return showLogin();
  $('loginView').classList.add('hidden'); $('appView').classList.remove('hidden');
  $('logoutBtn').classList.remove('hidden'); $('userName').textContent = a.username;
  $('op').focus();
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
  } catch (x) { message(x.message, true); }
  finally { btn.disabled = false; btn.textContent = 'Entrar'; }
});
$('logoutBtn').addEventListener('click', () => { clearAuth(); showLogin(); });

const clean = v => txt(v).toUpperCase().replace(/'/g, '').replace(/[^A-Z0-9]/g, '').slice(0, 20);
let current = []; // rolos na tela

async function searchRolls(op, partida, onlyWeight) {
  const fields = 'Z5_PROD,Z5_SERIE,Z5_NUMERO,Z5_PESOATU,Z5_OP,Z5_PARTIDA,Z5_ALMOXA,Z5_ENDEREC';
  const where = mode => [onlyWeight && 'Z5_PESOATU > 0',
    mode === 'prefixo' ? `Z5_OP LIKE '${op}%'` : `Z5_OP LIKE '%${op}%'`,
    partida && (mode === 'prefixo' ? `Z5_PARTIDA LIKE '${partida}%'` : `Z5_PARTIDA LIKE '%${partida}%'`)].filter(Boolean).join(' AND ');
  let rows = await queryAll({ tables: 'SZ5', fields, where: where('prefixo') });
  if (!rows.length) rows = await queryAll({ tables: 'SZ5', fields, where: where('contem') });

  // descrição / cor dos produtos (SB1)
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
    return { rg: txt(field(r, 'Z5_SERIE')) + txt(field(r, 'Z5_NUMERO')), peso: num(field(r, 'Z5_PESOATU')), code, cor: i.cor || i.desc || '',
      op: txt(field(r, 'Z5_OP')), partida: txt(field(r, 'Z5_PARTIDA')), armazem: txt(field(r, 'Z5_ALMOXA')) };
  }).filter(r => { const k = r.rg + '|' + r.code; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.rg.localeCompare(b.rg, 'pt-BR', { numeric: true }));
}

function option(sel, value, label) { const o = document.createElement('option'); o.value = value; o.textContent = label; sel.append(o); }
function render() {
  const tb = $('rows'); tb.textContent = '';
  const m = marks();
  current.forEach(r => {
    const tr = document.createElement('tr'), saved = m[r.rg] || {};
    const td = (text, cls) => { const c = document.createElement('td'); c.textContent = text; if (cls) c.className = cls; tr.append(c); return c; };
    td(r.rg || '—', 'rg');
    td(r.peso.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), 'num' + (r.peso ? '' : ' zero'));
    td(r.code, 'code');
    td(r.cor || '—', 'cor');
    const sel = document.createElement('select'); option(sel, '', 'Selecione…'); DEFECTS.forEach(d => option(sel, d, d));
    if (saved.defeito && !DEFECTS.includes(saved.defeito)) option(sel, saved.defeito, saved.defeito);
    sel.value = saved.defeito || '';
    const obs = document.createElement('input'); obs.placeholder = 'Opcional'; obs.value = saved.obs || ''; obs.maxLength = 200;
    const paint = () => { tr.classList.toggle('has-defect', !!sel.value && sel.value !== 'SEM DEFEITO'); tr.classList.toggle('no-defect', sel.value === 'SEM DEFEITO'); };
    const store = () => { saveMark(r, sel.value, obs.value.trim()); paint(); totals(); };
    sel.addEventListener('change', store); obs.addEventListener('change', store);
    const c1 = document.createElement('td'); c1.append(sel); tr.append(c1);
    const c2 = document.createElement('td'); c2.append(obs); tr.append(c2);
    paint(); tb.append(tr);
  });
  totals();
}
function totals() {
  const m = marks(), w = current.reduce((t, r) => t + r.peso, 0);
  const bad = current.filter(r => m[r.rg] && m[r.rg].defeito && m[r.rg].defeito !== 'SEM DEFEITO');
  const badW = bad.reduce((t, r) => t + r.peso, 0);
  $('totRolls').textContent = `${current.length} rolo(s)`;
  $('totWeight').textContent = w.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  $('totDefects').textContent = bad.length ? `${bad.length} com defeito · ${badW.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg` : 'Nenhum defeito indicado';
}

$('searchForm').addEventListener('submit', async e => {
  e.preventDefault(); message('');
  const op = clean($('op').value), partida = clean($('partida').value);
  if (op.length < 3) return message('Digite pelo menos 3 caracteres da OP.', true);
  const btn = $('searchBtn'); btn.disabled = true; btn.textContent = 'Buscando…';
  try {
    current = await searchRolls(op, partida, $('onlyWeight').checked);
    $('resultCard').classList.remove('hidden');
    $('resTitle').textContent = `OP ${op}${partida ? ' · Partida ' + partida : ''}`;
    const prods = [...new Set(current.map(r => r.code))];
    $('resSub').textContent = current.length ? `${current.length} rolo(s) · ${prods.length} produto(s)` : 'Nenhum rolo encontrado para essa OP/partida.';
    render();
  } catch (x) { message(x.message, true); }
  finally { btn.disabled = false; btn.textContent = 'Buscar rolos'; }
});

const bulk = $('bulkDefect'); DEFECTS.forEach(d => option(bulk, d, d));
bulk.addEventListener('change', () => {
  if (!bulk.value || !current.length) return;
  if (!confirm(`Marcar os ${current.length} rolo(s) como "${bulk.value}"?`)) { bulk.value = ''; return; }
  const m = marks(); current.forEach(r => saveMark(r, bulk.value, (m[r.rg] || {}).obs || ''));
  bulk.value = ''; render();
});

$('exportBtn').addEventListener('click', () => {
  const m = marks(), esc = v => /[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const lines = ['rg;peso;produto;cor;op;partida;defeito;observacao;usuario;data',
    ...current.map(r => { const s = m[r.rg] || {}; return [r.rg, String(r.peso).replace('.', ','), r.code, r.cor, r.op, r.partida, s.defeito || '', s.obs || '', s.usuario || '', s.data || ''].map(esc).join(';'); })];
  const blob = new Blob(['﻿' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `DEFEITOS_OP_${clean($('op').value)}${$('partida').value ? '_P' + clean($('partida').value) : ''}.csv`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
});

loadAuth() ? showApp() : showLogin();
})();
