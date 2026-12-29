/* =============================================================================
 * screener-performance.js
 * "Performance vs S&P 500" for the screener mini-site.
 *
 * MODEL: one equal-weighted index per strategy
 *   - At each weekly snapshot the index holds every stock that fully qualifies,
 *     in equal amounts. Near misses are never held.
 *   - It earns the average return of those stocks until the next snapshot, then
 *     resets to that week's qualifiers. With none, it sits in cash (0%).
 *   - S&P 500 is SPY bought at the first snapshot and held.
 *   - Prices are adjusted for splits and dividends on both sides.
 *
 * A snapshot where no strategy has a single qualifier is a failed data run, not
 * a market event. It's skipped, so holdings carry over instead of being "sold".
 *
 * Returns are decimals (0.1 == +10%).
 * ============================================================================= */

(function (global) {
  'use strict';

  const BENCHMARK = 'SPY';
  const PRICE_LOOKBACK_DAYS = 5;
  const FEATURED = ['lower_risk', 'balanced_risk', 'buffett'];
  // Weeks before this were re-run later with the current rules.
  const LIVE_SINCE = '2027-01-04';

  const isoDay = v => String(v).slice(0, 10);
  const daysBetween = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);

  /* Latest close on or before `date`, at most PRICE_LOOKBACK_DAYS old. */
  function makePriceLookup(rows) {
    const byTicker = new Map();
    for (const r of rows) {
      const close = Number(r.close);
      if (!(close > 0)) continue;
      if (!byTicker.has(r.ticker)) byTicker.set(r.ticker, []);
      byTicker.get(r.ticker).push([isoDay(r.date), close]);
    }
    for (const list of byTicker.values()) list.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    return (ticker, date) => {
      const list = byTicker.get(ticker) || [];
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i][0] <= date) {
          return daysBetween(date, list[i][0]) <= PRICE_LOOKBACK_DAYS ? list[i][1] : null;
        }
      }
      return null;
    };
  }

  function median(values) {
    if (!values.length) return null;
    const s = [...values].sort((a, b) => a - b);
    const mid = s.length >> 1;
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  /* snapshots: [{id, createdAt}], picks: [{snapshotId, strategyKey, ticker}]
   * (qualifiers only), prices: [{ticker, date, close}]. */
  function computePerformance(snapshots, picks, prices, strategyKeys) {
    const holdings = new Map();   // snapshotId -> strategyKey -> [tickers]
    for (const p of picks) {
      if (!holdings.has(p.snapshotId)) holdings.set(p.snapshotId, {});
      const bySnap = holdings.get(p.snapshotId);
      (bySnap[p.strategyKey] ||= []).push(p.ticker);
    }

    // Last usable run per day, oldest first.
    const byDay = new Map();
    [...snapshots]
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
      .filter(s => holdings.has(s.id))
      .forEach(s => byDay.set(isoDay(s.createdAt), s));
    const priceAt = makePriceLookup(prices);
    const weeks = [...byDay].map(([date, s]) => ({ date, id: s.id }))
      .filter(w => priceAt(BENCHMARK, w.date) != null);

    const dates = weeks.map(w => w.date);
    const benchmark = dates.map(d => priceAt(BENCHMARK, d) / priceAt(BENCHMARK, dates[0]) - 1);
    const strategies = {};

    for (const key of strategyKeys) {
      let level = 1;
      const series = weeks.length ? [0] : [];
      const perStock = new Map();   // ticker -> growth while held, and SPY's over the same weeks
      let missingPrices = 0;

      for (let i = 1; i < weeks.length; i++) {
        const from = weeks[i - 1], to = weeks[i];
        const spy = priceAt(BENCHMARK, to.date) / priceAt(BENCHMARK, from.date);
        const growth = [];
        for (const ticker of holdings.get(from.id)[key] || []) {
          const start = priceAt(ticker, from.date), end = priceAt(ticker, to.date);
          if (start == null || end == null) { missingPrices++; continue; }
          growth.push(end / start);
          const held = perStock.get(ticker) || { stock: 1, spy: 1 };
          perStock.set(ticker, { stock: held.stock * end / start, spy: held.spy * spy });
        }
        if (growth.length) level *= growth.reduce((a, b) => a + b, 0) / growth.length;
        series.push(level - 1);
      }

      const held = [...perStock.values()];
      const last = weeks[weeks.length - 1];
      strategies[key] = {
        series,
        total: level - 1,
        stocksHeld: held.length,
        beatBenchmark: held.filter(h => h.stock > h.spy).length,
        medianStock: median(held.map(h => h.stock - 1)),
        holdingNow: last ? (holdings.get(last.id)[key] || []).length : 0,
        missingPrices,
      };
    }
    return { ready: weeks.length >= 2, dates, benchmark, strategies };
  }

  /* ---- Rendering --------------------------------------------------------- */

  const pct = v => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`);
  const tone = v => (v == null ? '' : v >= 0 ? 'is-up' : 'is-down');
  const day = iso => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  function ensureChartJs() {
    if (global.Chart) return Promise.resolve(global.Chart);
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js';
      s.onload = () => resolve(global.Chart);
      s.onerror = () => reject(new Error('chart library failed to load'));
      document.head.appendChild(s);
    });
  }

  function methodologyHtml(perf) {
    return `
      <details class="screener-perf__methodology">
        <summary>How this is calculated</summary>
        <p>Each strategy is an equal-weighted index. At every weekly snapshot it holds all the
        stocks that qualify, in equal amounts, and earns their average return until the next
        snapshot. Weeks with no qualifiers count as cash. Near misses are never held.</p>
        <p>The S&amp;P 500 figure is the SPY fund bought on ${day(perf.dates[0])} and held. Both sides
        include dividends and are adjusted for splits. Trading costs and taxes aren't included.</p>
        <p>“Beat the S&amp;P 500” compares each stock with SPY over the weeks that stock was held.
        “Typical stock” is the median return, which a few big winners can't pull up.</p>
        <p><strong>Weeks before ${day(LIVE_SINCE)} are a backtest.</strong> They were re-run later with
        the current rules on data saved at the time, with some gaps filled from annual reports.
        The universe is the S&amp;P 500 as it stood when each week was saved.</p>
      </details>`;
  }

  async function render(container, perf, strategies) {
    if (!perf.ready) {
      container.innerHTML = '<div class="screener-placeholder">Performance appears once two weekly snapshots have been saved.</div>';
      return;
    }
    const bench = perf.benchmark[perf.benchmark.length - 1];
    const rows = strategies.map(({ key, name }) => {
      const s = perf.strategies[key];
      const diff = s.total - bench;
      return `
        <tr>
          <th scope="row">${name}</th>
          <td class="${tone(s.total)}">${pct(s.total)}</td>
          <td class="${tone(diff)}">${pct(diff)}</td>
          <td>${s.stocksHeld ? `${s.beatBenchmark} of ${s.stocksHeld}` : '—'}</td>
          <td class="${tone(s.medianStock)}">${pct(s.medianStock)}</td>
          <td>${s.holdingNow}</td>
        </tr>`;
    }).join('');

    container.innerHTML = `
      <div class="screener-perf">
        <p class="screener-perf__range">${day(perf.dates[0])} to ${day(perf.dates[perf.dates.length - 1])}. S&amp;P 500 over the same period: <strong class="${tone(bench)}">${pct(bench)}</strong></p>
        <div class="screener-table-wrap" tabindex="0" role="region" aria-label="Performance by strategy">
          <table class="screener-table screener-perf__table">
            <thead><tr><th>Strategy</th><th>Return</th><th>vs S&amp;P 500</th><th>Beat the S&amp;P 500</th><th>Typical stock</th><th>Holding now</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <label class="screener-toolbar__field screener-perf__pick">
          <span class="screener-toolbar__label">Chart</span>
          <select>
            <option value="">Lower Risk, Balanced Risk and Value</option>
            ${strategies.map(s => `<option value="${s.key}">${s.name}</option>`).join('')}
          </select>
        </label>
        <div class="screener-perf__chart"><canvas role="img" aria-label="Line chart of strategy returns against the S&amp;P 500. The table above has the totals."></canvas></div>
        ${methodologyHtml(perf)}
      </div>`;

    let Chart;
    try { Chart = await ensureChartJs(); }
    catch (e) {
      container.querySelector('.screener-perf__chart').innerHTML = '<p class="muted">Couldn’t load the chart. The table above has the totals.</p>';
      return;
    }

    const css = getComputedStyle(container);
    const color = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    const palette = [color('--accent', '#6EE7FF'), color('--accent2', '#A78BFA'), 'rgba(255,255,255,.85)'];
    const nameOf = Object.fromEntries(strategies.map(s => [s.key, s.name]));
    const toPct = arr => arr.map(v => +(v * 100).toFixed(2));
    const datasets = selected => (selected ? [selected] : FEATURED).map((key, i) => ({
      label: nameOf[key], data: toPct(perf.strategies[key].series),
      borderColor: palette[i], backgroundColor: palette[i], tension: 0, pointRadius: 0, pointHoverRadius: 4, borderWidth: 2,
    })).concat({
      label: 'S&P 500', data: toPct(perf.benchmark), borderColor: color('--muted2', '#9aa0a6'),
      backgroundColor: color('--muted2', '#9aa0a6'), borderDash: [6, 4], tension: 0, pointRadius: 0, pointHoverRadius: 4, borderWidth: 2,
    });

    const text = color('--muted', '#bbb'), grid = color('--border', 'rgba(255,255,255,.1)');
    const chart = new Chart(container.querySelector('canvas').getContext('2d'), {
      type: 'line',
      data: { labels: perf.dates.map(day), datasets: datasets('') },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: text, usePointStyle: true, pointStyle: 'line' } },
          tooltip: { callbacks: { label: c => `${c.dataset.label}: ${pct(c.parsed.y / 100)}` } },
        },
        scales: {
          x: { ticks: { color: text, maxRotation: 0, autoSkip: true, autoSkipPadding: 24 }, grid: { display: false } },
          y: { ticks: { color: text, callback: v => `${v}%` }, grid: { color: grid } },
        },
      },
    });
    container.querySelector('select').addEventListener('change', e => {
      chart.data.datasets = datasets(e.target.value);
      chart.update();
    });
  }

  async function init(el, fetchers, { strategies }) {
    try {
      const [snapshots, picks] = await Promise.all([fetchers.getSnapshots(), fetchers.getPicks()]);
      const prices = await fetchers.getPrices([...new Set(snapshots.map(s => isoDay(s.createdAt)))]);
      await render(el, computePerformance(snapshots, picks, prices, strategies.map(s => s.key)), strategies);
    } catch (e) {
      console.error('Screener performance failed:', e);
      el.innerHTML = `
        <div class="screener-error" role="alert"><p>Couldn’t load performance data. Check your connection and try again.</p>
        <button type="button" class="btn" data-screener-retry>Try again</button></div>`;
    }
  }

  const moduleApi = { computePerformance, init, ensureChartJs };
  if (typeof module !== 'undefined' && module.exports) module.exports = moduleApi;
  global.ScreenerPerformance = moduleApi;
})(typeof window !== 'undefined' ? window : globalThis);
