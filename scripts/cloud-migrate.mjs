import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

/**
 * Determine whether this build should automatically run Drizzle migrations.
 * Runs only in cloud hosting builds (Vercel, Render, Railway, or explicit opt-in)
 * when a database URL is available, so local builds and Docker image builds stay
 * offline and untouched.
 *
 * @param {Record<string, string | undefined>} [env]
 */
export function resolveCloudMigrateConfig(env = process.env) {
  const isCloudBuild =
    env.VERCEL === "1" ||
    env.RENDER === "true" ||
    Boolean(env.RAILWAY_ENVIRONMENT) ||
    env.AUTO_MIGRATE_ON_BUILD === "true";
  const databaseUrl = (
    env.DATABASE_URL_UNPOOLED ||
    env.DIRECT_URL ||
    env.DATABASE_URL ||
    ""
  ).trim();
  return { shouldRun: isCloudBuild && Boolean(databaseUrl), databaseUrl };
}

/**
 * Schema probes used ONLY when an existing database already has `public.objects`
 * (for example bootstrapped via `drizzle-kit push`) but `drizzle.__drizzle_migrations`
 * is empty. This prevents Drizzle from failing trying to re-create `0000`.
 */
const MIGRATION_PROBES = {
  "0000_flaky_meggan": `SELECT to_regclass('public.objects') IS NOT NULL AS ok`,
  "0001_object_archive_metadata": `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='objects' AND column_name='archived_at') AS ok`,
  "0002_object_category_presentation": `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='objects' AND column_name='category') AS ok`,
  "0003_silent_groot": `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='objects' AND column_name='position') AS ok`,
  "0004_keen_diamondback": `SELECT to_regclass('public.categories') IS NOT NULL AS ok`,
  "0005_boring_quicksilver": `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='checklist_items' AND column_name='parent_id') AS ok`,
  "0006_faulty_meteorite": `SELECT to_regclass('public.object_dependencies') IS NOT NULL AS ok`,
  "0007_clever_annihilus": `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='objects' AND column_name='recurrence_series_id') AS ok`,
  "0008_silky_slapstick": `SELECT EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON e.enumtypid = t.oid WHERE t.typname='category_color' AND e.enumlabel='yellow') AS ok`,
  "0009_loose_skin": `SELECT to_regclass('public.object_table_cells') IS NOT NULL AS ok`,
  "0010_optional_checklist_estimated_time": `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='checklist_items' AND column_name='estimated_minutes') AS ok`,
  "0011_thick_siren": `SELECT to_regclass('public.agent_runs') IS NOT NULL AS ok`,
  "0012_odd_skrulls": `SELECT EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON e.enumtypid = t.oid WHERE t.typname='agent_run_status' AND e.enumlabel='dismissed') AS ok`,
  "0013_cooing_human_robot": `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='agent_runs' AND column_name='context_hash') AS ok`,
  "0014_object_reference_note": `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='objects' AND column_name='reference_note') AS ok`,
};

/**
 * If the database already contains Private Manager tables without any recorded
 * Drizzle migration history, record the highest contiguous already-present
 * migration so Drizzle only executes truly pending migrations.
 *
 * @param {(sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>} queryRows
 * @param {string} migrationsFolder
 */
export async function baselineUntrackedDatabase(queryRows, migrationsFolder) {
  await queryRows(`CREATE SCHEMA IF NOT EXISTS "drizzle"`);
  await queryRows(`
    CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )
  `);

  const tracked = await queryRows(`SELECT count(*)::int AS count FROM "drizzle"."__drizzle_migrations"`);
  if (Number(tracked[0]?.count ?? 0) > 0) return null;

  const existingObjects = await queryRows(MIGRATION_PROBES["0000_flaky_meggan"]);
  if (!existingObjects[0]?.ok) return null;

  const journal = JSON.parse(await readFile(join(migrationsFolder, "meta", "_journal.json"), "utf8"));
  let highestApplied = null;

  for (const entry of journal.entries) {
    const probe = MIGRATION_PROBES[entry.tag];
    if (!probe) break;
    const rows = await queryRows(probe);
    if (!rows[0]?.ok) break;
    highestApplied = entry;
  }

  if (!highestApplied) return null;

  const sqlText = await readFile(join(migrationsFolder, `${highestApplied.tag}.sql`), "utf8");
  const hash = createHash("sha256").update(sqlText).digest("hex");
  await queryRows(
    `INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES ($1, $2)`,
    [hash, highestApplied.when],
  );
  return highestApplied.tag;
}

async function main() {
  const { shouldRun, databaseUrl } = resolveCloudMigrateConfig(process.env);
  if (!shouldRun) {
    console.log("[cloud-migrate] Skipping automatic migration (not a cloud build with DATABASE_URL).");
    return;
  }

  const migrationsFolder = resolve(process.cwd(), "drizzle");
  const client = postgres(databaseUrl, { max: 1, prepare: false, onnotice: () => {} });
  try {
    const baseline = await baselineUntrackedDatabase(
      (sql, params = []) => client.unsafe(sql, params),
      migrationsFolder,
    );
    if (baseline) {
      console.log(`[cloud-migrate] Baselined existing untracked database at ${baseline}.`);
    }
    await migrate(drizzle(client), { migrationsFolder });
    console.log("[cloud-migrate] Database migrations complete.");
  } finally {
    await client.end({ timeout: 5 });
  }
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectRun) {
  main().catch((error) => {
    console.error("[cloud-migrate] Migration failed:", error instanceof Error ? error.message : "Unknown error");
    process.exitCode = 1;
  });
}
