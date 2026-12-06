/* Beer Olympics live board */
(function () {
  var bo = window.BeerOlympics;
  var params = new URLSearchParams(location.search);
  var code = bo.cleanCode(params.get('c'));
  if (!bo.isCode(code)) { location.replace('./'); return; }

  var watchMode = params.get('view') === 'watch';
  var tvMode = params.get('screen') === 'tv';
  var canEdit = !watchMode && !tvMode;

  function uid(prefix) { return (prefix || 'x') + '_' + Math.random().toString(36).slice(2, 8); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function ordinal(n) {
    var s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }
  /** 1st = n-1, 2nd = n-2, … last = 0. Tournament may pass { winner, loser } to span that range. */
  function pointsForPlace(place, n, custom) {
    place = Number(place);
    n = Number(n) || 0;
    if (!n || place < 1 || place > n) return 0;
    if (custom && custom.winner != null && custom.loser != null) {
      var w = Number(custom.winner);
      var l = Number(custom.loser);
      if (!isFinite(w)) w = 0;
      if (!isFinite(l)) l = 0;
      if (n === 1) return w;
      return Math.round(w - (w - l) * (place - 1) / (n - 1));
    }
    return Math.max(0, n - place);
  }

  function eventFieldCount(ev) {
    if (ev && ev.type === 'tournament' && ev.entrants && ev.entrants.length) return ev.entrants.length;
    var teams = sortedTeams();
    if (ev && ev.placements) {
      var keys = Object.keys(ev.placements);
      if (keys.length > teams.length) return keys.length;
    }
    if (ev && ev.scores) {
      var sk = Object.keys(ev.scores);
      if (sk.length) return Math.max(sk.length, teams.length);
    }
    return teams.length;
  }
  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.style.cssText = 'position:fixed;left:50%;bottom:calc(88px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:60;padding:10px 14px;border-radius:12px;background:#1a221c;border:1px solid #35433a;color:#fff;font:650 .9rem/1.3 var(--f);max-width:90vw;opacity:0;transition:opacity .2s';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = '1';
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.style.opacity = '0'; }, 2200);
  }

  var state = {
    ready: false,
    sync: 'connecting', // live | offline | solo
    tab: 'standings',
    sheet: null,
    day: { title: '', place: '', teamMode: 'doubles' },
    players: {},
    teams: {},
    events: {},
    draft: {},
    selected: null
  };

  var store = null;
  var unsubs = [];

  function setHealth(ok) {
    if (store && store.kind === 'local') state.sync = 'solo';
    else state.sync = ok ? 'live' : 'offline';
    renderChrome();
  }

  function bindStore(s) {
    unsubs.forEach(function (u) { try { u(); } catch (e) {} });
    unsubs = [];
    store = s;
    function ingest(col, rows) {
      var map = {};
      rows.forEach(function (r) { map[r.id] = r.data; });
      var prev =
        col === 'meta' ? state.day :
        col === 'players' ? state.players :
        col === 'teams' ? state.teams :
        col === 'events' ? state.events : null;
      var nextPayload = col === 'meta' ? (map.day || state.day) : map;
      var unchanged = state.ready && prev != null && JSON.stringify(prev) === JSON.stringify(nextPayload);
      if (col === 'meta') {
        if (map.day) state.day = Object.assign({}, map.day);
      } else if (col === 'players') state.players = map;
      else if (col === 'teams') state.teams = map;
      else if (col === 'events') state.events = map;
      state.ready = true;
      // Never rebuild the DOM while a sheet is open — poll remounts steal focus and wipe typing.
      if (unchanged || state.sheet) {
        renderChrome();
        return;
      }
      render();
    }
    ['meta', 'players', 'teams', 'events'].forEach(function (col) {
      unsubs.push(store.watch(col, function (rows) { ingest(col, rows); }));
    });
  }

  var fellBack = false;
  function fallbackLocal(reason) {
    if (fellBack) return;
    fellBack = true;
    toast(reason || 'Solo mode on this phone — run olympics_schema.sql for live sync');
    bindStore(BOStore.LocalStore(code));
    state.sync = 'solo';
    if (!Object.keys(state.players).length && !state.day.title) {
      store.set('meta/day', {
        title: 'Beer Olympics ' + code,
        place: '',
        teamMode: 'doubles',
        createdAt: Date.now()
      });
    }
    render();
  }

  function boot() {
    var cfg = {
      url: bo.backend.url,
      anonKey: bo.backend.anonKey,
      board: code.toLowerCase(),
      onHealth: setHealth,
      onSetupMissing: function () { fallbackLocal('Database not set up yet — solo mode for now'); }
    };
    bindStore(BOStore.SupabaseStore(cfg, 2500));
    bo.rememberDay(code, { title: state.day.title, place: state.day.place });
  }

  function sortedEvents() {
    return Object.keys(state.events).map(function (id) {
      return Object.assign({ id: id }, state.events[id]);
    }).sort(function (a, b) { return (a.order || 0) - (b.order || 0) || (a.at || 0) - (b.at || 0); });
  }
  function sortedTeams() {
    return Object.keys(state.teams).map(function (id) {
      return Object.assign({ id: id }, state.teams[id]);
    }).sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
  }
  function sortedPlayers() {
    return Object.keys(state.players).map(function (id) {
      return Object.assign({ id: id }, state.players[id]);
    }).sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
  }
  function teamName(id) {
    var t = state.teams[id];
    if (!t) return '—';
    if (t.n) return t.n;
    var names = (t.members || []).map(function (pid) { return (state.players[pid] && state.players[pid].n) || '?'; });
    return names.join(' & ') || 'Team';
  }
  function playerName(id) { return (state.players[id] && state.players[id].n) || 'Player'; }

  function isRoundRobinEvent(ev) {
    return !!(ev && (ev.bracketType === 'round-robin' || (ev.bracket && ev.bracket.type === 'round-robin')));
  }

  function tournamentCustom(ev) {
    if (!ev || ev.type !== 'tournament') return null;
    if (isRoundRobinEvent(ev)) return null;
    var tp = ev.tournamentPoints || {};
    if (tp.winner == null && tp.loser == null) return null;
    return {
      winner: tp.winner != null ? Number(tp.winner) : (bo.defaultTournamentPoints.winner),
      loser: tp.loser != null ? Number(tp.loser) : (bo.defaultTournamentPoints.loser)
    };
  }

  function labelToTeamId(ev) {
    var byLabel = {};
    (ev.entrants || sortedTeams().map(function (t) { return t.id; })).forEach(function (tid) {
      byLabel[teamName(tid)] = tid;
    });
    return byLabel;
  }

  function eventPointsMap(ev) {
    var out = {};
    sortedTeams().forEach(function (t) { out[t.id] = 0; });

    if (ev.type === 'manual' && ev.pointsAwarded) {
      Object.keys(ev.pointsAwarded).forEach(function (tid) {
        out[tid] = Number(ev.pointsAwarded[tid]) || 0;
      });
      return out;
    }

    // Round-robin: accumulate mean±spread per match from live team count
    if (ev.type === 'tournament' && isRoundRobinEvent(ev) && ev.bracket) {
      var nLive = Math.max(sortedTeams().length, 2);
      var labels = (ev.entrants && ev.entrants.length ? ev.entrants : sortedTeams().map(function (t) { return t.id; }))
        .map(function (id) { return teamName(id); });
      var byLabel = labelToTeamId(ev);
      var raw = BOBracket.rrPointsFromBracket(ev.bracket, labels, null, nLive);
      Object.keys(raw).forEach(function (label) {
        var tid = byLabel[label];
        if (tid) out[tid] = Math.round(raw[label]);
      });
      return out;
    }

    // Duo placement: individual places per player; team score = average of partners
    if (ev.type === 'placement' && ev.memberPlacements && isDoublesMode()) {
      var pp = duoPlacementPoints(ev);
      sortedTeams().forEach(function (t) {
        var members = t.members || [];
        if (!members.length) return;
        var sum = 0;
        members.forEach(function (pid) { sum += pp[pid] || 0; });
        out[t.id] = Math.round(sum / members.length);
      });
      return out;
    }

    var placements = ev.placements;
    if (!placements && ev.type === 'tournament' && ev.bracket) {
      var byLabel2 = labelToTeamId(ev);
      var rawPlaces = BOBracket.placementsFromBracket(ev.bracket, (ev.entrants || []).map(function (id) { return teamName(id); }));
      placements = {};
      Object.keys(rawPlaces).forEach(function (label) {
        var tid = byLabel2[label];
        if (tid) placements[tid] = rawPlaces[label];
      });
    }
    if (!placements && ev.type === 'race' && ev.scores) {
      // Races are timed: lower is better unless explicitly flipped
      var higher = ev.higherWins === true;
      var ranked = Object.keys(ev.scores).sort(function (a, b) {
        var sa = Number(ev.scores[a]) || 0, sb = Number(ev.scores[b]) || 0;
        return higher ? sb - sa : sa - sb;
      });
      placements = {};
      ranked.forEach(function (tid, i) { placements[tid] = i + 1; });
    }
    if (placements) {
      var n = eventFieldCount(ev);
      var custom = tournamentCustom(ev);
      Object.keys(placements).forEach(function (tid) {
        out[tid] = pointsForPlace(Number(placements[tid]), n, custom);
      });
    }
    return out;
  }

  function isDoublesMode() {
    return (state.day.teamMode || 'doubles') !== 'singles';
  }

  /** Points credited to a player for one event (memberPoints override, else team points). */
  function memberEventPoints(ev, team, pid, teamPts) {
    if (ev.memberPoints && ev.memberPoints[pid] != null && ev.memberPoints[pid] !== '') {
      return Number(ev.memberPoints[pid]) || 0;
    }
    return teamPts || 0;
  }

  /** Build { [pid]: pts } for every member of teams that scored in this event map. */
  function memberPointsFromTeamMap(ev, teamPtsMap) {
    var out = Object.assign({}, ev.memberPoints || {});
    sortedTeams().forEach(function (t) {
      var pts = teamPtsMap[t.id] || 0;
      (t.members || []).forEach(function (pid) {
        out[pid] = pts;
      });
    });
    return out;
  }

  function leaderboard() {
    var events = sortedEvents();
    var teams = sortedTeams();
    var doubles = isDoublesMode();
    var rows = teams.map(function (t) {
      var members = t.members || [];
      var byEvent = {};
      var total = 0;
      events.forEach(function (ev) {
        var teamPts = eventPointsMap(ev)[t.id] || 0;
        var pts = teamPts;
        if (doubles && members.length > 1) {
          var sum = 0;
          members.forEach(function (pid) {
            sum += memberEventPoints(ev, t, pid, teamPts);
          });
          pts = Math.round(sum / members.length);
        }
        byEvent[ev.id] = pts;
        total += pts;
      });
      return { id: t.id, name: teamName(t.id), color: t.color, byEvent: byEvent, total: total };
    });
    rows.sort(function (a, b) { return b.total - a.total || a.name.localeCompare(b.name); });
    return { events: events, rows: rows };
  }

  function awards() {
    var lb = leaderboard();
    var list = [];
    if (lb.rows[0] && lb.rows[0].total > 0) list.push({ tag: 'Champion', name: lb.rows[0].name, detail: lb.rows[0].total + ' pts' });
    if (lb.rows[1]) list.push({ tag: 'Silver', name: lb.rows[1].name, detail: lb.rows[1].total + ' pts' });
    if (lb.rows[2]) list.push({ tag: 'Bronze', name: lb.rows[2].name, detail: lb.rows[2].total + ' pts' });

    var firsts = {};
    sortedEvents().forEach(function (ev) {
      var map = eventPointsMap(ev);
      var best = -1;
      Object.keys(map).forEach(function (tid) { if (map[tid] > best) best = map[tid]; });
      if (best <= 0) return;
      Object.keys(map).forEach(function (tid) {
        if (map[tid] === best) firsts[tid] = (firsts[tid] || 0) + 1;
      });
    });
    var clutchId = Object.keys(firsts).sort(function (a, b) { return firsts[b] - firsts[a]; })[0];
    if (clutchId && firsts[clutchId] > 0) {
      list.push({ tag: 'Clutch', name: teamName(clutchId), detail: firsts[clutchId] + ' win' + (firsts[clutchId] > 1 ? 's' : '') });
    }

    var scored = {};
    sortedEvents().forEach(function (ev) {
      var map = eventPointsMap(ev);
      Object.keys(map).forEach(function (tid) {
        if (map[tid] > 0) scored[tid] = (scored[tid] || 0) + 1;
      });
    });
    var consistent = Object.keys(scored).sort(function (a, b) { return scored[b] - scored[a]; })[0];
    if (consistent && scored[consistent] > 1) {
      list.push({ tag: 'Consistent', name: teamName(consistent), detail: 'Scored in ' + scored[consistent] + ' events' });
    }
    return list;
  }

  /* ── writes ── */
  function saveDay(patch) {
    var next = Object.assign({}, state.day, patch);
    return store.set('meta/day', next).then(function () {
      bo.rememberDay(code, { title: next.title, place: next.place });
    });
  }
  function addPlayer(name) {
    name = String(name || '').trim().slice(0, 40);
    if (!name) return Promise.reject();
    var id = uid('p');
    var colors = bo.playerColors;
    var color = colors[Object.keys(state.players).length % colors.length];
    return store.set('players/' + id, { n: name, c: color, at: Date.now() });
  }
  function removePlayer(id) {
    // Also strip from teams
    var ops = [store.del('players/' + id)];
    sortedTeams().forEach(function (t) {
      if ((t.members || []).indexOf(id) >= 0) {
        var members = t.members.filter(function (m) { return m !== id; });
        ops.push(store.set('teams/' + t.id, Object.assign({}, state.teams[t.id], { members: members })));
      }
    });
    return Promise.all(ops);
  }
  function unassignedPlayers() {
    var used = {};
    sortedTeams().forEach(function (t) {
      (t.members || []).forEach(function (pid) { used[pid] = true; });
    });
    return sortedPlayers().filter(function (p) { return !used[p.id]; });
  }
  function createTeam(memberIds, name) {
    var id = uid('t');
    var colors = bo.playerColors;
    return store.set('teams/' + id, {
      n: name || '',
      members: memberIds.slice(),
      color: colors[Object.keys(state.teams).length % colors.length],
      at: Date.now()
    });
  }
  function clearTeams() {
    return Promise.all(sortedTeams().map(function (t) { return store.del('teams/' + t.id); }));
  }
  function randomizeTeams() {
    var size = state.day.teamMode === 'singles' ? 1 : 2;
    var pool = BOBracket.shuffle(sortedPlayers().map(function (p) { return p.id; }));
    return clearTeams().then(function () {
      var ops = [];
      for (var i = 0; i < pool.length; i += size) {
        var members = pool.slice(i, i + size);
        if (!members.length) continue;
        var names = members.map(playerName);
        ops.push(createTeam(members, names.join(' & ')));
      }
      return Promise.all(ops);
    });
  }
  function createEvent(data) {
    var id = uid('e');
    var order = sortedEvents().length;
    var ev = Object.assign({
      n: 'Event',
      type: 'placement',
      status: 'pending',
      order: order,
      at: Date.now()
    }, data);
    state.events[id] = ev;
    return store.set('events/' + id, ev).then(function () { return id; });
  }
  function patchEvent(id, patch) {
    var cur = state.events[id];
    if (!cur) return Promise.reject();
    var next = Object.assign({}, cur, patch);
    state.events[id] = next;
    render();
    return store.set('events/' + id, next);
  }

  /* ── sheets ── */
  function pauseLiveSync() {
    if (store && typeof store.pausePoll === 'function') store.pausePoll();
  }
  function resumeLiveSync() {
    if (store && typeof store.resumePoll === 'function') store.resumePoll();
  }
  function openSheet(name, data) {
    state.sheet = { name: name, data: data || {} };
    pauseLiveSync();
    render();
  }
  function closeSheet() {
    state.sheet = null;
    state.draft = {};
    resumeLiveSync();
    render();
  }

  /* ── render helpers ── */
  function syncClass() {
    if (state.sync === 'live') return 'is-live';
    if (state.sync === 'offline') return 'is-off';
    return '';
  }
  function syncLabel() {
    if (state.sync === 'live') return 'Live';
    if (state.sync === 'solo') return 'Solo';
    if (state.sync === 'connecting') return '…';
    return 'Offline';
  }

  function renderPodium(rows) {
    var slots = [rows[1], rows[0], rows[2]];
    var places = [2, 1, 3];
    return '<div class="podium">' + slots.map(function (r, i) {
      if (!r) return '<div class="pod"><div class="place">' + ordinal(places[i]) + '</div><div class="name muted">—</div></div>';
      return '<div class="pod' + (places[i] === 1 ? ' pod--1' : '') + '"><div class="place">' + ordinal(places[i]) + '</div><div class="name">' + esc(r.name) + '</div><div class="pts">' + r.total + '</div></div>';
    }).join('') + '</div>';
  }

  function renderLeaderboardTable(lb) {
    if (!lb.rows.length) {
      return '<div class="empty"><strong>No teams yet</strong>Add players on the Teams tab, draft teams, then come back for standings.</div>';
    }
    if (!lb.events.length) {
      return renderPodium(lb.rows) + '<div class="empty"><strong>Waiting on events</strong>Create an event to start scoring.</div>';
    }
    var head = '<th>Team</th>' + lb.events.map(function (e) {
      return '<th title="' + esc(e.n) + '">' + esc((e.n || 'Event').slice(0, 10)) + '</th>';
    }).join('') + '<th>Total</th>';
    var body = lb.rows.map(function (r, idx) {
      return '<tr><td><b>' + (idx + 1) + '. ' + esc(r.name) + '</b></td>' +
        lb.events.map(function (e) { return '<td>' + (r.byEvent[e.id] || 0) + '</td>'; }).join('') +
        '<td class="total">' + r.total + '</td></tr>';
    }).join('');
    return renderPodium(lb.rows) + '<div class="table-wrap"><table class="lb"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  function renderStandings() {
    var lb = leaderboard();
    var sub = esc(state.day.title || 'Beer Olympics') + (state.day.place ? ' · ' + esc(state.day.place) : '');
    if (isDoublesMode()) sub += ' · Duo scores = average of both partners';
    return '<div class="section-head"><div><h2>Standings</h2><p>' + sub + '</p></div></div>' +
      renderLeaderboardTable(lb);
  }

  function renderEvents() {
    var list = sortedEvents();
    var html = '<div class="section-head"><div><h2>Events</h2><p>Placement, race, manual points, brackets, or round-robin matchups.</p></div>' +
      (canEdit ? '<button type="button" class="btn btn--gold" data-act="new-event">Add</button>' : '') + '</div>';
    if (!list.length) {
      html += '<div class="empty"><strong>No events yet</strong>' + (canEdit ? 'Add flip cup, beer pong, or whatever you\'re playing.' : 'Waiting on the host.') + '</div>';
      return html;
    }
    html += '<div class="list">' + list.map(function (ev) {
      return '<button type="button" class="card" data-act="open-event" data-id="' + esc(ev.id) + '"><div class="card-row"><h3>' + esc(ev.n) + '</h3><span class="chip chip--' + esc(ev.status || 'pending') + '">' + esc(ev.status || 'pending') + '</span></div><div class="muted">' + esc(ev.type) + (ev.bracketType ? ' · ' + esc(ev.bracketType) : '') + '</div></button>';
    }).join('') + '</div>';
    return html;
  }

  function renderTeams() {
    var players = sortedPlayers();
    var teams = sortedTeams();
    var free = unassignedPlayers();
    var html = '<div class="section-head"><div><h2>Teams</h2><p>Roster first, then draft duos or singles.</p></div></div>';

    html += '<h3 style="margin:0 0 8px;font:800 1rem/1.2 var(--f)">Roster</h3>';
    if (canEdit) {
      html += '<form id="add-player-form" class="btn-row" style="margin-bottom:12px"><input name="name" placeholder="Player name" maxlength="40" required style="flex:2"><button class="btn btn--gold" style="flex:1">Add</button></form>';
    }
    if (!players.length) html += '<div class="empty"><strong>Add your crew</strong>Names first — teams come next.</div>';
    else {
      html += '<div class="list" style="margin-bottom:18px">' + players.map(function (p) {
        return '<div class="row"><span class="dot" style="background:' + esc(p.c || '#f0c14a') + '"></span><div class="grow"><b>' + esc(p.n) + '</b></div>' +
          (canEdit ? '<button type="button" class="icon-btn" data-act="del-player" data-id="' + esc(p.id) + '" aria-label="Remove">✕</button>' : '') + '</div>';
      }).join('') + '</div>';
    }

    html += '<div class="section-head" style="margin-top:8px"><div><h2 style="font-size:1.15rem">Draft</h2><p>Mode: ' + esc(state.day.teamMode || 'doubles') + '</p></div></div>';
    if (canEdit) {
      html += '<div class="btn-row" style="margin-bottom:12px">' +
        '<button type="button" class="btn btn--gold" data-act="random-teams">Random teams</button>' +
        '<button type="button" class="btn btn--ghost" data-act="build-teams">Build teams</button>' +
        '<button type="button" class="btn btn--ghost" data-act="toggle-mode">' + (state.day.teamMode === 'singles' ? 'Switch to duos' : 'Switch to singles') + '</button>' +
        (teams.length ? '<button type="button" class="btn btn--danger" data-act="clear-teams">Clear</button>' : '') +
        '</div>';
    }
    if (!teams.length) html += '<div class="empty"><strong>No teams</strong>Randomize or build from the roster.</div>';
    else {
      html += '<div class="list">' + teams.map(function (t) {
        var members = (t.members || []).map(playerName).join(' · ');
        return '<div class="row"><span class="dot" style="background:' + esc(t.color || '#f0c14a') + '"></span><div class="grow"><b>' + esc(teamName(t.id)) + '</b><small>' + esc(members) + '</small></div>' +
          (canEdit ? '<button type="button" class="icon-btn" data-act="del-team" data-id="' + esc(t.id) + '" aria-label="Remove team">✕</button>' : '') + '</div>';
      }).join('') + '</div>';
    }
    if (free.length && teams.length) {
      html += '<p class="muted" style="margin-top:12px">Unassigned: ' + free.map(function (p) { return esc(p.n); }).join(', ') + '</p>';
    }
    return html;
  }

  function renderMore() {
    var html = '<div class="section-head"><div><h2>More</h2><p>Invite the crew, awards, and recap.</p></div></div><div class="list">';
    html += '<button type="button" class="card" data-act="invite"><div class="card-row"><h3>Invite & QR</h3></div><div class="muted">Code, spectator link, TV board</div></button>';
    html += '<button type="button" class="card" data-act="awards"><div class="card-row"><h3>Medals & awards</h3></div><div class="muted">Podium plus clutch / consistent</div></button>';
    html += '<button type="button" class="card" data-act="recap"><div class="card-row"><h3>Recap</h3></div><div class="muted">End-of-night summary to copy</div></button>';
    html += '<a class="card" href="' + esc(bo.boardURL(code, { screen: 'tv' })) + '"><div class="card-row"><h3>TV scoreboard</h3></div><div class="muted">Full-bleed standings for a shared screen</div></a>';
    html += '<a class="card" href="' + esc(bo.boardURL(code, { view: 'watch' })) + '"><div class="card-row"><h3>Spectator link</h3></div><div class="muted">Read-only standings for guests</div></a>';
    if (canEdit) {
      html += '<button type="button" class="card" data-act="edit-day"><div class="card-row"><h3>Day settings</h3></div><div class="muted">Name, place, scoring reminder</div></button>';
    }
    html += '<a class="card" href="./"><div class="card-row"><h3>Leave board</h3></div></a>';
    html += '</div>';
    return html;
  }

  function renderEventSheet(ev) {
    if (!ev) return '';
    var ptsMap = eventPointsMap(ev);
    var html = '<div class="sheet-handle"></div><div class="sheet-head"><div><h2>' + esc(ev.n) + '</h2><p class="muted">' + esc(ev.type) + ' · ' + esc(ev.status || 'pending') + '</p></div><button type="button" class="sheet-close" data-act="close-sheet" aria-label="Close">✕</button></div>';

    if (canEdit) {
      html += '<div class="btn-row" style="margin-bottom:14px">';
      if (ev.status !== 'live') html += '<button type="button" class="btn btn--gold" data-act="set-status" data-id="' + esc(ev.id) + '" data-status="live">Set live</button>';
      if (ev.status !== 'done') html += '<button type="button" class="btn btn--ghost" data-act="set-status" data-id="' + esc(ev.id) + '" data-status="done">Mark done</button>';
      html += '<button type="button" class="btn btn--ghost" data-act="rename-event" data-id="' + esc(ev.id) + '">Rename</button>';
      html += '<button type="button" class="btn btn--danger" data-act="del-event" data-id="' + esc(ev.id) + '">Delete</button>';
      html += '</div>';
    }

    if (ev.type === 'tournament') {
      html += renderTournament(ev);
    } else if (ev.type === 'placement') {
      html += renderPlacementForm(ev);
    } else if (ev.type === 'race') {
      html += renderRaceForm(ev);
    } else if (ev.type === 'manual') {
      html += renderManualForm(ev);
    }

    html += '<h3 style="margin:18px 0 8px;font:800 1rem var(--f)">Points from this event</h3><div class="list">';
    sortedTeams().forEach(function (t) {
      html += '<div class="row"><div class="grow"><b>' + esc(teamName(t.id)) + '</b></div><b style="color:var(--gold)">' + (ptsMap[t.id] || 0) + '</b></div>';
    });
    html += '</div>';
    return html;
  }

  function renderMatchRow(ev, match) {
    var p1 = match.player1, p2 = match.player2;
    var ready = p1 && p2 && p1 !== 'TBD' && p2 !== 'TBD' && p1 !== 'BYE' && p2 !== 'BYE';
    var html = '<div class="match" style="margin-bottom:8px">';
    html += '<button type="button" class="' + (match.winner === p1 ? 'is-winner' : '') + '" data-act="match-win" data-eid="' + esc(ev.id) + '" data-mid="' + esc(match.id) + '" data-winner="' + esc(p1) + '" ' + (!canEdit || !ready || p1 === 'BYE' ? 'disabled' : '') + '>' + esc(p1) + '</button>';
    html += '<div class="vs">VS</div>';
    html += '<button type="button" class="' + (match.winner === p2 ? 'is-winner' : '') + '" data-act="match-win" data-eid="' + esc(ev.id) + '" data-mid="' + esc(match.id) + '" data-winner="' + esc(p2) + '" ' + (!canEdit || !ready || p2 === 'BYE' ? 'disabled' : '') + '>' + esc(p2) + '</button>';
    html += '</div>';
    if (canEdit && match.winner) {
      html += '<button type="button" class="btn btn--ghost btn--block" style="margin-bottom:10px;min-height:40px" data-act="match-clear" data-eid="' + esc(ev.id) + '" data-mid="' + esc(match.id) + '">Clear result</button>';
    }
    return html;
  }

  function renderRoundRobin(ev) {
    var n = Math.max(sortedTeams().length, 2);
    var pts = BOBracket.rrMatchPoints(n, null);
    var html = '';
    html += '<p class="muted">Each match auto-scales with ' + n + ' teams: winner <b>' + pts.winner +
      '</b> / loser <b>' + pts.loser + '</b> (avg ' + pts.mean + ' = sum of 0…' + (n - 1) +
      ' ÷ ' + n + ', ±' + pts.spread + '). Points add up across matchups.</p>';

    if (!ev.bracket) {
      if (!canEdit) return html + '<div class="empty">Matchups not started.</div>';
      if (sortedTeams().length < 2) return html + '<div class="empty"><strong>Need 2+ teams</strong>Draft teams first.</div>';
      html += '<button type="button" class="btn btn--gold btn--block" data-act="rr-random" data-id="' + esc(ev.id) + '">Randomize all matchups</button>';
      html += '<button type="button" class="btn btn--ghost btn--block" style="margin-top:8px" data-act="rr-manual" data-id="' + esc(ev.id) + '">Build matchups yourself</button>';
      return html;
    }

    var matches = (ev.bracket.rounds && ev.bracket.rounds[0]) || [];
    html += '<h3 style="margin:14px 0 8px;font:800 .9rem var(--f)">Matchups</h3>';
    if (!matches.length) html += '<p class="muted">No matchups yet — add pairs below.</p>';
    matches.forEach(function (match) { html += renderMatchRow(ev, match); });

    if (canEdit) {
      var picked = state.draft.rrPick;
      html += '<div class="field" style="margin-top:14px"><span>Add matchup' + (picked ? ' — tap opponent for <b>' + esc(picked) + '</b>' : ' — tap first team') + '</span><div class="seg">';
      (ev.entrants || sortedTeams().map(function (t) { return t.id; })).forEach(function (tid) {
        var label = teamName(tid);
        var on = picked === label;
        html += '<button type="button" class="' + (on ? 'is-on' : '') + '" data-act="rr-pick" data-eid="' + esc(ev.id) + '" data-label="' + esc(label) + '">' + esc(label) + '</button>';
      });
      html += '</div></div>';
      html += '<div class="btn-row" style="margin-top:8px">';
      html += '<button type="button" class="btn btn--ghost" data-act="rr-random" data-id="' + esc(ev.id) + '">Re-randomize</button>';
      if (picked) html += '<button type="button" class="btn btn--ghost" data-act="rr-pick-clear">Cancel pick</button>';
      html += '</div>';
    }

    if (canEdit && matches.length && BOBracket.allMatchesComplete(ev.bracket)) {
      html += '<button type="button" class="btn btn--gold btn--block" style="margin-top:14px" data-act="rr-finish" data-id="' + esc(ev.id) + '">Mark matchups done</button>';
    }
    return html;
  }

  function renderSingleElim(ev) {
    var html = '';
    var tp = ev.tournamentPoints || Object.assign({}, bo.defaultTournamentPoints);
    if (canEdit) {
      html += '<form id="tournament-points-form" class="btn-row" style="margin-bottom:14px;align-items:end">' +
        '<label class="field" style="flex:1;margin:0"><span>1st place pts</span><input type="number" name="winner" value="' + esc(tp.winner) + '"></label>' +
        '<label class="field" style="flex:1;margin:0"><span>Last place pts</span><input type="number" name="loser" value="' + esc(tp.loser) + '"></label>' +
        '<button class="btn btn--ghost" data-eid="' + esc(ev.id) + '" style="flex:0 0 auto">Save</button></form>' +
        '<p class="muted" style="margin:-6px 0 14px">Placements (with 3rd / 5th consolation) scale evenly from 1st → last.</p>';
    } else {
      html += '<p class="muted">Placement points: 1st ' + esc(tp.winner) + ' → last ' + esc(tp.loser) + '.</p>';
    }
    if (!ev.bracket) {
      if (!canEdit) return html + '<div class="empty">Bracket not started.</div>';
      if (sortedTeams().length < 2) return html + '<div class="empty"><strong>Need 2+ teams</strong>Draft teams before generating a bracket.</div>';
      html += '<button type="button" class="btn btn--gold btn--block" data-act="gen-bracket" data-id="' + esc(ev.id) + '">Generate bracket</button>';
      return html;
    }
    var bracket = ev.bracket;
    BOBracket.fillConsolation(bracket);
    (bracket.rounds || []).forEach(function (round, ri) {
      var playable = round.filter(function (match) { return !BOBracket.isByeMatch(match); });
      if (!playable.length) return;
      html += '<h3 style="margin:14px 0 8px;font:800 .9rem var(--f)">' + esc(BOBracket.roundLabel(bracket, ri)) + '</h3>';
      playable.forEach(function (match) { html += renderMatchRow(ev, match); });
    });
    var placement = bracket.placement || [];
    if (placement.length) {
      html += '<h3 style="margin:18px 0 8px;font:800 .9rem var(--f)">Consolation</h3>';
      placement.forEach(function (match) {
        if (match.player1 === 'TBD' && match.player2 === 'TBD') {
          html += '<p class="muted" style="margin:0 0 8px">' + esc(match.label) + ' — waiting on earlier results</p>';
          return;
        }
        html += '<p class="muted" style="margin:0 0 4px">' + esc(match.label) + '</p>';
        html += renderMatchRow(ev, match);
      });
    }
    var champ = BOBracket.champion(bracket);
    if (champ) {
      html += '<div class="empty" style="margin-top:12px"><strong>Champion: ' + esc(champ) + '</strong>';
      if (canEdit) html += '<button type="button" class="btn btn--gold btn--block" style="margin-top:12px" data-act="apply-medals" data-id="' + esc(ev.id) + '">Apply placement points & finish</button>';
      html += '</div>';
    }
    return html;
  }

  function renderTournament(ev) {
    if (isRoundRobinEvent(ev)) return renderRoundRobin(ev);
    return renderSingleElim(ev);
  }

  /** Every member of every team, in team order (the duo placement field). */
  function playerField() {
    var ids = [];
    sortedTeams().forEach(function (t) {
      (t.members || []).forEach(function (pid) { ids.push(pid); });
    });
    return ids;
  }

  /** Points per player from individual places (unplaced players = 0). */
  function duoPlacementPoints(ev) {
    var field = playerField();
    var n = Math.max(field.length, 1);
    var mp = ev.memberPlacements || {};
    var out = {};
    field.forEach(function (pid) {
      var pl = mp[pid];
      out[pid] = pl ? pointsForPlace(Number(pl), n) : 0;
    });
    return out;
  }

  function renderDuoPlacementForm(ev) {
    var mp = ev.memberPlacements || {};
    var n = Math.max(playerField().length, 1);
    var html = '<p class="muted">Tap a place for each player. Scoring is ' + (n - 1) + ' pts for 1st, down to 0 for last (' + n + ' players). Team score = average of both partners.</p>';
    sortedTeams().forEach(function (t) {
      var members = t.members || [];
      if (!members.length) return;
      html += '<h4 style="margin:14px 0 6px;font:800 .95rem var(--f)">' + esc(teamName(t.id)) + '</h4>';
      members.forEach(function (pid) {
        var cur = mp[pid] || '';
        html += '<div class="field"><span>' + esc(playerName(pid)) + ' <small class="muted">' + (cur ? pointsForPlace(cur, n) + ' pts' : '') + '</small></span><div class="seg">';
        var places = [];
        for (var p = 1; p <= n; p++) places.push(p);
        places.push(0);
        places.forEach(function (place) {
          var label = place === 0 ? '—' : ordinal(place);
          var on = (place === 0 && !cur) || Number(cur) === place;
          html += '<button type="button" class="' + (on ? 'is-on' : '') + '" data-act="set-place" data-eid="' + esc(ev.id) + '" data-tid="' + esc(t.id) + '" data-pid="' + esc(pid) + '" data-place="' + place + '" ' + (!canEdit ? 'disabled' : '') + '>' + label + '</button>';
        });
        html += '</div></div>';
      });
    });
    return html;
  }

  function renderPlacementForm(ev) {
    if (isDoublesMode()) return renderDuoPlacementForm(ev);
    var placements = Object.assign({}, ev.placements || {});
    var n = Math.max(sortedTeams().length, 1);
    var html = '<p class="muted">Tap a place for each team. Scoring is ' + (n - 1) + ' pts for 1st, down to 0 for last (' + n + ' teams).</p>';
    sortedTeams().forEach(function (t) {
      var cur = placements[t.id] || '';
      html += '<div class="field"><span>' + esc(teamName(t.id)) + ' <small class="muted">' + (cur ? pointsForPlace(cur, n) + ' pts' : '') + '</small></span><div class="seg">';
      var places = [];
      for (var p = 1; p <= n; p++) places.push(p);
      places.push(0);
      places.forEach(function (place) {
        var label = place === 0 ? '—' : ordinal(place);
        var on = (place === 0 && !cur) || Number(cur) === place;
        html += '<button type="button" class="' + (on ? 'is-on' : '') + '" data-act="set-place" data-eid="' + esc(ev.id) + '" data-tid="' + esc(t.id) + '" data-place="' + place + '" ' + (!canEdit ? 'disabled' : '') + '>' + label + '</button>';
      });
      html += '</div></div>';
    });
    return html;
  }

  function renderRaceForm(ev) {
    var scores = Object.assign({}, ev.scores || {});
    var memberTimes = Object.assign({}, ev.memberTimes || {});
    var n = Math.max(sortedTeams().length, 1);
    var doubles = isDoublesMode();
    var html = '<p class="muted">Enter times (lower wins)' + (doubles ? ' per partner — team time is the average' : '') +
      '. Places convert to ' + (n - 1) + ' pts for 1st, down to 0 for last.</p><form id="race-form">';
    sortedTeams().forEach(function (t) {
      var members = t.members || [];
      if (doubles && members.length > 1) {
        html += '<div class="field"><span>' + esc(teamName(t.id)) + '</span>';
        members.forEach(function (pid) {
          html += '<label class="field" style="margin:8px 0 0"><span class="muted">' + esc(playerName(pid)) + '</span>' +
            '<input type="number" step="any" min="0" name="m:' + esc(pid) + '" value="' + esc(memberTimes[pid] != null ? memberTimes[pid] : '') + '" ' + (!canEdit ? 'readonly' : '') + '></label>';
        });
        html += '</div>';
      } else {
        html += '<label class="field"><span>' + esc(teamName(t.id)) + '</span><input type="number" step="any" min="0" name="' + esc(t.id) + '" value="' + esc(scores[t.id] != null ? scores[t.id] : '') + '" ' + (!canEdit ? 'readonly' : '') + '></label>';
      }
    });
    if (canEdit) html += '<button class="btn btn--gold btn--block" data-eid="' + esc(ev.id) + '">Save times</button>';
    html += '</form>';
    return html;
  }

  function renderManualForm(ev) {
    var awarded = Object.assign({}, ev.pointsAwarded || {});
    var memberPoints = Object.assign({}, ev.memberPoints || {});
    var doubles = isDoublesMode();
    var html = '<p class="muted">' + (doubles
      ? 'Type points for each partner — standings use the average as the team score.'
      : 'Type points for each team.') + '</p><form id="manual-form">';
    sortedTeams().forEach(function (t) {
      var members = t.members || [];
      if (doubles && members.length > 1) {
        html += '<div class="field"><span>' + esc(teamName(t.id)) + '</span>';
        members.forEach(function (pid) {
          html += '<label class="field" style="margin:8px 0 0"><span class="muted">' + esc(playerName(pid)) + '</span>' +
            '<input type="number" step="1" name="m:' + esc(pid) + '" value="' + esc(memberPoints[pid] != null ? memberPoints[pid] : '') + '" ' + (!canEdit ? 'readonly' : '') + '></label>';
        });
        html += '</div>';
      } else {
        html += '<label class="field"><span>' + esc(teamName(t.id)) + '</span><input type="number" step="any" name="' + esc(t.id) + '" value="' + esc(awarded[t.id] != null ? awarded[t.id] : '') + '" ' + (!canEdit ? 'readonly' : '') + '></label>';
      }
    });
    if (canEdit) html += '<button class="btn btn--gold btn--block" data-eid="' + esc(ev.id) + '">Save points</button>';
    html += '</form>';
    return html;
  }

  function renderBuildTeamsSheet() {
    var size = state.day.teamMode === 'singles' ? 1 : 2;
    var draft = state.draft;
    if (!draft.pool) {
      draft.pool = unassignedPlayers().map(function (p) { return p.id; });
      draft.teams = sortedTeams().map(function (t) {
        return { id: t.id, members: (t.members || []).slice(), name: t.n || '' };
      });
    }
    var html = '<div class="sheet-handle"></div><div class="sheet-head"><div><h2>Build teams</h2><p class="muted">Tap a player, then tap a team (or New). ' + size + ' per team.</p></div><button type="button" class="sheet-close" data-act="close-sheet" aria-label="Close">✕</button></div>';
    html += '<div class="field"><span>Unassigned</span><div class="pool" id="pool">';
    draft.pool.forEach(function (pid) {
      var on = draft.selected === pid ? ' style="outline:2px solid var(--gold)"' : '';
      html += '<button type="button" class="pill" data-act="pick-player" data-id="' + esc(pid) + '"' + on + '>' + esc(playerName(pid)) + '</button>';
    });
    if (!draft.pool.length) html += '<span class="muted">All assigned</span>';
    html += '</div></div>';

    html += '<div class="list">';
    (draft.teams || []).forEach(function (t, idx) {
      html += '<button type="button" class="team-box" data-act="drop-team" data-idx="' + idx + '"><h4>' + esc(t.name || ('Team ' + (idx + 1))) + '</h4><div class="pool">';
      (t.members || []).forEach(function (pid) {
        html += '<span class="pill">' + esc(playerName(pid)) + ' <button type="button" data-act="undraft" data-idx="' + idx + '" data-id="' + esc(pid) + '" aria-label="Remove">×</button></span>';
      });
      html += '</div></button>';
    });
    html += '</div>';
    html += '<div class="btn-row" style="margin-top:14px"><button type="button" class="btn btn--ghost" data-act="draft-new-team">New team</button><button type="button" class="btn btn--gold" data-act="save-draft-teams">Save teams</button></div>';
    return html;
  }

  function renderInviteSheet() {
    var joinUrl = location.origin + location.pathname.replace(/board\.html.*/, '') + '?c=' + encodeURIComponent(code);
    // Prefer board URL for QR so they land on the live board
    var boardUrl = location.origin + location.pathname + '?c=' + encodeURIComponent(code);
    var watchUrl = location.origin + location.pathname + '?c=' + encodeURIComponent(code) + '&view=watch';
    var tvUrl = location.origin + location.pathname + '?c=' + encodeURIComponent(code) + '&screen=tv';
    var qr = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=' + encodeURIComponent(boardUrl);
    return '<div class="sheet-handle"></div><div class="sheet-head"><div><h2>Invite</h2><p class="muted">Anyone with the code can join and score.</p></div><button type="button" class="sheet-close" data-act="close-sheet" aria-label="Close">✕</button></div>' +
      '<div class="invite-code">' + esc(code) + '</div>' +
      '<div class="qr"><img alt="QR code" width="200" height="200" src="' + esc(qr) + '"></div>' +
      '<div class="btn-row"><button type="button" class="btn btn--gold" data-act="copy" data-text="' + esc(boardUrl) + '">Copy board link</button>' +
      '<button type="button" class="btn btn--ghost" data-act="copy" data-text="' + esc(watchUrl) + '">Copy spectator</button>' +
      '<button type="button" class="btn btn--ghost" data-act="copy" data-text="' + esc(tvUrl) + '">Copy TV</button></div>';
  }

  function renderAwardsSheet() {
    var list = awards();
    var html = '<div class="sheet-handle"></div><div class="sheet-head"><div><h2>Medals & awards</h2></div><button type="button" class="sheet-close" data-act="close-sheet" aria-label="Close">✕</button></div>';
    if (!list.length) return html + '<div class="empty">Score some events to unlock awards.</div>';
    html += '<div class="list">' + list.map(function (a) {
      return '<div class="award"><div><div class="tag">' + esc(a.tag) + '</div><b>' + esc(a.name) + '</b><small>' + esc(a.detail) + '</small></div></div>';
    }).join('') + '</div>';
    return html;
  }

  function renderRecapSheet() {
    var lb = leaderboard();
    var lines = [];
    lines.push((state.day.title || 'Beer Olympics') + (state.day.place ? ' @ ' + state.day.place : ''));
    lines.push('Code ' + code);
    lines.push('');
    lb.rows.forEach(function (r, i) {
      lines.push((i + 1) + '. ' + r.name + ' — ' + r.total + ' pts');
    });
    var text = lines.join('\n');
    var html = '<div class="sheet-handle"></div><div class="sheet-head"><div><h2>Recap</h2></div><button type="button" class="sheet-close" data-act="close-sheet" aria-label="Close">✕</button></div>';
    html += renderPodium(lb.rows);
    html += '<pre style="white-space:pre-wrap;background:var(--s2);padding:14px;border-radius:12px;border:1px solid var(--line);font:500 .9rem/1.45 var(--mono)">' + esc(text) + '</pre>';
    html += '<button type="button" class="btn btn--gold btn--block" data-act="copy" data-text="' + esc(text) + '">Copy recap</button>';
    return html;
  }

  function renderNewEventSheet() {
    var d = state.draft;
    if (!d.type) d.type = 'placement';
    if (d.winnerPts == null) d.winnerPts = bo.defaultTournamentPoints.winner;
    if (d.loserPts == null) d.loserPts = bo.defaultTournamentPoints.loser;
    var n = Math.max(sortedTeams().length, 2);
    var isRR = d.type === 'tournament' && d.bracketType === 'round-robin';
    var rrPts = BOBracket.rrMatchPoints(n, null);
    return '<div class="sheet-handle"></div><div class="sheet-head"><div><h2>New event</h2></div><button type="button" class="sheet-close" data-act="close-sheet" aria-label="Close">✕</button></div>' +
      '<form id="new-event-form">' +
      '<label class="field"><span>Name</span><input name="n" required maxlength="60" placeholder="Flip cup" value="' + esc(d.n || '') + '"></label>' +
      '<div class="field"><span>Type</span><div class="seg" id="new-type">' +
      [['placement', 'Placement'], ['race', 'Race'], ['manual', 'Manual'], ['tournament', 'Tournament']].map(function (pair) {
        return '<button type="button" class="' + (d.type === pair[0] ? 'is-on' : '') + '" data-act="pick-type" data-type="' + pair[0] + '">' + pair[1] + '</button>';
      }).join('') +
      '</div></div>' +
      (d.type === 'tournament'
        ? '<div class="field"><span>Format</span><div class="seg" id="new-br">' +
          '<button type="button" class="' + (!isRR ? 'is-on' : '') + '" data-act="pick-br" data-br="single-elimination">Single elim</button>' +
          '<button type="button" class="' + (isRR ? 'is-on' : '') + '" data-act="pick-br" data-br="round-robin">Round robin</button></div></div>' +
          (isRR
            ? '<p class="muted">Matchups only (no bracket). With ' + n + ' teams now: winner ' + rrPts.winner +
              ' / loser ' + rrPts.loser + ' (avg ' + rrPts.mean + ' ±' + rrPts.spread + '). Recalculates if the roster changes.</p>'
            : '<div class="btn-row"><label class="field" style="flex:1"><span>1st place pts</span><input type="number" name="winnerPts" value="' + esc(d.winnerPts) + '"></label>' +
              '<label class="field" style="flex:1"><span>Last place pts</span><input type="number" name="loserPts" value="' + esc(d.loserPts) + '"></label></div>' +
              '<p class="muted">Bracket + consolation for 3rd/5th. Places scale from 1st → last.</p>')
        : '<p class="muted">Placement / race scoring: 1st gets ' + ((isDoublesMode() ? Math.max(playerField().length, 1) : n) - 1) + ' pts, then −1 per place (last gets 0). Duos are placed per player.</p>') +
      '<button class="btn btn--gold btn--block" type="submit">Create event</button></form>';
  }

  function renderEditDaySheet() {
    var n = Math.max(sortedTeams().length, 2);
    var title = state.draft._dayTitle != null ? state.draft._dayTitle : (state.day.title || '');
    var place = state.draft._dayPlace != null ? state.draft._dayPlace : (state.day.place || '');
    return '<div class="sheet-handle"></div><div class="sheet-head"><div><h2>Day settings</h2></div><button type="button" class="sheet-close" data-act="close-sheet" aria-label="Close">✕</button></div>' +
      '<form id="day-form">' +
      '<label class="field"><span>Name</span><input name="title" required maxlength="60" value="' + esc(title) + '"></label>' +
      '<label class="field"><span>Place</span><input name="place" maxlength="60" value="' + esc(place) + '"></label>' +
      '<p class="muted">Scoring: with ' + n + ' teams, 1st = ' + (n - 1) + ', 2nd = ' + (n - 2) + ', … last = 0. Tournaments set their own winner/loser points.</p>' +
      '<button class="btn btn--gold btn--block">Save</button></form>';
  }

  function renderSheet() {
    if (!state.sheet) return '';
    var name = state.sheet.name;
    var body = '';
    if (name === 'event') body = renderEventSheet(Object.assign({ id: state.sheet.data.id }, state.events[state.sheet.data.id]));
    else if (name === 'invite') body = renderInviteSheet();
    else if (name === 'awards') body = renderAwardsSheet();
    else if (name === 'recap') body = renderRecapSheet();
    else if (name === 'new-event') body = renderNewEventSheet();
    else if (name === 'build-teams') body = renderBuildTeamsSheet();
    else if (name === 'edit-day') body = renderEditDaySheet();
    return '<div class="sheet" data-act="backdrop"><div class="sheet-panel" data-stop="1">' + body + '</div></div>';
  }

  function renderTV() {
    var lb = leaderboard();
    var emptyHint = !lb.rows.length
      ? '<div class="empty" style="max-width:40rem;margin:0 auto"><strong>Waiting for teams</strong>Open this board on a phone, add players, draft teams, then the TV will fill in live.</div>'
      : '';
    var boardHref = esc(bo.boardURL(code));
    return '<div class="tv"><div class="tv-head"><div><div class="wm"><span>Beer</span><b>Olympics</b></div><h1>' + esc(state.day.title || 'Beer Olympics') + '</h1></div>' +
      '<div class="tv-controls"><span class="code-pill">' + esc(code) + '</span>' +
      '<a class="btn btn--ghost tv-exit" href="' + boardHref + '">Exit TV</a></div></div>' +
      (emptyHint || renderLeaderboardTable(lb)) + '</div>';
  }

  function renderChrome() {
    var sync = document.getElementById('sync-pill');
    if (sync) {
      sync.className = 'sync ' + syncClass();
      sync.innerHTML = '<i></i>' + syncLabel();
    }
  }

  function syncOpenSheetDraft() {
    if (!state.sheet) return;
    var form = document.getElementById('new-event-form');
    if (form) {
      if (form.n) state.draft.n = form.n.value;
      if (form.winnerPts) state.draft.winnerPts = form.winnerPts.value;
      if (form.loserPts) state.draft.loserPts = form.loserPts.value;
    }
    var dayForm = document.getElementById('day-form');
    if (dayForm) {
      state.draft._dayTitle = dayForm.title && dayForm.title.value;
      state.draft._dayPlace = dayForm.place && dayForm.place.value;
    }
  }

  function render() {
    syncOpenSheetDraft();
    var root = document.getElementById('app');
    if (tvMode) {
      root.className = 'app is-tv';
      root.innerHTML = renderTV();
      document.title = (state.day.title || 'Beer Olympics') + ' · TV';
      return;
    }

    var body = '';
    if (state.tab === 'standings') body = renderStandings();
    else if (state.tab === 'events') body = renderEvents();
    else if (state.tab === 'teams') body = renderTeams();
    else body = renderMore();

    var watchBanner = watchMode ? '<p class="muted" style="margin:0 0 10px">Spectator mode — scoring is off on this link.</p>' : '';

    root.className = 'app';
    root.innerHTML =
      '<header class="top"><h1 class="wm"><span>Beer</span><b>Olympics</b></h1><div class="top-meta"><span class="code-pill">' + esc(code) + '</span><span class="sync ' + syncClass() + '" id="sync-pill"><i></i>' + syncLabel() + '</span></div></header>' +
      '<main class="main">' + watchBanner + body + '</main>' +
      '<nav class="tabbar" aria-label="Sections">' +
      [
        ['standings', 'Standings', '<path d="M4 20h16"/><path d="M7 16V9"/><path d="M12 16V4"/><path d="M17 16v-5"/>'],
        ['events', 'Events', '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><circle cx="4" cy="6" r="1" fill="currentColor"/><circle cx="4" cy="12" r="1" fill="currentColor"/><circle cx="4" cy="18" r="1" fill="currentColor"/>'],
        ['teams', 'Teams', '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'],
        ['more', 'More', '<circle cx="12" cy="5" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="19" r="1" fill="currentColor"/>']
      ].map(function (t) {
        return '<button type="button" class="tab' + (state.tab === t[0] ? ' is-on' : '') + '" data-tab="' + t[0] + '"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + t[2] + '</svg>' + t[1] + '</button>';
      }).join('') + '</nav>' +
      (canEdit ? '<button type="button" class="fab" data-act="fab-score" aria-label="Score">Score</button>' : '') +
      renderSheet();

    document.title = (state.day.title || 'Beer Olympics') + (watchMode ? ' · Watch' : '');
    bo.rememberDay(code, { title: state.day.title, place: state.day.place });
  }

  /* ── events ── */
  document.getElementById('app').addEventListener('click', function (e) {
    var tab = e.target.closest('[data-tab]');
    if (tab) { state.tab = tab.getAttribute('data-tab'); closeSheet(); return; }

    // Backdrop: only when the dimmed overlay itself is the target (not panel children)
    if (e.target.classList.contains('sheet') && e.target.getAttribute('data-act') === 'backdrop') {
      closeSheet();
      return;
    }

    var el = e.target.closest('[data-act]');
    if (!el || el.getAttribute('data-act') === 'backdrop') return;

    var act = el.getAttribute('data-act');
    var id = el.getAttribute('data-id');

    if (act === 'close-sheet') { closeSheet(); return; }
    if (act === 'pick-type') {
      state.draft.type = el.getAttribute('data-type');
      if (state.draft.type === 'tournament' && !state.draft.bracketType) state.draft.bracketType = 'single-elimination';
      var form = el.closest('form');
      if (form && form.n) state.draft.n = form.n.value;
      if (form && form.winnerPts) state.draft.winnerPts = form.winnerPts.value;
      if (form && form.loserPts) state.draft.loserPts = form.loserPts.value;
      render();
      return;
    }
    if (act === 'pick-br') {
      state.draft.bracketType = el.getAttribute('data-br');
      var formBr = el.closest('form');
      if (formBr && formBr.n) state.draft.n = formBr.n.value;
      if (formBr && formBr.winnerPts) state.draft.winnerPts = formBr.winnerPts.value;
      if (formBr && formBr.loserPts) state.draft.loserPts = formBr.loserPts.value;
      render();
      return;
    }
    if (act === 'br-pick') {
      var seg = el.parentElement;
      if (seg) seg.querySelectorAll('[data-act="br-pick"]').forEach(function (b) { b.classList.remove('is-on'); });
      el.classList.add('is-on');
      return;
    }
    if (act === 'invite') { openSheet('invite'); return; }
    if (act === 'awards') { openSheet('awards'); return; }
    if (act === 'recap') { openSheet('recap'); return; }
    if (act === 'edit-day') { openSheet('edit-day'); return; }
    if (act === 'new-event') {
      state.draft = {
        type: 'placement',
        bracketType: 'single-elimination',
        winnerPts: bo.defaultTournamentPoints.winner,
        loserPts: bo.defaultTournamentPoints.loser
      };
      openSheet('new-event');
      return;
    }
    if (act === 'open-event') { openSheet('event', { id: id }); return; }
    if (act === 'build-teams') { state.draft = {}; openSheet('build-teams'); return; }
    if (act === 'copy') {
      var text = el.getAttribute('data-text') || '';
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { toast('Copied'); }).catch(function () { window.prompt('Copy:', text); });
      } else window.prompt('Copy:', text);
      return;
    }

    if (!canEdit && ['del-player', 'del-team', 'random-teams', 'clear-teams', 'toggle-mode', 'set-status', 'match-win', 'match-clear', 'fab-score', 'gen-bracket', 'rr-random', 'rr-manual', 'rr-pick', 'rr-finish', 'apply-medals', 'set-place'].indexOf(act) >= 0) return;

    if (act === 'fab-score') {
      var live = sortedEvents().find(function (ev) { return ev.status === 'live'; }) || sortedEvents()[0];
      if (!live) { state.tab = 'events'; state.draft = { type: 'placement' }; openSheet('new-event'); return; }
      openSheet('event', { id: live.id });
      return;
    }
    if (act === 'del-player') {
      if (confirm('Remove ' + playerName(id) + '?')) removePlayer(id); return;
    }
    if (act === 'del-team') {
      if (confirm('Remove this team?')) store.del('teams/' + id); return;
    }
    if (act === 'clear-teams') {
      if (confirm('Clear all teams? Players stay on the roster.')) clearTeams(); return;
    }
    if (act === 'random-teams') {
      if (sortedPlayers().length < 1) { toast('Add players first'); return; }
      randomizeTeams().then(function () { toast('Teams randomized'); }); return;
    }
    if (act === 'toggle-mode') {
      saveDay({ teamMode: state.day.teamMode === 'singles' ? 'doubles' : 'singles' }); return;
    }
    if (act === 'set-status') {
      var st = el.getAttribute('data-status');
      patchEvent(id, { status: st }).then(function () {
        toast(st === 'done' ? 'Marked done' : st === 'live' ? 'Set live' : 'Status updated');
      });
      return;
    }
    if (act === 'rename-event') {
      var name = prompt('Event name', state.events[id] && state.events[id].n);
      if (name) patchEvent(id, { n: name.trim().slice(0, 60) }).then(function () { toast('Renamed'); });
      return;
    }
    if (act === 'del-event') {
      if (confirm('Delete this event?')) { store.del('events/' + id); closeSheet(); } return;
    }
    if (act === 'set-place') {
      var eid = el.getAttribute('data-eid');
      var tid = el.getAttribute('data-tid');
      var memberId = el.getAttribute('data-pid');
      var place = Number(el.getAttribute('data-place'));
      var ev = state.events[eid];
      if (memberId) {
        var mpNext = Object.assign({}, (ev && ev.memberPlacements) || {});
        if (place === 0) delete mpNext[memberId];
        else mpNext[memberId] = place;
        var nPlayers = Math.max(playerField().length, 1);
        var ptsPlayer = place > 0 ? pointsForPlace(place, nPlayers) : null;
        patchEvent(eid, { memberPlacements: mpNext, status: ev.status === 'pending' ? 'live' : ev.status }).then(function () {
          toast(place > 0 ? playerName(memberId) + ' → ' + ordinal(place) + ' (' + ptsPlayer + ' pts)' : playerName(memberId) + ' place cleared');
        });
        return;
      }
      var placements = Object.assign({}, (ev && ev.placements) || {});
      if (place === 0) delete placements[tid];
      else placements[tid] = place;
      var nTeams = Math.max(sortedTeams().length, 1);
      var teamPtsMap = {};
      Object.keys(placements).forEach(function (id) {
        teamPtsMap[id] = pointsForPlace(Number(placements[id]), nTeams);
      });
      var memberPoints = memberPointsFromTeamMap(Object.assign({}, ev, { placements: placements }), teamPtsMap);
      var pts = place > 0 ? pointsForPlace(place, nTeams) : null;
      patchEvent(eid, {
        placements: placements,
        memberPoints: memberPoints,
        status: ev.status === 'pending' ? 'live' : ev.status
      }).then(function () {
        toast(place > 0 ? teamName(tid) + ' → ' + ordinal(place) + ' (' + pts + ' pts)' : teamName(tid) + ' place cleared');
      });
      return;
    }
    if (act === 'gen-bracket') {
      var entrants = sortedTeams().map(function (t) { return t.id; });
      var labels = entrants.map(teamName);
      var cur = state.events[id] || {};
      var brType = cur.bracketType || 'single-elimination';
      var bracket = BOBracket.generateBracket(labels, brType, 'random');
      var tPts = cur.tournamentPoints || Object.assign({}, bo.defaultTournamentPoints);
      patchEvent(id, { bracket: bracket, bracketType: brType, entrants: entrants, tournamentPoints: tPts, status: 'live' }).then(function () {
        toast(brType === 'round-robin' ? 'Matchups ready' : 'Bracket generated');
      });
      return;
    }
    if (act === 'rr-random') {
      var entrantsRr = sortedTeams().map(function (t) { return t.id; });
      if (entrantsRr.length < 2) { toast('Need 2+ teams'); return; }
      var labelsRr = entrantsRr.map(teamName);
      patchEvent(id, {
        bracket: BOBracket.generateRoundRobin(BOBracket.shuffle(labelsRr)),
        bracketType: 'round-robin',
        entrants: entrantsRr,
        status: 'live'
      }).then(function () { toast('Random matchups set'); });
      return;
    }
    if (act === 'rr-manual') {
      var entrantsM = sortedTeams().map(function (t) { return t.id; });
      if (entrantsM.length < 2) { toast('Need 2+ teams'); return; }
      state.draft.rrPick = null;
      patchEvent(id, {
        bracket: BOBracket.emptyRoundRobin(),
        bracketType: 'round-robin',
        entrants: entrantsM,
        status: 'live'
      }).then(function () { toast('Add matchups by tapping two teams'); });
      return;
    }
    if (act === 'rr-pick-clear') {
      state.draft.rrPick = null;
      render();
      return;
    }
    if (act === 'rr-pick') {
      var eidPick = el.getAttribute('data-eid');
      var label = el.getAttribute('data-label');
      var evPick = state.events[eidPick];
      if (!evPick || !evPick.bracket) return;
      if (!state.draft.rrPick) {
        state.draft.rrPick = label;
        render();
        return;
      }
      if (state.draft.rrPick === label) {
        state.draft.rrPick = null;
        render();
        return;
      }
      var bracketPick = JSON.parse(JSON.stringify(evPick.bracket));
      var ok = BOBracket.addMatchup(bracketPick, state.draft.rrPick, label);
      state.draft.rrPick = null;
      if (!ok) { toast('That matchup already exists'); render(); return; }
      patchEvent(eidPick, { bracket: bracketPick }).then(function () { toast('Matchup added'); });
      return;
    }
    if (act === 'rr-finish') {
      patchEvent(id, { status: 'done' }).then(function () { toast('Round robin finished'); });
      return;
    }
    if (act === 'match-win') {
      var eid = el.getAttribute('data-eid');
      var mid = el.getAttribute('data-mid');
      var winner = el.getAttribute('data-winner');
      var ev = state.events[eid];
      if (!ev || !ev.bracket) return;
      var bracket = JSON.parse(JSON.stringify(ev.bracket));
      BOBracket.recordResult(bracket, mid, winner);
      patchEvent(eid, { bracket: bracket, status: ev.status === 'pending' ? 'live' : ev.status }).then(function () {
        toast(winner + ' wins');
      });
      return;
    }
    if (act === 'match-clear') {
      var eid = el.getAttribute('data-eid');
      var mid = el.getAttribute('data-mid');
      var ev = state.events[eid];
      var bracket = JSON.parse(JSON.stringify(ev.bracket));
      BOBracket.clearResult(bracket, mid);
      patchEvent(eid, { bracket: bracket }).then(function () { toast('Result cleared'); });
      return;
    }
    if (act === 'apply-medals') {
      var ev = state.events[id];
      var byLabel = {};
      (ev.entrants || []).forEach(function (tid) { byLabel[teamName(tid)] = tid; });
      var raw = BOBracket.placementsFromBracket(ev.bracket, (ev.entrants || []).map(teamName));
      var placements = {};
      Object.keys(raw).forEach(function (label) {
        if (byLabel[label]) placements[byLabel[label]] = raw[label];
      });
      var nField = eventFieldCount(Object.assign({}, ev, { placements: placements }));
      var custom = tournamentCustom(ev);
      var teamPtsMap = {};
      Object.keys(placements).forEach(function (tid) {
        teamPtsMap[tid] = pointsForPlace(Number(placements[tid]), nField, custom);
      });
      var memberPoints = memberPointsFromTeamMap(ev, teamPtsMap);
      patchEvent(id, { placements: placements, memberPoints: memberPoints, status: 'done' }).then(function () { toast('Placement points applied'); });
      return;
    }
    if (act === 'pick-player') {
      state.draft.selected = id;
      render(); return;
    }
    if (act === 'draft-new-team') {
      state.draft.teams = state.draft.teams || [];
      state.draft.teams.push({ members: [], name: '' });
      render(); return;
    }
    if (act === 'drop-team') {
      var idx = Number(el.getAttribute('data-idx'));
      var d = state.draft;
      if (!d.selected) { toast('Pick a player first'); return; }
      var size = state.day.teamMode === 'singles' ? 1 : 2;
      var team = d.teams[idx];
      if (team.members.length >= size) { toast('Team is full'); return; }
      team.members.push(d.selected);
      d.pool = d.pool.filter(function (p) { return p !== d.selected; });
      team.name = team.members.map(playerName).join(' & ');
      d.selected = null;
      render(); return;
    }
    if (act === 'undraft') {
      var idx = Number(el.getAttribute('data-idx'));
      var pid = el.getAttribute('data-id');
      var team = state.draft.teams[idx];
      team.members = team.members.filter(function (m) { return m !== pid; });
      team.name = team.members.map(playerName).join(' & ');
      state.draft.pool.push(pid);
      render(); return;
    }
    if (act === 'save-draft-teams') {
      var d = state.draft;
      clearTeams().then(function () {
        return Promise.all((d.teams || []).filter(function (t) { return t.members.length; }).map(function (t) {
          return createTeam(t.members, t.name);
        }));
      }).then(function () { closeSheet(); toast('Teams saved'); });
      return;
    }
  });

  document.getElementById('app').addEventListener('submit', function (e) {
    var form = e.target;
    if (form.id === 'add-player-form') {
      e.preventDefault();
      var name = form.name.value;
      addPlayer(name).then(function () { form.reset(); toast('Added'); }).catch(function () {});
      return;
    }
    if (form.id === 'new-event-form') {
      e.preventDefault();
      var n = form.n.value.trim();
      var type = state.draft.type || 'placement';
      var data = { n: n, type: type };
      if (type === 'tournament') {
        data.bracketType = state.draft.bracketType || 'single-elimination';
        if (data.bracketType !== 'round-robin') {
          data.tournamentPoints = {
            winner: form.winnerPts && form.winnerPts.value !== '' ? Number(form.winnerPts.value) : bo.defaultTournamentPoints.winner,
            loser: form.loserPts && form.loserPts.value !== '' ? Number(form.loserPts.value) : bo.defaultTournamentPoints.loser
          };
        }
      }
      createEvent(data).then(function (id) { openSheet('event', { id: id }); toast('Event created'); });
      return;
    }
    if (form.id === 'day-form') {
      e.preventDefault();
      saveDay({
        title: form.title.value.trim(),
        place: form.place.value.trim()
      }).then(function () { closeSheet(); toast('Saved'); });
      return;
    }
    if (form.id === 'tournament-points-form') {
      e.preventDefault();
      var btn = form.querySelector('button');
      var eid = btn && btn.getAttribute('data-eid');
      if (!eid) return;
      patchEvent(eid, {
        tournamentPoints: {
          winner: form.winner && form.winner.value !== '' ? Number(form.winner.value) : bo.defaultTournamentPoints.winner,
          loser: form.loser && form.loser.value !== '' ? Number(form.loser.value) : bo.defaultTournamentPoints.loser
        }
      }).then(function () { toast('Points settings saved'); });
      return;
    }
    if (form.id === 'race-form') {
      e.preventDefault();
      var btn = form.querySelector('button.btn');
      var eid = btn && btn.getAttribute('data-eid');
      var scores = {};
      var memberTimes = {};
      Array.prototype.forEach.call(form.elements, function (inp) {
        if (!inp.name || inp.type !== 'number' || inp.value === '') return;
        if (inp.name.indexOf('m:') === 0) memberTimes[inp.name.slice(2)] = Number(inp.value);
        else scores[inp.name] = Number(inp.value);
      });
      // Duo: team time = average of partners
      if (Object.keys(memberTimes).length) {
        sortedTeams().forEach(function (t) {
          var members = t.members || [];
          if (!members.length) return;
          var sum = 0;
          var counted = 0;
          members.forEach(function (pid) {
            if (memberTimes[pid] != null) { sum += memberTimes[pid]; counted += 1; }
          });
          if (counted) scores[t.id] = sum / counted;
        });
      }
      var patch = { scores: scores, higherWins: false, status: 'live' };
      if (Object.keys(memberTimes).length) patch.memberTimes = memberTimes;
      // Credit place points to each member after ranking by team time
      var tmpEv = Object.assign({}, state.events[eid] || {}, patch);
      var teamPts = eventPointsMap(tmpEv);
      patch.memberPoints = memberPointsFromTeamMap(tmpEv, teamPts);
      patchEvent(eid, patch).then(function () { toast('Times saved'); });
      return;
    }
    if (form.id === 'manual-form') {
      e.preventDefault();
      var btn = form.querySelector('button.btn');
      var eid = btn && btn.getAttribute('data-eid');
      var awarded = {};
      var memberPoints = {};
      Array.prototype.forEach.call(form.elements, function (inp) {
        if (!inp.name || inp.type !== 'number' || inp.value === '') return;
        if (inp.name.indexOf('m:') === 0) memberPoints[inp.name.slice(2)] = Number(inp.value);
        else awarded[inp.name] = Number(inp.value);
      });
      if (Object.keys(memberPoints).length) {
        sortedTeams().forEach(function (t) {
          var members = t.members || [];
          if (!members.length) return;
          var sum = 0;
          var counted = 0;
          members.forEach(function (pid) {
            if (memberPoints[pid] != null) { sum += memberPoints[pid]; counted += 1; }
          });
          if (counted) awarded[t.id] = Math.round(sum / counted);
        });
      } else {
        memberPoints = memberPointsFromTeamMap({ memberPoints: {} }, awarded);
      }
      patchEvent(eid, { pointsAwarded: awarded, memberPoints: memberPoints, status: 'live' }).then(function () { toast('Points saved'); });
      return;
    }
  });

  // Initial paint + boot
  render();
  boot();
})();
