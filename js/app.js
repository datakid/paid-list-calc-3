const App = {
  data: null,
  db: [],
  view: { facets: { type: 'all', unit: 'all', source: 'all', tier: 'all' }, sort: 'relevance' },
  results: [],
  tokens: [],
  sel: -1,
  armed: false,
  armedId: null,
  omniState: 'IDLE',
  lastFocus: null,
  detail: null,
  drag: null
};
const els = {};
const rowCache = new Map();
const coarse = () => window.matchMedia('(hover: none), (pointer: coarse)').matches;
const narrow = () => window.matchMedia('(max-width: 880px)').matches;
const phone = () => window.matchMedia('(max-width: 640px)').matches;
const VERSION = '6';

const SORTS = {
  relevance: { label: 'Best match' },
  name: { label: 'Name A–Z' },
  'price-asc': { label: 'Cheapest first' },
  'price-desc': { label: 'Priciest first' }
};
const THEME = { system: { icon: 'auto', label: 'System' }, light: { icon: 'sun', label: 'Light' }, dark: { icon: 'moon', label: 'Dark' } };
const themeQuery = window.matchMedia('(prefers-color-scheme: light)');

const applyTheme = () => {
  const mode = document.documentElement.getAttribute('data-theme-mode') || 'system';
  const eff = mode === 'system' ? (themeQuery.matches ? 'light' : 'dark') : mode;
  document.documentElement.setAttribute('data-theme', eff);
  const u = $('themeIconUse');
  if (u) u.setAttribute('href', `#i-${THEME[mode].icon}`);
  const b = $('themeBtn');
  if (b) b.title = `Theme: ${THEME[mode].label}`;
};
const setTheme = (mode, silent) => {
  document.documentElement.setAttribute('data-theme-mode', mode);
  try { localStorage.setItem('lx_theme_mode', mode); } catch (e) {}
  applyTheme();
  if (settingsOpen()) renderSettings();
  if (!silent) Toast.show(`Theme: ${THEME[mode].label}`, 'ok', THEME[mode].icon);
};
const cycleTheme = () => {
  const order = ['system', 'light', 'dark'];
  const cur = document.documentElement.getAttribute('data-theme-mode') || 'system';
  setTheme(order[(order.indexOf(cur) + 1) % order.length]);
};
themeQuery.addEventListener('change', () => { if ((document.documentElement.getAttribute('data-theme-mode') || 'system') === 'system') applyTheme(); });

const addMode = () => Store.state.prefs.addMode;
const quickQty = () => Store.state.prefs.quickQty || 1;
const reqFrom = (qty, unit, item) => (unit === 'pack' || (unit !== 'unit' && addMode() === 'pack')) ? qty * item.bQty : qty;
const multi = () => Store.state.calcs.length > 1;
const hueCls = (c) => `hue-${c.hue}`;
const calcPos = (c) => Store.indexOf(c.id) + 1;
const numBadge = (c, extra = '') => `<span class="num ${hueCls(c)}${extra}">${calcPos(c)}</span>`;
const packNoun = (item) => item.bType === 'IU' ? item.u.toLowerCase() : 'pack';
const packLabel = (item, n) => `${packNoun(item)}${n === 1 ? '' : 's'}`;
const packWord = (item, n) => `${fmtNum(n)} ${packLabel(item, n)}`;
const fullMsg = () => Toast.show(`Maximum ${MAX_CALCS} calculations — merge or delete one first`, 'warn');

const sortResults = (list) => {
  const s = App.view.sort;
  if (s === 'name') return list.slice().sort(naturalCmp);
  if (s === 'price-asc' || s === 'price-desc') {
    const dir = s === 'price-asc' ? 1 : -1;
    return list.slice().sort((a, b) => (a.isDynamic - b.isDynamic) || dir * (a.pP - b.pP) || naturalCmp(a, b));
  }
  return list;
};

const defQty = (item, pack = addMode() === 'pack') => quickQty() * (pack ? 1 : item.bQty);
const readIntent = () => {
  const raw = els.in.value;
  const picked = App.armed && Store.get(App.armedId);
  if (picked) {
    const i = parseCommand('_ ' + normalizeDigits(raw).replace(/(?<![@#x*×]\s*)(?<![\d.,])(\d+(?:[.,]\d+)?)(?=\s*[up]?\s*(?:$|[@#]))/i, 'x$1'));
    i.query = picked.n;
    return i;
  }
  const i = parseCommand(raw);
  const m = i.qty == null && i.query.match(/^(.*\S)\s+(\d+(?:[.,]\d+)?)$/);
  if (m) {
    const full = normalizeText(i.query), name = normalizeText(m[1]), n = parseFloat(m[2].replace(',', '.'));
    if (n > 0 && !App.db.some(x => x.nameN.startsWith(full)) && App.db.some(x => x.nameN === name)) Object.assign(i, { query: m[1], qty: n, unit: 'default' });
  }
  return i;
};
const unpick = () => {
  els.in.value = App.pickQuery || '';
  App.armed = false;
  App.armedId = null;
  search();
  els.in.focus({ preventScroll: true });
};
const pickPacks = (n) => {
  const i = readIntent();
  els.in.value = `${n}p${i.price != null ? ` @${i.price}` : ''}${i.calc != null ? ` #${i.calc}` : ''}`;
  updateHint();
  els.in.focus({ preventScroll: true });
};
const resolveTarget = (intent) => {
  if (!intent.query) return null;
  const r = searchCatalog(App.db, intent.query, App.view.facets);
  return r.length ? { item: r[0] } : null;
};
const getTarget = (intent) => {
  if (App.armed && App.armedId && Store.get(App.armedId)) return { item: Store.get(App.armedId) };
  if (App.sel >= 0 && App.results[App.sel]) return { item: App.results[App.sel] };
  return resolveTarget(intent);
};
const intentCalc = (intent) => intent.calc != null ? Store.byPosition(intent.calc) : Store.activeCalc();
const computeState = (intent, target) => {
  if (!intent.query) return 'IDLE';
  if (target && (intent.qty != null || App.armed)) {
    if (target.item.isDynamic && intent.price == null) return 'ARMED_NEEDS_PRICE';
    return intent.qty != null ? 'ARMED_WITH_QTY' : 'ARMED_PENDING_QTY';
  }
  return 'SEARCHING';
};

const preview = (intent, target) => {
  if (!intent.query) return { text: '', ok: false, idle: true };
  if (intent.qtyInvalid) return { text: 'Quantity must be greater than 0', ok: false };
  if (intent.calc != null && !Store.byPosition(intent.calc)) return { text: `There is no calculation #${intent.calc} — you have ${Store.state.calcs.length}`, ok: false };
  if (!target) return { text: `No match for "${intent.query}"`, ok: false };
  const item = target.item;
  if (item.isDynamic && intent.price == null && (intent.qty != null || App.armed)) return { text: `${item.n} needs a supply price — type @450 or press Tab`, ok: false };
  if (intent.qty == null && !App.armed) return { text: `${item.n}${item.t ? ' ' + item.t : ''} · ${item.u} · ${priceLabel(item)}`, ok: true, key: '⏎', tail: 'to pick · Tab completes' };
  const req = intent.qty != null ? reqFrom(intent.qty, intent.unit || 'default', item) : defQty(item, false);
  const { packs, spare, short } = Store.packsFor(item, req);
  const costP = costOf(item, packs, intent.price || 0);
  const extra = spare > 0 ? ` · ${fmtNum(spare)} ${item.bType} spare` : short > 0 ? ` · ${fmtNum(short)} ${item.bType} short` : '';
  const c = intentCalc(intent);
  const dest = multi() || intent.calc != null ? ` → ${c.name}` : '';
  return { html: `${esc(item.n)}${item.t ? ' <bdi>' + esc(item.t) + '</bdi>' : ''}, ${fmtNum(req)} ${esc(item.bType)}<span class="eq">=</span>${esc(packWord(item, packs))}<b class="h-cost">${amt(costP)} EGP</b>${esc((extra + dest).replace(/^ (· )?/, ''))}`, ok: true, key: '⏎', add: true };
};

const renderTarget = (intent) => {
  const ov = intent && intent.calc != null;
  const c = ov ? Store.byPosition(intent.calc) : Store.activeCalc();
  els.target.hidden = !multi() && !ov;
  els.target.className = `omni-target${c ? ' ' + hueCls(c) : ' bad'}${ov ? ' override' : ''}`;
  els.target.innerHTML = c ? `<span class="num">${calcPos(c)}</span><span class="omni-target-name">${esc(c.name)}</span>${icon('chev-down', 'sm')}` : `<span class="num">#${esc(String(intent.calc))}</span><span class="omni-target-name">Not found</span>`;
  els.target.setAttribute('aria-label', c ? `Adding to ${c.name}. Change calculation` : 'Calculation not found');
};

const updateHint = () => {
  const intent = readIntent();
  const target = getTarget(intent);
  App.omniState = computeState(intent, target);
  const pv = preview(intent, target);
  const st = App.omniState;
  renderTarget(intent);
  els.hint.className = `hint${pv.ok ? ' ok' : ''}${!pv.ok && st !== 'IDLE' ? ' err' : ''}`;
  if (pv.idle) els.hint.innerHTML = `<span><b class="hint-cmd">concor 5 x30</b> adds 30 tablets<span class="hint-tail">${multi() ? ', <b class="hint-cmd">#2</b> at the end sends it to calc 2' : ', <b class="hint-cmd">x2p</b> adds 2 packs'}</span></span>`;
  else if (pv.add) els.hint.innerHTML = `<kbd>⏎</kbd> ${pv.html}`;
  else if (pv.key && coarse()) els.hint.textContent = 'Tap a medicine to add it';
  else if (pv.key) els.hint.innerHTML = `<kbd>${pv.key}</kbd> ${esc(pv.text)} <span class="hint-tail">${esc(pv.tail || '')}</span>`;
  else els.hint.textContent = pv.text;
  const picked = App.armed ? Store.get(App.armedId) : null;
  const chip = $('omniPick');
  chip.hidden = !picked;
  chip.innerHTML = picked ? `<span dir="auto">${esc(picked.n)}</span>${tierTag(picked)}${icon('x', 'xs')}` : '';
  els.in.placeholder = picked ? `${fmtNum(defQty(picked))} ${addMode() === 'pack' ? 'packs' : picked.bType}` : 'Find a medicine';
  els.clear.hidden = !picked && !els.in.value;
  if (picked) els.hint.insertAdjacentHTML('beforeend', `<span class="hint-packs">${[1, 2, 3].map(n => `<button data-action="pick-packs" data-value="${n}">${esc(packWord(picked, n))}</button>`).join('')}</span>`);
  els.omnibar.classList.toggle('armed', st === 'ARMED_WITH_QTY' || st === 'ARMED_PENDING_QTY');
  els.omnibar.classList.toggle('needs-price', st === 'ARMED_NEEDS_PRICE');
  els.add.hidden = !st.startsWith('ARMED');
  const showPrice = st === 'ARMED_NEEDS_PRICE';
  if (!showPrice && !els.priceWrap.hidden) { els.priceWrap.hidden = true; els.price.value = ''; }
  if (showPrice) els.priceWrap.hidden = false;
  els.lead.innerHTML = `<use href="#i-${st === 'ARMED_WITH_QTY' || st === 'ARMED_PENDING_QTY' ? 'calc' : st === 'ARMED_NEEDS_PRICE' ? 'percent' : 'search'}"/>`;
};

const renderTypeSeg = (query) => {
  const counts = facetCounts(App.db, query, App.view.facets, 'type');
  const total = Array.from(counts.values()).reduce((a, b) => a + b.count, 0);
  const cur = App.view.facets.type;
  const btn = (id, label, ic, n) => `<button class="seg-btn${cur === id ? ' on' : ''}" role="radio" aria-checked="${cur === id}" data-action="set-facet" data-facet="type" data-value="${esc(id)}">${icon(ic)}<span>${esc(label)}</span><span class="cnt">${n}</span></button>`;
  els.typeSeg.innerHTML = btn('all', 'All', 'grid', total) + Object.entries(App.data.engines).map(([id, e]) => btn(id, e.label, ENGINE_ICON[id] || 'box', (counts.get(id) || { count: 0 }).count)).join('');
};

const renderChips = () => {
  const f = App.view.facets;
  const chip = (action, id, title, label) => `<button class="chip" data-action="${action}" data-id="${id}" aria-label="Remove ${esc(title)}: ${esc(label)}"><span dir="auto">${esc(label)}</span>${icon('x', 'xs')}</button>`;
  const active = FACETS.filter(d => d.key !== 'type' && f[d.key] !== 'all').map(d => {
    const it = App.db.find(i => d.get(i) === f[d.key]);
    return chip('clear-facet', d.key, d.title, it ? d.name(it) : f[d.key]);
  });
  if (App.view.sort !== 'relevance') active.push(chip('clear-sort', 'sort', 'Sort', SORTS[App.view.sort].label));
  els.chips.innerHTML = active.join('') + (active.length > 1 ? '<button class="link" data-action="clear-facets">Clear all</button>' : '');
  els.chips.hidden = !active.length;
  $('filterBtn').classList.toggle('on', active.length > 0);
};

const renderModeSeg = () => {
  const m = addMode();
  ['unit', 'pack'].forEach(k => { const b = $(k === 'unit' ? 'modeUnit' : 'modePack'); b.classList.toggle('on', m === k); b.setAttribute('aria-checked', String(m === k)); });
};

const memberHTML = (item) => {
  const m = Store.membership(item.id);
  if (!m.length) return '';
  const act = m.find(x => x.active);
  const others = m.filter(x => !x.active);
  let h = '';
  if (act) h += `<span class="tag ok mb-here" title="In ${esc(act.calc.name)} (current)">${multi() ? `<span class="num ${hueCls(act.calc)}">${act.pos}</span>` : icon('check', 'sm')}${packWord(item, act.line.packs)}</span>`;
  if (others.length) {
    const shown = others.slice(0, 4);
    h += `<span class="mb" aria-label="Also in ${esc(others.map(x => x.calc.name).join(', '))}">${shown.map(x => `<button class="num ${hueCls(x.calc)}" data-action="switch-calc" data-cid="${esc(x.calc.id)}" title="${esc(x.calc.name)} · ${esc(packWord(item, x.line.packs))} — open">${x.pos}</button>`).join('')}${others.length > 4 ? `<button class="mb-more" data-action="open-board" data-filter="${esc(item.n)}" title="In ${others.length} other calculations">+${others.length - 4}</button>` : ''}</span>`;
  }
  return h;
};
const memberSig = (item) => Store.membership(item.id).map(x => `${x.pos}${x.calc.hue}${x.line.packs}${x.active ? '*' : ''}`).join(',');

const rowSig = (item) => { const mem = memberSig(item); return `${addMode()}|${quickQty()}|${mem ? multi() : ''}|${mem}`; };
const priceHTML = (item) => item.isDynamic
  ? `${Math.round(item.ratio * 100)}%<small>of supply</small>`
  : `${amt(item.pP)}${item.bQty === 1 ? '' : `<small>${esc(unitPriceLabel(item))}</small>`}`;
const liveRow = (id) => {
  const el = rowCache.get(id), item = Store.get(id);
  const box = el && item && el.querySelector('.price');
  if (!box) return;
  const val = (f) => { const i = el.querySelector(`[data-field="${f}"]`); return i ? parseFloat(i.value) : NaN; };
  const qty = val('qty'), sp = item.isDynamic ? val('sp') : 0;
  const live = qty > 0 && sp >= 0;
  box.classList.toggle('live', live);
  if (!live) { box.innerHTML = priceHTML(item); return; }
  const { packs } = Store.packsFor(item, reqFrom(qty, 'default', item));
  box.innerHTML = `${amt(costOf(item, packs, sp))}<small>${esc(packWord(item, packs))}</small>`;
};
const rowHTML = (item) => {
  const pm = addMode() === 'pack';
  const id = esc(item.id);
  return `${itemIcon(item)}
<div class="row-main">
<div class="row-title"><span class="nm" dir="auto">${highlight(item.n, App.tokens)}</span>${tierTag(item)}</div>
<div class="row-sub"><span class="row-unit">${highlight(item.u, App.tokens)}</span>${memberHTML(item)}</div>
</div>
<div class="price">${priceHTML(item)}</div>
<div class="row-side" data-action="noop">
<button class="icon-btn sm row-info" data-action="details" data-id="${id}" title="Details, web lookup and copy" aria-label="Details for ${esc(item.n)}">${icon('info')}</button>
<div class="quick">
${item.isDynamic ? `<input type="number" inputmode="decimal" class="quick-in sp" id="qsp-${id}" data-id="${id}" data-field="sp" placeholder="Price" min="0" aria-label="Supply price for ${esc(item.n)}"><span class="sep"></span>` : ''}
<input type="number" inputmode="decimal" class="quick-in" id="qin-${id}" data-id="${id}" data-field="qty" placeholder="${esc(String(defQty(item)))}" min="0" max="${MAX_QTY}" aria-label="Quantity for ${esc(item.n)}">
<span class="unit">${pm ? 'Packs' : esc(item.bType)}</span>
<button class="add-btn" data-action="quick-add" data-id="${id}" aria-label="Add ${esc(item.n)} to ${esc(Store.title())}">${icon('plus')}</button>
</div>
</div>`;
};
const buildRow = (item) => {
  const el = document.createElement('div');
  el.className = 'row';
  el.id = `row-${item.id}`;
  el.setAttribute('role', 'option');
  el.setAttribute('aria-selected', 'false');
  el.dataset.action = 'arm';
  el.dataset.id = item.id;
  return el;
};
const paintRow = (el, item) => {
  const sig = rowSig(item), words = App.tokens.join(' ');
  if (el._sig === sig) {
    if (el._words !== words) {
      el.querySelector('.nm').innerHTML = highlight(item.n, App.tokens);
      el.querySelector('.row-unit').innerHTML = highlight(item.u, App.tokens);
      el._words = words;
    }
    return;
  }
  el._words = words;
  const keep = {};
  el.querySelectorAll('input').forEach(i => { if (i.value) keep[i.id] = i.value; });
  const focused = document.activeElement && el.contains(document.activeElement) ? document.activeElement.id : null;
  el.innerHTML = rowHTML(item);
  Object.entries(keep).forEach(([k, v]) => { const i = $(k); if (i) i.value = v; });
  if (Object.keys(keep).length) liveRow(item.id);
  if (focused && $(focused)) $(focused).focus({ preventScroll: true });
  const l = Store.state.lines.get(item.id);
  const act = Store.activeCalc();
  el.classList.toggle('in-tray', !!l);
  el.classList.remove(...Array.from(el.classList).filter(c => c.startsWith('hue-')));
  if (l && multi()) el.classList.add(hueCls(act));
  const others = Store.membership(item.id).filter(x => !x.active).map(x => x.calc.name);
  el.setAttribute('aria-label', `${item.n}${item.tLabel ? ', ' + item.tLabel : ''}, ${item.u}, ${priceLabel(item)}${l ? ', in current calculation' : ''}${others.length ? ', also in ' + others.join(', ') : ''}`);
  el._sig = sig;
};

const idleHTML = () => {
  const recent = Store.state.recent.map(id => Store.get(id)).filter(Boolean).slice(0, 6);
  if (recent.length) return `<div class="idle" data-idle><span class="idle-label">Recent</span>${recent.map(i => `<button class="pill" data-action="arm" data-id="${esc(i.id)}"><span dir="auto">${esc(i.n)}</span>${tierTag(i)}</button>`).join('')}<button class="link" data-action="clear-recent">Clear</button></div>`;
  return `<div class="idle" data-idle><span class="idle-label">Try</span>${(App.data.examples || []).map(x => `<button class="pill" data-action="try" data-value="${esc(x)}">${esc(x)}</button>`).join('')}</div>`;
};
const emptyHTML = (query) => {
  const sug = query ? suggestFor(App.db, query) : null;
  return `<div class="empty" data-empty><h3>${query ? `No matches for “${esc(query)}”` : 'Nothing matches these filters'}</h3><p>${sug ? `Did you mean <button class="suggest" data-action="try" data-value="${esc(sug)}">${esc(sug)}</button>?` : query ? 'Try a brand, a generic name like <b>bisoprolol</b>, or fewer words.' : 'Loosen a filter to see more items.'}</p>${FACETS.some(x => App.view.facets[x.key] !== 'all') ? `<button class="chip" data-action="clear-facets">${icon('x')}<span>Reset filters</span></button>` : ''}</div>`;
};

const paintResults = (query, isIdle) => {
  const list = els.res;
  if (!App.results.length) { rowCache.clear(); list.innerHTML = emptyHTML(query); return; }
  list.querySelectorAll('[data-idle],[data-empty]').forEach(n => n.remove());
  const keep = new Set(App.results.map(i => i.id));
  rowCache.forEach((el, id) => { if (!keep.has(id)) { el.remove(); rowCache.delete(id); } });
  let ref = list.firstElementChild;
  App.results.forEach((item) => {
    let el = rowCache.get(item.id);
    if (!el) {
      el = buildRow(item);
      rowCache.set(item.id, el);
    }
    paintRow(el, item);
    if (el === ref) ref = ref.nextElementSibling;
    else list.insertBefore(el, ref);
  });
  if (isIdle) list.insertAdjacentHTML('afterbegin', idleHTML());
};

const updateMeta = (query, isIdle) => {
  if (isIdle) { els.meta.innerHTML = `<span>${App.db.length} medicines</span><span>EGP per pack</span>`; return; }
  const n = App.results.length;
  els.meta.innerHTML = `<span>${plural(n, 'result')}</span>${n ? '<span>EGP per pack</span>' : ''}`;
};

const search = (keepMenu) => {
  if (!keepMenu) Popover.close();
  const intent = readIntent();
  const query = App.armed ? App.pickQuery || '' : intent.query;
  const f = App.view.facets;
  const isIdle = !query && FACETS.every(x => f[x.key] === 'all');
  App.tokens = queryTokens(query);
  if (query !== App.lastQuery) els.res.scrollTop = 0;
  App.lastQuery = query;
  App.results = sortResults(query ? searchCatalog(App.db, query, f) : searchCatalog(App.db, '', f).sort(naturalCmp));
  els.clear.hidden = !els.in.value;
  renderTypeSeg(query);
  renderChips();
  paintResults(query, isIdle);
  updateMeta(query, isIdle);
  App.sel = query && App.results.length ? 0 : -1;
  if (App.armed && App.armedId) {
    const i = App.results.findIndex(r => r.id === App.armedId);
    App.sel = i;
  }
  applySelection(false);
};

const refreshRows = () => {
  if (!App.results.length) {
    updateHint();
    return;
  }
  const head = els.res.querySelector('[data-idle]');
  if (head) head.outerHTML = idleHTML();
  App.results.forEach(item => { const el = rowCache.get(item.id); if (!el) return; paintRow(el, item); if (el.querySelector('.price.live')) liveRow(item.id); });
  applySelection(false);
};

const applySelection = (scroll = true) => {
  rowCache.forEach((el, id) => {
    const on = App.sel >= 0 && App.results[App.sel] && App.results[App.sel].id === id;
    el.classList.toggle('sel', on);
    el.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const cur = App.sel >= 0 && App.results[App.sel] ? rowCache.get(App.results[App.sel].id) : null;
  if (cur) { els.in.setAttribute('aria-activedescendant', cur.id); if (scroll) cur.scrollIntoView({ block: 'nearest' }); }
  else els.in.removeAttribute('aria-activedescendant');
  updateHint();
};
const moveSel = (d) => {
  const n = App.results.length;
  if (!n) return;
  if (App.sel === -1) App.sel = d > 0 ? 0 : n - 1;
  else if (Math.abs(d) > 1) App.sel = Math.max(0, Math.min(n - 1, App.sel + d));
  else App.sel = ((App.sel + d) % n + n) % n;
  if (App.armed && App.results[App.sel]) App.armedId = App.results[App.sel].id;
  applySelection();
};
const selectFirst = () => { if (App.results.length) { App.sel = 0; applySelection(); } };
const selectLast = () => { if (App.results.length) { App.sel = App.results.length - 1; applySelection(); } };

const armItem = (item) => {
  const i = readIntent();
  if (!App.armed) App.pickQuery = i.query;
  App.armed = true;
  App.armedId = item.id;
  const qty = i.qty != null ? `${i.qty}${i.unit === 'pack' ? 'p' : i.unit === 'unit' ? 'u' : ''}` : '';
  els.in.value = [qty, i.price != null ? `@${i.price}` : '', i.calc != null ? `#${i.calc}` : ''].filter(Boolean).join(' ');
  search(true);
  Popover.close();
  els.in.focus({ preventScroll: true });
  const end = qty ? els.in.value.length : 0;
  els.in.setSelectionRange(end, end);
};
const armById = (id) => {
  const item = Store.get(id);
  if (!item) return;
  if (coarse()) { openDetails(id); return; }
  armItem(item);
};

const pulse = (el, cls) => { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
const addFeedback = (r, item, opts = {}) => {
  const extra = r.spare > 0 ? ` · ${fmtNum(r.spare)} ${item.bType} spare` : r.short > 0 ? ` · ${fmtNum(r.short)} ${item.bType} short` : '';
  const dest = multi() ? ` → ${r.calc.name}` : '';
  const msg = `Added ${packWord(item, r.packs)} of ${item.n}${extra}${dest}`;
  if (narrow() || r.calc.id !== Store.state.active) Toast.show(msg, 'ok', 'check');
  else $('announce').textContent = msg;
  App.turns = (App.turns || 0) + 1;
  $('brandMark').style.transform = `rotate(${App.turns * 45}deg)`;
  requestAnimationFrame(() => {
    if (r.calc.id === Store.state.active) {
      const line = $(`line-${item.id}`);
      if (line) { pulse(line, 'flash'); if (!narrow()) line.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    }
    pulse($(`tab-${r.calc.id}`), 'bump');
    pulse(els.trayBar, 'bump');
  });
  if (opts.openTray) openTray();
};
const failFeedback = (r, focusEl) => {
  if (r.reason === 'needs-price') { Toast.show('Enter a supply price first', 'warn'); if (focusEl) focusEl.focus({ preventScroll: true }); }
  else if (r.reason === 'invalid-qty') Toast.show('Enter a quantity above 0', 'warn');
  else if (r.reason === 'no-calc') Toast.show('That calculation does not exist', 'warn');
};

const commitIntent = (intent, target, opts = {}) => {
  if (!target) return false;
  const item = target.item;
  const qty = intent.qty;
  if (qty == null ? !opts.useDefault : qty <= 0) return false;
  let calcId;
  if (intent.calc != null) {
    const c = Store.byPosition(intent.calc);
    if (!c) { Toast.show(`There is no calculation #${intent.calc}`, 'warn'); return false; }
    calcId = c.id;
  }
  const req = Math.min(MAX_QTY, qty == null ? defQty(item, false) : reqFrom(qty, intent.unit || 'default', item));
  const sp = opts.price != null ? opts.price : (intent.price != null ? intent.price : NaN);
  const r = Store.add(item.id, req, item.isDynamic ? sp : 0, true, calcId);
  if (!r.ok) { failFeedback(r); return false; }
  App.armed = false;
  App.armedId = null;
  els.priceWrap.hidden = true;
  els.price.value = '';
  els.in.value = opts.keep || '';
  if (opts.keep) { App.armed = true; App.armedId = item.id; }
  search();
  els.in.focus({ preventScroll: true });
  if (opts.keep) els.in.select();
  addFeedback(r, item, { openTray: opts.openTray });
  return true;
};

const quickAdd = (id, btn) => {
  const item = Store.get(id);
  if (!item) return;
  if (phone()) { openDetails(id); return; }
  const qIn = $(`qin-${id}`);
  const spIn = $(`qsp-${id}`);
  const raw = qIn && qIn.value.trim() !== '' ? parseFloat(qIn.value) : defQty(item);
  const req = addMode() === 'pack' ? raw * item.bQty : raw;
  const sp = item.isDynamic ? (spIn && spIn.value.trim() !== '' ? parseFloat(spIn.value) : NaN) : 0;
  const r = Store.add(id, req, sp, true);
  if (!r.ok) { failFeedback(r, spIn); return; }
  const b = btn || document.querySelector(`#row-${CSS.escape(id)} .add-btn`);
  if (b) { b.classList.add('done'); b.innerHTML = icon('check'); setTimeout(() => { if (b.isConnected) { b.classList.remove('done'); b.innerHTML = icon('plus'); } }, 800); }
  const nq = $(`qin-${id}`), ns = $(`qsp-${id}`);
  if (nq) nq.value = '';
  if (ns) ns.value = '';
  liveRow(id);
  if (!coarse()) { els.in.focus({ preventScroll: true }); els.in.select(); }
  addFeedback(r, item);
};

const omniAdd = () => {
  const intent = readIntent();
  const opts = { useDefault: true };
  if (App.omniState === 'ARMED_NEEDS_PRICE') {
    opts.price = parseFloat(els.price.value);
    if (!(opts.price >= 0)) { els.price.focus({ preventScroll: true }); return; }
  }
  commitIntent(intent, getTarget(intent), opts);
};

const copyItem = (id) => {
  const item = Store.get(id);
  if (!item) return;
  const text = `${item.n}${item.t ? ' ' + item.t : ''} | ${item.u} | ${priceLabel(item)}`;
  copyText(text).then(ok => Toast.show(ok ? `Copied ${item.n}` : 'Copy failed — select text manually', ok ? 'ok' : 'warn', ok ? 'copy' : 'warning'));
};

const filterHTML = () => {
  const query = readIntent().query;
  const opt = (on, attrs, label, count, key) => `<button class="opt${on ? ' on' : ''}${count === 0 ? ' dim' : ''}" ${attrs} data-fkey="${esc(key)}" role="menuitemradio" aria-checked="${on}"><span dir="auto">${esc(label)}</span>${count == null ? '' : `<span class="cnt">${count}</span>`}</button>`;
  const sections = FACETS.filter(d => d.key !== 'type').map(d => {
    const counts = facetCounts(App.db, query, App.view.facets, d.key);
    const cur = App.view.facets[d.key];
    const all = Array.from(new Map(App.db.map(i => [d.get(i), d.name(i)])).entries()).sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
    return `<div class="menu-label">${esc(d.title)}</div><div class="opts">${all.map(([v, name]) => opt(cur === v, `data-action="pick-facet" data-facet="${d.key}" data-value="${esc(v)}"`, name, (counts.get(v) || { count: 0 }).count, `${d.key}:${v}`)).join('')}</div>`;
  });
  return `<div class="menu-label">Sort</div><div class="opts">${Object.entries(SORTS).map(([k, s]) => opt(App.view.sort === k, `data-action="pick-sort" data-value="${k}"`, s.label, null, `sort:${k}`)).join('')}</div>${sections.join('')}`;
};
const filterMenu = () => Popover.open('filter', $('filterBtn'), filterHTML(), 340);
const refilter = (fkey) => {
  search(true);
  const p = $('popover'), top = p.scrollTop;
  p.innerHTML = filterHTML();
  p.scrollTop = top;
  const b = $('popover').querySelector(`[data-fkey="${CSS.escape(fkey)}"]`);
  if (b) b.focus({ preventScroll: true });
};
const setFacet = (key, value) => {
  App.view.facets[key] = App.view.facets[key] === value && key === 'type' && value !== 'all' ? 'all' : value;
  Popover.close();
  search();
};
const clearFacets = () => { FACETS.forEach(f => App.view.facets[f.key] = 'all'); App.view.sort = 'relevance'; Popover.close(); search(); };

const setAddMode = (m, silent) => {
  Store.setPref('addMode', m);
  renderModeSeg();
  refreshRows();
  updateHint();
  if (!silent) Toast.show(`Quantities now in ${m === 'pack' ? 'packs' : 'base units'}`, 'ok', m === 'pack' ? 'box' : 'ruler');
};
const setWeb = (k) => {
  Store.setPref('web', k);
  Toast.show(`Web search: ${WEB_ENGINES[k].label}`, 'ok', WEB_ENGINES[k].icon);
};
const setQuickQty = (n) => { Store.setPref('quickQty', n); refreshRows(); updateHint(); Toast.show(`Default quick-add quantity: ${n}`, 'ok', 'bolt'); };

const lineNote = (l) => {
  const it = l.item;
  const mode = ROUND_MODES[Store.roundingFor(it)];
  const exact = +(l.req / (it.bQty || 1)).toFixed(2);
  const spare = Store.lineSpare(l), short = Store.lineShort(l);
  const bits = [it.isDynamic ? priceLabel(it) : `${it.p.toFixed(2)} per ${esc(it.bQty > 1 ? `${it.bQty} ${it.bType}` : packNoun(it))}`];
  if (l.manual) bits.push(`set by hand <button class="link" data-action="reset-packs" data-id="${esc(it.id)}" title="${esc(mode.verb)}">use automatic</button>`);
  else if (l.req > 0 && !Number.isInteger(exact)) bits.push(`<span title="${esc(mode.verb)}">${exact} exact</span>`);
  if (spare > 0) bits.push(`${fmtNum(spare)} ${esc(it.bType)} spare`);
  if (short > 0) bits.push(`<span class="short">${fmtNum(short)} ${esc(it.bType)} short</span>`);
  return bits.map(b => `<span>${b}</span>`).join('');
};

const lineHTML = (l) => {
  const it = l.item, id = esc(it.id);
  const stepper = (field, val, label, name) => `<div class="field"><div class="stepper${field === 'pack' && l.manual ? ' manual' : ''}" id="stp-${field}-${id}"><button class="step" data-action="step" data-id="${id}" data-field="${field}" data-d="-1" tabindex="-1" aria-label="Less">${icon('minus', 'sm')}</button><input type="number" inputmode="decimal" class="line-in" id="ln-${field}-${id}" data-id="${id}" data-field="${field}" value="${esc(String(fmtNum(val)))}" min="0" max="${MAX_QTY}" aria-label="${esc(name)} for ${esc(it.n)}"><button class="step" data-action="step" data-id="${id}" data-field="${field}" data-d="1" tabindex="-1" aria-label="More">${icon('plus', 'sm')}</button></div><label for="ln-${field}-${id}">${label}</label></div>`;
  return `<article class="line" id="line-${id}" data-id="${id}">
<button class="line-pick" draggable="${coarse() ? 'false' : 'true'}" data-drag="line" data-action="pick-line" data-id="${id}" data-from="${esc(Store.state.active)}" aria-pressed="false" title="Click to select, drag to move" aria-label="Select ${esc(it.n)}">${icon(KIND_ICON[it.kind] || 'box')}<span class="tick">${icon('check', 'xs')}</span></button>
<div class="line-name"><span class="nm" dir="auto">${esc(it.n)}</span>${tierTag(it)}</div>
<div class="line-cost" id="lc-${id}">${amt(Store.lineCostP(l))}</div>
<div class="line-ctrls">
${stepper('req', l.req, esc(it.bType), 'Quantity needed')}
${stepper('pack', l.packs, esc(packLabel(it, l.packs)), 'Packs')}
${it.isDynamic ? stepper('sp', l.sp, 'supply price', 'Supply price') : ''}
</div>
<div class="line-tools">
<button class="icon-btn sm" data-action="line-move-menu" data-id="${id}" aria-haspopup="true" aria-expanded="false" title="Move or copy" aria-label="Move ${esc(it.n)}">${icon('move')}</button>
<button class="icon-btn sm danger" data-action="remove-line" data-id="${id}" title="Remove" aria-label="Remove ${esc(it.n)}">${icon('x')}</button>
</div>
<div class="line-note" id="lsp-${id}">${lineNote(l)}</div>
</article>`;
};

const patchLine = (id, skipField) => {
  const l = Store.state.lines.get(id);
  if (!l) return;
  const it = l.item;
  const set = (f, v) => { const i = $(`ln-${f}-${id}`); if (i && f !== skipField) i.value = fmtNum(v); };
  set('req', l.req); set('pack', l.packs); if (it.isDynamic) set('sp', l.sp);
  const c = $(`lc-${id}`); if (c) c.innerHTML = amt(Store.lineCostP(l));
  const s = $(`lsp-${id}`); if (s) s.innerHTML = lineNote(l);
  const ps = $(`stp-pack-${id}`); if (ps) { ps.classList.toggle('manual', !!l.manual); ps.nextElementSibling.textContent = packLabel(it, l.packs); }
};

const tabHTML = (c, i) => {
  const on = c.id === Store.state.active;
  const n = c.lines.size;
  return `<div class="tab-row ${hueCls(c)}${on ? ' on' : ''}" role="listitem" data-drop-cid="${esc(c.id)}"><button class="tab${on ? ' on' : ''}" id="tab-${esc(c.id)}"${on ? ' aria-current="true"' : ''} data-action="switch-calc" data-cid="${esc(c.id)}" data-drag="calc" draggable="${coarse() ? 'false' : 'true'}" title="${esc(c.name)}, ${plural(n, 'item')}, ${money(Store.totalP(c.lines))} EGP${i < 9 ? ` (Alt ${i + 1})` : ''}"><span class="num">${i + 1}</span><span class="tab-name" dir="auto">${esc(c.name)}</span><span class="tab-meta${n ? '' : ' nil'}">${n ? amt(Store.totalP(c.lines)) : 'empty'}</span></button><button class="icon-btn sm tab-more" data-action="shelf-menu" data-cid="${esc(c.id)}" aria-haspopup="true" aria-expanded="false" aria-label="Actions for ${esc(c.name)}">${icon('more')}</button></div>`;
};
const miniTabHTML = (c, i) => `<button class="mtab ${hueCls(c)}${c.id === Store.state.active ? ' on' : ''}" data-action="switch-calc" data-cid="${esc(c.id)}"${c.id === Store.state.active ? ' aria-current="true"' : ''}><span class="num">${i + 1}</span><span dir="auto">${esc(c.name)}</span></button>`;

const renderRail = () => {
  const st = Store.state;
  const scroll = els.railTrack.scrollTop;
  const held = els.railTrack.contains(document.activeElement) ? document.activeElement.id : null;
  els.railTrack.innerHTML = st.calcs.map(tabHTML).join('');
  els.railTrack.scrollTop = scroll;
  if (held && $(held)) $(held).focus({ preventScroll: true });
  const on = $(`tab-${st.active}`);
  if (on) {
    const tr = els.railTrack.getBoundingClientRect(), r = on.getBoundingClientRect();
    if (r.top < tr.top) els.railTrack.scrollTop -= tr.top - r.top;
    else if (r.bottom > tr.bottom) els.railTrack.scrollTop += r.bottom - tr.bottom;
  }
  const mini = $('trayTabs');
  const left = mini.scrollLeft;
  mini.innerHTML = st.calcs.map(miniTabHTML).join('');
  mini.scrollLeft = left;
};

const renderTotals = () => {
  const st = Store.state;
  const c = Store.activeCalc();
  const n = c.lines.size;
  const tot = amt(Store.totalP(c));
  const packs = Store.packsTotal(c);
  els.trayTotal.innerHTML = `${tot} <small>EGP</small>`;
  els.traySub.textContent = n ? `${plural(n, 'item')}, ${plural(packs, 'pack')}` : 'No items yet';
  $('undoBtn').disabled = !Store.undoStack.length;
  $('redoBtn').disabled = !Store.redoStack.length;
  els.trayBarCount.textContent = n;
  els.trayBarLabel.textContent = c.name;
  els.trayBarTotal.innerHTML = `${tot} <small>EGP</small>`;
  const others = st.calcs.filter(x => x.id !== st.active);
  els.trayBarCalcs.innerHTML = multi() ? `<span class="num ${hueCls(c)}">${calcPos(c)}</span><span class="sr-only">and ${others.length} more</span>` : '';
  els.trayBar.classList.toggle('is-empty', !n && !multi());
  const g = Store.grandTotalP();
  els.grand.hidden = !multi();
  els.grand.innerHTML = `<span>All ${st.calcs.length} together</span><b>${amt(g)}</b>`;
  els.dockCount.textContent = st.calcs.length;
  els.dockCount.hidden = !multi();
  document.querySelectorAll('#tray [data-needs-lines]').forEach(b => b.disabled = !n);
  document.title = multi() ? `${c.name} · LX Search ${VERSION}` : `LX Search ${VERSION}`;
};

const renderTray = () => {
  const st = Store.state;
  const c = Store.activeCalc();
  if (document.activeElement !== els.trayTitle) els.trayTitle.value = c.name;
  els.dot.className = `calc-dot ${hueCls(c)}`;
  els.dot.innerHTML = `<span class="num">${calcPos(c)}</span>`;
  els.trayStatus.textContent = `${calcPos(c)} of ${st.calcs.length}`;
  els.trayStatus.hidden = !multi();
  document.documentElement.dataset.hue = c.hue;
  renderRail();
  const lines = Array.from(c.lines.values()).reverse();
  els.lines.innerHTML = lines.length ? lines.map(lineHTML).join('') :
    `<div class="tray-empty"><h3>Nothing in ${esc(c.name)} yet</h3><p>Find a medicine and add a quantity, or paste a whole list at once.</p><button class="btn" data-action="open-paste">${icon('paste', 'sm')}<span>Paste a list</span></button></div>`;
  renderTotals();
  renderBulk();
};

const openTray = () => { if (!narrow()) return; document.body.classList.add('tray-open'); FocusTrap.set($('tray')); setTimeout(() => { const f = $('tray').querySelector('.tray-close'); if (f) f.focus({ preventScroll: true }); }, 60); };
const closeTray = () => { if (!document.body.classList.contains('tray-open')) return; document.body.classList.remove('tray-open'); FocusTrap.release(); };

const calcText = (c) => {
  let t = `${c.name}:\n\n`;
  c.lines.forEach(l => {
    const dp = l.item.isDynamic ? ` [Supply Price: ${l.sp}]` : '';
    t += `- ${l.item.n}${l.item.t ? ' ' + l.item.t : ''}: Req ${fmtNum(l.req)} ${l.item.bType} -> ${l.packs} Packs${dp} = ${money(Store.lineCostP(l))} EGP\n`;
  });
  return t + `\nTotal: ${money(Store.totalP(c))} EGP`;
};
const copyOut = (text, label) => copyText(text).then(ok => Toast.show(ok ? label : 'Copy failed — select text manually', ok ? 'ok' : 'warn', ok ? 'copy' : 'warning'));
const exportText = (cid) => { const c = cid ? Store.calc(cid) : Store.activeCalc(); if (c && c.lines.size) copyOut(calcText(c), `${c.name} copied`); };
const copyAll = () => {
  const cs = Store.state.calcs.filter(c => c.lines.size);
  if (!cs.length) { Toast.show('Nothing to copy yet', 'warn'); return; }
  copyOut(cs.map(calcText).join('\n\n———\n\n') + `\n\nGrand total (${plural(cs.length, 'calculation')}): ${money(Store.grandTotalP())} EGP`, `Copied ${plural(cs.length, 'calculation')}`);
};
const safeName = (s) => String(s).replace(/[^\w\u0600-\u06FF-]+/g, '_').slice(0, 40) || 'calc';
const downloadJSON = (cid) => {
  const c = cid ? Store.calc(cid) : Store.activeCalc();
  if (!c || !c.lines.size) return;
  download(new Blob([JSON.stringify({ app: 'LX Search', version: VERSION, title: c.name, total: `${money(Store.totalP(c))} EGP`, items: Store.serializeLines(c) }, null, 2)], { type: 'application/json' }), `LX_${safeName(c.name)}_${Date.now()}.json`);
  Toast.show('JSON download started', 'ok', 'download');
};
const downloadAllJSON = () => {
  const ws = Store.serializeWorkspace();
  download(new Blob([JSON.stringify({ app: 'LX Search', version: VERSION, grandTotal: `${money(Store.grandTotalP())} EGP`, calcs: ws.calcs }, null, 2)], { type: 'application/json' }), `LX_All_${Date.now()}.json`);
  Toast.show(`Downloading ${plural(ws.calcs.length, 'calculation')}`, 'ok', 'download');
};
const csvEsc = (v) => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const CSV_HEAD = ['Name', 'Tag', 'Source', 'Type', 'Unit', 'Requested', 'Base Unit', 'Packs', 'Rounding', 'Price per Pack (EGP)', 'Supply Price (EGP)', 'Cost (EGP)'];
const csvRow = (l) => [l.item.n, l.item.t, l.item.s, l.item.engineLabel, l.item.u, fmtNum(l.req), l.item.bType, l.packs, l.manual ? 'Manual' : ROUND_MODES[Store.roundingFor(l.item)].label, l.item.isDynamic ? '' : l.item.p.toFixed(2), l.item.isDynamic ? Number(l.sp).toFixed(2) : '', money(Store.lineCostP(l))];
const saveCSV = (rows, name) => download(new Blob(['\uFEFF' + rows.map(r => r.map(csvEsc).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8;' }), name);
const downloadCSV = (cid) => {
  const c = cid ? Store.calc(cid) : Store.activeCalc();
  if (!c || !c.lines.size) return;
  const rows = Array.from(c.lines.values()).map(csvRow);
  rows.push(['Total', '', '', '', '', '', '', '', '', '', '', money(Store.totalP(c))]);
  saveCSV([CSV_HEAD, ...rows], `LX_${safeName(c.name)}_${Date.now()}.csv`);
  Toast.show('CSV download started', 'ok', 'table');
};
const downloadAllCSV = () => {
  const cs = Store.state.calcs.filter(c => c.lines.size);
  if (!cs.length) { Toast.show('Nothing to export yet', 'warn'); return; }
  const rows = [['Calculation', ...CSV_HEAD]];
  cs.forEach(c => { c.lines.forEach(l => rows.push([c.name, ...csvRow(l)])); rows.push([c.name, 'Subtotal', '', '', '', '', '', '', '', '', '', '', money(Store.totalP(c))]); });
  rows.push(['All', 'Grand total', '', '', '', '', '', '', '', '', '', '', money(Store.grandTotalP())]);
  saveCSV(rows, `LX_All_${Date.now()}.csv`);
  Toast.show('CSV download started', 'ok', 'table');
};

const switchCalc = (cid, opts = {}) => {
  const r = Store.switchTo(cid);
  if (!r.ok) return false;
  if (!r.same && !opts.silent && narrow() && !document.body.classList.contains('tray-open')) Toast.show(`Now on ${r.calc.name}`, 'ok', 'calc');
  return true;
};
const newCalc = (opts = {}) => {
  const r = Store.newCalc(null, { after: opts.after });
  if (!r.ok) { fullMsg(); return null; }
  if (opts.focusTitle && !coarse() && !narrow()) setTimeout(() => { els.trayTitle.focus(); els.trayTitle.select(); }, 30);
  else Toast.show(`Started ${r.calc.name}`, 'ok', 'plus');
  return r.calc;
};
const deleteCalc = (cid) => {
  const c = Store.calc(cid);
  if (!c) return;
  if (Store.state.calcs.length === 1 && !c.lines.size) { Toast.show('This is already empty', 'warn'); return; }
  const name = Store.deleteCalc(cid);
  if (name) Toast.undo(`Deleted ${name}`);
};
const duplicateCalc = (cid) => { const r = Store.duplicateCalc(cid); if (!r.ok) fullMsg(); else Toast.show(`Duplicated as ${r.calc.name}`, 'ok', 'copy'); };
const clearCalc = (cid) => { const c = Store.calc(cid) || Store.activeCalc(); const n = c.lines.size; if (Store.clear(c.id) && n) Toast.undo(`Cleared ${c.name}`); };
const mergeCalc = (from, to) => { const r = Store.mergeCalc(from, to); if (r.ok) Toast.undo(`Merged ${r.from.name} into ${r.to.name}${r.merged ? ` · ${r.merged} combined` : ''}`, 'merge', ''); };
const transfer = (itemId, from, to, mode) => {
  const r = Store.transferLine(itemId, from, to, mode);
  if (!r.ok) { if (r.reason === 'full') fullMsg(); return; }
  Toast.undo(`${mode === 'copy' ? 'Copied' : 'Moved'} ${r.item.n} → ${r.to.name}${r.merged ? ' (combined)' : ''}`, mode === 'copy' ? 'copy' : 'move', '', 8000);
  pulse($(`tab-${r.to.id}`), 'bump');
};
const removeLine = (id) => { const l = Store.state.lines.get(id); if (l && Store.remove(id)) Toast.undo(`Removed ${l.item.n}`); };
const clearTray = () => clearCalc(Store.state.active);
const doUndo = () => {
  Toast.clearUndo();
  const label = Store.undo();
  if (label) Toast.show(`Undid: ${label}`, 'ok', 'undo');
  else Toast.show('Nothing to undo', 'warn', 'undo');
};
const doRedo = () => {
  Toast.clearUndo();
  const label = Store.redo();
  if (label) Toast.show(`Redid: ${label}`, 'ok', 'redo');
  else Toast.show('Nothing to redo', 'warn', 'redo');
};
const stepLine = (id, field, d) => {
  const l = Store.state.lines.get(id);
  if (!l) return;
  const step = field === 'req' ? (l.item.bType === 'IU' ? 10 : 1) : field === 'sp' ? 10 : 1;
  const cur = field === 'req' ? l.req : field === 'pack' ? l.packs : l.sp;
  const r = Store.edit(id, field, Math.max(0, cur + d * step));
  if (r.ok) patchLine(id);
};

const calcRowItem = (c, action, extra = '') => `<button class="menu-item calc-item" data-action="${action}" data-cid="${esc(c.id)}" ${extra}>${numBadge(c)}<span class="grow">${esc(c.name)}</span><span class="cnt">${c.lines.size ? money(Store.totalP(c.lines)) : 'empty'}</span></button>`;

const targetMenu = (anchor) => {
  const st = Store.state;
  Popover.open('target', anchor, `<div class="menu-label">Add medicines to</div>${st.calcs.map(c => `<button class="menu-item calc-item${c.id === st.active ? ' on' : ''}" data-action="switch-calc" data-cid="${esc(c.id)}">${numBadge(c)}<span class="grow">${esc(c.name)}</span><span class="cnt">${c.lines.size ? money(Store.totalP(c.lines)) : 'empty'}</span></button>`).join('')}<div class="menu-sep"></div><button class="menu-item" data-action="new-calc">${icon('plus')}<span class="grow">New calculation</span><kbd class="kbd">Alt N</kbd></button><div class="menu-foot">Tip: end a command with <b>#2</b> to add to calc 2 without switching.</div>`, 260);
};

const moveMenuHTML = (itemId, from) => {
  const item = Store.get(itemId);
  const others = Store.state.calcs.filter(c => c.id !== from);
  const row = (c) => {
    const has = c.lines.has(itemId);
    return `<div class="menu-split">${`<button class="menu-item calc-item" data-action="transfer" data-id="${esc(itemId)}" data-from="${esc(from)}" data-to="${esc(c.id)}" data-mode="move">${numBadge(c)}<span class="grow">${esc(c.name)}</span>${has ? '<span class="cnt">combine</span>' : ''}</button>`}<button class="menu-mini" data-action="transfer" data-id="${esc(itemId)}" data-from="${esc(from)}" data-to="${esc(c.id)}" data-mode="copy" title="Copy to ${esc(c.name)} (keep here too)" aria-label="Copy to ${esc(c.name)}">${icon('copy', 'sm')}</button></div>`;
  };
  return `<div class="menu-label">Move ${esc(item ? item.n : '')} to</div>${others.map(row).join('')}<div class="menu-split"><button class="menu-item" data-action="transfer" data-id="${esc(itemId)}" data-from="${esc(from)}" data-to="__new" data-mode="move">${icon('plus')}<span class="grow">New calculation</span></button><button class="menu-mini" data-action="transfer" data-id="${esc(itemId)}" data-from="${esc(from)}" data-to="__new" data-mode="copy" title="Copy to a new calculation" aria-label="Copy to a new calculation">${icon('copy', 'sm')}</button></div><div class="menu-foot">${icon('copy', 'xs')} copies and keeps it here too</div>`;
};

const swatchesHTML = (c) => `<div class="swatches" role="radiogroup" aria-label="Color">${Array.from({ length: HUES }, (_, h) => `<button class="swatch hue-${h}${c.hue === h ? ' on' : ''}" data-action="recolor" data-cid="${esc(c.id)}" data-hue="${h}" role="radio" aria-checked="${c.hue === h}" aria-label="Color ${h + 1}"></button>`).join('')}</div>`;

const calcMenuHTML = (cid, where) => {
  const c = Store.calc(cid);
  if (!c) return '';
  const n = c.lines.size;
  const others = Store.state.calcs.length > 1;
  const d = n ? '' : ' disabled';
  return `<div class="menu-label">${esc(c.name)}</div>
${where === 'board' && c.id !== Store.state.active ? `<button class="menu-item" data-action="open-calc" data-cid="${esc(cid)}">${icon('target')}<span class="grow">Open</span></button>` : ''}
<button class="menu-item" data-action="rename-calc" data-cid="${esc(cid)}" data-where="${where}">${icon('edit')}<span class="grow">Rename</span></button>
${swatchesHTML(c)}
<div class="menu-sep"></div>
<button class="menu-item" data-action="dup-calc" data-cid="${esc(cid)}">${icon('copy')}<span class="grow">Duplicate</span></button>
${others ? `<button class="menu-item" data-action="merge-menu" data-cid="${esc(cid)}"${d}>${icon('merge')}<span class="grow">Merge into…</span>${icon('chev-right', 'sm')}</button>` : ''}
<button class="menu-item" data-action="copy-calc" data-cid="${esc(cid)}"${d}>${icon('copy')}<span class="grow">Copy summary</span></button>
<button class="menu-item" data-action="print-calc" data-cid="${esc(cid)}"${d}>${icon('print')}<span class="grow">Print</span></button>
<button class="menu-item" data-action="json-calc" data-cid="${esc(cid)}"${d}>${icon('download')}<span class="grow">Download JSON</span></button>
<button class="menu-item" data-action="csv-calc" data-cid="${esc(cid)}"${d}>${icon('table')}<span class="grow">Download CSV</span></button>
<div class="menu-sep"></div>
<button class="menu-item" data-action="clear-calc" data-cid="${esc(cid)}"${d}>${icon('reset')}<span class="grow">Clear items</span></button>
<button class="menu-item danger" data-action="delete-calc" data-cid="${esc(cid)}">${icon('trash')}<span class="grow">Delete calculation</span></button>`;
};
const mergeMenuHTML = (cid) => {
  const c = Store.calc(cid);
  return `<button class="menu-item" data-action="calc-menu-back" data-cid="${esc(cid)}">${icon('chev-left')}<span class="grow">Back</span></button><div class="menu-label">Merge ${esc(c.name)} into</div>${Store.state.calcs.filter(x => x.id !== cid).map(x => `<button class="menu-item calc-item" data-action="merge-calc" data-from="${esc(cid)}" data-to="${esc(x.id)}">${numBadge(x)}<span class="grow">${esc(x.name)}</span><span class="cnt">${plural(x.lines.size, 'item')}</span></button>`).join('')}<div class="menu-foot">Same medicines are combined. ${esc(c.name)} is removed afterwards.</div>`;
};

const renameCalcUI = (cid, where) => {
  if (where === 'board') { const i = document.querySelector(`.col-name[data-cid="${CSS.escape(cid)}"]`); if (i) { i.focus(); i.select(); } return; }
  if (cid !== Store.state.active) Store.switchTo(cid);
  if (narrow()) openTray();
  setTimeout(() => { els.trayTitle.focus(); els.trayTitle.select(); }, narrow() ? 120 : 0);
};

const boardOpen = () => els.board.classList.contains('open');
const boardHTML = () => {
  const st = Store.state;
  const q = normalizeText(els.boardFilter.value);
  const drag = !coarse();
  const cols = st.calcs.map((c, i) => {
    const lines = Array.from(c.lines.values()).reverse();
    const nameHit = !q || normalizeText(c.name).includes(q);
    const hitOf = (l) => !!q && (l.item.nameN.includes(q) || l.item.words.some(w => w.startsWith(q)) || l.item.generics.some(g => g.startsWith(q)));
    const hits = lines.filter(hitOf).length;
    if (q && !nameHit && !hits) return '';
    const on = c.id === st.active;
    return `<section class="col ${hueCls(c)}${on ? ' on' : ''}" data-drop-cid="${esc(c.id)}" aria-label="${esc(c.name)}">
<header class="col-head" data-drag="calc" data-cid="${esc(c.id)}" draggable="${drag}">
${drag ? `<span class="col-grip" aria-hidden="true">${icon('drag', 'sm')}</span>` : ''}<span class="num">${i + 1}</span>
<input class="col-name" data-cid="${esc(c.id)}" value="${esc(c.name)}" maxlength="60" aria-label="Name of calculation ${i + 1}" spellcheck="false">
<button class="icon-btn sm" data-action="col-menu" data-cid="${esc(c.id)}" aria-haspopup="true" aria-expanded="false" aria-label="Actions for ${esc(c.name)}">${icon('more')}</button>
</header>
<div class="col-total"><b>${amt(Store.totalP(c.lines))}</b> <small>EGP</small><span>${plural(lines.length, 'item')} · ${plural(Store.packsTotal(c.lines), 'pack')}</span></div>
<div class="col-items">${lines.length ? lines.map(l => `<button class="col-item${hitOf(l) ? ' hit' : ''}" data-drag="line" draggable="${drag}" data-id="${esc(l.item.id)}" data-from="${esc(c.id)}" data-action="board-item-menu" aria-haspopup="true" aria-expanded="false" title="${drag ? 'Drag to another calculation, or click for options' : 'Tap to move or copy'}">${itemIcon(l.item)}<span class="ci-main"><span class="ci-name" dir="auto">${esc(l.item.n)} ${tierTag(l.item)}</span><span class="ci-sub">${fmtNum(l.req)} ${esc(l.item.bType)} → ${esc(packWord(l.item, l.packs))}${l.manual ? ' · manual' : ''}</span></span><span class="ci-cost">${amt(Store.lineCostP(l))}</span></button>`).join('') : `<div class="col-empty">${drag ? 'Drop medicines here' : 'No medicines yet'}</div>`}</div>
<footer class="col-foot">${on ? `<span class="col-current">${icon('check', 'sm')}Current</span>` : `<button class="btn" data-action="open-calc" data-cid="${esc(c.id)}">Open</button>`}</footer>
</section>`;
  }).join('');
  const any = cols.trim().length > 0;
  return (any ? cols : `<div class="board-none">No calculation contains “${esc(els.boardFilter.value)}”</div>`) + (q ? '' : `<button class="col col-new" data-action="new-calc-board" data-drop-cid="__new">${icon('plus', 'lg')}<b>New calculation</b><span>${drag ? 'or drop a medicine here' : ''}</span></button>`);
};
const renderBoard = () => {
  const st = Store.state;
  const items = st.calcs.reduce((a, c) => a + c.lines.size, 0);
  els.boardSub.innerHTML = `${plural(st.calcs.length, 'calculation')} · ${plural(items, 'line')} · <b>${amt(Store.grandTotalP())} EGP</b>`;
  const med = App.boardView === 'med';
  els.boardHint.innerHTML = med ? 'Numbers are packs. Pick a calculation number to open it.' : coarse() ? 'Tap a medicine to move or copy it.' : 'Drag a medicine to move it, hold Alt to copy. Drag a header to reorder.';
  const sl = els.boardCols.scrollLeft;
  els.boardCols.classList.toggle('as-table', med);
  els.boardCols.innerHTML = med ? medTableHTML() : boardHTML();
  els.boardCols.scrollLeft = sl;
};
const openBoard = (filter) => {
  Popover.close();
  closeTray();
  App.lastFocus = document.activeElement;
  if (typeof filter === 'string') els.boardFilter.value = filter;
  renderBoard();
  els.board.classList.add('open');
  els.board.setAttribute('aria-hidden', 'false');
  FocusTrap.set(els.boardPanel);
  setTimeout(() => {
    if (!coarse()) (typeof filter === 'string' ? els.boardFilter : els.boardPanel).focus({ preventScroll: true });
    const on = els.boardCols.querySelector('.col.on');
    if (on) on.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, 60);
};
const closeBoard = () => {
  if (!boardOpen()) return false;
  els.board.classList.remove('open');
  els.board.setAttribute('aria-hidden', 'true');
  FocusTrap.release();
  Popover.close();
  if (App.lastFocus && document.contains(App.lastFocus)) App.lastFocus.focus({ preventScroll: true });
  return true;
};

const Catalog = (() => {
  const valid = (d) => {
    if (!d || typeof d !== 'object' || !Array.isArray(d.items) || !d.items.length || !d.engines || typeof d.engines !== 'object') return false;
    const defEngine = (d.defaults && d.defaults.engine) || 'pack';
    const okItems = d.items.every(i => i && typeof i.name === 'string' && typeof i.unit === 'string' && isFinite(Number(i.price)) && d.engines[i.engine || defEngine]);
    if (!okItems) return false;
    try { buildCatalog({ sources: {}, tiers: {}, ...d }); return true; } catch (e) { return false; }
  };
  const readStored = () => {
    try { const raw = localStorage.getItem(KEYS.catalog); if (!raw) return null; const w = JSON.parse(raw); return w && valid(w.data) ? w.data : null; } catch (e) { return null; }
  };
  const storedMeta = () => {
    try { const w = JSON.parse(localStorage.getItem(KEYS.catalog)); return { from: w.from || 'drugs.json', at: w.at || 0 }; } catch (e) { return { from: 'drugs.json', at: 0 }; }
  };
  const save = (data, from) => { try { localStorage.setItem(KEYS.catalog, JSON.stringify({ from, at: Date.now(), data })); return true; } catch (e) { return false; } };
  const drop = () => { try { localStorage.removeItem(KEYS.catalog); } catch (e) {} };
  const diff = (oldDb, newDb) => {
    const o = new Map(oldDb.map(i => [i.id, i]));
    const n = new Map(newDb.map(i => [i.id, i]));
    let added = 0, removed = 0, priced = 0;
    n.forEach((i, id) => { const p = o.get(id); if (!p) added++; else if (p.pP !== i.pP) priced++; });
    o.forEach((_, id) => { if (!n.has(id)) removed++; });
    return { added, removed, priced };
  };
  return { valid, readStored, storedMeta, save, drop, diff };
})();

const applyCatalog = (data, origin) => {
  const norm = { sources: {}, tiers: {}, aliases: {}, examples: [], ...data };
  const newDb = buildCatalog(norm);
  const change = Catalog.diff(App.db, newDb);
  Store.persistNow();
  App.data = norm;
  App.db = newDb;
  App.dataOrigin = origin;
  rowCache.clear();
  els.res.innerHTML = '';
  Store.init(App.db);
  Store.undoStack = [];
  renderTray();
  search();
  if (settingsOpen()) renderSettings();
  return change;
};

const catalogReport = (c, label) => {
  const bits = [];
  if (c.added) bits.push(`${c.added} new`);
  if (c.priced) bits.push(`${c.priced} price${c.priced === 1 ? '' : 's'} changed`);
  if (c.removed) bits.push(`${c.removed} removed`);
  Toast.show(`${label} · ${App.db.length} medicines${bits.length ? ' · ' + bits.join(', ') : ' · no changes'}`, 'ok', 'reset');
};

const loadCatalogData = (data, from) => {
  if (!Catalog.valid(data)) { Toast.show('That file is not a valid drugs.json', 'warn'); return false; }
  const saved = Catalog.save(data, from);
  const c = applyCatalog(data, saved ? Catalog.storedMeta() : { from, at: Date.now() });
  catalogReport(c, 'Catalog refreshed');
  return true;
};

const refreshCatalog = async () => {
  if (location.protocol === 'file:') { $('catalogUpload').click(); return; }
  const btn = $('settingsSheet') && $('settingsSheet').querySelector('[data-action="refresh-catalog"]');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`data/drugs.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    loadCatalogData(await res.json(), 'data/drugs.json');
  } catch (e) {
    Toast.show('Could not read data/drugs.json here — pick the file instead', 'warn');
    $('catalogUpload').click();
  } finally { if (btn && document.contains(btn)) btn.disabled = false; }
};

const useBuiltInCatalog = () => {
  if (!window.LX_DATA) return;
  Catalog.drop();
  const c = applyCatalog(window.LX_DATA, { from: 'built-in' });
  catalogReport(c, 'Using built-in catalog');
};

const catalogStatus = () => {
  const o = App.dataOrigin || { from: 'built-in' };
  if (o.from === 'built-in') return `Built-in list · v${esc(App.data.version || '')} · ${App.db.length} medicines`;
  const when = o.at ? new Date(o.at).toLocaleString() : '';
  return `Loaded from ${esc(o.from)}${when ? ` · ${esc(when)}` : ''} · v${esc(App.data.version || '')} · ${App.db.length} medicines`;
};

const settingsOpen = () => $('settingsModal').classList.contains('open');
const engineExample = (engineId) => {
  const items = App.db.filter(i => i.engineId === engineId && i.bQty > 1);
  if (!items.length) return null;
  const freq = new Map();
  items.forEach(i => freq.set(i.bQty, (freq.get(i.bQty) || 0) + 1));
  const q = Array.from(freq.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  return items.find(i => i.bQty === q);
};
const exampleHTML = (it, mode) => {
  if (!it) return '<span>Sold one per pack — rounding never changes these.</span>';
  const q = it.bQty;
  return [0.4, 3.4, 3.6].map(f => {
    const r = Math.round(q * f);
    const p = packInfo(r, q, mode, Store.state.prefs.minOne).packs;
    return `<span class="ex">${fmtNum(r)} ${esc(it.bType)} <i>= ${fmtNum(r / q)}</i> → <b>${esc(packWord(it, p))}</b></span>`;
  }).join('');
};
const segBtn = (on, action, attrs, label, fkey) => `<button class="seg-btn${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-action="${action}" ${attrs} data-fkey="${esc(fkey)}">${label}</button>`;
const renderSettings = () => {
  const p = Store.state.prefs;
  const focusKey = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.fkey : null;
  const theme = document.documentElement.getAttribute('data-theme-mode') || 'system';
  const rows = Object.entries(App.data.engines).map(([id, e]) => {
    const mode = p.rounding[id] || DEFAULT_ROUND;
    const ex = engineExample(id);
    return `<div class="set-row rnd-row"><div class="set-label"><span class="row-icon" data-engine="${esc(id)}">${icon(ENGINE_ICON[id] || 'box')}</span><div><b>${esc(e.label)}</b><span>${ex ? `e.g. ${esc(ex.n)} · ${ex.bQty} ${esc(ex.bType)} per ${esc(packNoun(ex))}` : 'Single-unit packs'}</span></div></div>
<div class="seg" role="radiogroup" aria-label="${esc(e.label)} rounding">${Object.entries(ROUND_MODES).map(([k, m]) => segBtn(mode === k, 'set-rounding', `data-engine="${esc(id)}" data-mode="${k}"`, `<span class="glyph">${m.glyph}</span><span>${esc(m.label)}${k === DEFAULT_ROUND ? ' <small>default</small>' : ''}</span>`, `rnd:${id}:${k}`)).join('')}</div>
<div class="set-example">${exampleHTML(ex, mode)}</div></div>`;
  }).join('');
  $('settingsSheet').innerHTML = `<div class="sheet-head"><div style="min-width:0"><h2 class="sheet-title" id="settingsTitle">Settings</h2><div class="sheet-desc">Saved on this device.</div></div><button class="icon-btn" data-action="close-modal" aria-label="Close">${icon('x')}</button></div>
<section class="set-sec"><div class="sheet-sec-label">Rounding rules</div><p class="set-help">When a need doesn't fill whole packs (like 1020 IU with 300 IU pens = 3.4 pens), choose what happens. <b>Nearest</b> gives 3, <b>Up</b> gives 4, <b>Down</b> gives 3. Every calculation updates right away. Packs you typed by hand stay as they are.</p>
${rows}
<label class="set-toggle"><span><b>Never less than 1 pack</b><span>If the need is above 0 but rounds to 0 packs, use 1 pack.</span></span><button class="switch${p.minOne ? ' on' : ''}" role="switch" aria-checked="${p.minOne}" data-action="toggle-min-one" data-fkey="minone" aria-label="Never less than 1 pack"></button></label>
<button class="link-btn" data-action="reset-rounding" data-fkey="rreset">${icon('reset')}Reset to nearest</button></section>
<section class="set-sec"><div class="sheet-sec-label">Adding medicines</div>
<div class="set-line"><span>Quantities typed as</span><div class="seg" role="radiogroup">${segBtn(p.addMode === 'unit', 'set-add-mode', 'data-id="unit"', `${icon('ruler')}<span>Units</span>`, 'am:unit')}${segBtn(p.addMode === 'pack', 'set-add-mode', 'data-id="pack"', `${icon('box')}<span>Packs</span>`, 'am:pack')}</div></div>
<div class="set-line"><span>Default quick-add quantity</span><div class="seg" role="radiogroup">${QUICK_SIZES.map(n => segBtn(quickQty() === n, 'set-quick-qty', `data-value="${n}"`, String(n), `qq:${n}`)).join('')}</div></div></section>
<section class="set-sec"><div class="sheet-sec-label">Appearance &amp; lookups</div>
<div class="set-line"><span>Theme</span><div class="seg" role="radiogroup">${['system', 'light', 'dark'].map(m => segBtn(theme === m, 'set-theme', `data-value="${m}"`, `<span>${THEME[m].label}</span>`, `th:${m}`)).join('')}</div></div>
<div class="set-line"><span>Web search</span><div class="seg wrap" role="radiogroup">${Object.entries(WEB_ENGINES).map(([k, w]) => segBtn(p.web === k, 'set-web-pref', `data-id="${k}"`, `<span>${esc(w.label.replace(' Search', ''))}</span>`, `web:${k}`)).join('')}</div></div></section>
<section class="set-sec"><div class="sheet-sec-label">Medicine catalog</div><p class="set-help">The app ships with a built-in copy of <b>data/drugs.json</b>, so it opens straight from the file. After you edit drugs.json, press Refresh to load it. Your calculations are kept, and prices update to match.</p>
<div class="set-status">${icon('info', 'sm')}<span>${catalogStatus()}</span></div>
<div class="links"><button class="link-btn" data-action="refresh-catalog">${icon('reset')}Refresh from drugs.json</button>${App.dataOrigin && App.dataOrigin.from !== 'built-in' ? `<button class="link-btn" data-action="use-builtin-catalog">${icon('undo')}Use built-in list</button>` : ''}</div></section>
<section class="set-sec"><div class="sheet-sec-label">Your data</div><div class="links">
<button class="link-btn" data-action="download-all-json">${icon('download')}Back up all calculations</button>
<button class="link-btn" data-action="open-file-upload">${icon('upload')}Import a file</button></div></section>`;
  if (focusKey) { const f = $('settingsSheet').querySelector(`[data-fkey="${CSS.escape(focusKey)}"]`); if (f) f.focus({ preventScroll: true }); }
};
const openSettings = () => {
  Popover.close();
  closeBoard();
  App.lastFocus = document.activeElement;
  renderSettings();
  const m = $('settingsModal');
  m.classList.add('open');
  m.setAttribute('aria-hidden', 'false');
  FocusTrap.set($('settingsSheet'));
  setTimeout(() => $('settingsSheet').focus({ preventScroll: true }), 60);
};
const setRounding = (engineId, mode) => {
  if ((Store.state.prefs.rounding[engineId] || DEFAULT_ROUND) === mode) return;
  const n = Store.setRounding(engineId, mode);
  Toast.show(`${App.data.engines[engineId].label}: ${ROUND_MODES[mode].verb.toLowerCase()}${n ? ` · ${plural(n, 'line')} updated` : ''}`, 'ok', 'calc');
};

const detailPreview = () => {
  const d = App.detail;
  if (!d) return;
  const item = Store.get(d.id);
  const qIn = $('dQty'), spIn = $('dSp');
  const raw = qIn.value.trim() === '' ? defQty(item, d.mode === 'pack') : parseFloat(qIn.value);
  const sp = spIn ? parseFloat(spIn.value) : 0;
  const out = $('dPreview');
  if (!(raw > 0)) { out.textContent = 'Enter a quantity above 0'; return; }
  if (item.isDynamic && isNaN(sp)) { out.textContent = 'Enter the supply price to see the cost'; return; }
  const req = d.mode === 'pack' ? raw * item.bQty : raw;
  const { packs, spare, short } = Store.packsFor(item, req);
  const c = Store.calc(d.target) || Store.activeCalc();
  const left = spare > 0 ? `<small>${fmtNum(spare)} ${esc(item.bType)} spare</small>` : short > 0 ? `<small class="short">${fmtNum(short)} ${esc(item.bType)} short</small>` : '';
  out.innerHTML = `<span>${fmtNum(req)} ${esc(item.bType)} = <b>${esc(packWord(item, packs))}</b>${multi() ? `, ${esc(c.name)}` : ''}${left}</span><b class="res-cost">${amt(costOf(item, packs, sp))} <small>EGP</small></b>`;
};
const detailTargets = () => {
  const d = App.detail;
  const box = $('dTargets');
  if (!box) return;
  box.innerHTML = Store.state.calcs.map(c => { const l = c.lines.get(d.id); return `<button class="tpill ${hueCls(c)}${c.id === d.target ? ' on' : ''}" role="radio" aria-checked="${c.id === d.target}" data-action="detail-target" data-cid="${esc(c.id)}"><span class="num">${calcPos(c)}</span><span>${esc(c.name)}</span>${l ? `<small>${esc(packWord(l.item, l.packs))}</small>` : ''}</button>`; }).join('');
};
const openDetails = (id) => {
  const item = Store.get(id);
  if (!item) return;
  Popover.close();
  App.lastFocus = document.activeElement;
  App.detail = { id, mode: addMode(), target: Store.state.active };
  const m = Store.membership(id);
  const sheet = $('detailSheet');
  const mode = ROUND_MODES[Store.roundingFor(item)];
  sheet.innerHTML = `<div class="sheet-head">${itemIcon(item)}<div style="min-width:0"><h2 class="sheet-title" id="detailTitle" dir="auto">${esc(item.n)}</h2><div class="sheet-tags">${tierTag(item)}<span class="tag src">${esc(item.u)}</span><span class="tag src">${esc(item.s)}</span><span class="tag">${esc(item.engineLabel)}</span>${m.map(x => `<span class="tag ok">${multi() ? `<span class="num ${hueCls(x.calc)}">${x.pos}</span>` : ''}${esc(multi() ? x.calc.name : 'In calculation')} · ${esc(packWord(item, x.line.packs))}</span>`).join('')}</div></div><button class="icon-btn" data-action="close-modal" aria-label="Close">${icon('x')}</button></div>
<div class="price-grid">${item.isDynamic ? `<div class="price-cell wide"><span>Price</span><b class="price supply">${Math.round(item.ratio * 100)}% of supply price</b></div>` : `<div class="price-cell"><span>1 ${esc(packNoun(item))} · ${esc(String(item.bQty))} ${esc(item.bType)}</span><b class="price ${esc(item.engineId)}">${amt(item.pP)} <small>EGP</small></b></div><div class="price-cell"><span>1 ${esc(item.bType)}</span><b class="price ${esc(item.engineId)}">${amt(Math.round(item.pP / item.bQty))} <small>EGP</small></b></div>`}</div>
<div class="sheet-sec-label">Add to ${multi() ? 'calculation' : esc(Store.title())}</div>
${multi() ? `<div class="target-pills" id="dTargets" role="radiogroup" aria-label="Target calculation"></div>` : ''}
<div class="sheet-add">
<div class="quick">${item.isDynamic ? `<input type="number" inputmode="decimal" class="sp" id="dSp" placeholder="Supply price" min="0" aria-label="Supply price"><span class="sep"></span>` : ''}<input type="number" inputmode="decimal" id="dQty" placeholder="${esc(String(defQty(item)))}" min="0" max="${MAX_QTY}" aria-label="Quantity"><button class="add-btn" data-action="detail-add">Add</button></div>
<div class="seg" role="radiogroup" aria-label="Quantity unit"><button class="seg-btn" data-action="detail-mode" data-id="unit" id="dmUnit" role="radio">${esc(item.bType)}</button><button class="seg-btn" data-action="detail-mode" data-id="pack" id="dmPack" role="radio">${esc(packNoun(item)[0].toUpperCase() + packNoun(item).slice(1))}s</button></div>
</div>
${item.bQty > 1 ? `<div class="pack-picks" aria-label="Quick amounts">${[1, 2, 3, 6].map(n => `<button class="opt" data-action="detail-packs" data-value="${n}">${esc(packWord(item, n))}</button>`).join('')}</div>` : ''}
<div class="sheet-preview" id="dPreview"></div>
${item.bQty > 1 ? `<div class="sheet-note">${icon('calc', 'sm')}<span>Rounding: <b>${esc(mode.verb.toLowerCase())}</b></span><button class="lbl-link" data-action="open-settings">change</button></div>` : ''}
<div class="sheet-sec-label">Look it up</div>
<div class="links">${webLinks(item).map(x => `<a class="link-btn" href="${esc(x.href)}" target="_blank" rel="noopener noreferrer">${icon(x.icon)}${esc(x.label)}</a>`).join('')}<button class="link-btn" data-action="copy-item" data-id="${esc(id)}">${icon('copy')}Copy info</button></div>`;
  detailTargets();
  syncDetailMode();
  detailPreview();
  $('detailModal').classList.add('open');
  $('detailModal').setAttribute('aria-hidden', 'false');
  FocusTrap.set(sheet);
  if (coarse()) { (item.isDynamic ? $('dSp') : $('dQty')).focus({ preventScroll: true }); return; }
  setTimeout(() => { const f = item.isDynamic ? $('dSp') : $('dQty'); if (f && !coarse()) f.focus({ preventScroll: true }); else sheet.focus({ preventScroll: true }); }, 80);
};
const syncDetailMode = () => { const m = App.detail.mode; $('dmUnit').classList.toggle('on', m === 'unit'); $('dmPack').classList.toggle('on', m === 'pack'); $('dmUnit').setAttribute('aria-checked', String(m === 'unit')); $('dmPack').setAttribute('aria-checked', String(m === 'pack')); };
const detailAdd = () => {
  const d = App.detail;
  const item = Store.get(d.id);
  const qIn = $('dQty'), spIn = $('dSp');
  const raw = qIn.value.trim() === '' ? defQty(item, d.mode === 'pack') : parseFloat(qIn.value);
  const req = d.mode === 'pack' ? raw * item.bQty : raw;
  const sp = item.isDynamic ? (spIn.value.trim() === '' ? NaN : parseFloat(spIn.value)) : 0;
  const r = Store.add(item.id, req, sp, true, d.target);
  if (!r.ok) { failFeedback(r, spIn); return; }
  closeModal();
  addFeedback(r, item);
};
const closeModal = () => {
  const open = ['settingsModal', 'detailModal', 'pasteModal', 'helpModal'].map($).find(m => m.classList.contains('open'));
  if (!open) return false;
  open.classList.remove('open');
  open.setAttribute('aria-hidden', 'true');
  FocusTrap.release();
  if (open.id === 'detailModal') App.detail = null;
  if (boardOpen()) FocusTrap.set(els.boardPanel);
  if (App.lastFocus && document.contains(App.lastFocus)) App.lastFocus.focus({ preventScroll: true });
  return true;
};

const tryExample = (v) => { els.in.value = v; App.armed = false; App.armedId = null; search(); els.in.focus({ preventScroll: true }); els.in.setSelectionRange(v.length, v.length); };

const ACTIONS = {
  noop: () => {},
  'cycle-theme': cycleTheme,
  'open-file-upload': () => $('fileUpload').click(),
  'set-web-pref': (t) => Store.setPref('web', t.dataset.id),
  'open-cmdk': () => Palette.open(),
  'clear-input': () => { els.in.value = ''; App.armed = false; App.armedId = null; search(); els.in.focus(); },
  'set-facet': (t) => setFacet(t.dataset.facet, t.dataset.value),
  'pick-facet': (t) => { const f = App.view.facets, k = t.dataset.facet, v = t.dataset.value; f[k] = f[k] === v ? 'all' : v; refilter(`${k}:${v}`); },
  'clear-sort': () => { App.view.sort = 'relevance'; search(); },
  'clear-facet': (t) => setFacet(t.dataset.id, 'all'),
  'clear-facets': clearFacets,
  'filter-menu': filterMenu,
  'pick-sort': (t) => { App.view.sort = t.dataset.value; refilter(`sort:${t.dataset.value}`); },
  'set-add-mode': (t) => setAddMode(t.dataset.id, settingsOpen()),
  arm: (t) => armById(t.dataset.id),
  try: (t) => tryExample(t.dataset.value),
  'clear-recent': () => { Store.state.recent = []; Store.persist(); search(); },
  'omni-add': omniAdd,
  unpick,
  'pick-packs': (t) => pickPacks(t.dataset.value),
  'quick-add': (t) => quickAdd(t.dataset.id, t),
  'copy-item': (t) => copyItem(t.dataset.id),
  details: (t) => openDetails(t.dataset.id),
  'close-modal': closeModal,
  'detail-add': detailAdd,
  'detail-mode': (t) => { App.detail.mode = t.dataset.id; syncDetailMode(); detailPreview(); },
  'detail-packs': (t) => { App.detail.mode = 'pack'; $('dQty').value = t.dataset.value; syncDetailMode(); detailPreview(); },
  'detail-target': (t) => { App.detail.target = t.dataset.cid; detailTargets(); detailPreview(); },
  'remove-line': (t) => removeLine(t.dataset.id),
  'reset-packs': (t) => { if (Store.resetPacks(t.dataset.id)) patchLine(t.dataset.id); },
  step: (t) => stepLine(t.dataset.id, t.dataset.field, parseInt(t.dataset.d, 10)),
  'clear-tray': clearTray,
  'copy-tray': () => exportText(),
  'download-json': () => downloadJSON(),
  'download-csv': () => downloadCSV(),
  'copy-calc': (t) => exportText(t.dataset.cid),
  'json-calc': (t) => downloadJSON(t.dataset.cid),
  'csv-calc': (t) => downloadCSV(t.dataset.cid),
  'copy-all': copyAll,
  'download-all-json': downloadAllJSON,
  'download-all-csv': downloadAllCSV,
  'new-calc': (t, e) => newCalc({ focusTitle: !!(e && e.detail) }),
  'new-calc-board': () => { if (newCalc()) setTimeout(() => { const cols = els.boardCols.querySelectorAll('.col-name'); const last = cols[cols.length - 1]; if (last && !coarse()) { last.focus(); last.select(); last.closest('.col').scrollIntoView({ inline: 'nearest', block: 'nearest' }); } }, 30); },
  'switch-calc': (t) => switchCalc(t.dataset.cid),
  'open-calc': (t) => { switchCalc(t.dataset.cid, { silent: true }); closeBoard(); if (narrow()) openTray(); },
  'target-menu': (t) => targetMenu(t),
  'calc-menu': (t) => Popover.open(`calc:${Store.state.active}`, t, calcMenuHTML(Store.state.active, 'tray'), 230),
  'shelf-menu': (t) => Popover.open(`shelf:${t.dataset.cid}`, t, calcMenuHTML(t.dataset.cid, 'tray'), 230),
  'col-menu': (t) => Popover.open(`col:${t.dataset.cid}`, t, calcMenuHTML(t.dataset.cid, 'board'), 230),
  'calc-menu-back': (t) => Popover.swap(`calc:${t.dataset.cid}`, calcMenuHTML(t.dataset.cid, boardOpen() ? 'board' : 'tray')),
  'color-menu': (t) => { const c = Store.activeCalc(); Popover.open(`color:${c.id}`, t, `<div class="menu-label">Color for ${esc(c.name)}</div>${swatchesHTML(c)}`, 200); },
  recolor: (t) => { const h = parseInt(t.dataset.hue, 10); Store.recolor(t.dataset.cid, h); document.querySelectorAll('#popover .swatch').forEach(s => { const on = parseInt(s.dataset.hue, 10) === h; s.classList.toggle('on', on); s.setAttribute('aria-checked', String(on)); }); },
  'merge-menu': (t) => Popover.swap(`merge:${t.dataset.cid}`, mergeMenuHTML(t.dataset.cid)),
  'merge-calc': (t) => mergeCalc(t.dataset.from, t.dataset.to),
  'dup-calc': (t) => duplicateCalc(t.dataset.cid),
  'clear-calc': (t) => clearCalc(t.dataset.cid),
  'delete-calc': (t) => deleteCalc(t.dataset.cid),
  'rename-calc': (t) => renameCalcUI(t.dataset.cid, t.dataset.where),
  'line-move-menu': (t) => Popover.open(`move:${t.dataset.id}`, t, moveMenuHTML(t.dataset.id, Store.state.active), 250),
  'board-item-menu': (t) => Popover.open(`bmove:${t.dataset.from}:${t.dataset.id}`, t, moveMenuHTML(t.dataset.id, t.dataset.from), 250),
  transfer: (t) => transfer(t.dataset.id, t.dataset.from, t.dataset.to, t.dataset.mode),
  'open-board': (t) => openBoard(t && t.dataset.filter),
  'close-board': closeBoard,
  'open-settings': openSettings,
  'refresh-catalog': refreshCatalog,
  'use-builtin-catalog': useBuiltInCatalog,
  'set-rounding': (t) => setRounding(t.dataset.engine, t.dataset.mode),
  'toggle-min-one': () => { const n = Store.setMinOne(!Store.state.prefs.minOne); Toast.show(`${Store.state.prefs.minOne ? 'At least 1 pack' : 'Zero packs allowed'}${n ? ` · ${plural(n, 'line')} updated` : ''}`, 'ok', 'calc'); },
  'reset-rounding': () => { let n = 0; Object.keys(App.data.engines).forEach(k => { n += Store.setRounding(k, DEFAULT_ROUND); }); Toast.show(`Rounding reset to nearest${n ? ` · ${plural(n, 'line')} updated` : ''}`, 'ok', 'reset'); },
  'set-quick-qty': (t) => setQuickQty(parseFloat(t.dataset.value)),
  'set-theme': (t) => setTheme(t.dataset.value),
  undo: doUndo,
  redo: doRedo,
  'open-tray': openTray,
  'close-tray': closeTray
};
const MENU_OPENERS = new Set(['filter-menu', 'target-menu', 'calc-menu', 'shelf-menu', 'col-menu', 'color-menu', 'line-move-menu', 'board-item-menu']);
const POP_KEEP = new Set(['merge-menu', 'calc-menu-back', 'recolor', 'pick-facet', 'pick-sort']);

const clearDrop = () => document.querySelectorAll('.drop-over,.drop-self').forEach(n => n.classList.remove('drop-over', 'drop-self'));
const bindDrag = () => {
  document.addEventListener('dragstart', (e) => {
    const s = e.target.closest && e.target.closest('[data-drag]');
    if (!s) return;
    if (s.dataset.drag === 'line') {
      App.drag = { type: 'line', id: s.dataset.id, from: s.dataset.from };
      const art = s.closest('.line');
      if (art && e.dataTransfer.setDragImage) e.dataTransfer.setDragImage(art, 24, 24);
    } else {
      const cid = s.dataset.cid;
      App.drag = { type: 'calc', cid };
      const col = s.closest('.col');
      if (col && e.dataTransfer.setDragImage) e.dataTransfer.setDragImage(col, 30, 20);
    }
    e.dataTransfer.effectAllowed = 'copyMove';
    try { e.dataTransfer.setData('text/plain', App.drag.id || App.drag.cid); } catch (err) {}
    document.body.classList.add(`dragging-${App.drag.type}`);
    Popover.close();
  });
  document.addEventListener('dragover', (e) => {
    if (!App.drag) return;
    const z = e.target.closest && e.target.closest('[data-drop-cid]');
    if (!z) { clearDrop(); return; }
    const to = z.dataset.dropCid;
    const d = App.drag;
    const valid = d.type === 'line' ? to !== d.from : (to !== d.cid && to !== '__new');
    if (!valid) { clearDrop(); z.classList.add('drop-self'); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = d.type === 'line' && (e.altKey || e.ctrlKey || e.metaKey) ? 'copy' : 'move';
    if (!z.classList.contains('drop-over')) { clearDrop(); z.classList.add('drop-over'); }
  });
  document.addEventListener('drop', (e) => {
    const d = App.drag;
    const z = e.target.closest && e.target.closest('[data-drop-cid]');
    clearDrop();
    if (!d || !z) return;
    e.preventDefault();
    const to = z.dataset.dropCid;
    const mode = e.altKey || e.ctrlKey || e.metaKey ? 'copy' : 'move';
    if (d.type === 'line' && to !== d.from) { if (isPicked(d)) bulkTransfer(to, mode); else transfer(d.id, d.from, to, mode); }
    else if (d.type === 'calc' && to !== d.cid && to !== '__new') Store.moveCalc(d.cid, Store.indexOf(to));
  });
  document.addEventListener('dragend', () => { App.drag = null; clearDrop(); document.body.classList.remove('dragging-line', 'dragging-calc'); });
};

const bind = () => {
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-action]');
    const inPop = e.target.closest('#popover');
    if (Popover.owner && !inPop && !(t && MENU_OPENERS.has(t.dataset.action))) Popover.close();
    if (e.target.classList.contains('modal')) { closeModal(); return; }
    if (e.target === els.board) { closeBoard(); return; }
    if (!t || t.disabled) return;
    const fn = ACTIONS[t.dataset.action];
    if (fn) fn(t, e);
    if (inPop && !POP_KEEP.has(t.dataset.action)) Popover.close();
  });
  document.addEventListener('dblclick', (e) => {
    const tab = e.target.closest('.tab');
    if (tab) renameCalcUI(tab.dataset.cid, 'tray');
  });

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.classList.contains('quick-in') || t.id === 'dQty' || t.id === 'dSp') {
      if (t.value.length > 7) t.value = t.value.slice(0, 7);
      if (parseFloat(t.value) > MAX_QTY) { t.value = MAX_QTY; Toast.show('Maximum amount is 999,999', 'warn'); }
      if (t.id === 'dQty' || t.id === 'dSp') detailPreview(); else liveRow(t.dataset.id);
      return;
    }
    if (t.classList.contains('line-in')) {
      if (t.value === '') return;
      const r = Store.edit(t.dataset.id, t.dataset.field, t.value);
      if (r.ok) { if (r.clamped) { t.value = MAX_QTY; Toast.show('Maximum amount is 999,999', 'warn'); } patchLine(t.dataset.id, t.dataset.field); }
    }
  });
  document.addEventListener('focusin', (e) => { if (e.target.matches('.line-in, .quick-in')) e.target.select(); });
  document.addEventListener('focusout', (e) => {
    const t = e.target;
    if (t.classList && t.classList.contains('line-in') && t.value === '') { Store.edit(t.dataset.id, t.dataset.field, 0); patchLine(t.dataset.id); }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.classList && t.classList.contains('col-name')) {
      const v = t.value.trim();
      const c = Store.calc(t.dataset.cid);
      if (!v && c) { t.value = c.name; return; }
      Store.renameCalc(t.dataset.cid, v);
    }
  });

  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t.classList && t.classList.contains('quick-in') && e.key === 'Enter') {
      e.preventDefault();
      if (t.dataset.field === 'sp') { const q = $(`qin-${t.dataset.id}`); if (q) { q.focus({ preventScroll: true }); q.select(); } return; }
      quickAdd(t.dataset.id);
      return;
    }
    if ((t.id === 'dQty' || t.id === 'dSp') && e.key === 'Enter') { e.preventDefault(); if (t.id === 'dSp') $('dQty').focus(); else detailAdd(); return; }
    if (t.classList && t.classList.contains('line-in') && e.key === 'Enter') { e.preventDefault(); t.blur(); if (!narrow()) els.in.focus({ preventScroll: true }); }
    if (t.classList && t.classList.contains('col-name')) {
      if (e.key === 'Enter') { e.preventDefault(); t.blur(); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const c = Store.calc(t.dataset.cid); if (c) t.value = c.name; t.blur(); }
    }
  });

  els.in.addEventListener('input', () => { if (App.armed) updateHint(); else search(); });
  els.in.addEventListener('keydown', omniKeydown);
  els.price.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const p = parseFloat(els.price.value);
      if (isNaN(p) || p < 0) { Toast.show('Enter a valid supply price', 'warn'); return; }
      const intent = readIntent();
      commitIntent(intent, getTarget(intent), { price: p, useDefault: true, keep: e.shiftKey ? els.in.value : null, openTray: e.ctrlKey || e.metaKey });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      els.price.value = '';
      unpick();
    }
  });

  els.trayTitle.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); els.trayTitle.blur(); if (!narrow()) els.in.focus({ preventScroll: true }); }
    if (e.key === 'Escape') { e.stopPropagation(); els.trayTitle.value = Store.title(); els.trayTitle.blur(); }
  });
  els.trayTitle.addEventListener('change', () => {
    const v = els.trayTitle.value.trim();
    if (!v) { els.trayTitle.value = Store.title(); return; }
    Store.renameCalc(Store.state.active, v);
  });
  els.boardFilter.addEventListener('input', renderBoard);
  els.boardFilter.addEventListener('keydown', (e) => { if (e.key === 'Escape' && els.boardFilter.value) { e.preventDefault(); e.stopPropagation(); els.boardFilter.value = ''; renderBoard(); } });

  $('fileUpload').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const rd = new FileReader();
    rd.onload = (ev) => {
      try {
        const r = Store.importEntries(JSON.parse(ev.target.result));
        if (!r.ok) Toast.show(r.reason === 'full' ? `That would exceed ${MAX_CALCS} calculations` : 'Invalid file format', 'warn');
        else Toast.show(`Imported ${r.calcs > 1 ? plural(r.calcs, 'calculation') + ' · ' : ''}${plural(r.count, 'item')}${r.dropped ? ` · ${r.dropped} not in catalog` : ''}`, 'ok', 'upload');
      } catch (err) { Toast.show('Invalid file format', 'warn'); }
    };
    rd.readAsText(file);
    e.target.value = '';
  });

  $('catalogUpload').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const rd = new FileReader();
    rd.onload = (ev) => {
      try { loadCatalogData(JSON.parse(ev.target.result), file.name); }
      catch (err) { Toast.show('That file is not valid JSON', 'warn'); }
    };
    rd.readAsText(file);
    e.target.value = '';
  });

  els.res.addEventListener('scroll', () => { if (Popover.owner !== 'filter') Popover.close(); }, { passive: true });
  els.lines.addEventListener('scroll', () => Popover.close(), { passive: true });
  els.boardCols.addEventListener('scroll', () => Popover.close(), { passive: true, capture: true });
  els.railTrack.addEventListener('scroll', () => Popover.close(), { passive: true });
  window.addEventListener('resize', () => { Popover.close(); if (!narrow()) closeTray(); });
  document.addEventListener('wheel', () => { const a = document.activeElement; if (a && a.tagName === 'INPUT' && a.type === 'number') a.blur(); }, { passive: true });

  document.addEventListener('keydown', globalKeydown);
  bindDrag();

  Store.on((evt) => {
    if (evt.type === 'storage-error') { Toast.show('Could not save — storage full', 'warn'); return; }
    if (evt.type === 'pref') { if (settingsOpen()) renderSettings(); renderModeSeg(); return; }
    if (evt.type === 'edit') { renderTotals(); renderRail(); refreshRows(); if (boardOpen()) renderBoard(); return; }
    renderTray();
    refreshRows();
    if (evt.type === 'rounding' && settingsOpen()) renderSettings();
    if (boardOpen() && !(document.activeElement && document.activeElement.classList.contains('col-name'))) renderBoard();
    if (Palette.isOpen()) Palette.refresh();
  });
};

const omniKeydown = (e) => {
  const st = App.omniState;
  if (e.altKey) return;
  if (App.armed && (e.key === 'Escape' || (e.key === 'Backspace' && !els.in.value))) { e.preventDefault(); e.stopPropagation(); unpick(); return; }
  if (e.key === 'ArrowDown') { e.preventDefault(); moveSel(1); return; }
  if (e.key === 'ArrowUp') { e.preventDefault(); moveSel(-1); return; }
  if (e.key === 'PageDown') { e.preventDefault(); moveSel(10); return; }
  if (e.key === 'PageUp') { e.preventDefault(); moveSel(-10); return; }
  if (e.key === 'Tab' && !e.shiftKey && (els.in.value.length || App.armed)) {
    const intent = readIntent();
    const target = getTarget(intent);
    if (st === 'ARMED_NEEDS_PRICE') { e.preventDefault(); els.priceWrap.hidden = false; els.price.focus({ preventScroll: true }); }
    else if (st === 'SEARCHING' && target) { e.preventDefault(); armItem(target.item); }
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    const intent = readIntent();
    const target = getTarget(intent);
    if ((st === 'SEARCHING' || st === 'IDLE') && target) armItem(target.item);
    else if (st === 'ARMED_PENDING_QTY' || st === 'ARMED_WITH_QTY') commitIntent(intent, target, { useDefault: st === 'ARMED_PENDING_QTY', keep: e.shiftKey ? els.in.value : null, openTray: e.ctrlKey || e.metaKey });
    else if (st === 'ARMED_NEEDS_PRICE') { els.priceWrap.hidden = false; els.price.focus({ preventScroll: true }); }
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    if (st === 'IDLE') { els.in.blur(); return; }
    if (st === 'SEARCHING') { els.in.value = ''; App.armed = false; App.armedId = null; search(); return; }
    els.in.value = readIntent().query;
    App.armed = false; App.armedId = null;
    search();
    els.in.setSelectionRange(els.in.value.length, els.in.value.length);
  }
};

const globalKeydown = (e) => {
  const mod = e.ctrlKey || e.metaKey;
  const a = document.activeElement;
  const typing = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA');
  const ownUndo = typing && (a.type === 'text' || a.type === 'textarea') && a.value;
  if (Popover.owner && !typing && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    const list = Array.from($('popover').querySelectorAll('button:not(:disabled)'));
    if (list.length) { e.preventDefault(); const i = list.indexOf(a); list[(i + (e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1) + list.length) % list.length].focus(); }
    return;
  }
  if (e.altKey && !mod && !e.shiftKey) {
    const dm = /^Digit([1-9])$/.exec(e.code);
    if (dm) { e.preventDefault(); const c = Store.byPosition(parseInt(dm[1], 10)); if (c) { switchCalc(c.id, { silent: true }); if (boardOpen()) renderBoard(); } else Toast.show(`There is no calculation #${dm[1]}`, 'warn'); return; }
    if (e.code === 'KeyN') { e.preventDefault(); newCalc(); return; }
    if (e.code === 'KeyL') { e.preventDefault(); openPaste(); return; }
    if (e.code === 'KeyB') { e.preventDefault(); boardOpen() ? closeBoard() : openBoard(); return; }
    if (e.code === 'BracketRight' || e.code === 'PageDown') { e.preventDefault(); Store.switchBy(1); return; }
    if (e.code === 'BracketLeft' || e.code === 'PageUp') { e.preventDefault(); Store.switchBy(-1); return; }
  }
  if (mod && !e.shiftKey && e.code === 'KeyZ') {
    if (ownUndo) return;
    e.preventDefault(); doUndo(); return;
  }
  if (mod && ((e.shiftKey && e.code === 'KeyZ') || e.code === 'KeyY')) {
    if (ownUndo) return;
    e.preventDefault(); doRedo(); return;
  }
  if (mod && e.code === 'KeyK') { e.preventDefault(); Palette.toggle(); return; }
  if (mod && e.code === 'KeyS') { e.preventDefault(); Store.persistNow(); Toast.show('Everything saves automatically', 'ok', 'save'); return; }
  if (Palette.isOpen()) return;
  if (e.key === 'Escape') {
    if (Popover.owner) { const back = $('popover')._anchor; Popover.close(); if (back && back.isConnected) back.focus({ preventScroll: true }); return; }
    if (closeModal()) return;
    if (closeBoard()) return;
    if (document.body.classList.contains('tray-open')) { closeTray(); return; }
    return;
  }
  if (e.key === '?' && !typing) { e.preventDefault(); openHelp(); return; }
  if (e.code === 'Slash' && !e.shiftKey && !typing && !mod && !boardOpen()) { e.preventDefault(); closeTray(); els.in.focus({ preventScroll: true }); els.in.select(); }
};

const bootError = (err) => {
  $('resultsList').innerHTML = `<div class="empty"><h3>Catalog failed to load</h3><p>The medicine list could not be read (${esc(err && err.message ? err.message : 'unknown error')}). Make sure js/data.js sits next to index.html and reload.</p></div>`;
};

const boot = async () => {
  Object.assign(els, {
    in: $('omniInput'), omnibar: $('omnibar'), lead: $('omniLead'), clear: $('omniClear'), add: $('omniAdd'), hint: $('omniHint'), target: $('omniTarget'),
    price: $('omniPriceInput'), priceWrap: $('omniPriceWrap'), typeSeg: $('typeSeg'), chips: $('facetChips'),
    res: $('resultsList'), meta: $('resultsMeta'), trayTitle: $('trayTitle'), trayStatus: $('trayStatus'), dot: $('calcDot'),
    railTrack: $('railTrack'), lines: $('trayLines'), trayTotal: $('trayTotal'), traySub: $('traySub'), grand: $('grandRow'),
    trayBar: $('trayBar'), trayBarCount: $('trayBarCount'), trayBarTotal: $('trayBarTotal'), trayBarLabel: $('trayBarLabel'), trayBarCalcs: $('trayBarCalcs'),
    dockCount: $('dockCalcCount'), board: $('board'), boardPanel: $('boardPanel'), boardCols: $('boardCols'), boardSub: $('boardSub'), boardHint: $('boardHint'), boardFilter: $('boardFilter')
  });
  $('cmdkBtn').title = `Commands (${MOD} K)`;
  applyTheme();
  const stored = Catalog.readStored();
  const initial = stored || window.LX_DATA;
  if (!initial || !Catalog.valid(initial)) { bootError(new Error('built-in catalog missing')); return; }
  App.data = initial;
  App.dataOrigin = stored ? Catalog.storedMeta() : { from: 'built-in' };
  App.db = buildCatalog(App.data);
  const boot = Store.init(App.db);
  bind();
  Palette.init();
  bindManage();
  renderModeSeg();
  search();
  renderTray();
  if (boot && boot.migrated && Store.state.calcs.length > 1) setTimeout(() => Toast.show(`Welcome to ${VERSION} — your orders are now ${Store.state.calcs.length} calculations`, 'ok', 'check'), 900);
  if (!coarse()) els.in.focus({ preventScroll: true });
  if ((new URLSearchParams(location.search).get('selftest') === '1' || document.documentElement.dataset.selftest === '1') ) { const s = document.createElement('script'); s.src = 'js/selftest.js'; s.onload = () => window.runSelfTest(); document.body.appendChild(s); }
};

(function bridge() {
  if (window.parent === window) return;
  const ready = () => {
    window.parent.postMessage({ t: 'lx:ready', title: document.title }, '*');
    let last = document.title;
    const tEl = document.querySelector('title');
    if (tEl) new MutationObserver(() => { if (document.title !== last) { last = document.title; window.parent.postMessage({ t: 'lx:title', title: last }, '*'); } }).observe(tEl, { childList: true });
  };
  if (document.readyState === 'complete') ready(); else window.addEventListener('load', ready);
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.t !== 'lx:theme' || !['light', 'dark', 'system'].includes(d.mode)) return;
    setTheme(d.mode, true);
  });
})();

// Deferred scripts run while readyState is already "interactive". DOMContentLoaded waits for all of them, so boot never starts before manage.js.
if (document.readyState === 'complete') setTimeout(boot, 0);
else document.addEventListener('DOMContentLoaded', boot, { once: true });
