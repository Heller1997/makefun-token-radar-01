// Token Radar dashboard: reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, a per-protocol detail view, a live-token view and
// the model itself. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var boardEl = document.getElementById('board');
  var detailEl = document.getElementById('detail');
  var modelEl = document.getElementById('model');
  var statsEl = document.getElementById('stats');
  var countEl = document.getElementById('count');
  if (!DATA || !boardEl) return;

  var state = { q: '', category: 'all', chain: 'all', watchlist: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null };
  var sandbox = { base: DATA.model.base_multiple, growth: DATA.model.growth_weight, days: DATA.model.maturity_days, on: false };

  // ---- hash state: deep-link a detail view or a filtered view -----------------
  function readHash() {
    var h = (location.hash || '').replace(/^#/, '');
    h.split('&').forEach(function (part) {
      var kv = part.split('=');
      var k = decodeURIComponent(kv[0] || '');
      var v = decodeURIComponent(kv[1] || '');
      if (k === 'detail' && v) state.selected = v;
      else if (k === 'cat' && v) state.category = v;
      else if (k === 'chain' && v) state.chain = v;
      else if (k === 'watchlist' && v === '1') state.watchlist = true;
      else if (k === 'tab' && (v === 'live' || v === 'model')) state.tab = v;
      else if (k === 'q' && v) state.q = v;
      else if (k === 'sort' && v) state.sort = v;
    });
  }
  function writeHash() {
    var parts = [];
    if (state.selected) parts.push('detail=' + encodeURIComponent(state.selected));
    if (state.category !== 'all') parts.push('cat=' + encodeURIComponent(state.category));
    if (state.chain !== 'all') parts.push('chain=' + encodeURIComponent(state.chain));
    if (state.watchlist) parts.push('watchlist=1');
    if (state.tab !== 'pre-token') parts.push('tab=' + state.tab);
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.sort !== 'implied') parts.push('sort=' + state.sort);
    history.replaceState(null, '', parts.length ? '#' + parts.join('&') : location.pathname + location.search);
  }

  // ---- formatting --------------------------------------------------------------
  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---- the model, recomputed in the page ---------------------------------------
  // The same arithmetic main.ts runs: the page recomputes a row from the snapshot
  // figures and checks the number board.json carries, so the page and the board
  // visibly agree. Sandbox values replace the model's constants when on.
  function impliedOf(row, m) {
    var growth = Math.min(m.growth_cap, Math.max(m.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * m.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? m.unknown_age_days : row.age_days;
    var maturity = m.maturity_floor + (Math.min(Math.max(age, 0), m.maturity_days) / m.maturity_days) * m.maturity_range;
    var chainSteps = Math.min(Math.max((row.chains || []).length - 1, 0), m.chain_max_steps);
    var chainMult = 1 + chainSteps * m.chain_step;
    return {
      value: Math.max(1, Math.round(row.tvl_usd * m.base_multiple * growthMult * maturity * chainMult)),
      growth: growth, growthMult: growthMult, maturity: maturity, chainMult: chainMult, age: age
    };
  }
  function liveModel() {
    if (!sandbox.on) return DATA.model;
    var m = {};
    Object.keys(DATA.model).forEach(function (k) { m[k] = DATA.model[k]; });
    m.base_multiple = sandbox.base;
    m.growth_weight = sandbox.growth;
    m.maturity_days = sandbox.days;
    return m;
  }

  // ---- small DOM helpers ---------------------------------------------------------
  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined && html !== null) n.innerHTML = html;
    return n;
  }
  function text(tag, cls, s) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    n.textContent = s;
    return n;
  }

  // ---- header stats ---------------------------------------------------------------
  function renderStats() {
    statsEl.innerHTML = '';
    var items = [
      [String(DATA.board_size), 'rows on the board'],
      [String(DATA.watchlist_size), 'watchlist protocols'],
      [String(DATA.early_size), 'early finds'],
      [fmtUsd(DATA.floor_usd), 'watchlist floor'],
      [DATA.as_of, 'snapshot date']
    ];
    items.forEach(function (it) {
      var d = el('div', 'stat');
      d.appendChild(text('b', null, it[0]));
      d.appendChild(text('span', null, it[1]));
      statsEl.appendChild(d);
    });
  }

  // ---- filter controls --------------------------------------------------------------
  function fillSelects() {
    var cats = {}, chains = {};
    DATA.rows.forEach(function (r) {
      if (r.category) cats[r.category] = 1;
      (r.chains || []).forEach(function (c) { chains[c] = 1; });
    });
    var catSel = document.getElementById('category');
    var chainSel = document.getElementById('chain');
    catSel.innerHTML = '<option value="all">All categories</option>';
    Object.keys(cats).sort().forEach(function (c) {
      catSel.appendChild(el('option', null, esc(c))).value = c;
    });
    chainSel.innerHTML = '<option value="all">All chains</option>';
    Object.keys(chains).sort().forEach(function (c) {
      chainSel.appendChild(el('option', null, esc(c))).value = c;
    });
    catSel.value = state.category in cats || state.category === 'all' ? state.category : 'all';
    chainSel.value = state.chain in chains || state.chain === 'all' ? state.chain : 'all';
    state.category = catSel.value;
    state.chain = chainSel.value;
  }

  // ---- filtering and sorting ---------------------------------------------------------
  function visibleRows() {
    var m = liveModel();
    var rows = DATA.rows.map(function (r) {
      var calc = impliedOf(r, m);
      return { row: r, value: sandbox.on ? calc.value : r.implied_value_usd, calc: calc };
    });
    var q = state.q.trim().toLowerCase();
    rows = rows.filter(function (x) {
      var r = x.row;
      if (state.watchlist && !r.watch) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    rows.sort(function (a, b) {
      var d = 0;
      if (key === 'implied') d = a.value - b.value;
      else if (key === 'tvl') d = a.row.tvl_usd - b.row.tvl_usd;
      else if (key === 'growth') d = (a.row.change_7d || 0) - (b.row.change_7d || 0);
      else if (key === 'age') d = (a.row.age_days || 0) - (b.row.age_days || 0);
      else if (key === 'name') d = a.row.name < b.row.name ? -1 : a.row.name > b.row.name ? 1 : 0;
      if (d === 0) d = a.row.slug < b.row.slug ? -1 : 1;
      return d * state.dir;
    });
    return rows;
  }

  // ---- board table ---------------------------------------------------------------------
  function renderBoard() {
    boardEl.innerHTML = '';
    if (state.tab === 'live') { modelEl.hidden = true; renderLive(); return; }
    if (state.tab === 'model') { renderModelTab(); return; }
    modelEl.hidden = true;
    var rows = visibleRows();
    countEl.textContent = rows.length + ' of ' + DATA.board_size + ' rows' + (sandbox.on ? ' · sandbox model' : '');
    if (!rows.length) {
      boardEl.appendChild(el('div', 'empty', 'No protocol matches this filter. Clear the search or widen the category.'));
      return;
    }
    var table = el('table');
    var head = el('thead');
    var hr = el('tr');
    [['#', 'rank'], ['Protocol', ''], ['Chains', ''], ['TVL', 'num'], ['7d', 'num'], ['Age', 'num'], ['Implied value', 'num']].forEach(function (c) {
      var th = text('th', c[1] || null, c[0]);
      th.addEventListener('click', function () {
        var map = { '#': 'implied', 'TVL': 'tvl', '7d': 'growth', 'Age': 'age', 'Protocol': 'name', 'Implied value': 'implied' };
        var k = map[c[0]];
        if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === 'name' ? 1 : -1; }
        document.getElementById('sort').value = state.sort;
        writeHash(); renderBoard();
      });
      hr.appendChild(th);
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody');
    rows.forEach(function (x, i) {
      var r = x.row;
      var tr = el('tr');
      if (state.selected === r.slug) tr.className = 'sel';
      tr.appendChild(text('td', 'rank num', String(sandbox.on ? i + 1 : r.rank)));
      var nameTd = el('td', 'name');
      nameTd.appendChild(text('b', null, r.name));
      if (r.watch) nameTd.appendChild(el('span', 'badge', 'WATCHLIST'));
      nameTd.appendChild(el('div', null, '<span>' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.slug) + '</span>'));
      tr.appendChild(nameTd);
      var chTd = el('td');
      (r.chains || []).slice(0, 3).forEach(function (c) { chTd.appendChild(el('span', 'tag', esc(c))); });
      if ((r.chains || []).length > 3) chTd.appendChild(el('span', 'tag', '+' + ((r.chains || []).length - 3)));
      tr.appendChild(chTd);
      tr.appendChild(text('td', 'num', fmtUsd(r.tvl_usd)));
      var g = text('td', 'num ' + ((r.change_7d || 0) >= 0 ? 'up' : 'down'), fmtPct(r.change_7d));
      tr.appendChild(g);
      tr.appendChild(text('td', 'num', fmtAge(r.age_days)));
      tr.appendChild(text('td', 'num', fmtUsd(x.value)));
      tr.addEventListener('click', function () { select(r.slug); });
      body.appendChild(tr);
    });
    table.appendChild(body);
    boardEl.appendChild(table);
    boardEl.appendChild(el('p', 'note', 'Rank is the model’s claim, not the table’s order: sort the columns however you like. “Records no token” means the snapshot carries no token for the protocol. Click a row for its detail view and farm plan.'));
  }

  // ---- live-token view -------------------------------------------------------------------
  function renderLive() {
    countEl.textContent = DATA.live.length + ' live-token protocols · market values, not implied values';
    var table = el('table');
    var head = el('thead');
    var hr = el('tr');
    ['Protocol', 'Chains', 'TVL', '7d', 'Market cap'].forEach(function (c, i) {
      hr.appendChild(text('th', i >= 2 ? 'num' : null, c));
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody');
    DATA.live.forEach(function (r) {
      var tr = el('tr');
      tr.style.cursor = 'default';
      var nameTd = el('td', 'name');
      nameTd.appendChild(text('b', null, r.name));
      nameTd.appendChild(el('div', null, '<span>' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.slug) + '</span>'));
      tr.appendChild(nameTd);
      var chTd = el('td');
      (r.chains || []).slice(0, 3).forEach(function (c) { chTd.appendChild(el('span', 'tag', esc(c))); });
      tr.appendChild(chTd);
      tr.appendChild(text('td', 'num', fmtUsd(r.tvl_usd)));
      tr.appendChild(text('td', 'num ' + ((r.change_7d || 0) >= 0 ? 'up' : 'down'), fmtPct(r.change_7d)));
      tr.appendChild(text('td', 'num', fmtUsd(r.mcap_usd)));
      body.appendChild(tr);
    });
    table.appendChild(body);
    boardEl.appendChild(table);
    boardEl.appendChild(el('p', 'note', 'These protocols already trade, so the board shows the market’s own value for them and never mixes them into the pre-token ranking. They are here so a reader can tell the two groups apart at a glance.'));
  }

  // ---- detail view --------------------------------------------------------------------------
  function findRow(slug) {
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) return DATA.rows[i];
    return null;
  }
  function select(slug) {
    state.selected = slug;
    writeHash();
    renderBoard();
    renderDetail();
    if (detailEl && !detailEl.hidden) detailEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function renderDetail() {
    var r = state.selected ? findRow(state.selected) : null;
    if (!r) { detailEl.hidden = true; detailEl.innerHTML = ''; return; }
    var m = liveModel();
    var calc = impliedOf(r, m);
    var agrees = !sandbox.on && calc.value === r.implied_value_usd;
    detailEl.hidden = false;
    detailEl.innerHTML = '';
    var head = el('div', 'head');
    head.appendChild(el('h2', null, esc(r.name) + (r.watch ? ' <span class="badge">WATCHLIST</span>' : '')));
    var close = el('button', null, 'Close');
    close.addEventListener('click', function () { state.selected = null; writeHash(); renderBoard(); renderDetail(); });
    head.appendChild(close);
    detailEl.appendChild(head);
    detailEl.appendChild(el('p', 'note', esc(r.category || 'Uncategorised') + ' · ' + esc((r.chains || []).join(', ') || 'no chain listed') + ' · slug ' + esc(r.slug) + ' · tracked since ' + esc(r.listed_at || 'unknown') + '. The snapshot records no token for this protocol.'));
    var kv = el('div', 'kv');
    [
      [fmtUsd(r.implied_value_usd), 'implied launch value'],
      [fmtUsd(r.tvl_usd), 'total value locked'],
      [fmtPct(r.change_7d), 'TVL change, 7 days'],
      [fmtAge(r.age_days), 'running with no token'],
      ['#' + r.rank + ' of ' + DATA.board_size, 'board rank']
    ].forEach(function (it) {
      var d = el('div');
      d.appendChild(text('b', null, it[0]));
      d.appendChild(text('span', null, it[1]));
      kv.appendChild(d);
    });
    detailEl.appendChild(kv);
    detailEl.appendChild(el('h3', null, 'How the value is worked out'));
    var base = r.tvl_usd * m.base_multiple;
    var math = 'base      = TVL ' + fmtUsd(r.tvl_usd) + ' × ' + m.base_multiple + ' = ' + fmtUsd(base) + '\n' +
      'growth    = ' + fmtPct(r.change_7d) + ' clamped to [' + m.growth_floor + '%, ' + m.growth_cap + '%] → ×' + calc.growthMult.toFixed(4) + '\n' +
      'maturity  = ' + fmtAge(r.age_days) + ' of ' + m.maturity_days + ' days → ×' + calc.maturity.toFixed(4) + '\n' +
      'chains    = ' + (r.chains || []).length + ' chain(s) → ×' + calc.chainMult.toFixed(4) + '\n' +
      'implied   = ' + fmtUsd(base) + ' × ' + calc.growthMult.toFixed(4) + ' × ' + calc.maturity.toFixed(4) + ' × ' + calc.chainMult.toFixed(4) + ' = ' + fmtUsd(calc.value);
    detailEl.appendChild(el('div', 'math', esc(math)));
    detailEl.appendChild(el('p', 'note', agrees
      ? '✓ The page recomputes the board’s number from the snapshot figures and it matches: ' + fmtUsd(r.implied_value_usd) + '.'
      : (sandbox.on
        ? 'Sandbox preview: with your constants this row would be ' + fmtUsd(calc.value) + ' instead of the board’s ' + fmtUsd(r.implied_value_usd) + '. The submitted board keeps the stated constants.'
        : 'The page’s recomputation differs from the board — see the model tab.')));
    detailEl.appendChild(el('h3', null, 'Farm plan — six steps, with cost and time'));
    var ol = el('ol', 'steps');
    (r.farm_steps || []).forEach(function (s) {
      var li = el('li');
      var main = s, tail = '';
      var ci = s.indexOf(' Cost: ');
      if (ci > 0) { main = s.slice(0, ci); tail = s.slice(ci + 1); }
      li.appendChild(document.createTextNode(main));
      if (tail) li.appendChild(el('span', null, esc(tail)));
      ol.appendChild(li);
    });
    detailEl.appendChild(ol);
    detailEl.appendChild(el('p', 'note', 'Farm at your own risk and with money you can afford to lose. A farm plan is a set of steps, not a promise of a token: nothing here predicts whether or when this protocol issues one.'));
  }

  // ---- model tab --------------------------------------------------------------------------------
  function renderModelTab() {
    countEl.textContent = 'Model ' + DATA.model_version + ' · the same function scores every row';
    modelEl.hidden = false;
    modelEl.innerHTML = '';
    modelEl.appendChild(el('h2', null, 'The model — ' + esc(DATA.model_version)));
    modelEl.appendChild(el('p', null, 'Implied value = TVL × base multiple × growth multiplier × maturity multiplier × chain multiplier. TVL is the protocol’s size, the 7-day change is its momentum, age is how long it has run with no token on record, and chain count is how far a launch would reach. No protocol name is ever special-cased.'));
    var table = el('table');
    table.innerHTML = '<thead><tr><th>Constant</th><th class="num">Value</th><th>What it does</th></tr></thead>';
    var body = el('tbody');
    [
      ['base_multiple', String(DATA.model.base_multiple), 'Share of TVL a launch is worth at the start'],
      ['growth_weight', String(DATA.model.growth_weight), 'How much the 7-day change moves the value'],
      ['growth_floor / cap', DATA.model.growth_floor + '% / +' + DATA.model.growth_cap + '%', 'The 7-day change is clamped inside this band'],
      ['maturity_floor / range', DATA.model.maturity_floor + ' / +' + DATA.model.maturity_range, 'A newborn protocol starts here and rises with age'],
      ['maturity_days', String(DATA.model.maturity_days), 'Age in days at which maturity stops rising'],
      ['unknown_age_days', String(DATA.model.unknown_age_days), 'Age assumed when the snapshot lists no start date'],
      ['chain_step (max ' + DATA.model.chain_max_steps + ')', '+' + DATA.model.chain_step + ' per extra chain', 'Each chain past the first adds this much']
    ].forEach(function (row) {
      var tr = el('tr');
      tr.style.cursor = 'default';
      tr.appendChild(text('td', null, row[0]));
      tr.appendChild(text('td', 'num', row[1]));
      tr.appendChild(text('td', null, row[2]));
      body.appendChild(tr);
    });
    table.appendChild(body);
    modelEl.appendChild(table);
    modelEl.appendChild(el('h3', null, 'Try it: the model sandbox'));
    modelEl.appendChild(el('p', 'note', 'Move a slider and the board re-ranks under your constants, so you can see the model is a function and not a fixed list. The submitted board always uses the constants above.'));
    var box = el('div', 'sandbox');
    var sliders = [
      ['base', 'Base multiple', 0.1, 0.5, 0.01, sandbox.base, function (v) { return v.toFixed(2); }],
      ['growth', 'Growth weight', 0, 1, 0.05, sandbox.growth, function (v) { return v.toFixed(2); }],
      ['days', 'Maturity window (days)', 365, 1825, 5, sandbox.days, function (v) { return String(Math.round(v)); }]
    ];
    sliders.forEach(function (s) {
      var lab = el('label');
      lab.appendChild(document.createTextNode(s[1] + ': '));
      var out = el('output', null, s[6](s[5]));
      lab.appendChild(out);
      var input = document.createElement('input');
      input.type = 'range'; input.min = String(s[2]); input.max = String(s[3]); input.step = String(s[4]); input.value = String(s[5]);
      input.addEventListener('input', function () {
        sandbox[s[0]] = parseFloat(input.value);
        sandbox.on = true;
        out.textContent = s[6](sandbox[s[0]]);
        state.tab = 'pre-token';
        syncTabs(); renderBoard(); renderDetail();
      });
      lab.appendChild(input);
      box.appendChild(lab);
    });
    modelEl.appendChild(box);
    var reset = el('button', null, 'Reset to the submitted model');
    reset.style.cssText = 'margin-top:12px;background:var(--panel2);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:8px 14px;font:inherit;cursor:pointer;';
    reset.addEventListener('click', function () {
      sandbox.base = DATA.model.base_multiple; sandbox.growth = DATA.model.growth_weight; sandbox.days = DATA.model.maturity_days; sandbox.on = false;
      state.tab = 'pre-token'; syncTabs(); renderBoard(); renderDetail();
    });
    modelEl.appendChild(reset);
    modelEl.appendChild(el('h3', null, 'How the board is built'));
    modelEl.appendChild(el('p', null, 'The snapshot holds ' + DATA.board_size + ' ranked rows: all ' + DATA.watchlist_size + ' watchlist protocols, plus the ' + DATA.early_size + ' strongest pre-token protocols below the $50,000,000 floor, by TVL. The watchlist is the floor, never the ceiling: a protocol below it is no worse a subject. Live-token protocols are shown apart, by market cap, and never ranked by an implied value.'));
    detailEl.hidden = true;
  }

  // ---- tabs and controls ------------------------------------------------------------------------
  function syncTabs() {
    document.querySelectorAll('#tabs button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-tab') === state.tab);
    });
    document.getElementById('controls').style.display = state.tab === 'model' ? 'none' : 'flex';
    if (state.tab === 'model') modelEl.hidden = false; else modelEl.hidden = true;
  }
  document.querySelectorAll('#tabs button').forEach(function (b) {
    b.addEventListener('click', function () {
      state.tab = b.getAttribute('data-tab');
      writeHash(); syncTabs(); renderBoard(); renderDetail();
    });
  });
  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; writeHash(); renderBoard(); });
  document.getElementById('category').addEventListener('change', function (e) { state.category = e.target.value; writeHash(); renderBoard(); });
  document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; writeHash(); renderBoard(); });
  document.getElementById('watchlist').addEventListener('change', function (e) { state.watchlist = e.target.checked; writeHash(); renderBoard(); });
  document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; state.dir = state.sort === 'name' ? 1 : -1; writeHash(); renderBoard(); });

  // ---- start --------------------------------------------------------------------------------------
  readHash();
  renderStats();
  fillSelects();
  document.getElementById('q').value = state.q;
  document.getElementById('watchlist').checked = state.watchlist;
  document.getElementById('sort').value = state.sort;
  syncTabs();
  renderBoard();
  renderDetail();
})();
