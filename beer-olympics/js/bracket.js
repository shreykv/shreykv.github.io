/* Tournament brackets + round-robin matchups for Beer Olympics. */
(function (global) {
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function nextPowerOf2(n) {
    var p = 1;
    while (p < n) p <<= 1;
    return Math.max(p, 2);
  }

  /** Classic bracket slot order for seeds 1..size (e.g. 8 → 1,8,4,5,2,7,3,6). */
  function seedSlots(size) {
    if (size <= 1) return [1];
    var half = seedSlots(size / 2);
    var out = [];
    for (var i = 0; i < half.length; i++) {
      out.push(half[i]);
      out.push(size + 1 - half[i]);
    }
    return out;
  }

  /**
   * Standard single-elim: pad to next power of 2, top seeds get byes,
   * lower seeds play in first (e.g. 5 teams → 4v5 play-in, then 1 vs W, 2 vs 3).
   */
  function generateSingleElimination(participants) {
    var ordered = participants.slice();
    var n = ordered.length;
    var size = nextPowerOf2(n);
    var slots = seedSlots(size);
    // Map seed number → name; seeds above n are BYEs
    function nameForSeed(seed) {
      if (seed <= n) return ordered[seed - 1];
      return 'BYE';
    }

    var rounds = [];
    var firstRound = [];
    for (var i = 0; i < slots.length; i += 2) {
      var a = nameForSeed(slots[i]);
      var b = nameForSeed(slots[i + 1]);
      // Prefer real team in player1 when paired with BYE
      if (a === 'BYE' && b !== 'BYE') { var tmp = a; a = b; b = tmp; }
      firstRound.push({
        id: 'match-r0-' + firstRound.length,
        player1: a,
        player2: b,
        winner: null,
        round: 0,
        matchNum: firstRound.length + 1,
        kind: 'main'
      });
    }
    rounds.push(firstRound);

    var numRounds = Math.log2(size);
    for (var roundNum = 1; roundNum < numRounds; roundNum++) {
      var numMatches = size / Math.pow(2, roundNum + 1);
      var nextRound = [];
      for (var m = 0; m < numMatches; m++) {
        nextRound.push({
          id: 'match-r' + roundNum + '-' + m,
          player1: 'TBD',
          player2: 'TBD',
          winner: null,
          round: roundNum,
          matchNum: m + 1,
          kind: 'main'
        });
      }
      rounds.push(nextRound);
    }

    // Auto-advance every BYE match into later rounds
    firstRound.forEach(function (match) {
      if (match.player1 === 'BYE' && match.player2 === 'BYE') return;
      if (match.player2 === 'BYE' && match.player1 && match.player1 !== 'TBD') {
        match.winner = match.player1;
        advanceWinner(match, rounds);
      } else if (match.player1 === 'BYE' && match.player2 && match.player2 !== 'TBD') {
        match.winner = match.player2;
        advanceWinner(match, rounds);
      }
    });

    var placement = [];
    if (rounds.length >= 2 && n >= 4) {
      placement.push({
        id: 'place-3',
        label: '3rd place',
        forPlaces: [3, 4],
        player1: 'TBD',
        player2: 'TBD',
        winner: null,
        kind: 'consolation'
      });
    }
    // Full 5th–8th consolation only when the field is large enough
    if (n >= 8) {
      placement.push({
        id: 'place-5a',
        label: '5th–8th (A)',
        forPlaces: [5, 6, 7, 8],
        player1: 'TBD',
        player2: 'TBD',
        winner: null,
        kind: 'consolation',
        feeds: 'place-5'
      });
      placement.push({
        id: 'place-5b',
        label: '5th–8th (B)',
        forPlaces: [5, 6, 7, 8],
        player1: 'TBD',
        player2: 'TBD',
        winner: null,
        kind: 'consolation',
        feeds: 'place-5'
      });
      placement.push({
        id: 'place-5',
        label: '5th place',
        forPlaces: [5, 6],
        player1: 'TBD',
        player2: 'TBD',
        winner: null,
        kind: 'consolation'
      });
      placement.push({
        id: 'place-7',
        label: '7th place',
        forPlaces: [7, 8],
        player1: 'TBD',
        player2: 'TBD',
        winner: null,
        kind: 'consolation'
      });
    }

    return { type: 'single-elimination', rounds: rounds, placement: placement, fieldSize: size };
  }

  function generateRoundRobin(participants) {
    var matches = [];
    for (var i = 0; i < participants.length; i++) {
      for (var j = i + 1; j < participants.length; j++) {
        matches.push({
          id: 'match-' + i + '-' + j,
          player1: participants[i],
          player2: participants[j],
          winner: null,
          round: 0,
          matchNum: matches.length + 1,
          kind: 'rr'
        });
      }
    }
    return { type: 'round-robin', rounds: [matches], placement: [] };
  }

  function emptyRoundRobin() {
    return { type: 'round-robin', rounds: [[]], placement: [] };
  }

  function addMatchup(bracket, p1, p2) {
    if (!bracket || bracket.type !== 'round-robin') return false;
    if (!p1 || !p2 || p1 === p2) return false;
    bracket.rounds = bracket.rounds || [[]];
    if (!bracket.rounds[0]) bracket.rounds[0] = [];
    var exists = bracket.rounds[0].some(function (m) {
      return (m.player1 === p1 && m.player2 === p2) || (m.player1 === p2 && m.player2 === p1);
    });
    if (exists) return false;
    bracket.rounds[0].push({
      id: 'match-' + Date.now().toString(36) + '-' + bracket.rounds[0].length,
      player1: p1,
      player2: p2,
      winner: null,
      round: 0,
      matchNum: bracket.rounds[0].length + 1,
      kind: 'rr'
    });
    return true;
  }

  function generateBracket(participants, type, seeding) {
    var ordered = seeding === 'keep' ? participants.slice() : shuffle(participants);
    if (type === 'round-robin') return generateRoundRobin(ordered);
    return generateSingleElimination(ordered);
  }

  function advanceWinner(match, rounds) {
    if (!match.winner || match.round >= rounds.length - 1) return;
    var next = rounds[match.round + 1][Math.floor(match.matchNum - 1) / 2 | 0];
    if (!next) return;
    if (match.matchNum % 2 === 1) next.player1 = match.winner;
    else next.player2 = match.winner;
  }

  function clearFrom(match, rounds, prevWinner) {
    if (match.round >= rounds.length - 1) return;
    var nextIdx = Math.floor(match.matchNum - 1) / 2 | 0;
    var next = rounds[match.round + 1][nextIdx];
    if (!next) return;
    var slot = match.matchNum % 2 === 1 ? 'player1' : 'player2';
    if (next[slot] === prevWinner) {
      next[slot] = 'TBD';
      if (next.winner) {
        var w = next.winner;
        next.winner = null;
        clearFrom(next, rounds, w);
      }
    }
  }

  function loserOf(match) {
    if (!match || !match.winner) return null;
    if (match.winner === match.player1) return match.player2;
    if (match.winner === match.player2) return match.player1;
    return null;
  }

  function findPlacement(bracket, id) {
    return ((bracket && bracket.placement) || []).find(function (m) { return m.id === id; });
  }

  function fillConsolation(bracket) {
    if (!bracket || bracket.type !== 'single-elimination') return;
    var rounds = bracket.rounds || [];
    var placement = bracket.placement || [];
    if (!placement.length) return;

    // Bronze: losers of both semis
    var bronze = findPlacement(bracket, 'place-3');
    if (bronze && rounds.length >= 2) {
      var semis = rounds[rounds.length - 2] || [];
      if (semis.length >= 2 && semis[0].winner && semis[1].winner) {
        var l0 = loserOf(semis[0]);
        var l1 = loserOf(semis[1]);
        if (l0 && l1 && l0 !== 'BYE' && l1 !== 'BYE' && l0 !== 'TBD' && l1 !== 'TBD') {
          if (bronze.player1 === 'TBD' && bronze.player2 === 'TBD') {
            bronze.player1 = l0;
            bronze.player2 = l1;
          }
        }
      }
    }

    // 5th–8th: losers of quarterfinals (round index length-3)
    if (rounds.length >= 3) {
      var qf = rounds[rounds.length - 3] || [];
      var losers = [];
      qf.forEach(function (m) {
        var l = loserOf(m);
        if (l && l !== 'BYE' && l !== 'TBD') losers.push(l);
      });
      var a = findPlacement(bracket, 'place-5a');
      var b = findPlacement(bracket, 'place-5b');
      if (losers.length >= 4 && a && b && a.player1 === 'TBD' && b.player1 === 'TBD') {
        a.player1 = losers[0];
        a.player2 = losers[1];
        b.player1 = losers[2];
        b.player2 = losers[3];
      }
      var fifth = findPlacement(bracket, 'place-5');
      var seventh = findPlacement(bracket, 'place-7');
      if (a && b && a.winner && b.winner && fifth && seventh) {
        var al = loserOf(a);
        var bl = loserOf(b);
        if (fifth.player1 === 'TBD') {
          fifth.player1 = a.winner;
          fifth.player2 = b.winner;
        }
        if (seventh.player1 === 'TBD' && al && bl) {
          seventh.player1 = al;
          seventh.player2 = bl;
        }
      }
    }
  }

  function findMatch(bracket, matchId) {
    var rounds = (bracket && bracket.rounds) || [];
    for (var r = 0; r < rounds.length; r++) {
      for (var i = 0; i < rounds[r].length; i++) {
        if (rounds[r][i].id === matchId) return { match: rounds[r][i], area: 'main' };
      }
    }
    var placement = (bracket && bracket.placement) || [];
    for (var p = 0; p < placement.length; p++) {
      if (placement[p].id === matchId) return { match: placement[p], area: 'placement' };
    }
    return null;
  }

  function recordResult(bracket, matchId, winner) {
    var found = findMatch(bracket, matchId);
    if (!found) return false;
    var match = found.match;
    if (winner !== match.player1 && winner !== match.player2) return false;
    if (found.area === 'main' && match.winner) {
      clearFrom(match, bracket.rounds, match.winner);
    }
    match.winner = winner;
    if (found.area === 'main' && bracket.type === 'single-elimination') {
      advanceWinner(match, bracket.rounds);
    }
    fillConsolation(bracket);
    return true;
  }

  function clearResult(bracket, matchId) {
    var found = findMatch(bracket, matchId);
    if (!found) return false;
    var match = found.match;
    if (found.area === 'main' && match.winner) {
      clearFrom(match, bracket.rounds, match.winner);
    }
    match.winner = null;
    // Reset dependent consolation slots that are no longer valid
    if (bracket.type === 'single-elimination') {
      (bracket.placement || []).forEach(function (pm) {
        if (pm.id === 'place-3' || pm.id === 'place-5a' || pm.id === 'place-5b' || pm.id === 'place-5' || pm.id === 'place-7') {
          // Soft reset only TBD-able matches when main results cleared — keep simple: if players were TBD-fed, wipe
        }
      });
      fillConsolation(bracket);
    }
    return true;
  }

  function champion(bracket) {
    if (!bracket || !bracket.rounds || !bracket.rounds.length) return null;
    if (bracket.type === 'round-robin') {
      var wins = {};
      (bracket.rounds[0] || []).forEach(function (m) {
        if (!m.winner) return;
        wins[m.winner] = (wins[m.winner] || 0) + 1;
      });
      var best = null, bestW = -1;
      Object.keys(wins).forEach(function (name) {
        if (wins[name] > bestW) { bestW = wins[name]; best = name; }
      });
      return best;
    }
    var finalRound = bracket.rounds[bracket.rounds.length - 1];
    var final = finalRound && finalRound[0];
    return final && final.winner ? final.winner : null;
  }

  function placementsFromBracket(bracket, entrants) {
    var places = {};
    var list = (entrants || []).slice();

    if (bracket && bracket.type === 'round-robin') {
      var wins = {};
      list.forEach(function (e) { wins[e] = 0; });
      ((bracket.rounds && bracket.rounds[0]) || []).forEach(function (m) {
        if (m.winner && Object.prototype.hasOwnProperty.call(wins, m.winner)) wins[m.winner] += 1;
      });
      var ranked = list.slice().sort(function (a, b) {
        return (wins[b] || 0) - (wins[a] || 0) || String(a).localeCompare(String(b));
      });
      ranked.forEach(function (name, idx) { places[name] = idx + 1; });
      return places;
    }

    // Single-elim: final + consolation place matches
    var rounds = (bracket && bracket.rounds) || [];
    if (rounds.length) {
      var final = rounds[rounds.length - 1][0];
      if (final && final.winner) {
        places[final.winner] = 1;
        var fl = loserOf(final);
        if (fl && fl !== 'BYE' && fl !== 'TBD') places[fl] = 2;
      }
    }
    ((bracket && bracket.placement) || []).forEach(function (m) {
      if (!m.winner || !m.forPlaces || m.forPlaces.length < 2) return;
      // Only assign from decisive placement finals (exactly 2 places)
      if (m.forPlaces.length === 2) {
        places[m.winner] = m.forPlaces[0];
        var pl = loserOf(m);
        if (pl && pl !== 'BYE' && pl !== 'TBD') places[pl] = m.forPlaces[1];
      }
    });

    // Anyone left: rank by how far they got (later round exit = better)
    var exitRound = {};
    list.forEach(function (e) { exitRound[e] = -1; });
    rounds.forEach(function (round, ri) {
      round.forEach(function (m) {
        [m.player1, m.player2].forEach(function (p) {
          if (p && p !== 'TBD' && p !== 'BYE') exitRound[p] = Math.max(exitRound[p] || -1, ri);
        });
      });
    });
    var unplaced = list.filter(function (e) { return !places[e]; });
    unplaced.sort(function (a, b) {
      return (exitRound[b] || -1) - (exitRound[a] || -1) || String(a).localeCompare(String(b));
    });
    var nextPlace = 1;
    unplaced.forEach(function (name) {
      while (Object.keys(places).some(function (k) { return places[k] === nextPlace; })) nextPlace++;
      places[name] = nextPlace++;
    });
    return places;
  }

  /**
   * RR per-match points from team count n:
   * mean = avg of 0…(n-1) = (n-1)/2
   * spread scales with field size; winner/loser are ceiled to whole numbers.
   */
  function rrMatchPoints(n, spread) {
    n = Math.max(Number(n) || 2, 2);
    var mean = (n - 1) / 2;
    var autoSpread = Math.max(1, Math.round((n - 1) / 4));
    var k = spread != null && spread !== '' && isFinite(Number(spread)) ? Number(spread) : autoSpread;
    var winner = Math.ceil(mean + k);
    var loser = Math.max(0, Math.ceil(mean - k));
    // Keep loser strictly below winner when ceil collapses both
    if (loser >= winner && winner > 0) loser = winner - 1;
    return {
      mean: mean,
      spread: k,
      autoSpread: autoSpread,
      winner: winner,
      loser: loser,
      n: n
    };
  }

  function rrPointsFromBracket(bracket, entrants, spread, teamCount) {
    var n = teamCount != null ? teamCount : ((entrants || []).length || 2);
    var pts = rrMatchPoints(n, spread);
    var out = {};
    (entrants || []).forEach(function (e) { out[e] = 0; });
    ((bracket && bracket.rounds && bracket.rounds[0]) || []).forEach(function (m) {
      if (!m.winner) return;
      var loser = loserOf(m);
      if (Object.prototype.hasOwnProperty.call(out, m.winner)) out[m.winner] += pts.winner;
      if (loser && Object.prototype.hasOwnProperty.call(out, loser)) out[loser] += pts.loser;
    });
    return out;
  }

  function isByeMatch(match) {
    return !!(match && (match.player1 === 'BYE' || match.player2 === 'BYE'));
  }

  function roundLabel(bracket, roundIdx) {
    if (!bracket || !bracket.rounds) return 'Round ' + (roundIdx + 1);
    if (bracket.type === 'round-robin') return 'Matchups';
    var round = bracket.rounds[roundIdx] || [];
    var left = bracket.rounds.length - roundIdx;
    if (roundIdx === 0) {
      var live = round.filter(function (m) { return !isByeMatch(m); }).length;
      if (live === 1 && round.length > 1) return 'Play-in';
      if (live < round.length && live > 0) return 'Round of ' + (round.length * 2);
    }
    if (left === 1) return 'Final';
    if (left === 2) return 'Semifinals';
    if (left === 3) return 'Quarterfinals';
    return 'Round of ' + (round.length * 2);
  }

  function allMatchesComplete(bracket) {
    if (!bracket) return false;
    if (bracket.type === 'round-robin') {
      var ms = (bracket.rounds && bracket.rounds[0]) || [];
      return ms.length > 0 && ms.every(function (m) { return !!m.winner; });
    }
    var mainDone = ((bracket.rounds || [])).every(function (round) {
      return round.every(function (m) {
        if (isByeMatch(m)) return !!m.winner;
        if (m.player1 === 'TBD' || m.player2 === 'TBD') return false;
        return !!m.winner;
      });
    });
    if (!mainDone) return false;
    return ((bracket.placement || [])).every(function (m) {
      if (m.player1 === 'TBD' || m.player2 === 'TBD') return true; // unused slot
      return !!m.winner;
    });
  }

  global.BOBracket = {
    generateBracket: generateBracket,
    generateRoundRobin: generateRoundRobin,
    emptyRoundRobin: emptyRoundRobin,
    addMatchup: addMatchup,
    recordResult: recordResult,
    clearResult: clearResult,
    champion: champion,
    placementsFromBracket: placementsFromBracket,
    rrMatchPoints: rrMatchPoints,
    rrPointsFromBracket: rrPointsFromBracket,
    roundLabel: roundLabel,
    isByeMatch: isByeMatch,
    allMatchesComplete: allMatchesComplete,
    fillConsolation: fillConsolation,
    shuffle: shuffle
  };
})(window);
