/* Simplified tournament brackets for Beer Olympics events (SE + RR). */
(function (global) {
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function generateSingleElimination(participants) {
    var ordered = participants.slice();
    var rounds = [];
    var firstRound = [];
    for (var i = 0; i < ordered.length; i += 2) {
      firstRound.push({
        id: 'match-r0-' + firstRound.length,
        player1: ordered[i],
        player2: ordered[i + 1] || 'BYE',
        winner: null,
        round: 0,
        matchNum: firstRound.length + 1
      });
    }
    rounds.push(firstRound);

    var numRounds = Math.max(1, Math.ceil(Math.log2(Math.max(ordered.length, 2))));
    for (var roundNum = 1; roundNum < numRounds; roundNum++) {
      var numMatches = Math.ceil(rounds[roundNum - 1].length / 2);
      var nextRound = [];
      for (var m = 0; m < numMatches; m++) {
        nextRound.push({
          id: 'match-r' + roundNum + '-' + m,
          player1: 'TBD',
          player2: 'TBD',
          winner: null,
          round: roundNum,
          matchNum: m + 1
        });
      }
      rounds.push(nextRound);
    }

    // Auto-advance BYEs
    firstRound.forEach(function (match) {
      if (match.player2 === 'BYE' && match.player1 && match.player1 !== 'TBD') {
        match.winner = match.player1;
        advanceWinner(match, rounds);
      }
    });

    return { type: 'single-elimination', rounds: rounds };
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
          matchNum: matches.length + 1
        });
      }
    }
    return { type: 'round-robin', rounds: [matches] };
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

  function clearDownstream(match, rounds) {
    // When editing a result, wipe winners that depended on this match
    if (match.round >= rounds.length - 1) return;
    var nextIdx = Math.floor(match.matchNum - 1) / 2 | 0;
    var next = rounds[match.round + 1][nextIdx];
    if (!next) return;
    var slot = match.matchNum % 2 === 1 ? 'player1' : 'player2';
    if (next[slot] === match.winner || next[slot] === 'TBD' || !match.winner) {
      // Recursively clear if this match had a winner feeding forward
    }
    var old = next[slot];
    next[slot] = 'TBD';
    if (next.winner && (next.winner === old || next.player1 === 'TBD' || next.player2 === 'TBD')) {
      var prevWinner = next.winner;
      next.winner = null;
      // Clear further using a synthetic clear
      clearFrom(next, rounds, prevWinner);
    }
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

  function recordResult(bracket, matchId, winner) {
    var rounds = bracket.rounds || [];
    for (var r = 0; r < rounds.length; r++) {
      for (var i = 0; i < rounds[r].length; i++) {
        var match = rounds[r][i];
        if (match.id !== matchId) continue;
        if (winner !== match.player1 && winner !== match.player2) return false;
        if (match.winner) clearFrom(match, rounds, match.winner);
        match.winner = winner;
        if (bracket.type === 'single-elimination') advanceWinner(match, rounds);
        return true;
      }
    }
    return false;
  }

  function clearResult(bracket, matchId) {
    var rounds = bracket.rounds || [];
    for (var r = 0; r < rounds.length; r++) {
      for (var i = 0; i < rounds[r].length; i++) {
        var match = rounds[r][i];
        if (match.id !== matchId) continue;
        if (match.winner) clearFrom(match, rounds, match.winner);
        match.winner = null;
        return true;
      }
    }
    return false;
  }

  function champion(bracket) {
    if (!bracket || !bracket.rounds || !bracket.rounds.length) return null;
    if (bracket.type === 'round-robin') {
      var wins = {};
      bracket.rounds[0].forEach(function (m) {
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
    var list = (entrants || []).slice();
    var wins = {};
    list.forEach(function (e) { wins[e] = 0; });
    ((bracket && bracket.rounds) || []).forEach(function (round) {
      (round || []).forEach(function (m) {
        if (m.winner && Object.prototype.hasOwnProperty.call(wins, m.winner)) {
          wins[m.winner] += 1;
        } else if (m.winner && list.indexOf(m.winner) < 0) {
          // Champion label may already be in list; ignore unknowns
        } else if (m.winner) {
          wins[m.winner] = (wins[m.winner] || 0) + 1;
          if (list.indexOf(m.winner) < 0) list.push(m.winner);
        }
      });
    });
    // Prefer known entrants; append any extras from the bracket
    Object.keys(wins).forEach(function (name) {
      if (list.indexOf(name) < 0) list.push(name);
    });
    var ranked = list.slice().sort(function (a, b) {
      return (wins[b] || 0) - (wins[a] || 0) || String(a).localeCompare(String(b));
    });
    var places = {};
    ranked.forEach(function (name, idx) { places[name] = idx + 1; });
    return places;
  }

  function roundLabel(bracket, roundIdx) {
    if (!bracket || !bracket.rounds) return 'Round ' + (roundIdx + 1);
    if (bracket.type === 'round-robin') return 'Matches';
    var left = bracket.rounds.length - roundIdx;
    if (left === 1) return 'Final';
    if (left === 2) return 'Semifinals';
    if (left === 3) return 'Quarterfinals';
    return 'Round of ' + (bracket.rounds[roundIdx].length * 2);
  }

  global.BOBracket = {
    generateBracket: generateBracket,
    recordResult: recordResult,
    clearResult: clearResult,
    champion: champion,
    placementsFromBracket: placementsFromBracket,
    roundLabel: roundLabel,
    shuffle: shuffle
  };
})(window);
