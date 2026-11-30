// node:sqlite behind the SqlDb interface, for tests (the app uses expo-sqlite).
import { DatabaseSync } from "node:sqlite";
import type { SqlDb, SqlParam } from "./space-store";

export function memoryDb(): SqlDb {
  const db = new DatabaseSync(":memory:");
  return {
    execSync: (sql) => db.exec(sql),
    runSync: (sql, ...params: SqlParam[]) => db.prepare(sql).run(...params),
    getAllSync: <T,>(sql: string, ...params: SqlParam[]) => db.prepare(sql).all(...params) as T[],
    getFirstSync: <T,>(sql: string, ...params: SqlParam[]) => (db.prepare(sql).get(...params) as T | undefined) ?? null,
    withTransactionSync: (fn) => {
      db.exec("BEGIN");
      try {
        fn();
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
