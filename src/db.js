import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Open and initialize the SQLite database with strict concurrency,
 * foreign keys, and check constraints.
 */
export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      organizer_id TEXT NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      venue TEXT NOT NULL DEFAULT '',
      starts_at TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      capacity INTEGER NOT NULL CHECK (capacity > 0),
      remaining_seats INTEGER NOT NULL CHECK (remaining_seats >= 0 AND remaining_seats <= capacity),
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS holds (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      status TEXT NOT NULL CHECK (status IN ('active', 'confirmed', 'cancelled', 'expired')),
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_holds_event_status_exp
      ON holds(event_id, status, expires_at);
    CREATE INDEX IF NOT EXISTS idx_holds_user_created
      ON holds(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_holds_status_exp
      ON holds(status, expires_at);

    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      hold_id TEXT NOT NULL UNIQUE REFERENCES holds(id),
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      status TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled')),
      idempotency_key TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (user_id, idempotency_key)
    );

    CREATE INDEX IF NOT EXISTS idx_bookings_event_status
      ON bookings(event_id, status);
    CREATE INDEX IF NOT EXISTS idx_bookings_user_created
      ON bookings(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      user_id TEXT NOT NULL REFERENCES users(id),
      key TEXT NOT NULL,
      hold_id TEXT NOT NULL REFERENCES holds(id),
      status_code INTEGER NOT NULL,
      response_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, key)
    );
  `);

  return db;
}

/**
 * Execute a callback inside a SQLite BEGIN IMMEDIATE transaction.
 * BEGIN IMMEDIATE acquires a write lock up front so concurrent writers
 * serialize inside SQLite without read-to-write upgrade deadlocks.
 */
export function withImmediateTx(db, fn) {
  const maxAttempts = 8;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      db.exec('BEGIN IMMEDIATE');
    } catch (err) {
      if (isBusyError(err) && attempt < maxAttempts) {
        continue;
      }
      throw err;
    }

    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if transaction already aborted
      }
      if (isBusyError(err) && attempt < maxAttempts) {
        continue;
      }
      throw err;
    }
  }
}

function isBusyError(err) {
  return Boolean(
    err &&
      (err.code === 'ERR_SQLITE_ERROR' || /database is locked|SQLITE_BUSY/i.test(err.message))
  );
}
