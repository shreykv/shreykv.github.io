/* Beer Olympics: shared settings for landing + board.
   Anon key is public by design; the olympics_* database functions need a board's code. */
(function () {
  var BACKEND = {
    url: 'https://wxdlgovtibygpigrleux.supabase.co',
    anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Ind4ZGxnb3Z0aWJ5Z3BpZ3JsZXV4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzAzNDMxNzAsImV4cCI6MjA4NTkxOTE3MH0.CjiUVWNGD2GJkX21BK1KBUKdPJ0FHVD82S8_38WwfVw'
  };
  var ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var CODE_LEN = 6;
  var RECENT_KEY = 'bo.recent';
  // Placement scoring: 1st = n-1, 2nd = n-2, … last = 0 (n = teams in the event).
  // Single-elim tournaments: placements from bracket + consolation, scaled winner→loser.
  // Round-robin: each match pays mean±autoSpread from live team count (mean = (n-1)/2).
  var DEFAULT_TOURNAMENT_POINTS = { winner: 3, loser: 0 };

  function cleanCode(raw) { return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LEN); }
  function isCode(code) { return code.length === CODE_LEN && code.split('').every(function (c) { return ALPHABET.indexOf(c) !== -1; }); }
  function newCode() {
    var out = '', bytes = new Uint32Array(CODE_LEN);
    crypto.getRandomValues(bytes);
    for (var i = 0; i < CODE_LEN; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
    return out;
  }

  function recentDays() {
    try { var list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(list) ? list : []; } catch (e) { return []; }
  }
  function rememberDay(code, info) {
    if (!isCode(code)) return;
    var list = recentDays(), old = null;
    list = list.filter(function (c) { if (c.code === code) { old = c; return false; } return true; });
    var next = { code: code, title: (info && info.title) || (old && old.title) || '', place: (info && info.place !== undefined ? info.place : old && old.place) || '', at: Date.now() };
    list.unshift(next);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8))); } catch (e) { /* off */ }
  }
  function forgetDay(code) {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(recentDays().filter(function (c) { return c.code !== code; }))); } catch (e) { /* off */ }
  }

  function boardURL(code, opts) {
    var q = 'c=' + encodeURIComponent(code);
    if (opts && opts.view) q += '&view=' + encodeURIComponent(opts.view);
    if (opts && opts.screen) q += '&screen=' + encodeURIComponent(opts.screen);
    return 'board.html?' + q;
  }

  window.BeerOlympics = {
    backend: BACKEND,
    codeLength: CODE_LEN,
    defaultTournamentPoints: DEFAULT_TOURNAMENT_POINTS,
    cleanCode: cleanCode,
    isCode: isCode,
    newCode: newCode,
    recentDays: recentDays,
    rememberDay: rememberDay,
    forgetDay: forgetDay,
    boardURL: boardURL,
    playerColors: ['#f0c14a', '#5ec8a0', '#6aa8ff', '#ff8a6a', '#c9a0ff', '#ff6b9d', '#7dd3fc', '#fbbf24', '#34d399', '#fb7185']
  };
})();
