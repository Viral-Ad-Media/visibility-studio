import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { Db } from "../lib/db";
import { provisionVerifiedUser } from "../lib/auth-provisioning";

const ISSUER = "https://auth.example.com/db/auth";
const LEGACY_ID = "11111111-1111-4111-8111-111111111111";
const DISABLED_ID = "22222222-2222-4222-8222-222222222222";

function dbFor(pg: PGlite) {
  const query = async (sql: string, values: unknown[]) => {
    // PGlite has no concurrent clients; advisory locks are unnecessary here.
    if (sql.includes("pg_advisory_xact_lock")) return { rows: [], rowCount: 0 };
    const result = await pg.query(sql, values);
    return { rows: result.rows as any[], rowCount: result.affectedRows ?? 0 };
  };
  return new Db(query, async fn => {
    await pg.exec("BEGIN");
    try { const result = await fn(query); await pg.exec("COMMIT"); return result; }
    catch (err) { await pg.exec("ROLLBACK"); throw err; }
  });
}

it("creates, links and refuses application users atomically", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(readFileSync("neon/001_visibility_schema.sql", "utf8"));
    const db = dbFor(pg);
    const count = async (table: string) =>
      Number((await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n);
    const user = { issuer: ISSUER, subject: "auth-new", email: "new@example.invalid", verifiedAt: new Date().toISOString() };

    // A new address gets a new application user; a retry changes nothing.
    expect(await provisionVerifiedUser(db, user)).toBe("created");
    expect(await provisionVerifiedUser(db, user)).toBe("exists");
    expect(await count("vis_users")).toBe(1);
    expect(await count("vis_private.identity_map")).toBe(1);

    // A second identity never takes over a user who already has one.
    expect(await provisionVerifiedUser(db, { ...user, subject: "auth-other", email: "NEW@example.invalid" })).toBe("needs_mapping");

    // A user from before Better Auth keeps their id and confirmation time.
    const confirmedAt = "2026-10-01T00:00:00.000Z";
    await pg.query("INSERT INTO vis_users (id, email, email_confirmed_at) VALUES ($1, $2, $3)", [LEGACY_ID, "Legacy@Example.invalid", confirmedAt]);
    expect(await provisionVerifiedUser(db, { ...user, subject: "auth-legacy", email: "legacy@example.invalid" })).toBe("linked");
    const linked = (await pg.query<{ user_id: string }>(
      "SELECT user_id FROM vis_private.identity_map WHERE subject = 'auth-legacy'",
    )).rows[0];
    expect(linked.user_id).toBe(LEGACY_ID);
    const kept = (await pg.query<{ email_confirmed_at: Date }>("SELECT email_confirmed_at FROM vis_users WHERE id = $1", [LEGACY_ID])).rows[0];
    expect(new Date(kept.email_confirmed_at).toISOString()).toBe(confirmedAt);
    expect(await provisionVerifiedUser(db, { ...user, subject: "auth-legacy-again", email: "legacy@example.invalid" })).toBe("needs_mapping");

    // A disabled user is not revived by signing up again.
    await pg.query("INSERT INTO vis_users (id, email, disabled_at) VALUES ($1, $2, now())", [DISABLED_ID, "gone@example.invalid"]);
    expect(await provisionVerifiedUser(db, { ...user, subject: "auth-gone", email: "gone@example.invalid" })).toBe("disabled");

    // Two users sharing an address is never resolved by guessing.
    await pg.query("INSERT INTO vis_users (id, email) VALUES (gen_random_uuid(), 'twin@example.invalid'), (gen_random_uuid(), 'TWIN@example.invalid')");
    expect(await provisionVerifiedUser(db, { ...user, subject: "auth-twin", email: "twin@example.invalid" })).toBe("needs_mapping");

    // An unproven address is a programming error, not a quiet success.
    await expect(provisionVerifiedUser(db, { ...user, subject: "auth-unverified", email: "x@example.invalid", verifiedAt: "" })).rejects.toThrow("Verify your email");
    await expect(provisionVerifiedUser(db, { ...user, subject: "" })).rejects.toThrow("incomplete");

    expect(await count("vis_users")).toBe(5);
    expect(await count("vis_private.identity_map")).toBe(2);
  } finally { await pg.close(); }
});

it("moves an existing database to Better Auth identities without touching earlier rows", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(readFileSync("neon/001_visibility_schema.sql", "utf8"));
    // Rebuild the shape of a database from before the move: a rule that lists
    // an earlier provider, and one identity row issued by it.
    await pg.exec(`
      ALTER TABLE vis_private.identity_map DROP CONSTRAINT identity_map_provider_check;
      ALTER TABLE vis_private.identity_map ADD CONSTRAINT identity_map_provider_check CHECK (provider IN ('earlier-provider'));
      INSERT INTO vis_users (id, email, email_confirmed_at) VALUES ('${LEGACY_ID}', 'legacy@example.invalid', now());
      INSERT INTO vis_private.identity_map (provider, issuer, subject, user_id) VALUES ('earlier-provider', 'https://old.example.com', 'old-subject', '${LEGACY_ID}');
    `);
    const migration = readFileSync("neon/005_better_auth_identity.sql", "utf8");
    await pg.exec(migration);
    await pg.exec(migration);

    const rows = async () => (await pg.query<{ provider: string }>("SELECT provider FROM vis_private.identity_map ORDER BY provider")).rows.map(r => r.provider);
    expect(await rows()).toEqual(["earlier-provider"]);
    await expect(pg.query(
      "INSERT INTO vis_private.identity_map (provider, issuer, subject, user_id) VALUES ('earlier-provider', 'https://old.example.com', 'another', $1)", [LEGACY_ID],
    )).rejects.toThrow(/identity_map_provider_check/);

    expect(await provisionVerifiedUser(dbFor(pg), {
      issuer: ISSUER, subject: "auth-legacy", email: "legacy@example.invalid", verifiedAt: new Date().toISOString(),
    })).toBe("linked");
    expect(await rows()).toEqual(["better-auth", "earlier-provider"]);
  } finally { await pg.close(); }
});
