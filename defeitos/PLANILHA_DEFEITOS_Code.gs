/**
 * Defeitos de Malha — gravação na Planilha Google (Apps Script)
 *
 * Como instalar (uma vez):
 *  1. Crie uma Planilha Google nova (ex.: "Defeitos de Malha").
 *  2. Menu Extensões → Apps Script. Apague o que estiver no editor e cole TODO este arquivo.
 *  3. Troque o valor de CHAVE abaixo por um código só da equipe (pode ser o mesmo código das Pastas do NOVA).
 *  4. Salve (disquete). Implantar → Nova implantação → engrenagem → App da Web.
 *       Executar como: Eu   |   Quem pode acessar: Qualquer pessoa
 *     Clique em Implantar, autorize com sua conta Google e copie o "URL do app da Web".
 *  5. No site de Defeitos: botão ⚙ Planilha → cole o URL e o código da equipe → Conectar.
 *     (ou coloque o URL em defeitosUrl no config.js para valer em todos os aparelhos)
 *
 * Abas criadas sozinhas:
 *  - "Defeitos":  uma linha por RG, sempre com a última indicação (é a aba para consultar/filtrar).
 *  - "Histórico": toda alteração feita no site, em ordem, nunca é apagada (para não perder nada).
 * Pode olhar e filtrar à vontade; evite apagar colunas ou mudar a linha 1 (cabeçalho).
 * Se alterar este código depois: Implantar → Gerenciar implantações → lápis → Versão: Nova versão → Implantar.
 */
const CHAVE = 'TROQUE-ESTA-CHAVE';

const SH_D = 'Defeitos', SH_H = 'Histórico';
const HD = ['rg', 'produto', 'cor', 'op', 'partida', 'peso', 'defeito', 'observacao', 'usuario', 'data_hora'];
const HH = ['data_hora', 'usuario', 'acao', 'rg', 'produto', 'cor', 'op', 'partida', 'peso', 'defeito', 'observacao'];
const TZ = 'America/Sao_Paulo';

function doGet(e) { return handle_((e && e.parameter) || {}); }
function doPost(e) {
  let b = {};
  try { b = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (x) { /* corpo inválido */ }
  return handle_(b);
}
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function handle_(b) {
  try {
    if (CHAVE === 'TROQUE-ESTA-CHAVE') return out_({ ok: false, error: 'Configure a CHAVE no Apps Script antes de usar.' });
    if (String(b.key || '') !== CHAVE) return out_({ ok: false, error: 'Código da equipe inválido.' });
    const a = String(b.action || 'ping');
    if (a === 'ping') return out_({ ok: true, sheet: SpreadsheetApp.getActive().getName() });
    if (a === 'list') return out_({ ok: true, rows: list_(b.rgs, b.op) });
    if (a === 'listAll') return out_({ ok: true, rows: rows_(sheet_(SH_D, HD), HD.length).filter(x => x[0]).map(obj_) });
    if (a === 'save') {
      const lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try { const n = save_(b.items, String(b.user || '').slice(0, 40)); SpreadsheetApp.flush(); return out_({ ok: true, saved: n }); }
      finally { lock.releaseLock(); }
    }
    return out_({ ok: false, error: 'Ação desconhecida: ' + a });
  } catch (err) {
    return out_({ ok: false, error: String((err && err.message) || err) });
  }
}

/* ---------------- abas ---------------- */
function sheet_(name, head) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#354a5f').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), head.length).setNumberFormat('@');   // texto puro: mantém zeros à esquerda
  }
  return sh;
}
function rows_(sh, n) {
  const last = sh.getLastRow();
  return last < 2 ? [] : sh.getRange(2, 1, last - 1, n).getDisplayValues();
}
const s_ = (v, max) => String(v === null || v === undefined ? '' : v).trim().slice(0, max || 200);
const obj_ = x => HD.reduce((o, h, i) => (o[h] = x[i], o), {});

/* ---------------- leitura ---------------- */
function list_(rgs, op) {
  const want = {}; (Array.isArray(rgs) ? rgs : []).forEach(r => want[s_(r).toUpperCase()] = true);
  const o = s_(op).toUpperCase();
  return rows_(sheet_(SH_D, HD), HD.length)
    .filter(x => x[0] && (want[x[0].toUpperCase()] || (o && x[3].toUpperCase().indexOf(o) === 0)))
    .map(obj_);
}

/* ---------------- gravação ---------------- */
// items: [{ rg, produto, cor, op, partida, peso, defeito, observacao, data }]
// defeito pode ter vários, separados por vírgula (ex.: "BARRAMENTO, MANCHAS").
// defeito e observação vazios = tira o RG da aba Defeitos (fica registrado no Histórico).
function save_(items, user) {
  items = (Array.isArray(items) ? items : []).slice(0, 500);
  if (!items.length) return 0;
  const sh = sheet_(SH_D, HD), hist = sheet_(SH_H, HH);
  const data = rows_(sh, HD.length);
  const at = {}; data.forEach((x, i) => at[x[0].toUpperCase()] = i);
  const now = Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy HH:mm:ss');
  const log = [], removed = {};
  items.forEach(it => {
    const rg = s_(it.rg, 30).toUpperCase(); if (!rg) return;
    const row = [rg, s_(it.produto, 40).toUpperCase(), s_(it.cor, 120), s_(it.op, 40), s_(it.partida, 40),
      s_(it.peso, 20).replace('.', ','), s_(it.defeito, 300).toUpperCase(), s_(it.observacao, 300), s_(it.usuario || user, 40), s_(it.data, 25) || now];
    const empty = !row[6] && !row[7];
    const i = at[rg];
    let acao;
    if (empty) { if (i === undefined) return; removed[i] = true; acao = 'removido'; }
    else if (i === undefined) { at[rg] = data.length; data.push(row); acao = 'novo'; }
    else { data[i] = row; delete removed[i]; acao = 'alterado'; }
    log.push([row[9], row[8], acao, rg, row[1], row[2], row[3], row[4], row[5], row[6], row[7]]);
  });
  const keep = data.filter((x, i) => !removed[i]);
  const last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, HD.length).clearContent();
  if (keep.length) {
    if (sh.getMaxRows() < keep.length + 1) sh.insertRowsAfter(sh.getMaxRows(), keep.length + 1 - sh.getMaxRows());
    sh.getRange(2, 1, keep.length, HD.length).setNumberFormat('@').setValues(keep);
  }
  if (log.length) hist.getRange(hist.getLastRow() + 1, 1, log.length, HH.length).setNumberFormat('@').setValues(log);
  return log.length;
}
