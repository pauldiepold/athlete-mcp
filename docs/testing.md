# Testing

Was und wie getestet wird, verbindlich für jede Arbeit an Tests. Zuerst der Test, dann der Code (Skill `mattpocock-skills:tdd`).

`vitest`, einmal mit `pnpm test`, laufend mit `pnpm test:watch`. Es prüft keine Typen: `pnpm typecheck` deckt `test/`, `scripts/` und `worker/` mit ab.

## Was getestet wird

**Verhalten über die öffentliche Schnittstelle**, nicht private Funktionen oder Datenstrukturen. Ein Test übersteht einen Umbau im Innern.

- **MCP-Tools** sind die wichtigste Naht: Der Test ruft das Tool über einen echten MCP-Client im Speicher auf und prüft das Markdown, das Claude liest (`test/unit/server/utils/mcpServer.test.ts`, `trainingsbuch.test.ts`).
- **Domäne** (`shared/`): reine Funktionen mit Eingabe und Ausgabe. Dazu gehören die Zustände der Startseite und der Einrichtung.
- **Stores** gegen das echte Schema: `d1Sqlite()` aus `test/helpers/d1Sqlite.ts` ist eine SQLite im Speicher mit allen Migrationen. Kein Test prüft SQL an Teilstrings.
- **Skripte**: nur die reine Logik, vor allem die Sperre des Spiegels gegen Schreibzugriffe auf die Produktion.

**Art-Registry:** Je Prüfung gibt es genau einen Test, benannt nach ihr (ADR-0015). Ein Test zählt das nach.

## Was nicht getestet wird

Vue-Komponenten, Composables und dünne Nitro-Routen. Steckt dort echte Logik, zieht sie nach `shared/` oder `server/utils/` um und wird dort getestet.

Anmeldung, OAuth mit Claude und die Queue zeigt nur Staging.

## Regeln

- Tests liegen unter `test/unit/`, gespiegelt zum Code: `shared/garmin/isoWoche.ts` → `test/unit/shared/garmin/isoWoche.test.ts`.
- Code über `~~/…` importieren, Helfer aus `test/helpers/` und Daten aus `test/fixtures/` relativ.
- **Nichts geht ins Netz.** Garmin und Final Surge sind gestubbtes `fetch`; ein unerwarteter Abruf lässt den Test scheitern.
- **Keine echten Gesundheitsdaten:** Das Repo ist öffentlich. Echte Antworten von Garmin liegen nur lokal unter `shared/garmin/__fixtures__/` (nicht in Git), Tests nutzen erfundene aus `test/helpers/garmin/`.
- Die Uhr wird gestellt, nie gewartet.
- `describe` und `it` auf Deutsch, als Verhalten formuliert.
