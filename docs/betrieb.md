# Betrieb

Wie athlete-mcp gebaut, deployt und betrieben wird und wie man aus einer
Claude-Code-Cloud-Session daran arbeitet. Das Wer-darf-was steht in
[Deploy-Wege](#deploy-wege), Secrets in [Secrets](#secrets) und der Arbeitsablauf
eines Agenten in [Aus einer Claude-Cloud-Session](#aus-einer-claude-cloud-session).
Die Entscheidung dahinter: [ADR-0009](./adr/0009-deploy-nur-ueber-github-actions-kein-cloudflare-zugang-fuer-agenten.md).

## Auf einen Blick

| | dev | Produktion |
|---|---|---|
| Domain | `dev.training.pauldiepold.de` | `training.pauldiepold.de` |
| Worker | `athlete-dev` | `athlete` |
| `wrangler.jsonc` | Top-Level | `env.production` (`--env production`) |
| D1 | `athlete-dev-koerperdaten` | `athlete-mcp-koerperdaten` |
| KV | eigenes `SESSION_KV` + `OAUTH_KV` | eigenes `SESSION_KV` + `OAUTH_KV` |
| R2 | `athlete-dev-aktivitaeten` | `athlete-mcp-aktivitaeten` |
| Queue (Erstbefüllung) | `athlete-dev-erstbefuellung` + `…-dlq` | `athlete-mcp-erstbefuellung` + `…-dlq` |
| Cron | keiner | Körperdaten, `0 5 * * *` |
| Deploy | automatisch bei Push auf `main`, oder manuell von jedem Branch | manuell, nur von `main`, mit Freigabe |
| GitHub-Environment | `dev` (ohne Schutzregeln) | `production` (Required Reviewer, nur Branch `main`) |

Ein `wrangler deploy` **ohne** `--env` trifft immer dev. Die Produktion braucht das
ausdrückliche `--env production`.

## Deploy-Wege

### GitHub Actions (der Normalfall)

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml), ein Workflow mit drei Jobs:

| Auslöser | `pruefen` | `deploy-dev` | `deploy-production` |
|---|---|---|---|
| Pull Request | ✔ | – | – |
| Push auf `main` (also jeder Merge) | ✔ | ✔ | – |
| „Run workflow", `ziel=dev`, beliebiger Branch | ✔ | ✔ | – |
| „Run workflow", `ziel=production`, Branch `main` | ✔ | – | ✔ nach Freigabe |

- **`pruefen`:** `pnpm install` in Root und `web/`, dann
  - `pnpm typecheck` im Root (`tsc` über `src` und `test`),
  - `pnpm run typecheck` in `web/` (`nuxt typecheck` über App, Server-Routen, Shared und
    Worker-Einstieg). Der Worker-Einstieg importiert `.output/server/index.mjs`, das erst
    `nuxt build` erzeugt; für den Typcheck legt `web/scripts/nitro-typ-stub.mjs` daneben
    einen Typ-Stub (`index.d.mts`) an, falls kein Build existiert. Gebaut wird im
    PR-Lauf nicht,
  - `pnpm run lint` in `web/` (ESLint über `web/app`, `web/server`, `web/shared`),
  - `pnpm test` (Vitest über `src/` und `web/`).

  Ein Deploy-Job läuft nur, wenn `pruefen` grün ist.
- **Deploy-Job:** erst `wrangler d1 migrations apply ATHLETE_DB --remote` gegen die
  D1 der Zielumgebung, dann `pnpm run deploy:dev` bzw. `deploy:prod` in `web/`
  (`nuxt build && wrangler deploy`). Worker-Secrets fasst der Deploy nicht an.
- **Produktion:** Wählt man `ziel=production` auf einem anderen Branch als `main`,
  wird der Job übersprungen (`skipped`), nicht abgelehnt. Auf `main` bleibt der Lauf
  bei *Waiting* stehen, bis der Reviewer unter „Review deployments" freigibt. Das geht
  auch in der GitHub-App. Wer den Lauf gestartet hat, spielt dabei keine Rolle.
- **Concurrency:** je Umgebung höchstens ein Deploy gleichzeitig, laufende werden
  nicht abgebrochen.

Starten ohne Browser:

```bash
gh api -X POST repos/pauldiepold/athlete-mcp/actions/workflows/ci.yml/dispatches \
  -f ref=<branch> -f 'inputs[ziel]=dev'
```

### Lokal mit wrangler (Ausweichweg)

Setzt `npx wrangler login` voraus. In `web/`:

```bash
pnpm deploy:dev        # nuxt build && wrangler deploy
pnpm deploy:prod       # nuxt build && wrangler deploy --env production
npx wrangler d1 migrations apply ATHLETE_DB --remote [--env production]
```

Lokal laufen die Migrationen **nicht** automatisch mit. Wer lokal deployt, muss sie
vorher selbst anwenden.

## Secrets

Drei Orte, die nichts voneinander wissen. Hier stehen nur die **Namen**, Werte nie.
Das Repo ist öffentlich.

### 1. GitHub-Environments (für den Deploy)

In **beiden** Environments, `dev` und `production`, als *Environment secrets*,
nicht als Repo-Secrets, damit PR-Läufe sie nie sehen:

| Secret | Inhalt |
|---|---|
| `CLOUDFLARE_API_TOKEN` | API-Token, Berechtigungen siehe unten |
| `CLOUDFLARE_ACCOUNT_ID` | Account-ID des Cloudflare-Kontos |

In beiden steht derselbe Token. Pflege: Repo → Settings → Environments.

**Berechtigungen des Tokens** (Template „Edit Cloudflare Workers", plus D1):

| Typ | Ressource | Zugriff |
|---|---|---|
| Konto | Workers-Skripte | Bearbeiten |
| Konto | Workers KV-Speicher | Bearbeiten |
| Konto | Workers R2-Speicher | Bearbeiten |
| Konto | D1 | Bearbeiten |
| Konto | Queues | Bearbeiten |
| Konto | Kontoeinstellungen | Lesen |
| Konto | Workers Tail | Lesen |
| Benutzer | Benutzerdetails, Mitgliedschaften | Lesen |
| Zone | Workers-Routen | Bearbeiten |

Kontoressourcen: nur das eigene Konto. Zonenressourcen: nur `pauldiepold.de`. Ohne
IP-Filter, weil die GitHub-Runner wechselnde Adressen haben. DNS-Rechte braucht
der Deploy nicht, die Custom Domains bestanden schon vorher.

> **Tragweite:** Cloudflare lässt Workers, D1 und KV nicht pro Worker
> einschränken. Der Token im Environment `dev` kann also auch die Produktion
> deployen und die Produktions-D1 beschreiben. Die Trennung leistet allein der
> Workflow (prod nur von `main`, nur nach Freigabe). Deshalb gilt: **Änderungen
> an `.github/workflows/` in einem PR immer selbst lesen.** Ein Workflow auf einem
> Branch kann das `dev`-Environment benutzen.

Token rotieren: im Cloudflare-Dashboard neuen Token mit denselben Rechten anlegen,
in beiden Environments ersetzen, alten Token löschen.

### 2. Worker-Secrets (zur Laufzeit)

Am jeweiligen Worker (`athlete-dev`, `athlete`) gesetzt, mit
`wrangler secret put` / `wrangler secret bulk` (lokal, für prod mit
`--env production`). Bedeutung und Herkunft jedes Schlüssels:
[`.dev.vars.example`](../.dev.vars.example).

- `NUXT_SESSION_PASSWORD`, je Umgebung ein eigener Wert
- `NUXT_OAUTH_GOOGLE_CLIENT_ID`, `NUXT_OAUTH_GOOGLE_CLIENT_SECRET`
- `NUXT_OAUTH_APPLE_CLIENT_ID`, `NUXT_OAUTH_APPLE_TEAM_ID`,
  `NUXT_OAUTH_APPLE_KEY_ID`, `NUXT_OAUTH_APPLE_PRIVATE_KEY`
- `NUXT_OPERATOR_SUBS`

Die beiden `…_REDIRECT_URL` sind **keine** Secrets, sondern `vars` in
`web/wrangler.jsonc`, und überschreiben beim Deploy, was im Dashboard steht. Weder
CI noch eine Cloud-Session setzt Worker-Secrets. Das bleibt eine Handarbeit mit
lokalem wrangler.

### 3. Claude-Cloud-Umgebung

Keine. Die Umgebung „athlete-mcp" enthält absichtlich weder Secrets noch
Variablen, siehe unten.

## Aus einer Claude-Cloud-Session

### Die Umgebung „athlete-mcp"

Eine persönliche Claude-Code-Umgebung (claude.ai → Code → Umgebungsmenü), für
dieses Repo gespeichert. Neue Sessions für athlete-mcp mit ihr starten, nicht mit
„Default".

- **Netzwerk:** eingeschränkt, wie Default. Paketregistries und MCP-Server sind
  erreichbar, sonst nur GitHub über den `gh`-Proxy. **Nicht** erreichbar sind
  `api.cloudflare.com` und die eigenen Domains (`dev.training…`, `training…`).
- **Setup-Script** (läuft beim Start jedes frischen Containers):

  ```bash
  if [ -d athlete-mcp ]; then (cd athlete-mcp && pnpm install --frozen-lockfile && cd web && pnpm install --frozen-lockfile); fi
  ```

- **Secrets und Variablen:** keine. Das ist eine bewusste Entscheidung: Ein
  Cloudflare-Token in der Session wäre Schreibzugriff auf die Produktion aus einem
  flüchtigen Container. Deploys laufen deshalb ausschließlich über GitHub Actions.

### Was geht, was nicht

| Geht | Geht nicht |
|---|---|
| `pnpm test`, `pnpm typecheck`, `nuxt build`, `wrangler deploy --dry-run` | `wrangler login`, jeder Aufruf gegen Cloudflare (KV, D1, R2, deploy) |
| Branch pushen, PR öffnen (`gh api`) | auf `main` pushen |
| dev-Deploy eines Branches per `workflow_dispatch` (siehe oben) | Produktion freigeben, das kann nur der Reviewer |
| Läufe und Job-Logs lesen (`gh api …/actions/runs`, `…/jobs/<id>/logs`) | GitHub-Environments und -Secrets lesen oder ändern (vom Proxy gesperrt) |
| | dev oder prod per HTTP ansehen, `spiegel:dev`, `zaehle:dev`, Backfill-CLI, Worker-Secrets |

### Ablauf für ein Feature

1. Auf dem Session-Branch arbeiten, `pnpm test` und `pnpm typecheck` grün halten.
2. Pushen und einen PR öffnen. `pruefen` läuft im PR.
3. Bei Bedarf den Branch per `workflow_dispatch` (`ziel=dev`) auf dev deployen und
   den Lauf beobachten. Liegen neue Migrationen im Branch, laufen sie dabei gegen
   die dev-D1. Ob dev funktioniert, prüft der Mensch im Browser.
4. Der Mensch merged. dev bekommt `main` automatisch.
5. Produktion: „Run workflow" auf `main` mit `ziel=production`, Freigabe durch den
   Reviewer. Der Agent darf den Lauf starten, aber nie selbst freigeben.

Lauf beobachten:

```bash
gh api "repos/pauldiepold/athlete-mcp/actions/runs?branch=<branch>&per_page=3" \
  --jq '.workflow_runs[] | [.id,.event,.status,.conclusion] | @tsv'
gh api repos/pauldiepold/athlete-mcp/actions/runs/<id>/jobs \
  --jq '.jobs[] | [.name,.conclusion] | @tsv'
```

## Umgebungen im Detail

`dev.training.pauldiepold.de` ist die Testumgebung mit **eigener D1 und eigenem
KV** und bewusst **ohne Cron** — zwei Läufe gegen dieselben Garmin-Konten wären
ein unnötiges Rate-Limit-Risiko.

Die Produktion ist seit dem Cutover (Issue #45) `training.pauldiepold.de` und wird
wie die Testumgebung aus diesem Repo gebaut (`pnpm deploy:prod` in `web/`).

Die alten Worker `athlete-mcp` und `athlete-web` sind **noch deployt**, werden aber
nicht mehr aus diesem Repo gebaut und von keinem Code hier mehr bedient: Sie halten
den Zugang der Bestandsathleten offen, bis die auf die Anmeldung per Identität
umgezogen sind. Mit ihnen leben die `pathsecret:`- und `viewsecret:`-Einträge in der
alten KV weiter — sie sind der letzte Rest der alten Welt und werden zusammen mit den
Workern abgeräumt (Issue #56).

> **Das lokale Backfill-CLI bedient die in `web/wrangler.jsonc`
> konfigurierte Umgebung** und hat bewusst keinen Schalter dafür: Ein Flag hätte in
> der alten Fassung nur die *ausgegebene* URL verstellt, nicht das Ziel-KV — ein Lauf
> „für die Produktion" hätte still in die Testumgebung geschrieben.

### Was je Umgebung im KV liegt

Beide Umgebungen haben ein eigenes `SESSION_KV` (und ein eigenes `OAUTH_KV` für den
Grant-Store). Darin liegt je Umgebung:

| Eintrag | Schlüssel | Spiegelbar | Warum (nicht) |
|---|---|---|---|
| Identitäten | `google:<sub>`, `apple:<sub>` | nein | Jede Umgebung hat ihre eigene Anmeldung; ein Konto auf dev entsteht über einen Invite-Code auf dev. |
| Profil | `user:<id>:profile` | nein | Gehört zur Anmeldung dieser Umgebung, nicht zu den Fachdaten. |
| Connector-Marker | `user:<id>:connector` | nein | Sagt, ob Claudes Connector **zu dieser** Umgebung eingerichtet ist — der zu prod ist ein anderer. |
| Final-Surge-Zugang | `user:<id>:finalsurge` | mit `--mit-zugaengen` | Dieselben Zugangsdaten tragen auf beiden Umgebungen. Die Session-Kopie (`…:finalsurge:session`) entsteht von selbst neu. |
| Garmin-Zugang | `user:<id>:garmin` | mit `--mit-zugaengen` | Derselbe Personal API Key gilt auf beiden: Ein zweiter Token entwertet den ersten nicht (src/garmin/ADR-0004). |
| Fehler-Marker | `user:<id>:<quelle>:fehler` | nein | Beobachtet die Abrufe **dieser** Umgebung. |
| Erstbefüllungs-Zustand | `user:<id>:garmin:erstbefuellung`, je Monat `…:erstbefuellung:<YYYY-MM>` | nein | Beschreibt einen Lauf **dieser** Umgebung (läuft nach 90 Tagen ab). |
| Invites | `invite:<code>` | nein | Eine Einladung gilt für die Umgebung, in der sie ausgestellt wurde. |

### Spiegel prod → dev

Um auf dev mit echten Daten zu prüfen, kopiert der Spiegel die Fachdaten **eines**
Athleten aus der Produktion (aus dem Repo-Root oder aus `web/`):

```bash
pnpm spiegel:dev                       # paul, nur D1
pnpm spiegel:dev --user jonas          # ein anderer Athlet
pnpm spiegel:dev --mit-zugaengen       # zusätzlich Final-Surge- und Garmin-Zugang
pnpm deploy:dev:frisch                 # in web/: spiegeln (paul, nur D1), dann deploy:dev
```

- **D1:** `koerperdaten`, `steuerungsplan`, `steuerung_woche` und, sobald prod sie hat,
  `aktivitaet`, `aktivitaet_tag` und die Tabellen des Trainingsbuchs
  (`steuerung_eintrag`, `steuerung_fassung`, `steuerung_umzug`). Auf dev werden zuerst
  alle Zeilen dieses Athleten gelöscht, auch in Tabellen, die prod noch nicht hat, dann
  die von prod eingefügt (in Batches über `--file`). Solange prod noch kein
  Trainingsbuch aus Einträgen hat, steht der Athlet auf dev danach wieder vor dem
  Umzug seiner alten Grundlagen.
- **`--mit-zugaengen`:** zusätzlich die beiden Zugänge aus der Tabelle oben — sonst
  nichts. Fehlt einer auf prod, wird er auf dev gelöscht. Werte werden nie ausgegeben.
- **R2** wird nicht gespiegelt. Neue Aktivitäten holt dev mit Zugang über den
  Read-Through samt Blobs; für gespiegelte Aktivitäten fehlen die Blobs auf dev —
  `get_activity` liefert dort keine Verläufe (die Tage sind als abgefragt markiert und
  werden nicht neu geholt).
- Das **Ziel ist immer dev**, fest verdrahtet: Gelesen wird mit `--env production`,
  jeder Schreibaufruf läuft durch eine Sperre, die alles mit Bezug auf prod abweist.

Welche Variante wann: **Ohne Flag** für alles, was nur das Archiv und das
Trainingsbuch braucht — Dashboard, Trainingsbuch, Verfahren und die Antworten ohne
gültigen Key (dev fragt dann weder Garmin noch Final Surge). **Mit Zugängen**, wenn
die Live-Pfade auf dev laufen sollen: Read-Through, Erstbefüllung, Coach-Plan. Liegt
auf prod noch ein Garmin-Login von vor dem Umstieg, landet genau der auf dev — der
Zustand der Bestandsathleten, nachstellbar.

### Zählskript für die Abnahme

Für die Abnahme des Trainingsbuchs (#95, #99) zählt ein Skript je Athlet, was im Buch
steht, und misst die Antworten. Es gibt **nur Zahlen** aus, keine Titel oder Texte; die
Ausgabe darf in ein Issue.

```bash
pnpm zaehle:dev                        # jeder Athlet mit Grundlagen auf dev
pnpm zaehle:dev --user paul            # ein Athlet
pnpm zaehle:dev --kw 2026-W50          # eine bestimmte Woche messen
pnpm zaehle:prod                       # dasselbe auf prod, nur lesend
```

- **Ausgabe:** Stand des Umzugs, Einträge je Art und Status, Sperren, mögliche
  Duplikate (gleiche Art und Titel, nicht verworfen) und die Zeichenzahl von
  Verfahrensantwort (Woche, Saison, davon Anhang) und Wochenantwort: die laufende und
  die vollste Woche, jeweils schlicht und mit Runden und Fassungen.
- **Nur lesend:** Jeder wrangler-Aufruf ist ein `SELECT`. Die Zeilen landen in einer
  SQLite im Speicher; gemessen wird mit denselben Funktionen wie im MCP-Server.
- **Etwas unter der echten Antwort:** Das Ist kommt nur aus dem Archiv, ohne
  Garmin-Abruf für heute und gestern, der Coach-Plan und der Vorspann zum Garmin-Key
  fehlen.
- Voraussetzung wie beim Spiegel: `npx wrangler login`, also nur auf dem Rechner des
  Menschen, nicht in einer Cloud-Session.

Das D1-Schema einer frischen Umgebung anlegen (in `web/`):

```bash
npx wrangler d1 migrations apply ATHLETE_DB --remote
```

Die Migrationen liegen im Repo-Root unter `migrations/`; `web/wrangler.jsonc`
zeigt über `migrations_dir` dorthin, damit beide Umgebungen dasselbe Schema
bekommen.

### Queues der Erstbefüllung

Die Erstbefüllung über ein Jahr (Issue #78) läuft über eine Queue je Umgebung, dazu je
eine Dead-Letter-Queue. Producer und Consumer stehen in `web/wrangler.jsonc`, der
Consumer hängt sich beim Deploy an. **Anlegen muss der Mensch die Queues einmal selbst**,
vor dem ersten Deploy, der sie enthält (in `web/`):

```bash
npx wrangler queues create athlete-dev-erstbefuellung
npx wrangler queues create athlete-dev-erstbefuellung-dlq
npx wrangler queues create athlete-mcp-erstbefuellung
npx wrangler queues create athlete-mcp-erstbefuellung-dlq
```

- Ohne die Queue scheitert der Deploy (Binding auf eine nicht vorhandene Queue).
- Der Deploy-Token braucht dafür zusätzlich **Konto · Queues · Bearbeiten** (Tabelle
  oben).
- `retry_delay` ist an beiden Consumern auf 300 s gesetzt: Stürzt ein Lauf ab (OOM,
  CPU, Wall-Timeout), wiederholt die Queue ihn frühestens nach fünf Minuten statt
  elfmal ohne Pause. Die Pausen nach gemeldeten Fehlern (1 Minute, verdoppelt) kommen
  aus dem Consumer selbst.
- Die Dead-Letter-Queue liest niemand: Was dort landet, hat KV oder D1 elfmal nicht
  erreicht. Der Lauf gilt nach sechs Stunden ohne Bewegung als abgebrochen, der Athlet
  setzt ihn per Knopf fort.
- Nachsehen: `npx wrangler queues info athlete-dev-erstbefuellung` (Rückstand,
  Consumer). Die Logzeilen des Consumers beginnen mit `Erstbefüllung <userId> <Monat>`.
