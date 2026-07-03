# Football Hangman

Guess a Premier League player's full name letter by letter. Pick letters (or type
the whole name to solve early); a wrong letter or wrong name costs a life. **4
lives**, drawn as a progressively-completed hanged figure. **Fewer letters
revealed → more points.** Easy (well-known players) and Hard (obscure) settings,
Endless and Daily modes, plus a daily leaderboard.

Pure hangman: no football hints are shown while guessing — the player's position,
nationality and a Wikipedia link appear only on the post-round reveal card.

## Run it

Static site — no build step. Serve the folder and open it:

```bash
python -m http.server 8400 --directory "C:\Users\mitch\Hangman"
# then open http://localhost:8400
```

(The Claude preview config lives in `.claude/launch.json` as the `hangman` server.)

## Files

- `index.html`, `styles.css`, `game.js` — the game (vanilla JS, no dependencies).
- `data/players.json` — the puzzle bank, **generated** — do not hand-edit.

## Data

`data/players.json` is produced by the central dataset's adapter, not scraped here:

```bash
cd C:\Users\mitch\football-data
python adapters/hangman.py        # or: python build_all.py
```

Each record: `{ name, letters, difficulty, position, nationality, wikipedia }`.
`letters` is the name accent-folded to A–Z uppercase (spaces / `'` / `-` kept as
separators) so the browser needs no Unicode handling; `name` keeps the original
accents for the reveal card. Source: `careers.json` (714 curated players, already
tiered easy/hard).

## Leaderboard

The daily leaderboard is **local-only for now**: scores live in `localStorage` and
the board is filled out with deterministic seeded entries so it looks populated.

It's built behind a small provider (`LocalProvider` in `game.js`, used only via
`submit()` / `top()`). To make it a real shared board later, add an `HttpProvider`
that calls a `/api/leaderboard` endpoint and set `Leaderboard = HttpProvider` — no
other game logic changes. The natural backend (matching the Python tooling here)
is a small `http.server`/Flask app + SQLite in this same folder.
