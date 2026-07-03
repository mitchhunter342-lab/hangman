/* Football Hangman — guess a Premier League player's name letter by letter.
   Pure vanilla JS, static site. Data: data/players.json (built by
   football-data/adapters/hangman.py). Leaderboard is local-only for now, behind
   a small provider so a shared backend can drop in later. */
(function () {
  "use strict";

  var LIVES = 4;                 // wrong guesses allowed
  var PARTS = ["part-head", "part-body", "part-arms", "part-legs"];
  var LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

  // Scoring: fewer revealed letters + fewer misses => more points.
  var BASE = 1000, REVEAL_COST = 60, MISS_COST = 120, MIN_SCORE = 50;
  var DIFF_MULT = { easy: 1.0, hard: 1.5 };

  var players = [];
  var pool = [];
  var recent = [];
  var mode = "endless";          // "endless" | "daily"
  var difficulty = "easy";       // "easy" | "hard"
  var state = null;
  var els = {};

  // ---- storage helpers -------------------------------------------------
  function load(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  }
  function save(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }
  function todayKey() {
    var d = new Date();
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  }

  // ---- deterministic RNG (for daily pick + seeded leaderboard) ---------
  function hashStr(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---- stats -----------------------------------------------------------
  function getStats() { return load("hm_stats", { played: 0, wins: 0, streak: 0, best: 0 }); }
  function renderStats() {
    var s = getStats();
    els.streak.textContent = s.streak;
    els.best.textContent = s.best;
    els.played.textContent = s.played;
    els.score.textContent = load("hm_today_" + todayKey(), 0);
  }
  function recordResult(win, score) {
    var s = getStats();
    s.played += 1;
    if (win) { s.wins += 1; s.streak += 1; if (s.streak > s.best) s.best = s.streak; }
    else { s.streak = 0; }
    save("hm_stats", s);
    if (score > 0) {
      var tk = "hm_today_" + todayKey();
      save(tk, (load(tk, 0) || 0) + score);
    }
    renderStats();
  }

  // ================= LEADERBOARD PROVIDER ==============================
  // Swap LocalProvider for an HttpProvider (calling /api/leaderboard) later —
  // the game only uses submit() and top(), so nothing else changes.
  var BOT_NAMES = ["JDX", "MOU", "KAT", "R9", "SAZ", "TQL", "VIK", "POG", "ZED",
    "MAX", "LUN", "BEX", "GAZ", "FOX", "NRA", "TOM", "KIP", "AVA"];

  var LocalProvider = {
    _key: function (dk, diff) { return "hm_lb_" + diff + "_" + dk; },
    _meKey: function (dk, diff) { return "hm_lbme_" + diff + "_" + dk; },
    // Deterministic "other players" for the day so the board looks alive.
    _bots: function (dk, diff) {
      var rnd = mulberry32(hashStr("lb|" + diff + "|" + dk));
      var ceil = diff === "hard" ? 1500 : 1000;
      var used = {}, out = [];
      var n = 7 + Math.floor(rnd() * 4);
      for (var i = 0; i < n; i++) {
        var h; do { h = BOT_NAMES[Math.floor(rnd() * BOT_NAMES.length)]; } while (used[h]);
        used[h] = 1;
        out.push({ handle: h, score: Math.round((0.35 + rnd() * 0.6) * ceil) });
      }
      return out;
    },
    submit: function (dk, diff, handle, score) {
      var k = this._meKey(dk, diff);
      var cur = load(k, null);
      if (!cur || score > cur.score) save(k, { handle: handle, score: score });
    },
    top: function (dk, diff, limit) {
      var rows = this._bots(dk, diff).slice();
      var me = load(this._meKey(dk, diff), null);
      for (var i = 0; i < rows.length; i++) rows[i].me = false;
      if (me) rows.push({ handle: me.handle, score: me.score, me: true });
      rows.sort(function (a, b) { return b.score - a.score; });
      return rows.slice(0, limit || 10);
    }
  };
  var Leaderboard = LocalProvider;

  function getHandle() {
    var h = load("hm_handle", null);
    if (!h) {
      var raw = (window.prompt("Enter a 3-letter tag for the leaderboard:", "YOU") || "YOU");
      h = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3) || "YOU";
      save("hm_handle", h);
    }
    return h;
  }
  function renderLeaderboard() {
    var dk = todayKey();
    var rows = Leaderboard.top(dk, difficulty, 10);
    els.lbSub.textContent = (difficulty === "easy" ? "Easy" : "Hard") + " · " + dk;
    els.lbList.innerHTML = "";
    rows.forEach(function (r) {
      var li = document.createElement("li");
      if (r.me) li.className = "me";
      li.innerHTML = '<span class="lb-handle">' + r.handle + '</span>' +
                     '<span class="lb-score">' + r.score + '</span>';
      els.lbList.appendChild(li);
    });
  }

  // ================= POOL / ROUND LIFECYCLE ============================
  function rebuildPool() {
    pool = players.filter(function (p) { return (p.difficulty || "hard") === difficulty; });
    recent = [];
    els.poolCount.textContent = pool.length + " players · " + (difficulty === "easy" ? "Easy" : "Hard");
  }
  function pickEndless() {
    var idx, guard = 0;
    do { idx = Math.floor(Math.random() * pool.length); guard++; }
    while (recent.indexOf(idx) !== -1 && guard < 30);
    recent.push(idx);
    if (recent.length > Math.min(50, Math.floor(pool.length / 2))) recent.shift();
    return idx;
  }
  function pickDaily() { return hashStr(difficulty + "|" + todayKey()) % pool.length; }

  function makeState(idx) {
    var p = pool[idx];
    return {
      player: p,
      letters: p.letters,                 // folded, uppercase, with separators
      guessed: {},                        // letter -> true once played
      correctLetters: 0,                  // distinct correct letters revealed by keyboard
      misses: 0,
      over: false, won: false, replay: false
    };
  }

  function newRound() {
    els.result.hidden = true;
    els.guessbox.style.display = "";
    els.keyboard.style.display = "";

    if (mode === "daily") {
      var done = load("hm_daily_" + difficulty + "_" + todayKey(), null);
      var idx = pickDaily();
      state = makeState(idx);
      if (done) {                          // already played today -> read-only replay
        state.over = true; state.won = done.won; state.replay = true;
        state.misses = done.misses; state.correctLetters = done.correctLetters;
        // reveal every letter of the answer
        for (var i = 0; i < state.letters.length; i++) {
          var c = state.letters[i]; if (c >= "A" && c <= "Z") state.guessed[c] = true;
        }
      }
    } else {
      state = makeState(pickEndless());
    }

    render();
    if (mode === "daily" && state.replay) finish(state.won, true);
  }

  // ================= RENDERING ========================================
  function buildKeyboard() {
    els.keyboard.innerHTML = "";
    LETTERS.forEach(function (ch) {
      var b = document.createElement("button");
      b.className = "key"; b.textContent = ch; b.dataset.letter = ch;
      b.addEventListener("click", function () { guessLetter(ch); });
      els.keyboard.appendChild(b);
    });
  }
  function keyEl(ch) { return els.keyboard.querySelector('[data-letter="' + ch + '"]'); }

  function renderWord() {
    els.word.innerHTML = "";
    var groups = state.letters.split(" ");
    groups.forEach(function (g, gi) {
      var wrap = document.createElement("span"); wrap.className = "wgroup";
      for (var i = 0; i < g.length; i++) {
        var ch = g[i];
        var slot = document.createElement("span"); slot.className = "slot";
        if (ch < "A" || ch > "Z") {          // separator like ' or -
          slot.classList.add("sep"); slot.textContent = ch;
        } else if (state.guessed[ch]) {
          slot.classList.add("filled"); slot.textContent = ch;
        } else if (state.over && !state.won) {
          slot.classList.add("reveal"); slot.textContent = ch;   // show answer on loss
        }
        wrap.appendChild(slot);
      }
      els.word.appendChild(wrap);
      if (gi < groups.length - 1) {          // visual gap between words
        var space = document.createElement("span");
        space.className = "slot sep"; els.word.appendChild(space);
      }
    });
  }
  function renderFigure() {
    PARTS.forEach(function (id, i) {
      document.getElementById(id).classList.toggle("show", i < state.misses);
    });
    var left = LIVES - state.misses;
    els.livesLeft.textContent = left;
    els.livesNote.classList.toggle("danger", left <= 1 && !state.over);
  }
  function renderMisses() {
    var m = Object.keys(state.guessed).filter(function (ch) {
      return state.letters.indexOf(ch) === -1;
    });
    els.misses.textContent = m.join(" ");
  }
  function renderKeys() {
    LETTERS.forEach(function (ch) {
      var el = keyEl(ch);
      el.className = "key";
      el.disabled = state.over || !!state.guessed[ch];
      if (state.guessed[ch]) {
        el.classList.add(state.letters.indexOf(ch) !== -1 ? "hit" : "miss");
      }
    });
  }
  function render() {
    renderWord(); renderFigure(); renderMisses(); renderKeys();
    els.guessInput.disabled = state.over;
    els.guessBtn.disabled = state.over;
  }

  // ================= GAMEPLAY =========================================
  function solved() {
    for (var i = 0; i < state.letters.length; i++) {
      var c = state.letters[i];
      if (c >= "A" && c <= "Z" && !state.guessed[c]) return false;
    }
    return true;
  }
  function computeScore() {
    var raw = BASE - REVEAL_COST * state.correctLetters - MISS_COST * state.misses;
    return Math.round(Math.max(MIN_SCORE, raw) * (DIFF_MULT[difficulty] || 1));
  }

  function guessLetter(ch) {
    if (state.over || state.guessed[ch]) return;
    state.guessed[ch] = true;
    if (state.letters.indexOf(ch) !== -1) {
      state.correctLetters += 1;
      render();
      if (solved()) finish(true, false);
    } else {
      state.misses += 1;
      render();
      if (state.misses >= LIVES) finish(false, false);
    }
  }

  function guessName(text) {
    if (state.over) return;
    var norm = (text || "").toUpperCase().replace(/[^A-Z]/g, "");
    var answer = state.letters.replace(/[^A-Z]/g, "");
    if (!norm) return;
    if (norm === answer) {
      // reveal all letters, count them as "not revealed by keyboard" (cheap solve)
      for (var i = 0; i < state.letters.length; i++) {
        var c = state.letters[i]; if (c >= "A" && c <= "Z") state.guessed[c] = true;
      }
      render();
      finish(true, false);
    } else {
      state.misses += 1;
      render();
      if (state.misses >= LIVES) finish(false, false);
    }
    els.guessInput.value = "";
  }

  function finish(won, replay) {
    state.over = true; state.won = won;
    render();

    var p = state.player;
    var score = won ? computeScore() : 0;

    els.resultTitle.textContent = won
      ? (replay ? "Solved today ✓" : "Correct! 🎉")
      : "Out of lives — it was:";
    els.resultTitle.className = "result-title " + (won ? "win" : "lose");

    var meta = [p.position, p.nationality].filter(Boolean).join(" · ");
    els.revealCard.innerHTML =
      '<div class="rname">' + escapeHtml(p.name) + '</div>' +
      '<div class="rmeta">' + escapeHtml(meta) +
      (p.wikipedia ? ' · <a href="' + p.wikipedia + '" target="_blank" rel="noopener">Wikipedia</a>' : '') +
      '</div>';

    if (replay) {
      els.resultScore.innerHTML = won ? "You scored <b>" + computeScore() + "</b> today." : "";
    } else {
      els.resultScore.innerHTML = won
        ? "Score: <b>" + score + "</b>" +
          " <span style=\"color:var(--muted)\">(" + state.correctLetters +
          " letters, " + state.misses + " wrong)</span>"
        : "";
      recordResult(won, score);

      if (mode === "daily") {
        save("hm_daily_" + difficulty + "_" + todayKey(), {
          won: won, misses: state.misses, correctLetters: state.correctLetters
        });
        if (won) Leaderboard.submit(todayKey(), difficulty, getHandle(), score);
      } else if (won) {
        // Endless wins also count toward the daily board (best single score).
        Leaderboard.submit(todayKey(), difficulty, getHandle(), score);
      }
    }

    renderLeaderboard();
    els.nextBtn.style.display = (mode === "daily") ? "none" : "";
    els.guessbox.style.display = "none";
    els.keyboard.style.display = "none";
    els.result.hidden = false;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // ================= MODE / DIFFICULTY UI =============================
  function setMode(m) {
    mode = m;
    els.modeEndless.classList.toggle("is-active", m === "endless");
    els.modeDaily.classList.toggle("is-active", m === "daily");
    els.modeEndless.setAttribute("aria-selected", m === "endless");
    els.modeDaily.setAttribute("aria-selected", m === "daily");
    newRound();
  }
  function setDifficulty(d) {
    difficulty = d;
    save("hm_difficulty", d);
    els.diffEasy.classList.toggle("is-active", d === "easy");
    els.diffHard.classList.toggle("is-active", d === "hard");
    els.diffEasy.setAttribute("aria-selected", d === "easy");
    els.diffHard.setAttribute("aria-selected", d === "hard");
    rebuildPool();
    renderLeaderboard();
    newRound();
  }

  // ================= INIT =============================================
  function $(id) { return document.getElementById(id); }
  function cacheEls() {
    els = {
      streak: $("stat-streak"), best: $("stat-best"), played: $("stat-played"), score: $("stat-score"),
      poolCount: $("pool-count"),
      gallows: $("gallows"), livesLeft: $("lives-left"), livesNote: document.querySelector(".lives-note"),
      word: $("word"), misses: $("misses"), keyboard: $("keyboard"),
      guessbox: $("guessbox"), guessForm: $("guess-form"), guessInput: $("guess-input"), guessBtn: $("guess-btn"),
      result: $("result"), resultTitle: $("result-title"), revealCard: $("reveal-card"),
      resultScore: $("result-score"), nextBtn: $("next-btn"),
      lbList: $("lb-list"), lbSub: $("lb-sub"),
      modeEndless: $("mode-endless"), modeDaily: $("mode-daily"),
      diffEasy: $("diff-easy"), diffHard: $("diff-hard")
    };
  }
  function wire() {
    els.modeEndless.addEventListener("click", function () { setMode("endless"); });
    els.modeDaily.addEventListener("click", function () { setMode("daily"); });
    els.diffEasy.addEventListener("click", function () { setDifficulty("easy"); });
    els.diffHard.addEventListener("click", function () { setDifficulty("hard"); });
    els.nextBtn.addEventListener("click", function () { if (mode !== "daily") newRound(); });
    els.guessForm.addEventListener("submit", function (e) { e.preventDefault(); guessName(els.guessInput.value); });
    document.addEventListener("keydown", function (e) {
      if (e.target === els.guessInput) return;               // let the name box work
      var k = e.key.toUpperCase();
      if (k.length === 1 && k >= "A" && k <= "Z") guessLetter(k);
    });
  }

  function boot() {
    cacheEls();
    buildKeyboard();
    wire();
    difficulty = load("hm_difficulty", "easy");
    els.diffEasy.classList.toggle("is-active", difficulty === "easy");
    els.diffHard.classList.toggle("is-active", difficulty === "hard");

    fetch("data/players.json")
      .then(function (r) { return r.json(); })
      .then(function (data) {
        players = data;
        rebuildPool();
        renderStats();
        renderLeaderboard();
        newRound();
      })
      .catch(function (err) {
        els.word.textContent = "Could not load players.json";
        console.error(err);
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
