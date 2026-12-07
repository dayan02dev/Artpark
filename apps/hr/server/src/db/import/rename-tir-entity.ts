/**
 * Rename a TIR entity label everywhere it's stored (ops utility) — a display-name change only.
 *
 * `tir_entity` lives on the TIR's `users` row (source) AND is copied onto each `roles` row at create
 * time (so the careers card shows it). A rename must touch BOTH, or old roles keep the old label.
 * Also updates the user's `title` ("TIR — <entity>") and rewrites a leading "<old> — " in tir_overview
 * / roles.tir_overview so the overview line matches the new name. Exact match on the old label only.
 *
 * Safe: one transaction, parameterized SQL, DRY_RUN=1 previews. Nothing else is touched.
 *
 * Run:  DATABASE_PATH=... OLD_ENTITY="HEED Jetboards" NEW_ENTITY="HEED" \
 *         npx tsx --env-file-if-exists=../.env src/db/import/rename-tir-entity.ts
 *       (DRY_RUN=1 ... to preview)
 */
import { openDb } from '../index.js';
import { nowIso } from '../ids.js';

export interface RenameResult {
  usersUpdated: number;
  rolesUpdated: number;
}

export function renameTirEntity(
  db: ReturnType<typeof openDb>,
  oldEntity: string,
  newEntity: string,
  dryRun = false,
): RenameResult {
  const now = nowIso();
  const usersMatch = (
    db.prepare(`SELECT COUNT(*) n FROM users WHERE tir_entity = ?`).get(oldEntity) as { n: number }
  ).n;
  const rolesMatch = (
    db.prepare(`SELECT COUNT(*) n FROM roles WHERE tir_entity = ?`).get(oldEntity) as { n: number }
  ).n;
  if (dryRun) return { usersUpdated: usersMatch, rolesUpdated: rolesMatch };

  const oldPrefix = `${oldEntity} — %`;
  const run = db.transaction(() => {
    // users: the entity, the "TIR — <entity>" title, and a leading "<old> — " in the overview.
    db.prepare(
      `UPDATE users SET tir_entity = @new, title = 'TIR — ' || @new, updated_at = @now
        WHERE tir_entity = @old`,
    ).run({ old: oldEntity, new: newEntity, now });
    db.prepare(
      `UPDATE users SET tir_overview = @new || substr(tir_overview, length(@old) + 1), updated_at = @now
        WHERE tir_entity = @new AND tir_overview LIKE @prefix`,
    ).run({ old: oldEntity, new: newEntity, prefix: oldPrefix, now });
    // roles: the copied entity + a leading "<old> — " in the role's overview.
    db.prepare(`UPDATE roles SET tir_entity = @new, updated_at = @now WHERE tir_entity = @old`).run(
      {
        old: oldEntity,
        new: newEntity,
        now,
      },
    );
    db.prepare(
      `UPDATE roles SET tir_overview = @new || substr(tir_overview, length(@old) + 1), updated_at = @now
        WHERE tir_entity = @new AND tir_overview LIKE @prefix`,
    ).run({ old: oldEntity, new: newEntity, prefix: oldPrefix, now });
  });
  run();
  return { usersUpdated: usersMatch, rolesUpdated: rolesMatch };
}

function main(): void {
  const db = openDb(process.env['DATABASE_PATH'] ?? 'server/db/artpark.db');
  const oldEntity = process.env['OLD_ENTITY'];
  const newEntity = process.env['NEW_ENTITY'];
  if (!oldEntity || !newEntity) {
    console.error('Set OLD_ENTITY and NEW_ENTITY.');
    process.exit(1);
  }
  const dryRun = process.env['DRY_RUN'] === '1';
  const r = renameTirEntity(db, oldEntity, newEntity, dryRun);
  console.log(
    `${dryRun ? '[DRY RUN] would rename' : 'renamed'} "${oldEntity}" → "${newEntity}": ` +
      `${r.usersUpdated} user(s), ${r.rolesUpdated} role(s).`,
  );
  db.close();
}

if (process.argv[1] && process.argv[1].endsWith('rename-tir-entity.ts')) {
  main();
}
