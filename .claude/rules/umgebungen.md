# Umgebungen und Datenbanken

| Umgebung | zeigt | Datenbank |
|---|---|---|
| **Preview** | einen PR vor dem Merge | die von Staging |
| **Staging** | `develop`, automatisch | Staging |
| **Produktion** | `main`, automatisch | Produktion |

Adressen, Hoster (Pages oder Workers) und was es im Repo nicht gibt, stehen im `CLAUDE.md`. Auf Pages gilt `env.preview` in der `wrangler.jsonc` für Staging und Preview.

**Zugang zu Cloudflare hat nur Paul.** Mitwirkende und Cloud-Sessions arbeiten mit der lokalen Datenbank und überspringen jeden Schritt, der unten eine Remote-Datenbank betrifft.

## Migrationen

Sie liegen unter `server/db/migrations/sqlite/`. Wie sie entstehen, steht im `CLAUDE.md`.

**Nur additiv:** Alter Code läuft immer eine Weile gegen das neue Schema. Eine Migration erweitert deshalb nur: neue Tabellen, Indizes und Spalten, die nullable sind oder einen Default haben. `DROP TABLE`, `DROP COLUMN`, `RENAME` und der Tabellen-Neubau von Drizzle (`__new_`, etwa bei NOT NULL oder Fremdschlüsseln) kommen erst in einem Folge-Release, wenn kein deployter Code sie mehr braucht, mit dem PR-Label `destructive-migration`. `migration-guard` prüft das.

**Spalte löschen:** erst den Code deployen, der sie nicht mehr kennt, dann migrieren. Auf Pages gilt das auch für Staging, dort also erst nach dem Merge. Drizzle nennt in `insert` und in Abfragen ohne Auswahl jede Spalte aus dem Schema. Auf Pages wendet Wrangler immer alle offenen Migrationen an: Additive desselben Releases müssen schon auf Produktion sein, bevor die löschende nach `develop` kommt, und bis zum Release kommt danach keine additive mehr.

**Wer migriert:**

- **Workers:** die CI vor jedem Deploy, niemand von Hand. Eine löschende Migration kommt deshalb in einen eigenen PR, nachdem der Code deployt ist. Ein PR mit riskanter Migration bekommt für seine Dauer eine eigene Datenbank.
- **Pages, Staging:** Claude in Pauls Session, ohne Rückfrage und vor dem Merge: mit `pnpm db:remote:staging` ansehen, was ansteht, dann `pnpm db:remote:migrate:staging`, danach nennen, was angewendet wurde.
- **Pages, Produktion:** nur Paul, mit `pnpm db:remote:migrate:prod`.

## Remote-Datenbanken

Alles andere, was eine Remote-Datenbank verändert, führt nur Paul im Terminal aus; nenn ihm den Befehl. Entscheidend ist die Wirkung, nicht das Tool: Das gilt auch für Seeds, Spiegel, Cron-Endpunkte, `wrangler d1 … --remote`, `cf d1` und die Cloudflare-API. Lesen ist erlaubt.

- `scripts/confirm-remote-db.sh` verlangt dafür ein Terminal und den Datenbanknamen. Diese Sperre nicht umgehen.
- `cf` arbeitet ohne `--remote` direkt auf den echten Ressourcen, nur `--local` bleibt lokal. Claude nutzt es nur lesend.
- Anmelden mit `wrangler login`. API- und Cron-Token nie in der Shell exportieren.
- Text mit Backticks oder `$` nur über das Write-Tool oder ein gequotetes Heredoc (`<<'EOF'`) an die Shell geben: Ein darin erwähnter Befehl liefe sonst wirklich.
