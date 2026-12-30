/* v6: multi-select, paste a list, totals by medicine, print, shortcuts. Extends ACTIONS from app.js. */

/* ---------- Multi-select in the open calculation ---------- */
const picked = new Set();
let pickCalc = null;
let pickAnchor = null;
const isPicked = (d) => picked.size > 1 && d.from === Store.state.active && picked.has(d.id);

const renderBulk = () => {
  const st = Store.state;
  if (pickCalc !== st.active) { picked.clear(); pickCalc = st.active; pickAnchor = null; }
  picked.forEach(id => { if (!st.lines.has(id)) picked.delete(id); });
  const on = picked.size > 0;
  const bar = $('bulkBar');
  $('tray').classList.toggle('picking', on);
  bar.hidden = !on;
  document.querySelector('.tray-actions').hidden = on;
  els.lines.querySelectorAll('.line').forEach(n => {
    const p = picked.has(n.dataset.id);
    n.classList.toggle('picked', p);
    n.querySelector('.line-pick').setAttribute('aria-pressed', String(p));
  });
  if (!on) return;
  let sum = 0;
  picked.forEach(id => { sum += Store.lineCostP(st.lines.get(id)); });
  bar.innerHTML = `<span class="bulk-count"><b>${picked.size} selected</b> ${money(sum)}</span>
${picked.size < st.lines.size ? '<button class="btn" data-action="pick-all">All</button>' : ''}
<button class="btn" data-action="bulk-menu" aria-haspopup="true" aria-expanded="false">Move</button>
<button class="btn danger" data-action="bulk-remove">Remove</button>
<button class="icon-btn" data-action="pick-none" aria-label="Clear selection">${icon('x')}</button>`;
};

const pickLine = (id, range) => {
  const order = Array.from(els.lines.querySelectorAll('.line')).map(n => n.dataset.id);
  if (range && pickAnchor && order.includes(pickAnchor)) {
    const [a, b] = [order.indexOf(pickAnchor), order.indexOf(id)].sort((x, y) => x - y);
    order.slice(a, b + 1).forEach(x => picked.add(x));
  } else if (picked.has(id)) picked.delete(id);
  else picked.add(id);
  pickAnchor = id;
  renderBulk();
};

const bulkTransfer = (to, mode) => {
  const r = Store.transferMany([...picked], Store.state.active, to, mode);
  if (!r.ok) { if (r.reason === 'full') fullMsg(); return; }
  picked.clear();
  renderBulk();
  Toast.undo(`${mode === 'copy' ? 'Copied' : 'Moved'} ${plural(r.count, 'medicine')} → ${r.to.name}${r.merged ? ` (${r.merged} combined)` : ''}`, mode === 'copy' ? 'copy' : 'move', '');
};

const bulkMenuHTML = () => {
  const row = (to, lead, name) => `<div class="menu-split"><button class="menu-item" data-action="bulk-transfer" data-to="${esc(to)}" data-mode="move">${lead}<span class="grow">${esc(name)}</span></button><button class="menu-mini" data-action="bulk-transfer" data-to="${esc(to)}" data-mode="copy" title="Copy and keep here" aria-label="Copy to ${esc(name)}">${icon('copy', 'sm')}</button></div>`;
  return `<div class="menu-label">Move ${plural(picked.size, 'medicine')} to</div>${Store.state.calcs.filter(c => c.id !== Store.state.active).map(c => row(c.id, numBadge(c), c.name)).join('')}${row('__new', icon('plus'), 'New calculation')}<div class="menu-foot">${icon('copy', 'xs')} copies and keeps them here</div>`;
};

/* ---------- Paste a list ---------- */
const NUM = '(\\d+(?:[.,]\\d+)?)';
const UNIT_WORD = '(u|iu|units?|tabs?|tablets?|caps?|capsules?|p|pk|packs?|box(?:es)?|pens?|vials?|tubes?)?';
const RE_SUMMARY = /^(.*?):\s*Req\s+([\d.]+)\s+.*?->\s*\d+\s+Packs(?:\s*\[Supply Price:\s*([\d.]+)\])?/i;
const RE_SEPARATED = new RegExp(`^(.*?\\S)(?:\\s*[\\t;,:|=]\\s*|\\s+[x×*-]\\s*)${NUM}\\s*${UNIT_WORD}$`, 'i');
const RE_TRAILING = new RegExp(`^(.+?)\\s+${NUM}\\s*${UNIT_WORD}$`, 'i');
const RE_LEADING = new RegExp(`^${NUM}\\s*${UNIT_WORD}\\s*(?:x|×|of)?\\s+(.+)$`, 'i');
const RE_SKIP = /^(grand\s+)?total\b|^[\s—–_=-]*$|:\s*$/i;
const toNum = (s) => parseFloat(String(s).replace(',', '.'));
const unitKind = (w) => !w ? 'default' : /^(p|box|vial|tube)/i.test(w) ? 'pack' : 'unit';

// Accepts "concor 5 x30", "Concor 5<tab>30", "concor 5 30 tab", "30 concor 5" and this app's own copied summary.
const parseListLine = (raw) => {
  let s = normalizeDigits(raw).trim();
  if (RE_SKIP.test(s)) return null;
  s = s.replace(/^[-•*·]\s*/, '').replace(/^\d{1,3}[.)]\s+/, '');
  const out = { query: s, qty: null, unit: 'default', price: null, calc: null };
  const own = s.match(RE_SUMMARY);
  if (own) return { ...out, query: own[1], qty: toNum(own[2]), unit: 'unit', price: own[3] ? toNum(own[3]) : null };
  const cut = (re, fn) => { const m = s.match(re); if (m) { fn(m[1]); s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`.trim(); } };
  cut(CALC_RE, v => { out.calc = parseInt(v, 10); });
  cut(PRICE_RE, v => { out.price = toNum(v); });
  const isName = (q) => { const n = normalizeText(q); return App.db.some(i => i.nameN === n); };
  const finds = (q) => searchCatalog(App.db, q).length > 0;
  const dotted = s.replace(/(\d),(\d)/g, '$1.$2');
  if (isName(dotted)) return { ...out, query: dotted };
  const cmd = parseCommand(s);
  if (cmd.qty != null) return { ...out, query: cmd.query, qty: cmd.qty, unit: cmd.unit };
  // A leading number is always the quantity: checking it first stops the strength in "30 tab lasix 40" being read as one.
  let m = s.match(RE_LEADING);
  if (m && finds(m[3])) return { ...out, query: m[3].trim(), qty: toNum(m[1]), unit: unitKind(m[2]) };
  m = s.match(RE_SEPARATED);
  if (!(m && finds(m[1]))) m = s.match(RE_TRAILING);
  if (m && finds(m[1])) return { ...out, query: m[1].trim(), qty: toNum(m[2]), unit: unitKind(m[3]) };
  return { ...out, query: s };
};

const Paste = { text: '', to: null, rows: [], edits: new Map() };

const readPaste = () => {
  const seen = new Map();
  Paste.rows = Paste.text.split(/\r?\n/).map(raw => {
    const p = parseListLine(raw);
    if (!p) return null;
    const nth = (seen.get(raw) || 0) + 1;
    seen.set(raw, nth);
    const key = `${raw}#${nth}`;
    const e = Paste.edits.get(key) || {};
    const qn = normalizeText(p.query);
    const matches = searchCatalog(App.db, p.query).slice(0, 12);
    const exact = matches.filter(i => i.nameN === qn);
    return {
      key, raw: raw.trim(), matches, unit: p.unit, calc: p.calc,
      id: e.id || (matches[0] && matches[0].id) || null,
      unsure: !e.id && matches.length > 1 && exact.length !== 1,
      noQty: p.qty == null && e.qty == null,
      qty: e.qty != null ? e.qty : p.qty != null ? p.qty : quickQty(),
      price: e.price != null ? e.price : p.price,
      skip: !!e.skip
    };
  }).filter(Boolean);
};
const pasteCost = (r) => {
  const item = r.id && Store.get(r.id);
  if (!item || !(r.qty > 0) || (r.calc != null && !Store.byPosition(r.calc))) return null;
  if (item.isDynamic && !(r.price >= 0 && r.price != null)) return null;
  const req = Math.min(MAX_QTY, reqFrom(r.qty, r.unit, item));
  const { packs } = Store.packsFor(item, req);
  return { item, req, packs, costP: costOf(item, packs, r.price || 0) };
};
const pasteReady = () => Paste.rows.filter(r => !r.skip).map(r => ({ r, c: pasteCost(r) })).filter(x => x.c);

const pasteCostHTML = (r) => {
  const c = pasteCost(r);
  if (c) return `<b>${money(c.costP)}</b><small>${esc(packWord(c.item, c.packs))}</small>`;
  const item = r.id && Store.get(r.id);
  if (r.calc != null && !Store.byPosition(r.calc)) return `<small class="short">no calc #${r.calc}</small>`;
  return `<small class="short">${item && item.isDynamic && r.price == null ? 'needs price' : 'needs quantity'}</small>`;
};
const pasteRowHTML = (r, i) => {
  if (!r.id) return `<li class="pl miss"><div class="pl-main"><b dir="auto">${esc(r.raw)}</b><small class="short">No match. Correct the name in your list.</small></div></li>`;
  const item = Store.get(r.id);
  const pack = r.unit === 'pack' || (r.unit !== 'unit' && addMode() === 'pack');
  const note = r.skip ? 'Skipped' : r.unsure ? 'Several match, check this one' : r.noQty ? 'No quantity in the list' : '';
  return `<li class="pl${r.skip ? ' skip' : ''}${r.unsure || r.noQty ? ' check' : ''}">
<div class="pl-main"><select data-pf="id" data-i="${i}" aria-label="Medicine for ${esc(r.raw)}">${r.matches.map(m => `<option value="${esc(m.id)}"${m.id === r.id ? ' selected' : ''}>${esc(m.n)}${m.tLabel ? ` (${esc(m.tLabel)})` : ''}, ${esc(m.u)}</option>`).join('')}</select><small><span dir="auto">${esc(r.raw)}</span>${note ? `<span class="pl-note">${note}</span>` : ''}</small></div>
<label class="pl-qty"><input type="number" inputmode="decimal" min="0" data-pf="qty" data-i="${i}" value="${esc(String(r.qty))}" aria-label="Quantity"><span>${esc(pack ? 'packs' : item.bType)}</span></label>
${item.isDynamic ? `<label class="pl-qty"><input type="number" inputmode="decimal" min="0" data-pf="price" data-i="${i}" value="${r.price == null ? '' : esc(String(r.price))}" placeholder="0" aria-label="Supply price"><span>supply</span></label>` : ''}
<span class="pl-cost" id="plc-${i}">${r.skip ? '' : pasteCostHTML(r)}</span>
<button class="icon-btn sm" data-action="paste-skip" data-i="${i}" aria-label="${r.skip ? 'Include' : 'Skip'} this line" title="${r.skip ? 'Include' : 'Skip'}">${icon(r.skip ? 'plus' : 'x')}</button></li>`;
};
const paintPasteFoot = () => {
  const ready = pasteReady();
  const left = Paste.rows.filter(r => !r.skip).length - ready.length;
  $('pasteSum').innerHTML = ready.length ? `<b>${money(ready.reduce((a, x) => a + x.c.costP, 0))} EGP</b>${left ? `<span class="short">${left} not ready</span>` : ''}` : '';
  const b = $('pasteAdd');
  b.disabled = !ready.length;
  b.textContent = ready.length ? `Add ${plural(ready.length, 'medicine')}` : 'Add medicines';
};
const paintPaste = () => {
  readPaste();
  $('pasteRows').innerHTML = Paste.rows.length ? Paste.rows.map(pasteRowHTML).join('') : `<li class="pl-empty">Matches appear here as you paste. Each line can look like:<code>concor 5 x30</code><code>Amaryl 2, 60</code><code>30 tab lasix 40</code><code>toujeo students 900 iu</code></li>`;
  paintPasteFoot();
};
const editPaste = (i, patch) => {
  const r = Paste.rows[i];
  if (!r) return;
  Paste.edits.set(r.key, { ...(Paste.edits.get(r.key) || {}), ...patch });
};

const openSheet = (modalId, sheetId, focusEl) => {
  closeModal();
  Popover.close();
  App.lastFocus = document.activeElement;
  $(modalId).classList.add('open');
  $(modalId).setAttribute('aria-hidden', 'false');
  FocusTrap.set($(sheetId));
  setTimeout(() => (focusEl || $(sheetId)).focus({ preventScroll: true }), 40);
};

const openPaste = (text) => {
  if (typeof text === 'string') { Paste.text = text; Paste.edits.clear(); }
  if (Paste.to !== '__new' && !Store.calc(Paste.to)) Paste.to = null;
  const cur = Paste.to || Store.state.active;
  $('pasteSheet').innerHTML = `<div class="sheet-head"><h2 class="sheet-title" id="pasteTitle">Paste a list</h2><button class="icon-btn" data-action="close-modal" aria-label="Close">${icon('x')}</button></div>
<div class="paste-grid"><textarea id="pasteText" spellcheck="false" placeholder="One medicine per line, from a message, a sheet or a copied summary" aria-label="Your list">${esc(Paste.text)}</textarea><ul class="paste-rows" id="pasteRows"></ul></div>
<div class="paste-foot"><label>Add to <select id="pasteTo">${Store.state.calcs.map((c, i) => `<option value="${esc(c.id)}"${c.id === cur ? ' selected' : ''}>${i + 1}. ${esc(c.name)}</option>`).join('')}<option value="__new"${cur === '__new' ? ' selected' : ''}>New calculation</option></select></label><span class="paste-sum" id="pasteSum"></span><button class="btn primary" id="pasteAdd" data-action="paste-add"></button></div>`;
  paintPaste();
  openSheet('pasteModal', 'pasteSheet', $('pasteText'));
};
const commitPaste = () => {
  const ready = pasteReady();
  if (!ready.length) return;
  const to = $('pasteTo').value;
  const r = Store.addMany(ready.map(({ r: row, c }) => ({ id: c.item.id, req: c.req, sp: row.price || 0, calcId: row.calc != null ? Store.byPosition(row.calc).id : null })), to);
  if (!r.ok) { if (r.reason === 'full') fullMsg(); return; }
  Paste.text = '';
  Paste.to = null;
  Paste.edits.clear();
  closeModal();
  Toast.undo(`Added ${plural(r.count, 'medicine')} → ${r.calc.name}`, 'check', '');
};

/* ---------- Totals by medicine ---------- */
const setBoardView = (v) => {
  App.boardView = v;
  els.board.querySelectorAll('[data-action="board-view"]').forEach(b => { const on = b.dataset.id === v; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
};
const medTableHTML = () => {
  const q = normalizeText(els.boardFilter.value);
  const calcs = Store.state.calcs.filter(c => c.lines.size);
  const map = new Map();
  calcs.forEach(c => c.lines.forEach((l, id) => {
    const m = map.get(id) || { item: l.item, at: new Map(), req: 0, packs: 0, costP: 0 };
    m.at.set(c.id, l);
    m.req += l.req; m.packs += l.packs; m.costP += Store.lineCostP(l);
    map.set(id, m);
  }));
  const rows = [...map.values()].filter(m => !q || m.item.hay.includes(q)).sort((a, b) => naturalCmp(a.item, b.item));
  if (!rows.length) return `<div class="board-none">${q ? `No medicine matches “${esc(els.boardFilter.value)}”` : 'Add medicines to a calculation to see totals here.'}</div>`;
  return `<table class="med-table"><thead><tr><th scope="col">Medicine</th>${calcs.map(c => `<th scope="col" class="r"><button class="num ${hueCls(c)}" data-action="open-calc" data-cid="${esc(c.id)}" title="Open ${esc(c.name)}" aria-label="Open ${esc(c.name)}">${calcPos(c)}</button></th>`).join('')}<th scope="col" class="r">Need</th><th scope="col" class="r">Packs</th><th scope="col" class="r">Cost</th></tr></thead>
<tbody>${rows.map(m => `<tr><th scope="row" dir="auto">${esc(m.item.n)} ${tierTag(m.item)}</th>${calcs.map(c => { const l = m.at.get(c.id); return `<td class="r">${l ? l.packs : '<span class="nil">·</span>'}</td>`; }).join('')}<td class="r">${fmtNum(m.req)} ${esc(m.item.bType)}</td><td class="r"><b>${m.packs}</b></td><td class="r">${money(m.costP)}</td></tr>`).join('')}</tbody>
<tfoot><tr><th scope="row" colspan="${calcs.length + 2}">${plural(rows.length, 'medicine')}</th><td class="r"><b>${rows.reduce((a, m) => a + m.packs, 0)}</b></td><td class="r"><b>${money(rows.reduce((a, m) => a + m.costP, 0))}</b></td></tr></tfoot></table>`;
};

/* ---------- Print ---------- */
const slipHTML = (c) => `<section class="slip"><header><h1 dir="auto">${esc(c.name)}</h1><time>${esc(new Date().toLocaleDateString(undefined, { dateStyle: 'medium' }))}</time></header>
<table><thead><tr><th>Medicine</th><th class="r">Need</th><th class="r">Packs</th><th class="r">Per pack</th><th class="r">Cost</th></tr></thead>
<tbody>${[...c.lines.values()].map(l => `<tr><td dir="auto">${esc(l.item.n)} ${esc(l.item.t)}</td><td class="r">${fmtNum(l.req)} ${esc(l.item.bType)}</td><td class="r">${l.packs}</td><td class="r">${l.item.isDynamic ? money(Math.round(toPiastres(l.sp) * l.item.ratio)) : l.item.p.toFixed(2)}</td><td class="r">${money(Store.lineCostP(l))}</td></tr>`).join('')}</tbody>
<tfoot><tr><td colspan="4">Total</td><td class="r">${money(Store.totalP(c))} EGP</td></tr></tfoot></table></section>`;
const fillPrint = (ids) => {
  const cs = Store.state.calcs.filter(c => c.lines.size && (!ids || ids.includes(c.id)));
  $('printRoot').innerHTML = cs.map(slipHTML).join('') + (cs.length > 1 ? `<p class="slip-grand">${cs.length} calculations, ${money(cs.reduce((a, c) => a + Store.totalP(c), 0))} EGP</p>` : '');
  return cs.length;
};
const printCalcs = (ids) => { if (!fillPrint(ids)) { Toast.show('Nothing to print yet', 'warn'); return; } window.print(); };

/* ---------- Shortcuts ---------- */
const openHelp = () => {
  const groups = [
    ['Adding', [['/', 'Go to search'], ['↑ ↓', 'Move through results'], ['Tab', 'Complete the name'], ['Enter', 'Pick, then add'], ['Shift Enter', 'Add and keep the text'], ['Alt L', 'Paste a list']]],
    ['Typing a command', [['x30', '30 tablets or IU'], ['x2p', '2 packs'], ['@450', 'Supply price'], ['#2', 'Send to calculation 2']]],
    ['Calculations', [['Alt 1–9', 'Switch'], ['Alt [ ]', 'Previous, next'], ['Alt N', 'New'], ['Alt B', 'See all'], ['Shift click', 'Select a range of lines']]],
    ['Anywhere', [[`${MOD} K`, 'Commands'], [`${MOD} Z`, 'Undo'], [`${MOD} Shift Z`, 'Redo'], [`${MOD} P`, 'Print'], ['?', 'This list']]]
  ];
  $('helpSheet').innerHTML = `<div class="sheet-head"><h2 class="sheet-title" id="helpTitle">Shortcuts</h2><button class="icon-btn" data-action="close-modal" aria-label="Close">${icon('x')}</button></div><div class="help-grid">${groups.map(([t, rows]) => `<section><h3>${t}</h3><dl>${rows.map(([k, d]) => `<div><dt><kbd class="kbd">${esc(k)}</kbd></dt><dd>${esc(d)}</dd></div>`).join('')}</dl></section>`).join('')}</div>`;
  openSheet('helpModal', 'helpSheet');
};

/* ---------- Wiring ---------- */
Object.assign(ACTIONS, {
  'pick-line': (t, e) => pickLine(t.dataset.id, !!(e && e.shiftKey)),
  'pick-all': () => { Store.state.lines.forEach((_, id) => picked.add(id)); renderBulk(); },
  'pick-none': () => { picked.clear(); renderBulk(); },
  'bulk-menu': (t) => Popover.open('bulk', t, bulkMenuHTML(), 250),
  'bulk-transfer': (t) => bulkTransfer(t.dataset.to, t.dataset.mode),
  'bulk-remove': () => { const n = Store.removeMany([...picked]); if (n) Toast.undo(`Removed ${plural(n, 'medicine')}`); },
  'open-paste': () => openPaste(),
  'paste-add': commitPaste,
  'paste-skip': (t) => { const i = +t.dataset.i; editPaste(i, { skip: !Paste.rows[i].skip }); paintPaste(); },
  'board-view': (t) => { setBoardView(t.dataset.id); renderBoard(); },
  'print-tray': () => printCalcs([Store.state.active]),
  'print-calc': (t) => printCalcs([t.dataset.cid]),
  'print-all': () => printCalcs(),
  'export-menu': (t) => Popover.open('export', t, `<button class="menu-item" data-action="download-csv">${icon('table')}<span class="grow">Spreadsheet (CSV)</span></button><button class="menu-item" data-action="download-json">${icon('download')}<span class="grow">Backup file (JSON)</span></button>`),
  'export-all-menu': (t) => Popover.open('export-all', t, `<button class="menu-item" data-action="download-all-csv">${icon('table')}<span class="grow">Spreadsheet (CSV)</span></button><button class="menu-item" data-action="download-all-json">${icon('download')}<span class="grow">Backup file (JSON)</span></button>`),
  'open-help': openHelp
});
['bulk-menu', 'export-menu', 'export-all-menu'].forEach(a => MENU_OPENERS.add(a));

const bindManage = () => {
  els.in.addEventListener('paste', (e) => {
    const text = (e.clipboardData && e.clipboardData.getData('text')) || '';
    if (text.trim().split(/\r?\n/).length < 2) return;
    e.preventDefault();
    openPaste(text.trim());
  });
  $('pasteSheet').addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'pasteText') { Paste.text = t.value; paintPaste(); return; }
    if (t.id === 'pasteTo') { Paste.to = t.value; return; }
    const f = t.dataset.pf;
    if (!f) return;
    const i = +t.dataset.i;
    if (f === 'id') { editPaste(i, { id: t.value }); paintPaste(); const s = $('pasteRows').querySelector(`select[data-i="${i}"]`); if (s) s.focus(); return; }
    const v = parseFloat(t.value);
    const val = isNaN(v) || v < 0 ? (f === 'qty' ? 0 : null) : Math.min(v, MAX_QTY);
    editPaste(i, { [f]: val });
    Paste.rows[i][f] = val;
    $(`plc-${i}`).innerHTML = pasteCostHTML(Paste.rows[i]);
    paintPasteFoot();
  });
  $('pasteSheet').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commitPaste(); } });
  // Ctrl/⌘ P prints the open calculation as a clean slip too.
  window.addEventListener('beforeprint', () => { if (!$('printRoot').innerHTML) fillPrint([Store.state.active]); });
  window.addEventListener('afterprint', () => { $('printRoot').innerHTML = ''; });
};
