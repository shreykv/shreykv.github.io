// =============================================================================
// Screener: one page per stock, plus the stock list and navigation that page
// shares with the strategy builder.
// =============================================================================
// Reads the latest week's numbers for every S&P 500 stock (screener_stocks).
// Comparisons are with other S&P 500 companies in the same sector.
// =============================================================================

const ScreenerStocks = {
  // floor: values under it aren't comparable. A loss-making company has a
  // negative P/E, which would otherwise look like the cheapest stock of all.
  METRICS: {
    revenueGrowth1y:  { label: 'Revenue growth (1Y)', format: 'pct', group: 'Growth' },
    revenueGrowth3y:  { label: 'Revenue growth (3Y)', format: 'pct', group: 'Growth', builderOnly: true },
    revenueGrowth5y:  { label: 'Revenue growth (5Y)', format: 'pct', group: 'Growth' },
    earningsGrowth1y: { label: 'Earnings growth (1Y)', format: 'pct', group: 'Growth' },
    earningsGrowth5y: { label: 'Earnings growth (5Y)', format: 'pct', group: 'Growth' },
    roe:              { label: 'Return on equity', format: 'pct', group: 'Profitability' },
    roa:              { label: 'Return on assets', format: 'pct', group: 'Profitability' },
    grossMargin:      { label: 'Gross margin', format: 'pct', group: 'Profitability' },
    operatingMargin:  { label: 'Operating margin', format: 'pct', group: 'Profitability' },
    profitMargin:     { label: 'Net profit margin', format: 'pct', group: 'Profitability' },
    peRatio:          { label: 'P/E', format: 'ratio', group: 'Price', floor: 'positive' },
    forwardPe:        { label: 'Forward P/E', format: 'ratio', group: 'Price', floor: 'positive' },
    pegRatio:         { label: 'PEG', format: 'ratio', group: 'Price', floor: 'positive' },
    priceToBook:      { label: 'Price-to-book', format: 'ratio', group: 'Price', floor: 'positive' },
    priceToSales:     { label: 'Price-to-sales', format: 'ratio', group: 'Price', floor: 'positive' },
    evToEbitda:       { label: 'EV/EBITDA', format: 'ratio', group: 'Price', floor: 'positive' },
    fcfYield:         { label: 'Free cash flow yield', format: 'pct', group: 'Price' },
    dividendYield:    { label: 'Dividend yield', format: 'pct-points', group: 'Price' },
    debtToEquity:     { label: 'Debt/equity', format: 'ratio', group: 'Balance sheet and size', floor: 'nonnegative' },
    currentRatio:     { label: 'Current ratio', format: 'ratio', group: 'Balance sheet and size' },
    freeCashFlow:     { label: 'Free cash flow', format: 'currency-b', group: 'Balance sheet and size' },
    marketCap:        { label: 'Market value', format: 'currency-b', group: 'Balance sheet and size' },
    beta:             { label: 'Beta', format: 'ratio', group: 'Balance sheet and size' },
  },

  GROWTH_NOTE: '5Y growth comes from SEC filings. It’s left blank for companies without five comparable years, such as recent listings and some that sold or spun off a business.',

  PEG_NOTE: 'PEG is forward P/E divided by the growth analysts expect over the next five years. Yahoo no longer provides those forecasts, so the growth rates are the last ones its PEG implied, as of November 23, 2026.',

  _stocks: null,

  // Shared by every screener page. A failed load isn't remembered.
  load() {
    this._stocks ||= api.getScreenerStocks().catch(err => {
      this._stocks = null;
      throw err;
    });
    return this._stocks;
  },

  usable(metric, value) {
    if (value == null || !Number.isFinite(Number(value))) return false;
    const floor = this.METRICS[metric].floor;
    if (floor === 'positive') return value > 0;
    if (floor === 'nonnegative') return value >= 0;
    return true;
  },

  // Where a stock sits among its sector: the median, and the share it beats.
  compare(stock, peers, metric) {
    const value = stock[metric];
    const others = peers
      .filter(p => p.ticker !== stock.ticker && this.usable(metric, p[metric]))
      .map(p => Number(p[metric]));
    if (!others.length) return { median: null, higherThan: null };
    const sorted = others.sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    if (!this.usable(metric, value)) return { median, higherThan: null };
    const below = sorted.filter(v => v < value).length;
    const equal = sorted.filter(v => v === Number(value)).length;
    return { median, higherThan: (below + equal / 2) / sorted.length };
  },

  link(ticker) {
    const t = screener.escape(ticker);
    return `<a class="screener-ticker-link" href="#/personal/screener/stock/${encodeURIComponent(ticker)}">${t}</a>`;
  },

  // ---- Navigation shared by the screener pages ------------------------------

  navHtml(active) {
    const item = (key, href, label) =>
      `<a href="${href}"${active === key ? ' aria-current="page"' : ''}>${label}</a>`;
    return `
      <nav class="screener-nav" aria-label="Screener">
        <div class="screener-nav__links">
          ${item('strategies', '#/personal/screener', 'Strategies')}
          ${item('build', '#/personal/screener/build', 'Build your own')}
        </div>
        <form class="screener-lookup" data-stock-lookup novalidate>
          <input type="search" list="screener-stock-list" placeholder="Look up a stock" aria-label="Look up a stock by ticker or name" autocomplete="off">
          <datalist id="screener-stock-list"></datalist>
          <button type="submit" class="btn">Open</button>
          <p class="screener-lookup__message" role="status"></p>
        </form>
      </nav>`;
  },

  bindNav(root) {
    const form = root.querySelector('[data-stock-lookup]');
    if (!form) return;
    const input = form.querySelector('input');
    const message = form.querySelector('.screener-lookup__message');
    input.addEventListener('focus', async () => {
      const list = form.querySelector('datalist');
      if (list.children.length) return;
      const stocks = await this.load().catch(() => []);
      list.innerHTML = stocks
        .map(s => `<option value="${screener.escape(s.ticker)}">${screener.escape(s.name)}</option>`).join('');
    });
    input.addEventListener('input', () => { message.textContent = ''; });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      try {
        const match = this.search(await this.load(), q);
        if (match) location.hash = `#/personal/screener/stock/${encodeURIComponent(match.ticker)}`;
        else message.textContent = `No S&P 500 stock matches “${q}”.`;
      } catch {
        message.textContent = 'Couldn’t load the stock list. Try again.';
      }
    });
  },

  search(stocks, query) {
    const q = query.trim().toLowerCase();
    const ticker = q.replace('.', '-');
    return stocks.find(s => s.ticker.toLowerCase() === ticker)
      || stocks.find(s => (s.name || '').toLowerCase().startsWith(q))
      || stocks.find(s => (s.name || '').toLowerCase().includes(q))
      || null;
  },

  errorHtml(text) {
    return `
      <div class="screener-error" role="alert">
        <p>${screener.escape(text)}</p>
        <button type="button" class="btn" data-retry>Try again</button>
      </div>`;
  },
};

const screenerStockPage = {
  async init(rawTicker) {
    const root = document.getElementById('screener-content');
    if (!root) return;
    let ticker = rawTicker;
    try { ticker = decodeURIComponent(rawTicker); } catch { /* use it as typed */ }
    ticker = ticker.toUpperCase();

    root.innerHTML = `
      <section class="screener-shell">
        ${ScreenerStocks.navHtml('stock')}
        <div id="screener-stock"><div class="screener-loading">Loading ${screener.escape(ticker)}…</div></div>
      </section>`;
    ScreenerStocks.bindNav(root);
    const body = root.querySelector('#screener-stock');

    try {
      const [stocks, prices, history] = await Promise.all([
        ScreenerStocks.load(),
        api.getScreenerStockPrices(ticker),
        api.getScreenerStockHistory(ticker),
        screener.loadSnapshots(),
      ]);
      const stock = stocks.find(s => s.ticker === ticker);
      if (!stock) {
        body.innerHTML = `
          <h1 class="screener-stock__title">${screener.escape(ticker)}</h1>
          <p class="screener-empty">There’s no stock with this ticker in this week’s S&amp;P 500 list. Try looking it up by name above.</p>`;
        return;
      }
      document.title = `${stock.ticker} — Stock Strategy Screener`;
      body.innerHTML = this.html(stock, stocks, prices, history);
      if (prices.length > 1) await this.drawChart(body, prices);
    } catch (err) {
      console.error('Stock page failed:', err);
      body.innerHTML = ScreenerStocks.errorHtml(`Couldn’t load ${ticker}. Check your connection and try again.`);
      body.querySelector('[data-retry]').addEventListener('click', () => this.init(rawTicker));
    }
  },

  html(stock, stocks, prices, history) {
    const e = v => screener.escape(v);
    const peers = stocks.filter(s => s.sector === stock.sector);
    const week = screener.snapshots.find(s => s.id === stock.snapshotId);
    const facts = [
      ['Price', stock.price == null ? '—' : `$${Number(stock.price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`],
      ['Market value', screener.fmtMetric(stock.marketCap, 'currency-b')],
      ['Sector', e(stock.sector || '—')],
      ['Industry', e(stock.industry || '—')],
    ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');

    return `
      <header class="screener-stock__header">
        <h1 class="screener-stock__title">${e(stock.name || stock.ticker)} <span class="screener-stock__ticker">${e(stock.ticker)}</span></h1>
        <dl class="screener-facts">${facts}</dl>
        <p class="muted screener-stock__date">${week ? `Data from ${screener.formatDate(new Date(week.createdAt))}. ` : ''}Updated weekly, so the price isn’t live.</p>
      </header>
      <h2 class="section-title">Strategies</h2>
      ${this.strategiesHtml(stock, history)}
      <h2 class="section-title">Compared with ${e(stock.sector || 'its sector')}</h2>
      ${this.sectorHtml(stock, peers)}
      <h2 class="section-title">Price</h2>
      ${this.priceHtml(stock, prices)}
      <p class="screener-disclaimer">For educational and personal interest only. Not financial advice. Data comes from Yahoo Finance and SEC filings and may be delayed, incomplete or wrong.</p>`;
  },

  strategiesHtml(stock, history) {
    const weeks = new Set(screener.snapshots.map(s => s.id));
    const weeksIn = {};
    for (const h of history) {
      if (weeks.has(h.snapshotId)) weeksIn[h.strategyKey] = (weeksIn[h.strategyKey] || 0) + 1;
    }
    const order = { qualifies: 0, near: 1, no: 2, excluded: 3 };
    const rows = Screener.STRATEGY_ORDER
      .map(key => ({ key, info: Screener.STRATEGY_INFO[key], ...Screener.evaluate(key, stock) }))
      .sort((a, b) => order[a.status] - order[b.status] || a.missed.length - b.missed.length)
      .map(r => {
        const badge = r.status === 'excluded' ? '<span class="muted">Not screened</span>'
          : `<span class="screener-badge${r.status === 'qualifies' ? ' screener-badge--full' : ''}">${r.total - r.missed.length}/${r.total}</span>`;
        const label = { qualifies: 'Qualifies', near: 'Near miss', no: '', excluded: '' }[r.status];
        const detail = r.status === 'excluded' ? `This strategy leaves out ${screener.escape(stock.sector)}.`
          : r.missed.length ? r.missed.map(c => {
              const m = Screener.METRICS[c.metric];
              const value = stock[c.metric] == null ? 'no data' : screener.fmtMetric(stock[c.metric], m.format);
              return `<li>${screener.escape(c.description)} <span class="muted">(${value})</span></li>`;
            }).join('') : 'None';
        return `
          <tr>
            <th scope="row">${screener.escape(r.info.name)}</th>
            <td class="screener-table__badge">${badge}${label ? ` <span class="screener-stock__status">${label}</span>` : ''}</td>
            <td class="screener-stock__missed">${r.missed.length && r.status !== 'excluded' ? `<ul>${detail}</ul>` : detail}</td>
            <td class="screener-table__metric">${weeksIn[r.key] || 0} of ${weeks.size}</td>
          </tr>`;
      }).join('');
    return `
      <div class="screener-table-wrap screener-panel" tabindex="0" role="region" aria-label="Strategy results">
        <table class="screener-table screener-stock__strategies">
          <thead><tr><th>Strategy</th><th>Rules met</th><th>Rules missed</th><th class="screener-table__metric">Weeks qualified</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  },

  sectorHtml(stock, peers) {
    const groups = {};
    for (const [key, m] of Object.entries(ScreenerStocks.METRICS)) {
      if (!m.builderOnly) (groups[m.group] ||= []).push([key, m]);
    }
    const body = Object.entries(groups).map(([group, metrics]) => `
      <tbody>
        <tr><th colspan="4" scope="colgroup">${group}</th></tr>
        ${metrics.map(([key, m]) => {
          const { median, higherThan } = ScreenerStocks.compare(stock, peers, key);
          const value = stock[key];
          const notComparable = value != null && !ScreenerStocks.usable(key, value);
          const rank = higherThan == null
            ? `<span class="muted">${notComparable ? 'Negative, so not ranked' : 'No data'}</span>`
            : `<span class="screener-rank"><span class="screener-rank__track" aria-hidden="true"><span style="left:${(higherThan * 100).toFixed(1)}%"></span></span>
               <span>Higher than ${Math.round(higherThan * 100)}%</span></span>`;
          return `
            <tr>
              <th scope="row">${m.label}</th>
              <td class="screener-table__metric">${screener.fmtMetric(value, m.format)}</td>
              <td class="screener-table__metric muted">${screener.fmtMetric(median, m.format)}</td>
              <td>${rank}</td>
            </tr>`;
        }).join('')}
      </tbody>`).join('');
    return `
      <div class="screener-table-wrap screener-panel" tabindex="0" role="region" aria-label="Comparison with sector">
        <table class="screener-table screener-compare">
          <thead><tr><th>Measure</th><th class="screener-table__metric">${screener.escape(stock.ticker)}</th><th class="screener-table__metric">Sector median</th><th>Rank in sector</th></tr></thead>
          ${body}
        </table>
      </div>
      <p class="muted screener-stock__note">Compared with ${peers.length - 1} other S&amp;P 500 companies in the sector. Higher isn’t always better: a high P/E means a more expensive stock. ${ScreenerStocks.GROWTH_NOTE} ${ScreenerStocks.PEG_NOTE}</p>`;
  },

  priceHtml(stock, prices) {
    const { fiftyTwoWeekLow: lo, fiftyTwoWeekHigh: hi, price } = stock;
    const money = v => `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const range = lo != null && hi != null && hi > lo && price != null ? `
      <div class="screener-range">
        <span>52-week low<br><strong>${money(lo)}</strong></span>
        <span class="screener-rank__track" aria-hidden="true"><span style="left:${Math.min(100, Math.max(0, (price - lo) / (hi - lo) * 100)).toFixed(1)}%"></span></span>
        <span>52-week high<br><strong>${money(hi)}</strong></span>
      </div>` : '';
    if (prices.length < 2) return `<div class="screener-perf">${range}<p class="muted">No price history saved for this stock yet.</p></div>`;
    const [first, last] = [prices[0], prices[prices.length - 1]];
    const change = last[1] / first[1] - 1;
    const day = d => screener.formatDate(new Date(`${d}T12:00:00`));
    return `
      <div class="screener-perf">
        ${range}
        <p class="screener-perf__range">Weekly closes, ${day(first[0])} to ${day(last[0])}: <strong class="${change >= 0 ? 'is-up' : 'is-down'}">${change >= 0 ? '+' : '−'}${Math.abs(change * 100).toFixed(1)}%</strong>. Adjusted for splits and dividends.</p>
        <div class="screener-perf__chart screener-stock__chart"><canvas role="img" aria-label="Line chart of weekly closing prices. The change over the period is given above."></canvas></div>
      </div>`;
  },

  async drawChart(body, prices) {
    const canvas = body.querySelector('canvas');
    let Chart;
    try { Chart = await ScreenerPerformance.ensureChartJs(); }
    catch { canvas.parentElement.innerHTML = '<p class="muted">Couldn’t load the chart.</p>'; return; }
    if (!canvas.isConnected) return;
    const css = getComputedStyle(body);
    const color = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    const text = color('--muted', '#bbb');
    new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels: prices.map(p => screener.formatDate(new Date(`${p[0]}T12:00:00`))),
        datasets: [{ label: 'Close', data: prices.map(p => p[1]), borderColor: color('--accent', '#6EE7FF'), backgroundColor: color('--accent', '#6EE7FF'), borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0 }],
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: false }, tooltip: { displayColors: false, callbacks: { label: c => `$${c.parsed.y.toLocaleString('en-US', { minimumFractionDigits: 2 })}` } } },
        scales: {
          x: { ticks: { color: text, maxRotation: 0, autoSkip: true, autoSkipPadding: 24 }, grid: { display: false } },
          y: { ticks: { color: text, callback: v => `$${v.toLocaleString('en-US')}` }, grid: { color: color('--border', 'rgba(255,255,255,.1)') } },
        },
      },
    });
  },
};
