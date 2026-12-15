// Совместимый слой над node:sqlite с API Cloudflare D1: prepare / bind / first / all / run / batch.
// Тот же приём, что в brands-panel на этом сервере, — src/* и SQL (включая json_each) остаются без изменений.

import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/**
 * Форма ответа D1 — та, что описана в @cloudflare/workers-types (D1Result).
 * @template T
 * @typedef {{ success: true; results: T[]; meta: { changes: number; last_row_id: number; duration: number } }} D1Result
 */

function plain(row) {
  return row ? { ...row } : row;
}

function normalize(params) {
  return params.map((v) => {
    if (v === undefined) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'number' && !Number.isFinite(v)) return null;
    return v;
  });
}

class BoundStatement {
  /**
   * @param {{ _stmt(sql: string): import('node:sqlite').StatementSync }} db
   * @param {string} sql
   * @param {unknown[]} [params]
   */
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  /** @param {unknown[]} params */
  bind(...params) {
    return new BoundStatement(this.db, this.sql, params);
  }

  _stmt() {
    return this.db._stmt(this.sql);
  }

  /**
   * Первая строка запроса (или одна её колонка) либо null.
   * @template T
   * @param {string} [column]
   * @returns {Promise<T | null>}
   */
  async first(column) {
    const row = plain(this._stmt().get(...normalize(this.params)));
    if (!row) return null;
    return column ? row[column] : row;
  }

  /** @template T @returns {Promise<D1Result<T>>} */
  async all() {
    const rows = this._stmt().all(...normalize(this.params)).map(plain);
    return { results: rows, success: true, meta: { changes: 0, last_row_id: 0, duration: 0 } };
  }

  /** @template T @returns {Promise<D1Result<T>>} */
  async run() {
    const info = this._stmt().run(...normalize(this.params));
    return {
      success: true,
      results: [],
      meta: { changes: Number(info.changes || 0), last_row_id: Number(info.lastInsertRowid || 0), duration: 0 },
    };
  }

  /** Как в D1: SELECT возвращает строки, остальное — счётчик изменений. @template T @returns {Promise<D1Result<T>>} */
  async execute() {
    return /^\s*(select|pragma|with)\b/i.test(this.sql) ? this.all() : this.run();
  }

  /** @returns {Promise<unknown[][]>} */
  async raw() {
    return this._stmt().all(...normalize(this.params)).map((r) => Object.values(r));
  }
}

/**
 * Открывает базу. schemaFile — SQL с CREATE TABLE IF NOT EXISTS (идемпотентно и для новой, и для существующей базы).
 * @param {string} path
 * @param {string} [schemaFile]
 */
export function openD1(path, schemaFile) {
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA busy_timeout = 15000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA wal_autocheckpoint = 1000;');
  if (schemaFile) raw.exec(fs.readFileSync(schemaFile, 'utf8'));
  const cache = new Map();
  const db = {
    _raw: raw,
    /** @param {string} sql */
    _stmt(sql) {
      let stmt = cache.get(sql);
      if (!stmt) {
        stmt = raw.prepare(sql);
        cache.set(sql, stmt);
      }
      return stmt;
    },
    /** @param {string} sql */
    prepare(sql) {
      return new BoundStatement(db, sql, []);
    },
    /** Как D1 batch: все инструкции в одной транзакции, ошибка любой откатывает всё. @param {BoundStatement[]} statements */
    async batch(statements) {
      const out = [];
      raw.exec('BEGIN');
      try {
        for (const st of statements) out.push(await st.execute());
        raw.exec('COMMIT');
      } catch (err) {
        try {
          raw.exec('ROLLBACK');
        } catch {}
        throw err;
      }
      return out;
    },
    /** @param {string} sql */
    async exec(sql) {
      raw.exec(sql);
    },
    async close() {
      cache.clear();
      raw.close();
    },
  };
  return db;
}
