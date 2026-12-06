/* Live board store for Beer Olympics (olympics_docs + local fallback). */
(function (global) {
  function LocalStore(code) {
    var key = 'bo.solo.' + String(code || '').toLowerCase();
    var mirror = {};
    try {
      var existing = JSON.parse(localStorage.getItem(key) || '{}');
      if (existing && typeof existing === 'object') mirror = existing;
    } catch (e) { mirror = {}; }

    var watchers = new Map();

    function list(col) {
      return Object.keys(mirror[col] || {}).map(function (id) {
        return { id: id, data: mirror[col][id] };
      });
    }
    function tell(col) {
      var set = watchers.get(col);
      if (!set) return;
      var rows = list(col);
      set.forEach(function (fn) { fn(rows, {}); });
    }
    function save() {
      try { localStorage.setItem(key, JSON.stringify(mirror)); } catch (e) { /* ignore */ }
    }
    function split(path) {
      var i = path.lastIndexOf('/');
      return { col: path.slice(0, i), id: path.slice(i + 1) };
    }

    return {
      kind: 'local',
      offline: false,
      watch: function (col, next) {
        var set = watchers.get(col);
        if (!set) watchers.set(col, (set = new Set()));
        set.add(next);
        Promise.resolve().then(function () { if (set.has(next)) next(list(col), {}); });
        return function () { set.delete(next); if (!set.size) watchers.delete(col); };
      },
      set: function (path, data) {
        var p = split(path);
        if (!mirror[p.col]) mirror[p.col] = {};
        mirror[p.col][p.id] = data;
        save();
        tell(p.col);
        return Promise.resolve();
      },
      update: function (path, patch) {
        var p = split(path);
        if (!mirror[p.col] || !mirror[p.col][p.id]) return Promise.reject({ code: 'missing' });
        Object.assign(mirror[p.col][p.id], patch);
        save();
        tell(p.col);
        return Promise.resolve();
      },
      del: function (path) {
        var p = split(path);
        if (mirror[p.col]) delete mirror[p.col][p.id];
        save();
        tell(p.col);
        return Promise.resolve();
      }
    };
  }

  function SupabaseStore(cfg, pollMs) {
    var watchers = new Map();
    var rest = cfg.url.replace(/\/+$/, '') + '/rest/v1/';
    var board = cfg.board;
    var cols = null, timer = 0, busy = false, again = false;
    var offline = false;
    var setupMissing = false;
    var onHealth = cfg.onHealth || function () {};
    var onSetupMissing = cfg.onSetupMissing || function () {};

    function list(col) {
      return Object.keys((cols && cols[col]) || {}).map(function (id) { return { id: id, data: cols[col][id] }; });
    }
    function tell() {
      watchers.forEach(function (set, col) {
        var rows = list(col);
        set.forEach(function (fn) { fn(rows, {}); });
      });
    }
    function health(ok) {
      offline = !ok;
      onHealth(ok);
    }
    function split(path) {
      var i = path.lastIndexOf('/');
      return { col: path.slice(0, i), id: path.slice(i + 1) };
    }
    function eq(v) { return 'eq.' + encodeURIComponent(v); }

    async function call(method, endpoint, body, prefer) {
      var headers = { apikey: cfg.anonKey, authorization: 'Bearer ' + cfg.anonKey, 'content-type': 'application/json' };
      if (prefer) headers.prefer = prefer;
      var r;
      try {
        r = await fetch(rest + endpoint, {
          method: method,
          headers: headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          cache: 'no-store',
          signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined
        });
      } catch (e) {
        health(false);
        throw { code: 'unavailable' };
      }
      if (r.status === 404) {
        setupMissing = true;
        health(false);
        onSetupMissing();
        throw { code: 'setup' };
      }
      if (r.status === 429 || r.status >= 500) { health(false); throw { code: 'unavailable' }; }
      if (!r.ok) {
        var err = await r.json().catch(function () { return null; });
        var msg = (err && (err.message || err.hint || err.details)) || '';
        if (/olympics_|does not exist|schema cache/i.test(msg)) {
          setupMissing = true;
          onSetupMissing();
          throw { code: 'setup', message: msg };
        }
        throw { code: /board_full/.test(msg) ? 'quota_exceeded' : 'invalid_argument', message: msg };
      }
      health(true);
      var text = await r.text();
      return text ? JSON.parse(text) : null;
    }

    async function pull() {
      if (busy) { again = true; return; }
      busy = true;
      try {
        var s = await call('POST', 'rpc/olympics_state', { p_board: board });
        if (!s || !s.cols || typeof s.cols !== 'object') throw new Error('Invalid board');
        var next = s.cols;
        var same = cols && JSON.stringify(cols) === JSON.stringify(next);
        cols = next;
        if (!same) tell();
        else health(true);
      } catch (e) {
        health(false);
      } finally {
        busy = false;
      }
      if (again && watchers.size) { again = false; pull(); }
    }

    async function set(path, data) {
      var p = split(path);
      await call('POST', 'olympics_docs?on_conflict=board,col,id', { board: board, col: p.col, id: p.id, data: data }, 'resolution=merge-duplicates,return=minimal');
      pull();
    }
    async function update(path, data) {
      var p = split(path);
      var found = await call('POST', 'rpc/olympics_update', { p_board: board, p_col: p.col, p_id: p.id, p_patch: data });
      if (found !== true) throw { code: 'missing' };
      pull();
    }
    async function del(path) {
      var p = split(path);
      await call('DELETE', 'olympics_docs?board=' + eq(board) + '&col=' + eq(p.col) + '&id=' + eq(p.id), undefined, 'return=minimal');
      pull();
    }

    var paused = false;
    function tick() { if (!paused && !document.hidden) pull(); }
    function resume() { tick(); }
    function pausePoll() { paused = true; }
    function resumePoll() {
      paused = false;
      tick();
    }

    return {
      kind: 'supabase',
      get offline() { return offline; },
      get setupMissing() { return setupMissing; },
      watch: function (col, next) {
        var set = watchers.get(col);
        if (!set) watchers.set(col, (set = new Set()));
        set.add(next);
        if (cols) Promise.resolve().then(function () { if (set.has(next)) next(list(col), {}); });
        if (!timer) {
          timer = setInterval(tick, pollMs || 2500);
          document.addEventListener('visibilitychange', resume);
          window.addEventListener('online', resume);
          pull();
        }
        return function () {
          set.delete(next);
          if (!set.size) watchers.delete(col);
          if (!watchers.size) {
            clearInterval(timer); timer = 0;
            document.removeEventListener('visibilitychange', resume);
            window.removeEventListener('online', resume);
          }
        };
      },
      set: set,
      update: update,
      del: del,
      pull: pull,
      pausePoll: pausePoll,
      resumePoll: resumePoll
    };
  }

  global.BOStore = { LocalStore: LocalStore, SupabaseStore: SupabaseStore };
})(window);
