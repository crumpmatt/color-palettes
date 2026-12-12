// A D1-shaped wrapper over node:sqlite so the API runs in plain Node tests.
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

class Statement {
  constructor(db, sql, params = []) { this.db = db; this.sql = sql; this.params = params; }
  bind(...params) { return new Statement(this.db, this.sql, params); }
  #stmt() { return this.db.prepare(this.sql); }
  async first() { return this.#stmt().get(...this.params) ?? null; }
  async all() { return { results: this.#stmt().all(...this.params) }; }
  async run() { const info = this.#stmt().run(...this.params); return { meta: { changes: Number(info.changes) } }; }
  runSync() { return this.#stmt().all(...this.params); }
}

export function makeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  return {
    raw: db,
    prepare: sql => new Statement(db, sql),
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const out = statements.map(s => ({ results: s.runSync() }));
        db.exec('COMMIT');
        return out;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
}
