import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { baselineUntrackedDatabase, resolveCloudMigrateConfig } from "../scripts/cloud-migrate.mjs";

const migrationsDir = resolve(process.cwd(), "drizzle");

describe("cloud build auto-migration", () => {
  it("skips local and Docker builds, and runs on Vercel/Render/Railway preferring unpooled URLs", () => {
    expect(resolveCloudMigrateConfig({ DATABASE_URL: "postgres://db" }).shouldRun).toBe(false);
    expect(resolveCloudMigrateConfig({ VERCEL: "1" }).shouldRun).toBe(false);
    expect(resolveCloudMigrateConfig({ VERCEL: "1", DATABASE_URL: "postgres://pooler" })).toEqual({
      shouldRun: true,
      databaseUrl: "postgres://pooler",
    });
    expect(
      resolveCloudMigrateConfig({
        VERCEL: "1",
        DATABASE_URL: "postgres://pooler",
        DATABASE_URL_UNPOOLED: "postgres://direct",
      }),
    ).toEqual({
      shouldRun: true,
      databaseUrl: "postgres://direct",
    });
    expect(resolveCloudMigrateConfig({ RENDER: "true", DIRECT_URL: "postgres://render-direct" })).toEqual({
      shouldRun: true,
      databaseUrl: "postgres://render-direct",
    });
    expect(resolveCloudMigrateConfig({ RAILWAY_ENVIRONMENT: "production", DATABASE_URL: "postgres://rail" }).shouldRun).toBe(true);
    expect(resolveCloudMigrateConfig({ AUTO_MIGRATE_ON_BUILD: "true", DATABASE_URL: "postgres://custom" }).shouldRun).toBe(true);
  });

  it("migrates a fresh database cleanly from scratch", async () => {
    const pg = new PGlite();
    try {
      const baseline = await baselineUntrackedDatabase(
        async (sql, params = []) => (await pg.query<Record<string, unknown>>(sql, params)).rows,
        migrationsDir,
      );
      expect(baseline).toBeNull();
      await migrate(drizzle(pg), { migrationsFolder: migrationsDir });
      const cols = await pg.query<{ column_name: string }>(
        "SELECT column_name FROM information_schema.columns WHERE table_name='objects' AND column_name='reference_note'",
      );
      expect(cols.rows).toEqual([{ column_name: "reference_note" }]);
    } finally {
      await pg.close();
    }
  }, 30000);

  it("baselines an untracked database (e.g. drizzle-kit push) and applies only pending migrations", async () => {
    const pg = new PGlite();
    try {
      const journal = JSON.parse(readFileSync(join(migrationsDir, "meta", "_journal.json"), "utf8")) as {
        entries: { tag: string }[];
      };
      const priorEntries = journal.entries.slice(0, -1);
      for (const entry of priorEntries) {
        await pg.exec(readFileSync(join(migrationsDir, `${entry.tag}.sql`), "utf8"));
      }
      await pg.exec("INSERT INTO objects(id, title) VALUES ('existing-1', '撕掉车顶膜')");

      const baseline = await baselineUntrackedDatabase(
        async (sql, params = []) => (await pg.query<Record<string, unknown>>(sql, params)).rows,
        migrationsDir,
      );
      expect(baseline).toBe(priorEntries[priorEntries.length - 1].tag);

      await migrate(drizzle(pg), { migrationsFolder: migrationsDir });

      const rows = await pg.query<{ id: string; reference_note: string | null }>(
        "SELECT id, reference_note FROM objects WHERE id = 'existing-1'",
      );
      expect(rows.rows).toEqual([{ id: "existing-1", reference_note: null }]);

      // Re-running on a subsequent deploy is a safe no-op.
      const secondBaseline = await baselineUntrackedDatabase(
        async (sql, params = []) => (await pg.query<Record<string, unknown>>(sql, params)).rows,
        migrationsDir,
      );
      expect(secondBaseline).toBeNull();
      await migrate(drizzle(pg), { migrationsFolder: migrationsDir });
    } finally {
      await pg.close();
    }
  }, 30000);
});
