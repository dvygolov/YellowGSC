// D1-совместимый фейк на node:sqlite: тот же SQL (включая json_each), та же форма prepare/bind/all/batch.
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Row = Record<string, unknown>;

export class FakeStmt {
  constructor(
    private db: DatabaseSync,
    public sql: string,
    private args: unknown[] = []
  ) {}

  bind(...args: unknown[]): FakeStmt {
    return new FakeStmt(this.db, this.sql, args);
  }

  private stmt(): StatementSync {
    return this.db.prepare(this.sql);
  }

  private runStmt(): { success: true; results: Row[]; meta: Record<string, unknown> } {
    this.stmt().run(...(this.args as never[]));
    return { success: true, results: [], meta: {} };
  }

  private allRows(): { success: true; results: Row[]; meta: Record<string, unknown> } {
    return { success: true, results: this.stmt().all(...(this.args as never[])) as Row[], meta: {} };
  }

  async run(): Promise<{ success: true; results: Row[]; meta: Record<string, unknown> }> {
    return this.runStmt();
  }

  async all(): Promise<{ success: true; results: Row[]; meta: Record<string, unknown> }> {
    return this.allRows();
  }

  async execute(): Promise<{ success: true; results: Row[]; meta: Record<string, unknown> }> {
    return /^\s*select/i.test(this.sql) ? this.allRows() : this.runStmt();
  }
  async first(): Promise<Row | null> {
    return (await this.all()).results[0] ?? null;
  }
}

export class FakeD1 {
  readonly db: DatabaseSync;

  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(readFileSync(resolve(process.cwd(), 'schema.sql'), 'utf8'));
  }

  prepare(sql: string): FakeStmt {
    return new FakeStmt(this.db, sql);
  }

  async batch(stmts: FakeStmt[]): Promise<{ success: true; results: Row[]; meta: Record<string, unknown> }[]> {
    this.db.exec('BEGIN');
    try {
      const out = [];
      for (const s of stmts) out.push(await s.execute());
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** Приведение к типу D1Database для передачи в код, который его ожидает. */
  asD1(): D1Database {
    return this as unknown as D1Database;
  }
}
