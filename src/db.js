import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';

mkdirSync('./data', { recursive: true });
const db = new Database('./data/transcripts.db');

db.exec(`
  CREATE TABLE IF NOT EXISTS transcripts (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id  TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    user_id   TEXT NOT NULL,
    mode      TEXT NOT NULL,
    text      TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_guild_created ON transcripts (guild_id, created_at);
`);

const insert = db.prepare(
  `INSERT INTO transcripts (guild_id, channel_id, user_id, mode, text) VALUES (?, ?, ?, ?, ?)`
);

const getSession = db.prepare(
  `SELECT user_id, text, created_at FROM transcripts
   WHERE guild_id = ? AND channel_id = ? AND created_at >= ?
   ORDER BY created_at ASC`
);

/**
 * Persist a final transcript line.
 * @param {{ guildId: string, channelId: string, userId: string, mode: string, text: string }} entry
 */
export function logTranscript({ guildId, channelId, userId, mode, text }) {
  try {
    insert.run(guildId, channelId, userId, mode, text);
  } catch (err) {
    console.error('[db] Failed to log transcript:', err.message);
  }
}

/**
 * Fetch all transcript rows for a session (guild + channel, since a given ISO timestamp).
 * @param {{ guildId: string, channelId: string, since: string }} opts
 * @returns {{ user_id: string, text: string, created_at: string }[]}
 */
export function getSessionTranscripts({ guildId, channelId, since }) {
  return getSession.all(guildId, channelId, since);
}

export default db;
