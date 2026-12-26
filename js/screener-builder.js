// =============================================================================
// Screener: build your own strategy from any mix of rules.
// =============================================================================
// Filters the latest week's S&P 500 numbers in the browser. The rules live in the
// address, so a strategy can be bookmarked or shared:
//   #/personal/screener/build/roe.gt.15~debtToEquity.lt.1~x.Energy~near
// =============================================================================

const screenerBuilder = {
  MAX_RULES: 12,
  PAGE: 100,
  // What visitors type, relative to what's stored: 15 means 0.15 for a percentage.
  UNITS: {
    pct: { scale: 0.01, suffix: '%' },
    'pct-points': { scale: 1, suffix: '%' },
    ratio: { scale: 1, suffix: '' },
    'currency-b': { scale: 1e9, suffix: '$ billion' },
  },
  DEFAULT: 'roe.gt.15~debtToEquity.lt.1~revenueGrowth1y.gt.10',

  unit(metric) { return this.UNITS[ScreenerStocks.METRICS[metric].format]; },

  // ---- Rules <-> address -----------------------------------------------------

  parse(text) {
    const state = { rules: [], excluded: new Set(), near: false };
    for (const part of String(text || '').split('~')) {
      const m = /^([A-Za-z0-9]+)\.(gt|lt)\.(-?\d+(?:\.\d+)?)$/.exec(part);
      if (m && Object.hasOwn(ScreenerStocks.METRICS, m[1]) && state.rules.length < this.MAX_RULES) {
        state.rules.push({ metric: m[1], op: m[2], value: Number(m[3]) });
      } else if (part.startsWith('x.')) {
        state.excluded.add(part.slice(2).replace(/-/g, ' '));
      } else if (part === 'near') {
        state.near = true;
      }
    }
    return state;
  },

  serialize({ rules, excluded, near }) {
    return [
      ...rules.filter(r => r.value != null).map(r => `${r.metric}.${r.op}.${r.value}`),
      ...[...excluded].sort().map(s => `x.${s.replace(/ /g, '-')}`),
      ...(near ? ['near'] : []),
    ].join('~');
  },

  // One of the ten strategies as builder rules. "Below" already ignores negative
  // valuations, so a lower bound of zero needs no rule of its own.
  fromStrategy(key) {
    const info = Screener.STRATEGY_INFO[key];
    const rules = [];
    for (const c of info.criteria) {
      const typed = v => Number((v / this.unit(c.metric).scale).toPrecision(10));
      const [lo, hi] = c.op === '>' ? [c.ideal, null] : c.ideal;
      if (c.op === '>' || lo !== 0) rules.push({ metric: c.metric, op: 'gt', value: typed(lo) });
      if (hi != null) rules.push({ metric: c.metric, op: 'lt', value: typed(hi) });
    }
    return { rules, excluded: new Set(info.excludesSectors ? Screener.EXCLUDED_SECTORS : []), near: false };
  },

  // ---- Matching --------------------------------------------------------------

  passes(rule, stock) {
    const value = stock[rule.metric];
    if (value == null || !Number.isFinite(Number(value))) return false;
    const limit = rule.value * this.unit(rule.metric).scale;
    if (rule.op === 'gt') return value > limit;
    return value < limit && (limit <= 0 || ScreenerStocks.usable(rule.metric, value));
  },

  run(stocks, { rules, excluded, near }) {
    const active = rules.filter(r => r.value != null);
    if (!active.length) return [];
    const allowed = near && active.length > 1 ? 1 : 0;
    return stocks
      .filter(s => !excluded.has(s.sector))
      .map(stock => ({ stock, met: active.filter(r => this.passes(r, stock)).length, total: active.length }))
      .filter(r => r.total - r.met <= allowed);
  },

  sorted(results) {
    const { key, dir } = this.sort;
    const value = r => key === 'met' ? r.met : r.stock[key];
    return [...results].sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      if (x == null || y == null) return (x == null) - (y == null);   // blanks last
      const order = typeof x === 'string' ? x.localeCompare(y) : x - y;
      return order * dir || (b.stock.marketCap || 0) - (a.stock.marketCap || 0);
    });
  },

  // ---- Page ------------------------------------------------------------------

  async init(rulesText) {
    const root = document.getElementById('screener-content');
    if (!root) return;
    this.state = this.parse(rulesText || this.DEFAULT);
    this.sort = { key: 'met', dir: -1 };
    this.showAll = false;

    root.innerHTML = `
      <section class="screener-shell">
        ${ScreenerStocks.navHtml('build')}
        <header class="screener-header">
          <h1>Build your own strategy</h1>
          <p class="muted">Set your rules and see which S&amp;P 500 stocks pass, using this week’s numbers.</p>
        </header>
        <div id="screener-builder"><div class="screener-loading">Loading stocks…</div></div>
      </section>`;
    ScreenerStocks.bindNav(root);
    const body = root.querySelector('#screener-builder');
    try {
      this.stocks = await ScreenerStocks.load();
      if (!this.stocks.length) throw new Error('no stocks published');
    } catch (err) {
      console.error('Strategy builder failed:', err);
      body.innerHTML = ScreenerStocks.errorHtml('Couldn’t load this week’s stocks. Check your connection and try again.');
      body.querySelector('[data-retry]').addEventListener('click', () => this.init(rulesText));
      return;
    }
    this.sectors = [...new Set(this.stocks.map(s => s.sector).filter(Boolean))].sort();
    this.body = body;
    body.innerHTML = `
      <form class="screener-builder" novalidate>
        <label class="screener-toolbar__field screener-builder__template">
          <span class="screener-toolbar__label">Start from</span>
          <select data-template>
            <option value="">Your own rules</option>
            ${Screener.STRATEGY_ORDER.map(k => `<option value="${k}">${screener.escape(Screener.STRATEGY_INFO[k].name)}</option>`).join('')}
          </select>
        </label>
        <fieldset class="screener-builder__rules"><legend>Rules</legend><div data-rules></div>
          <button type="button" class="btn" data-add>Add a rule</button>
        </fieldset>
        <details class="screener-builder__sectors"><summary><span data-sector-summary></span></summary><div data-sectors></div></details>
        <label class="screener-builder__near"><input type="checkbox" data-near> Include stocks that miss one rule</label>
      </form>
      <div class="screener-builder__bar">
        <p data-count role="status"></p>
        <button type="button" class="btn" data-copy>Copy link</button>
      </div>
      <div data-results></div>
      <p class="muted screener-stock__note">Missing data counts as a miss. “Below” rules on P/E and other price ratios skip negative values, because a loss-making company isn’t cheap. ${ScreenerStocks.GROWTH_NOTE} ${ScreenerStocks.PEG_NOTE}</p>
      <p class="screener-disclaimer">For educational and personal interest only. Not financial advice. These are this week’s matches, not a test of how the rules would have performed.</p>`;
    this.bind(body);
    this.renderForm();
    this.update({ keepAddress: true });
  },

  bind(body) {
    const form = body.querySelector('form');
    form.addEventListener('submit', e => e.preventDefault());
    body.addEventListener('input', e => {
      const row = e.target.closest('[data-rule]');
      if (row && e.target.matches('[data-value]')) {
        const text = e.target.value.trim();
        this.state.rules[row.dataset.rule].value = text !== '' && Number.isFinite(Number(text)) ? Number(text) : null;
        this.edited();
      }
    });
    body.addEventListener('change', e => {
      const t = e.target;
      const row = t.closest('[data-rule]');
      if (t.matches('[data-template]')) {
        if (!t.value) return;
        this.state = this.fromStrategy(t.value);
        this.renderForm();
        this.update();
      } else if (t.matches('[data-near]')) {
        this.state.near = t.checked;
        this.update();
      } else if (t.matches('[data-sector]')) {
        if (t.checked) this.state.excluded.delete(t.value); else this.state.excluded.add(t.value);
        this.renderSectorSummary();
        this.edited();
      } else if (row && t.matches('[data-metric]')) {
        // A P/E limit makes no sense as a growth limit, so start the value again.
        Object.assign(this.state.rules[row.dataset.rule], { metric: t.value, value: null });
        this.renderForm();
        body.querySelector(`[data-rule="${row.dataset.rule}"] [data-value]`).focus();
        this.edited();
      } else if (row && t.matches('[data-op]')) {
        this.state.rules[row.dataset.rule].op = t.value;
        this.edited();
      }
    });
    body.addEventListener('click', async e => {
      const remove = e.target.closest('[data-remove]');
      const sort = e.target.closest('[data-sort]');
      if (remove) {
        this.state.rules.splice(remove.closest('[data-rule]').dataset.rule, 1);
        this.renderForm();
        this.edited();
        body.querySelector('[data-add]').focus();
      } else if (e.target.closest('[data-add]')) {
        const used = new Set(this.state.rules.map(r => r.metric));
        const metric = Object.keys(ScreenerStocks.METRICS).find(m => !used.has(m)) || 'peRatio';
        this.state.rules.push({ metric, op: 'gt', value: null });
        this.renderForm();
        this.edited();
        body.querySelector('[data-rule]:last-child [data-metric]').focus();
      } else if (sort) {
        const key = sort.dataset.sort;
        const text = ['ticker', 'name', 'sector'].includes(key);
        this.sort = { key, dir: this.sort.key === key ? -this.sort.dir : (text ? 1 : -1) };
        this.renderResults();
        body.querySelector(`[data-sort="${key}"]`).focus();
      } else if (e.target.closest('[data-show-all]')) {
        this.showAll = true;
        this.renderResults();
      } else if (e.target.closest('[data-copy]')) {
        const button = e.target.closest('[data-copy]');
        try {
          await navigator.clipboard.writeText(location.href);
          button.textContent = 'Link copied';
        } catch {
          button.textContent = 'Copy it from the address bar';
        }
        setTimeout(() => { button.textContent = 'Copy link'; }, 2500);
      }
    });
  },

  // The rules no longer match the chosen strategy.
  edited() {
    this.body.querySelector('[data-template]').value = '';
    this.update();
  },

  update({ keepAddress = false } = {}) {
    this.showAll = false;
    const near = this.body.querySelector('[data-near]');
    near.checked = this.state.near;
    near.disabled = this.state.rules.filter(r => r.value != null).length < 2;
    if (!keepAddress) {
      const rules = this.serialize(this.state);
      history.replaceState(history.state, '', `#/personal/screener/build${rules ? `/${rules}` : ''}`);
    }
    this.renderResults();
  },

  renderForm() {
    const groups = {};
    for (const [key, m] of Object.entries(ScreenerStocks.METRICS)) (groups[m.group] ||= []).push([key, m.label]);
    const metricOptions = selected => Object.entries(groups).map(([g, list]) => `
      <optgroup label="${g}">${list.map(([k, label]) => `<option value="${k}"${k === selected ? ' selected' : ''}>${label}</option>`).join('')}</optgroup>`).join('');

    this.body.querySelector('[data-rules]').innerHTML = this.state.rules.map((r, i) => `
      <div class="screener-rule" data-rule="${i}">
        <select data-metric aria-label="Rule ${i + 1}: measure">${metricOptions(r.metric)}</select>
        <select data-op aria-label="Rule ${i + 1}: comparison">
          <option value="gt"${r.op === 'gt' ? ' selected' : ''}>above</option>
          <option value="lt"${r.op === 'lt' ? ' selected' : ''}>below</option>
        </select>
        <span class="screener-rule__value">
          <input type="number" step="any" inputmode="decimal" data-value value="${r.value ?? ''}" aria-label="Rule ${i + 1}: value${this.unit(r.metric).suffix ? ` in ${this.unit(r.metric).suffix}` : ''}">
          <span class="muted">${this.unit(r.metric).suffix}</span>
        </span>
        <button type="button" class="btn screener-rule__remove" data-remove aria-label="Remove rule ${i + 1}">Remove</button>
      </div>`).join('');
    this.body.querySelector('[data-add]').disabled = this.state.rules.length >= this.MAX_RULES;
    this.body.querySelector('[data-sectors]').innerHTML = this.sectors.map(s => `
      <label><input type="checkbox" data-sector value="${screener.escape(s)}"${this.state.excluded.has(s) ? '' : ' checked'}> ${screener.escape(s)}</label>`).join('');
    this.renderSectorSummary();
  },

  renderSectorSummary() {
    const on = this.sectors.filter(s => !this.state.excluded.has(s)).length;
    this.body.querySelector('[data-sector-summary]').textContent =
      on === this.sectors.length ? 'Sectors: all' : `Sectors: ${on} of ${this.sectors.length}`;
  },

  renderResults() {
    const active = this.state.rules.filter(r => r.value != null);
    const count = this.body.querySelector('[data-count]');
    const out = this.body.querySelector('[data-results]');
    if (!active.length) {
      count.textContent = '';
      out.innerHTML = '<div class="screener-empty">Add a rule and give it a value to see matches.</div>';
      return;
    }
    const results = this.run(this.stocks, this.state);
    const full = results.filter(r => r.met === r.total).length;
    const near = results.length - full;
    const unfinished = this.state.rules.length - active.length;
    count.innerHTML = `<strong>${full}</strong> of ${this.stocks.length} stocks ${full === 1 ? 'passes' : 'pass'} ${active.length === 1 ? 'the rule' : `all ${active.length} rules`}`
      + (near ? `, ${near} ${near === 1 ? 'misses' : 'miss'} one` : '')
      + (unfinished ? `. ${unfinished === 1 ? 'One rule has' : `${unfinished} rules have`} no value yet and ${unfinished === 1 ? 'is' : 'are'} ignored` : '') + '.';
    if (!results.length) {
      out.innerHTML = '<div class="screener-empty">No stock passes. Try loosening a rule, or include stocks that miss one.</div>';
      return;
    }

    const metrics = [...new Set(active.map(r => r.metric))];
    const head = (key, label, cls = '') => {
      const on = this.sort.key === key;
      return `<th class="${cls}"${on ? ` aria-sort="${this.sort.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" data-sort="${key}">${label}<span aria-hidden="true">${on ? (this.sort.dir > 0 ? ' ▲' : ' ▼') : ''}</span></button></th>`;
    };
    const rows = this.sorted(results);
    const shown = this.showAll ? rows : rows.slice(0, this.PAGE);
    out.innerHTML = `
      <div class="screener-table-wrap screener-panel" tabindex="0" role="region" aria-label="Matching stocks">
        <table class="screener-table screener-table--sortable">
          <thead><tr>
            ${head('ticker', 'Ticker')}${head('name', 'Name')}${head('sector', 'Sector')}${head('met', 'Rules met')}
            ${metrics.map(m => head(m, ScreenerStocks.METRICS[m].label, 'screener-table__metric')).join('')}
          </tr></thead>
          <tbody>${shown.map(({ stock, met, total }) => `
            <tr>
              <td class="screener-table__ticker">${ScreenerStocks.link(stock.ticker)}</td>
              <td class="screener-table__name">${screener.escape(stock.name)}</td>
              <td class="screener-table__sector">${screener.escape(stock.sector || '—')}</td>
              <td class="screener-table__badge"><span class="screener-badge${met === total ? ' screener-badge--full' : ''}">${met}/${total}</span></td>
              ${metrics.map(m => {
                const ok = active.filter(r => r.metric === m).every(r => this.passes(r, stock));
                return `<td class="screener-table__metric ${ok ? 'is-pass' : 'is-miss'}">${ok ? '' : '<span class="screener-miss" aria-label="Missed rule:">×</span>'}${screener.fmtMetric(stock[m], ScreenerStocks.METRICS[m].format)}</td>`;
              }).join('')}
            </tr>`).join('')}</tbody>
        </table>
      </div>
      ${rows.length > shown.length ? `<button type="button" class="btn screener-builder__more" data-show-all>Show all ${rows.length}</button>` : ''}`;
  },
};
