/**
 * Persistent Leaderboard Storage Layer.
 * Uses Node.js built-in SQLite (`node:sqlite` on Node >= 22.5) with an automatic
 * atomic JSON fallback if running on an older Node.js runtime without `node:sqlite`.
 */

const fs = require('fs');
const path = require('path');

const DB_DIR = __dirname;
const SQLITE_PATH = process.env.BATTLE_ARENA_DB_PATH || path.join(DB_DIR, 'battle_arena.db');
const JSON_FALLBACK_PATH = path.join(DB_DIR, 'leaderboard_fallback.json');

let db = null;
let useSqlite = false;

function initDatabase() {
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }

  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(SQLITE_PATH);
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS leaderboard (
        nickname_key TEXT PRIMARY KEY,
        nickname TEXT NOT NULL,
        total_wins INTEGER NOT NULL DEFAULT 0,
        total_matches INTEGER NOT NULL DEFAULT 0,
        total_kills INTEGER NOT NULL DEFAULT 0,
        highest_score INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_leaderboard_rank
        ON leaderboard (total_wins DESC, highest_score DESC, total_kills DESC);
    `);
    useSqlite = true;
    console.log('[DB] SQLite leaderboard initialized at', SQLITE_PATH);
  } catch (err) {
    console.warn('[DB] node:sqlite unavailable, using JSON fallback:', err.message);
    useSqlite = false;
    if (!fs.existsSync(JSON_FALLBACK_PATH)) {
      fs.writeFileSync(JSON_FALLBACK_PATH, JSON.stringify({ players: {} }, null, 2), 'utf8');
    }
  }
}

function readJsonStore() {
  try {
    const raw = fs.readFileSync(JSON_FALLBACK_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.players === 'object' ? parsed : { players: {} };
  } catch {
    return { players: {} };
  }
}

function writeJsonStore(data) {
  const tmpPath = `${JSON_FALLBACK_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, JSON_FALLBACK_PATH);
}

/**
 * Records match results for all participants.
 * @param {Array<{ nickname: string, kills: number, score: number, isWinner: boolean }>} results
 */
function recordMatchResults(results) {
  if (!Array.isArray(results) || results.length === 0) return;

  const now = Date.now();

  if (useSqlite && db) {
    const upsertStmt = db.prepare(`
      INSERT INTO leaderboard (
        nickname_key, nickname, total_wins, total_matches, total_kills, highest_score, updated_at
      ) VALUES (?, ?, ?, 1, ?, ?, ?)
      ON CONFLICT(nickname_key) DO UPDATE SET
        nickname = excluded.nickname,
        total_wins = leaderboard.total_wins + excluded.total_wins,
        total_matches = leaderboard.total_matches + 1,
        total_kills = leaderboard.total_kills + excluded.total_kills,
        highest_score = MAX(leaderboard.highest_score, excluded.highest_score),
        updated_at = excluded.updated_at
    `);

    db.exec('BEGIN');
    try {
      for (const entry of results) {
        const nick = String(entry.nickname || '').trim().slice(0, 16);
        if (!nick) continue;
        const key = nick.toLowerCase();
        const wins = entry.isWinner ? 1 : 0;
        const kills = Math.max(0, Math.floor(Number(entry.kills) || 0));
        const score = Math.max(0, Math.floor(Number(entry.score) || 0));
        upsertStmt.run(key, nick, wins, kills, score, now);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('[DB] Failed to record match results:', err);
    }
    return;
  }

  // JSON fallback
  const store = readJsonStore();
  for (const entry of results) {
    const nick = String(entry.nickname || '').trim().slice(0, 16);
    if (!nick) continue;
    const key = nick.toLowerCase();
    const existing = store.players[key] || {
      nickname_key: key,
      nickname: nick,
      total_wins: 0,
      total_matches: 0,
      total_kills: 0,
      highest_score: 0,
      updated_at: now,
    };
    existing.nickname = nick;
    existing.total_matches += 1;
    existing.total_wins += entry.isWinner ? 1 : 0;
    existing.total_kills += Math.max(0, Math.floor(Number(entry.kills) || 0));
    existing.highest_score = Math.max(
      existing.highest_score,
      Math.max(0, Math.floor(Number(entry.score) || 0))
    );
    existing.updated_at = now;
    store.players[key] = existing;
  }
  writeJsonStore(store);
}

/**
 * Retrieves sorted leaderboard rows with computed win percentage.
 * @param {number} limit
 */
function getLeaderboard(limit = 20) {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 20)));

  let rows = [];
  if (useSqlite && db) {
    const stmt = db.prepare(`
      SELECT nickname, total_wins, total_matches, total_kills, highest_score, updated_at
      FROM leaderboard
      ORDER BY total_wins DESC, highest_score DESC, total_kills DESC, updated_at DESC
      LIMIT ?
    `);
    rows = stmt.all(safeLimit);
  } else {
    const store = readJsonStore();
    rows = Object.values(store.players)
      .sort((a, b) => {
        if (b.total_wins !== a.total_wins) return b.total_wins - a.total_wins;
        if (b.highest_score !== a.highest_score) return b.highest_score - a.highest_score;
        if (b.total_kills !== a.total_kills) return b.total_kills - a.total_kills;
        return b.updated_at - a.updated_at;
      })
      .slice(0, safeLimit);
  }

  return rows.map((r, idx) => {
    const matches = Number(r.total_matches) || 0;
    const wins = Number(r.total_wins) || 0;
    const winPct = matches > 0 ? Math.round((wins / matches) * 1000) / 10 : 0;
    return {
      rank: idx + 1,
      nickname: r.nickname,
      totalWins: wins,
      totalMatches: matches,
      totalKills: Number(r.total_kills) || 0,
      winPercentage: winPct,
      highestScore: Number(r.highest_score) || 0,
    };
  });
}

function closeDatabase() {
  if (useSqlite && db && typeof db.close === 'function') {
    try {
      db.close();
    } catch {
      // ignore on shutdown
    }
  }
}

module.exports = {
  initDatabase,
  recordMatchResults,
  getLeaderboard,
  closeDatabase,
};
