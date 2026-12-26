// =============================================================================
// Screener Mini-Site — strategy picks rendered as per-strategy tables.
// =============================================================================
// Each strategy is a collapsible section: its rules, then a table whose columns
// are that strategy's metrics. Stocks that pass every rule qualify; stocks that
// miss one are listed below them as near misses.
// Reads via api.js (anon key, read-only RLS). Performance chart is rendered
// by the separate screener-performance.js module.
// =============================================================================

class Screener {
  constructor() {
    this.latest = null;
    this.error = null;
    this.snapshots = [];
    this.selectedSnapshotId = null;
    this.tickerFilter = '';
    this.openStrategies = new Set();
  }

  async init() {
    const container = document.getElementById('screener-content');
    if (!container) return;

    container.innerHTML = this.renderShell();
    this.bindShellEvents(container);
    await this.loadSnapshots();
    this.renderToolbar();
    await this.loadPicks();
    this.renderStrategies();
    await Promise.all([this.renderChanges(), this.renderPerformance()]);
  }

  bindShellEvents(container) {
    ScreenerStocks.bindNav(container);
    if (container.dataset.screenerBound) return;
    container.dataset.screenerBound = '1';
    container.addEventListener('click', e => {
      if (e.target.closest('[data-screener-retry]')) this.retry();
    });
    container.addEventListener('change', e => {
      if (e.target.id === 'screener-week') {
        // Option values are text; snapshot ids are numbers.
        this.selectedSnapshotId = this.snapshots.find(s => String(s.id) === e.target.value)?.id ?? null;
        this.reloadTables();
      }
    });
    // 'toggle' doesn't bubble, so listen in the capture phase.
    container.addEventListener('toggle', e => {
      const key = e.target.dataset && e.target.dataset.strategy;
      if (!key || this.tickerFilter.trim()) return;
      if (e.target.open) this.openStrategies.add(key);
      else this.openStrategies.delete(key);
    }, true);
    container.addEventListener('input', e => {
      if (e.target.id === 'screener-ticker-filter') {
        this.tickerFilter = e.target.value || '';
        this.renderStrategies();
      }
    });
  }

  async loadSnapshots() {
    try {
      // The engine records why a week can't be trusted. Those weeks have no picks.
      const all = await api.getScreenerSnapshots(104);
      const isGood = s => !(s.metadata?.problems || []).length;
      this.snapshots = this.latestPerDay(all.filter(isGood));
      this.heldBack = all.length && !isGood(all[0]) ? all[0] : null;
      if (!this.selectedSnapshotId && this.snapshots.length) {
        this.selectedSnapshotId = this.snapshots[0].id;
      }
    } catch (err) {
      console.error('Screener snapshots failed:', err);
      this.snapshots = [];
    }
  }

  // Some days were run more than once. Snapshots arrive newest first: keep that one.
  latestPerDay(snapshots) {
    const seen = new Set();
    return snapshots.filter(s => {
      const day = this.formatDate(new Date(s.createdAt));
      if (seen.has(day)) return false;
      seen.add(day);
      return true;
    });
  }

  async loadPicks() {
    try {
      if (this.selectedSnapshotId) {
        this.latest = await api.getScreenerPicksBySnapshotId(this.selectedSnapshotId);
        // Attach snapshot date for meta if picks lack it
        const snap = this.snapshots.find(s => s.id === this.selectedSnapshotId);
        if (snap && this.latest.length && !this.latest[0].snapshotCreatedAt) {
          this.latest.forEach(p => { p.snapshotCreatedAt = snap.createdAt; });
        }
      } else {
        this.latest = await api.getLatestScreenerPicks();
        if (this.latest.length && this.latest[0].snapshotId) {
          this.selectedSnapshotId = this.latest[0].snapshotId;
        }
      }
      this.error = null;
    } catch (err) {
      console.error('Screener load failed:', err);
      this.latest = [];
      this.error = 'Couldn’t load this week’s picks. Check your connection and try again.';
    }
  }

  async reloadTables() {
    const container = document.getElementById('screener-strategies');
    const metaEl = document.getElementById('screener-meta');
    if (container) container.innerHTML = '<div class="screener-loading">Loading…</div>';
    if (metaEl) metaEl.innerHTML = '<span class="muted">Loading picks…</span>';
    await this.loadPicks();
    this.renderStrategies();
    await this.renderChanges();
  }

  async retry() {
    const container = document.getElementById('screener-strategies');
    const metaEl = document.getElementById('screener-meta');
    if (container) container.innerHTML = '<div class="screener-loading">Loading…</div>';
    if (metaEl) metaEl.innerHTML = '<span class="muted">Loading latest picks…</span>';
    await this.loadSnapshots();
    this.renderToolbar();
    await this.loadPicks();
    this.renderStrategies();
    await Promise.all([this.renderChanges(), this.renderPerformance()]);
  }

  // ==========================================================================
  // Strategy rules. Keep in sync with strategies.py in the engine, which decides
  // who is listed; these copies colour each cell pass or miss.
  // op: '>' above ideal; 'between' lo < v < hi; 'from' lo <= v < hi.
  // `metric` is the camelCase column name api.js produces.
  // ==========================================================================

  // format: 'pct' = x*100 + %; 'pct-points' = already a percentage (Yahoo reports
  // a 2% dividend yield as 2.0); 'ratio' = 2 decimals; 'currency-b' = $X.XXB/M.
  static METRICS = {
    revenueGrowth5y: { label: 'Rev growth 5Y', format: 'pct' },
    revenueGrowth3y: { label: 'Rev growth 3Y', format: 'pct' },
    revenueGrowth1y: { label: 'Rev growth 1Y', format: 'pct' },
    earningsGrowth1y: { label: 'EPS growth 1Y', format: 'pct' },
    earningsGrowth5y: { label: 'Earnings growth 5Y', format: 'pct' },
    roe: { label: 'ROE', format: 'pct' },
    debtToEquity: { label: 'D/E', format: 'ratio' },
    freeCashFlow: { label: 'Free cash flow', format: 'currency-b' },
    pegRatio: { label: 'PEG', format: 'ratio' },
    peRatio: { label: 'P/E', format: 'ratio' },
    priceToBook: { label: 'P/B', format: 'ratio' },
    priceToSales: { label: 'P/S', format: 'ratio' },
    dividendYield: { label: 'Div yield', format: 'pct-points' },
  };

  static STRATEGY_INFO = {
    lower_risk: {
      name: 'Lower Risk',
      subtitle: 'Steady growers with strong balance sheets at a low price',
      summary: 'Growing, profitable companies with modest debt, priced low for the growth on offer.',
      excludesSectors: true,
      criteria: [
        { metric: 'revenueGrowth5y', op: '>', ideal: 0.5, description: 'Revenue growth (5Y) above 50%' },
        { metric: 'revenueGrowth1y', op: '>', ideal: 0.05, description: 'Revenue growth (1Y) above 5%' },
        { metric: 'earningsGrowth1y', op: '>', ideal: 0.05, description: 'Earnings growth (1Y) above 5%' },
        { metric: 'roe', op: '>', ideal: 0.15, description: 'ROE above 15%' },
        { metric: 'debtToEquity', op: 'from', ideal: [0, 1], description: 'Debt/equity below 1.0' },
        { metric: 'freeCashFlow', op: '>', ideal: 0, description: 'Positive free cash flow' },
        { metric: 'pegRatio', op: 'between', ideal: [0, 1], description: 'PEG between 0 and 1.0' },
      ],
    },
    balanced_risk: {
      name: 'Balanced Risk',
      subtitle: 'Quality growth at a fair-to-low price',
      summary: 'The same quality bar as Lower Risk, with more room on price.',
      excludesSectors: true,
      criteria: [
        { metric: 'revenueGrowth5y', op: '>', ideal: 0.5, description: 'Revenue growth (5Y) above 50%' },
        { metric: 'revenueGrowth1y', op: '>', ideal: 0.05, description: 'Revenue growth (1Y) above 5%' },
        { metric: 'earningsGrowth5y', op: '>', ideal: 0.1, description: 'Earnings growth (5Y) above 10%' },
        { metric: 'roe', op: '>', ideal: 0.15, description: 'ROE above 15%' },
        { metric: 'debtToEquity', op: 'from', ideal: [0, 1], description: 'Debt/equity below 1.0' },
        { metric: 'freeCashFlow', op: '>', ideal: 0, description: 'Positive free cash flow' },
        { metric: 'pegRatio', op: 'between', ideal: [0, 2], description: 'PEG between 0 and 2.0' },
      ],
    },
    high_growth: {
      name: 'High Growth',
      subtitle: 'Very fast growers at a fair price',
      summary: 'Revenue has at least doubled and is still climbing quickly. Debt is allowed, so risk is higher.',
      excludesSectors: true,
      criteria: [
        { metric: 'revenueGrowth5y', op: '>', ideal: 1, description: 'Revenue growth (5Y) above 100%' },
        { metric: 'revenueGrowth1y', op: '>', ideal: 0.2, description: 'Revenue growth (1Y) above 20%' },
        { metric: 'debtToEquity', op: 'from', ideal: [0, 5], description: 'Debt/equity below 5.0' },
        { metric: 'pegRatio', op: 'between', ideal: [0, 2], description: 'PEG between 0 and 2.0' },
      ],
    },
    buffett: {
      name: 'Value Investing',
      subtitle: 'Good businesses at a reasonable price',
      summary: 'Profitable, lightly indebted dividend payers that aren\'t expensive on earnings or book value.',
      criteria: [
        { metric: 'peRatio', op: 'between', ideal: [0, 25], description: 'P/E between 0 and 25' },
        { metric: 'priceToBook', op: 'between', ideal: [0, 5], description: 'P/B between 0 and 5' },
        { metric: 'roe', op: '>', ideal: 0.2, description: 'ROE above 20%' },
        { metric: 'debtToEquity', op: 'from', ideal: [0, 0.5], description: 'Debt/equity below 0.5' },
        { metric: 'freeCashFlow', op: '>', ideal: 0, description: 'Positive free cash flow' },
        { metric: 'dividendYield', op: '>', ideal: 0, description: 'Pays a dividend' },
        { metric: 'revenueGrowth5y', op: '>', ideal: 0.2, description: 'Revenue growth (5Y) above 20%' },
      ],
    },
    defensive: {
      name: 'Defensive Value',
      subtitle: 'Cheap, low-debt dividend payers',
      summary: 'A margin-of-safety screen in the Graham tradition. Few large companies pass.',
      criteria: [
        { metric: 'peRatio', op: 'between', ideal: [0, 10], description: 'P/E between 0 and 10' },
        { metric: 'priceToBook', op: 'between', ideal: [0, 1], description: 'P/B between 0 and 1' },
        { metric: 'debtToEquity', op: 'from', ideal: [0, 0.5], description: 'Debt/equity below 0.5' },
        { metric: 'dividendYield', op: '>', ideal: 2, description: 'Dividend yield above 2%' },
      ],
    },
    garp: {
      name: 'Growth at a Reasonable Price',
      subtitle: 'Growth without the premium',
      summary: 'Growing earnings and revenue, with a P/E that is neither distressed nor stretched.',
      criteria: [
        { metric: 'revenueGrowth3y', op: '>', ideal: 0.2, description: 'Revenue growth (3Y) above 20%' },
        { metric: 'earningsGrowth1y', op: '>', ideal: 0.1, description: 'Earnings growth (1Y) above 10%' },
        { metric: 'pegRatio', op: 'between', ideal: [0, 1], description: 'PEG between 0 and 1.0' },
        { metric: 'peRatio', op: 'between', ideal: [10, 30], description: 'P/E between 10 and 30' },
      ],
    },
    growth: {
      name: 'Growth Investing',
      subtitle: 'Sustained growth with high returns on equity',
      summary: 'Growth across one, three and five years. Price isn\'t tested, so these can be expensive.',
      criteria: [
        { metric: 'earningsGrowth1y', op: '>', ideal: 0.15, description: 'Earnings growth (1Y) above 15%' },
        { metric: 'revenueGrowth1y', op: '>', ideal: 0.1, description: 'Revenue growth (1Y) above 10%' },
        { metric: 'revenueGrowth3y', op: '>', ideal: 0.4, description: 'Revenue growth (3Y) above 40%' },
        { metric: 'revenueGrowth5y', op: '>', ideal: 0.75, description: 'Revenue growth (5Y) above 75%' },
        { metric: 'roe', op: '>', ideal: 0.2, description: 'ROE above 20%' },
      ],
    },
    contrarian: {
      name: 'Contrarian',
      subtitle: 'Out-of-favour companies that still earn well',
      summary: 'Low expectations in the price, but solid returns on equity and a dividend while you wait.',
      criteria: [
        { metric: 'peRatio', op: 'between', ideal: [0, 12], description: 'P/E between 0 and 12' },
        { metric: 'dividendYield', op: '>', ideal: 3, description: 'Dividend yield above 3%' },
        { metric: 'roe', op: '>', ideal: 0.15, description: 'ROE above 15%' },
      ],
    },
    low_ps: {
      name: 'Low Price-to-Sales',
      subtitle: 'Growing revenue the market prices cheaply',
      summary: 'Looks at sales instead of earnings, which can surface companies with temporarily thin margins.',
      criteria: [
        { metric: 'priceToSales', op: 'between', ideal: [0, 1], description: 'P/S between 0 and 1' },
        { metric: 'revenueGrowth1y', op: '>', ideal: 0.05, description: 'Revenue growth (1Y) above 5%' },
        { metric: 'revenueGrowth3y', op: '>', ideal: 0.25, description: 'Revenue growth (3Y) above 25%' },
      ],
    },
    deep_value: {
      name: 'Deep Value',
      subtitle: 'Priced below book value, with cash coming in',
      summary: 'Trades for less than its net assets while generating cash and carrying little debt.',
      criteria: [
        { metric: 'priceToBook', op: 'between', ideal: [0, 1], description: 'P/B between 0 and 1' },
        { metric: 'freeCashFlow', op: '>', ideal: 0, description: 'Positive free cash flow' },
        { metric: 'debtToEquity', op: 'from', ideal: [0, 0.5], description: 'Debt/equity below 0.5' },
      ],
    },
  };

  static STALE_AFTER_DAYS = 10;

  // Sectors left out by strategies marked excludesSectors.
  static EXCLUDED_SECTORS = ['Financial Services', 'Basic Materials', 'Energy', 'Utilities', 'Real Estate'];

  static STRATEGY_ORDER = Object.keys(Screener.STRATEGY_INFO);

  static passes(rule, value) {
    if (value == null || !Number.isFinite(Number(value))) return false;
    const v = Number(value);
    if (rule.op === '>') return v > rule.ideal;
    const [lo, hi] = rule.ideal;
    return (rule.op === 'from' ? v >= lo : v > lo) && v < hi;
  }

  // How one stock does against one strategy.
  static evaluate(key, stock) {
    const info = Screener.STRATEGY_INFO[key];
    const total = info.criteria.length;
    if (info.excludesSectors && Screener.EXCLUDED_SECTORS.includes(stock.sector)) {
      return { status: 'excluded', missed: info.criteria, total };
    }
    const missed = info.criteria.filter(c => !Screener.passes(c, stock[c.metric]));
    return { status: ['qualifies', 'near'][missed.length] || 'no', missed, total };
  }

  // Who started or stopped qualifying between two weeks, and the rule that
  // decided it when the stock was one rule away on the other side.
  static diffWeeks(before, after) {
    const index = picks => new Map(picks.map(p => [`${p.strategyKey}|${p.ticker}`, p]));
    const qualifies = p => Boolean(p) && p.criteriaMet === p.criteriaTotal;
    const [old, now] = [index(before), index(after)];
    const changes = [];
    for (const id of new Set([...old.keys(), ...now.keys()])) {
      const [a, b] = [old.get(id), now.get(id)];
      if (qualifies(a) === qualifies(b)) continue;
      const joined = qualifies(b);
      const pick = b || a;
      const nearMiss = joined ? a : b;
      const rule = nearMiss && Screener.STRATEGY_INFO[pick.strategyKey]?.criteria
        .find(c => !Screener.passes(c, nearMiss[c.metric]));
      changes.push({
        joined, ticker: pick.ticker, name: pick.name, strategyKey: pick.strategyKey,
        rule: rule || null, from: rule ? a[rule.metric] : null, to: rule ? b[rule.metric] : null,
      });
    }
    const order = c => Screener.STRATEGY_ORDER.indexOf(c.strategyKey);
    return changes
      .filter(c => order(c) >= 0)
      .sort((x, y) => order(x) - order(y) || x.ticker.localeCompare(y.ticker));
  }

  // ==========================================================================
  // Rendering
  // ==========================================================================

  renderShell() {
    return `
      <section class="screener-shell">
        ${ScreenerStocks.navHtml('strategies')}
        <header class="screener-header">
          <h1>Strategy Screener</h1>
          <p class="muted">
            S&amp;P 500 stocks checked every week against ten rule-based strategies. A starting point for research, not a buy list.
          </p>
          <div id="screener-notice" role="status"></div>
          <div class="screener-toolbar" id="screener-toolbar"></div>
          <div class="screener-meta" id="screener-meta" role="status">
            <span class="muted">Loading latest picks…</span>
          </div>
        </header>

        <div id="screener-changes"></div>

        <div id="screener-strategies">
          <div class="screener-loading">Loading…</div>
        </div>

        <h2 class="section-title" style="margin-top:36px">Performance vs S&amp;P 500</h2>
        <div id="screener-performance">
          <div class="screener-placeholder">
            Loading performance…
          </div>
        </div>

        <h2 class="section-title" style="margin-top:36px">Methodology</h2>
        <div class="screener-methodology">
          <p class="muted">
            Fundamentals are pulled weekly from Yahoo Finance via the open-source
            <code>yfinance</code> library, and three- and five-year growth comes from
            companies' SEC filings. Every S&amp;P 500 stock is checked against each
            strategy's rules. A stock <strong>qualifies</strong> when it passes every
            rule. Stocks that miss exactly one are listed as <strong>near misses</strong>,
            with the missed rule marked. Missing data counts as a miss. If too much of a
            week's data is missing, or a figure suddenly seems to measure something else,
            that week is held back instead of published.
          </p>
          <p class="muted">
            <strong>PEG changed in November 2026.</strong> PEG is P/E divided by yearly
            earnings growth. Through the November 23 update, Yahoo's figure used analysts'
            growth forecasts. Since November 30, it appears to use actual growth over the
            past five years. That changed the picks for Lower Risk, Balanced Risk, High
            Growth and Growth at a Reasonable Price, so their results from before and
            after the change aren't directly comparable.
          </p>
          <p class="muted">
            The screener engine is a Python program that GitHub Actions runs every week,
            before Monday's market open. It saves the results to Supabase Postgres, and
            this page reads them via the Supabase REST API. Source code:
            <a href="https://github.com/shreykv" target="_blank" rel="noopener" style="color:var(--accent)">github.com/shreykv</a>.
          </p>
        </div>

        <p class="screener-disclaimer">
          For educational and personal interest only. Not financial advice. Data may be
          delayed, incomplete, or contain errors. 5Y growth is left blank for companies
          without five comparable years, such as recent listings and some that sold or
          spun off a business.
        </p>
      </section>
    `;
  }

  // Says so when the newest results aren't this week's.
  renderNotice() {
    const el = document.getElementById('screener-notice');
    const latest = this.snapshots[0];
    if (!el || !latest) return;
    const days = Math.floor((Date.now() - new Date(latest.createdAt)) / 86400000);
    const shown = this.formatDate(new Date(latest.createdAt));
    let text = '';
    if (this.heldBack) {
      text = `The ${this.formatDate(new Date(this.heldBack.createdAt))} update was held back because its source data looked incomplete or inconsistent. The latest reliable results are from ${shown}.`;
    } else if (days > Screener.STALE_AFTER_DAYS) {
      text = `The weekly update is late. These results are ${days} days old.`;
    }
    el.innerHTML = text ? `<p class="screener-notice">${this.escape(text)}</p>` : '';
  }

  async renderChanges() {
    const el = document.getElementById('screener-changes');
    if (!el) return;
    const weekId = this.selectedSnapshotId;
    const at = this.snapshots.findIndex(s => s.id === weekId);
    const previous = this.snapshots[at + 1];
    if (at < 0 || !previous || this.error || !(this.latest || []).length) {
      el.innerHTML = '';
      return;
    }
    let before;
    try {
      before = await api.getScreenerPicksBySnapshotId(previous.id);
    } catch (err) {
      console.error('Weekly changes failed:', err);
      el.innerHTML = '';
      return;
    }
    if (weekId !== this.selectedSnapshotId || !el.isConnected) return;   // moved on while loading

    const changes = Screener.diffWeeks(before, this.latest);
    const since = this.formatDate(new Date(previous.createdAt));
    const column = (title, list) => {
      const items = list.map(c => this.renderChange(c));
      const SHOWN = 6;
      return `
        <div>
          <h3>${title} <span class="muted">${list.length}</span></h3>
          ${items.length ? `<ul>${items.slice(0, SHOWN).join('')}</ul>` : '<p class="muted">None</p>'}
          ${items.length > SHOWN ? `<details><summary>${items.length - SHOWN} more</summary><ul>${items.slice(SHOWN).join('')}</ul></details>` : ''}
        </div>`;
    };
    el.innerHTML = `
      <section class="screener-changes" aria-labelledby="screener-changes-title">
        <h2 id="screener-changes-title">What changed since ${since}</h2>
        ${changes.length ? `<div class="screener-changes__columns">
          ${column('Now qualify', changes.filter(c => c.joined))}
          ${column('No longer qualify', changes.filter(c => !c.joined))}
        </div>` : '<p class="muted">The same stocks qualify as before.</p>'}
      </section>`;
  }

  renderChange(c) {
    let why = c.joined ? 'Was more than one rule away' : 'Now more than one rule away';
    if (c.rule) {
      const format = Screener.METRICS[c.rule.metric].format;
      const show = v => (v == null ? 'no data' : this.fmtMetric(v, format));
      why = `${this.escape(c.rule.description)}: ${show(c.from)} → ${show(c.to)}`;
    }
    return `
      <li>
        <span class="screener-changes__stock">${ScreenerStocks.link(c.ticker)} ${this.escape(c.name || '')}</span>
        <span class="screener-changes__strategy">${this.escape(Screener.STRATEGY_INFO[c.strategyKey].name)}</span>
        <span class="screener-changes__why">${why}</span>
      </li>`;
  }

  renderToolbar() {
    this.renderNotice();
    const toolbar = document.getElementById('screener-toolbar');
    if (!toolbar) return;

    const weekOptions = this.snapshots.length
      ? this.snapshots.map(s => {
          const label = this.formatDate(new Date(s.createdAt));
          const selected = s.id === this.selectedSnapshotId ? ' selected' : '';
          return `<option value="${this.escape(s.id)}"${selected}>${label}</option>`;
        }).join('')
      : '<option value="">No snapshots yet</option>';

    toolbar.innerHTML = `
      <label class="screener-toolbar__field">
        <span class="screener-toolbar__label">Week</span>
        <select id="screener-week" ${this.snapshots.length ? '' : 'disabled'}>
          ${weekOptions}
        </select>
      </label>
      <label class="screener-toolbar__field screener-toolbar__field--grow">
        <span class="screener-toolbar__label">Filter</span>
        <input
          type="search"
          id="screener-ticker-filter"
          placeholder="Ticker or company name"
          value="${this.escape(this.tickerFilter)}"
          autocomplete="off"
        >
      </label>
    `;
  }

  filteredPicks() {
    const picks = this.latest || [];
    const q = this.tickerFilter.trim().toLowerCase();
    if (!q) return picks;
    return picks.filter(p => {
      const ticker = String(p.ticker || '').toLowerCase();
      const name = String(p.name || '').toLowerCase();
      return ticker.includes(q) || name.includes(q);
    });
  }

  renderStrategies() {
    const container = document.getElementById('screener-strategies');
    const metaEl = document.getElementById('screener-meta');
    if (!container) return;

    const allPicks = this.latest || [];
    if (!this.error && allPicks.length && !allPicks.some(p => Screener.STRATEGY_INFO[p.strategyKey])) {
      console.error('Screener picks are missing strategy keys:', allPicks[0]);
      this.error = 'This week’s picks loaded without their strategy labels, so they can’t be sorted into tables.';
    }

    if (this.error) {
      container.innerHTML = `
        <div class="screener-error" role="alert">
          <p>${this.escape(this.error)}</p>
          <button type="button" class="btn" data-screener-retry>Try again</button>
        </div>`;
      metaEl.innerHTML = '<span class="muted">Latest snapshot unavailable</span>';
      return;
    }

    if (allPicks.length === 0) {
      container.innerHTML = `
        <div class="screener-empty">
          ${this.snapshots.length ? 'No results were saved for this week. Pick another week above.' : 'No weekly results yet.'}
        </div>
      `;
      metaEl.innerHTML = '<span class="muted">No results for this week</span>';
      return;
    }

    const picks = this.filteredPicks();

    // Group by strategy and sort each group by rank ascending
    const byStrategy = {};
    for (const p of picks) {
      (byStrategy[p.strategyKey] ||= []).push(p);
    }
    for (const k of Object.keys(byStrategy)) {
      byStrategy[k].sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));
    }

    // Meta strip
    const snap = this.snapshots.find(s => s.id === this.selectedSnapshotId);
    const rawDate = snap?.createdAt || allPicks[0].snapshotCreatedAt;
    const dt = new Date(rawDate);
    const updated = isNaN(dt) ? 'Unknown' : this.formatDate(dt);
    const filterNote = this.tickerFilter.trim()
      ? `<span class="muted">·</span><span>Showing ${picks.length} of ${allPicks.length}</span>`
      : '';
    metaEl.innerHTML = `
      <span><strong>Snapshot:</strong> ${updated}</span>
      <span class="muted">·</span>
      <span><strong>Universe:</strong> S&amp;P 500</span>
      <span class="muted">·</span>
      <span><strong>Cadence:</strong> Weekly</span>
      ${filterNote}
    `;

    if (picks.length === 0) {
      container.innerHTML = `
        <div class="screener-empty">
          No tickers match “${this.escape(this.tickerFilter.trim())}” in this week’s snapshot.
        </div>
      `;
      return;
    }

    container.innerHTML = Screener.STRATEGY_ORDER
      .map(key => this.renderStrategySection(key, byStrategy[key] || [], allPicks.filter(p => p.strategyKey === key).length))
      .join('');
  }

  renderStrategySection(key, picks, unfilteredCount) {
    const info = Screener.STRATEGY_INFO[key];
    const filtering = Boolean(this.tickerFilter.trim());
    const qualifying = picks.filter(p => p.criteriaMet === p.criteriaTotal).length;
    const nearMisses = picks.length - qualifying;

    let body;
    if (picks.length) body = this.renderPicksTable(info, picks);
    else if (unfilteredCount) body = '<p class="screener-strategy__empty">No matches for this filter.</p>';
    else body = '<p class="screener-strategy__empty">No stock came within one rule of qualifying this week.</p>';

    const open = filtering ? picks.length > 0 : this.openStrategies.has(key);
    const rules = info.criteria.map(c => `<li>${this.escape(c.description)}</li>`).join('');

    return `
      <details class="screener-strategy" data-strategy="${key}"${open ? ' open' : ''}>
        <summary class="screener-strategy__header">
          <span class="screener-strategy__title">
            <span class="screener-strategy__name" role="heading" aria-level="2">${this.escape(info.name)}</span>
            <span class="screener-strategy__subtitle">${this.escape(info.subtitle)}</span>
          </span>
          <span class="screener-strategy__counts">
            <span><strong>${qualifying}</strong> ${qualifying === 1 ? 'qualifies' : 'qualify'}</span>
            <span class="muted">${nearMisses} near ${nearMisses === 1 ? 'miss' : 'misses'}</span>
          </span>
        </summary>
        <div class="screener-strategy__about">
          <p class="screener-strategy__summary">${this.escape(info.summary)}</p>
          <ul class="screener-strategy__rules">${rules}</ul>
          ${info.excludesSectors ? '<p class="screener-strategy__summary">Leaves out Financial Services, Basic Materials, Energy, Utilities and Real Estate.</p>' : ''}
        </div>
        ${body}
      </details>
    `;
  }

  renderPicksTable(info, picks) {
    const metricHeaders = info.criteria
      .map(c => `<th class="screener-table__metric" title="${this.escape(c.description)}">${this.escape(Screener.METRICS[c.metric].label)}</th>`)
      .join('');

    const rowsHtml = picks.map(p => {
      const full = p.criteriaMet === p.criteriaTotal;
      const metricCells = info.criteria.map(c => {
        const value = this.fmtMetric(p[c.metric], Screener.METRICS[c.metric].format);
        return Screener.passes(c, p[c.metric])
          ? `<td class="screener-table__metric is-pass">${value}</td>`
          : `<td class="screener-table__metric is-miss" title="Misses: ${this.escape(c.description)}"><span class="screener-miss" aria-label="Missed rule:">×</span>${value}</td>`;
      }).join('');

      return `
        <tr>
          <td class="screener-table__ticker">${ScreenerStocks.link(p.ticker)}</td>
          <td class="screener-table__name">${this.escape(p.name || '')}</td>
          <td class="screener-table__sector">${this.escape(p.sector || '—')}</td>
          <td class="screener-table__badge"><span class="screener-badge${full ? ' screener-badge--full' : ''}">${p.criteriaMet ?? '—'}/${p.criteriaTotal ?? '—'}</span></td>
          ${metricCells}
        </tr>
      `;
    }).join('');

    return `
      <div class="screener-table-wrap" tabindex="0" role="region" aria-label="${this.escape(info.name)} stocks">
        <table class="screener-table">
          <thead>
            <tr>
              <th class="screener-table__ticker">Ticker</th>
              <th class="screener-table__name">Name</th>
              <th class="screener-table__sector">Sector</th>
              <th class="screener-table__badge">Rules met</th>
              ${metricHeaders}
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  // ==========================================================================
  // Performance chart — delegated to screener-performance.js
  // ==========================================================================

  async renderPerformance() {
    const el = document.getElementById('screener-performance');
    if (!el || !window.ScreenerPerformance) return;
    await window.ScreenerPerformance.init(el, {
      getSnapshots: ()      => api.getScreenerSnapshots(500),
      getPicks:     ()      => api.getQualifyingScreenerPicks(),
      getPrices:    (dates) => api.getScreenerPricesOn(dates),
    }, {
      strategies: Screener.STRATEGY_ORDER.map(key => ({ key, name: Screener.STRATEGY_INFO[key].name })),
    });
  }

  // ==========================================================================
  // Formatters & helpers
  // ==========================================================================

  fmtMetric(value, format) {
    if (value == null || (typeof value === 'number' && !isFinite(value))) {
      return '<span class="muted">—</span>';
    }
    const v = Number(value);
    if (!isFinite(v)) return '<span class="muted">—</span>';

    switch (format) {
      case 'pct':
        return (v * 100).toFixed(1) + '%';
      case 'pct-points':
        return v.toFixed(2) + '%';
      case 'ratio':
        return v.toFixed(2);
      case 'ratio1':
        return v.toFixed(1);
      case 'currency-b': {
        const abs = Math.abs(v);
        const sign = v < 0 ? '-' : '';
        if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
        if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
        if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
        return `${sign}$${abs.toLocaleString()}`;
      }
      default:
        return String(value);
    }
  }

  formatDate(d) {
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  escape(str) {
    return String(str ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }
}

// Export module instance (matches the gymLog / tournament / counter pattern)
const screener = new Screener();
