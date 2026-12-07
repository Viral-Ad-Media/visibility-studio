import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { Db } from "../../lib/db";

/** The app's `Db` shape over an in-memory Postgres, so tests run the real SQL. */
export function wrapPglite(pg: PGlite): Db {
  const rows = async (conn: Pick<PGlite, "query">, sql: string, args: unknown[]) => {
    const res = await conn.query<Record<string, any>>(sql, args as any[]);
    return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
  };
  return new Db(
    (sql, args) => rows(pg, sql, args),
    (fn) => pg.transaction((tx) => fn((sql, args) => rows(tx, sql, args))) as any,
  );
}

/** A database with the fresh-install schema applied. */
export async function freshDatabase(): Promise<PGlite> {
  const pg = new PGlite();
  await pg.exec(readFileSync("neon/001_visibility_schema.sql", "utf8"));
  return pg;
}

/** Runs the statements that follow as this application user, under RLS. */
export async function actAs(pg: PGlite, userId: string, accountId?: number) {
  await pg.exec("RESET ROLE");
  await pg.query("SELECT set_config('request.jwt.claims',$1,false)", [
    JSON.stringify({ sub: userId, role: "authenticated", vis_account_id: accountId }),
  ]);
  await pg.exec("SET ROLE authenticated");
}
