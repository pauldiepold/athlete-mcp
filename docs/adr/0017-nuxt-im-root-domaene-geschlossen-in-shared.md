# Nuxt im Root, die Domäne geschlossen in `shared/`

Status: accepted (Issue #133) — löst [ADR-0004](./0004-eigenstaendiges-nuxt-frontend-monorepo-browser-editing.md) ab

Das Repo ist ein einziges Nuxt-Projekt im Root, mit einem `package.json` und einem Lockfile. Die Domänen-Bibliothek, vorher `src/`, liegt vollständig unter `shared/`, ein Ordner je Kontext (`finalsurge`, `garmin`, `steuerung`). Sie bleibt ohne Bezug zu Nuxt, Nitro oder MCP; die Verdrahtung liegt in `server/` und `worker/`.

Die Trennung in `web/` und `src/` stammte aus der Zeit mit zwei Deployables. Seit [ADR-0007](./0007-oauth-identitaet-statt-url-secrets-ein-deployable.md) gibt es nur noch eines, und die gemeinsame CI der Nuxt-Repos erwartet Nuxt im Root.

## Considered Options

- **Alles nach `shared/`** (gewählt). Die Oberfläche hängt an 39 der 53 Module, an 26 davon zur Laufzeit. Jeder Kontext bleibt an einem Ort, samt Glossar und ADRs.
- **Server-Teile nach `server/`, Geteiltes nach `shared/`.** Folgt der Nuxt-Konvention, zerreißt aber `garmin` und `steuerung`, und jede neue Nutzung im Browser verschöbe Dateien.

## Consequences

- In `shared/` liegt auch Code, der nur auf dem Server läuft, etwa Stores und der Garmin-Client. Geheimnisse gehören dort nie hinein: Was der Browser importiert, landet im Bundle.
- Migrationen liegen unter `server/db/migrations/sqlite/`. Ihre Dateinamen dürfen sich nicht ändern, sonst wendet Wrangler sie erneut an.
