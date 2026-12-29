# Betrieb

Wie athlete-mcp gebaut, deployt und betrieben wird und wie man aus einer
Claude-Code-Cloud-Session daran arbeitet. Das Wer-darf-was steht in
[Deploy-Wege](#deploy-wege), Secrets in [Secrets](#secrets) und der Arbeitsablauf
eines Agenten in [Aus einer Claude-Cloud-Session](#aus-einer-claude-cloud-session).
Die Entscheidung dahinter: [ADR-0009](./adr/0009-deploy-nur-ueber-github-actions-kein-cloudflare-zugang-fuer-agenten.md).

## Auf einen Blick

| | Staging | Produktion |
|---|---|---|
| Domain | `staging.training.pauldiepold.de` | `training.pauldiepold.de` |
| Worker | `athlete-staging` | `athlete` |
| `wrangler.jsonc` | `env.staging` | `env.production` |
| D1 | `athlete-staging` | `athlete-mcp-koerperdaten` |
| KV | eigenes `SESSION_KV` + `OAUTH_KV` | eigenes `SESSION_KV` + `OAUTH_KV` |
| R2 | `athlete-staging-aktivitaeten` | `athlete-mcp-aktivitaeten` |
| Queue (Erstbefüllung) | `athlete-staging-erstbefuellung` + `…-dlq` | `athlete-mcp-erstbefuellung` + `…-dlq` |
| Cron | keiner | Körperdaten, `0 5 * * *` |
| Deploy | Push auf `develop`, PR mit Label `staging`, oder manuell | Push auf `main` |
| GitHub-Environment | `staging` | `production` (nur Branch `main`) |

Jeder wrangler-Aufruf nennt `--env staging` oder `--env production`. Ohne `--env` träfe ein
Deploy keine der beiden Umgebungen, sondern einen leeren Worker `athlete-ohne-env`.

## Deploy-Wege

### GitHub Actions (der Normalfall)

[`deploy.yml`](../.github/workflows/deploy.yml) ruft vor jedem Deploy die Prüfungen aus
[`ci.yml`](../.github/workflows/ci.yml) auf (Typecheck, Lint, Tests). Danach laufen die
D1-Migrationen der Zielumgebung, dann `nuxt build && wrangler deploy`. Worker-Secrets
fasst der Deploy nicht an.

| Auslöser | Ziel |
|---|---|
| Push auf `develop` (also jeder Merge) | Staging |
| PR mit dem Label `staging`, dann jeder weitere Push auf den PR | Staging |
| „Run workflow“ auf einem beliebigen Branch außer `main` | Staging |
| Push auf `main` (Merge des Release-PRs) | Produktion |

- **Einen PR auf Staging prüfen:** Label setzen, auch in der GitHub-App, oder
  `gh pr edit <nr> --add-label staging`. Ohne PR: `gh workflow run deploy.yml --ref <branch>`.
- **Staging zeigt den letzten Deploy.** Der nächste Merge nach `develop` ersetzt den Stand
  des PRs, und zwei PRs mit dem Label überschreiben sich gegenseitig. Zurück auf
  `develop`: `gh workflow run deploy.yml --ref develop`.
- **Migrationen eines PRs** laufen dabei gegen die D1 von Staging und bleiben dort, auch
  wenn der PR nie gemergt wird. Deshalb nur additiv.
- **Typcheck ohne Build:** Der Worker-Einstieg importiert `.output/server/index.mjs`, das
  erst `nuxt build` erzeugt. `scripts/nitro-typ-stub.mjs` legt dafür einen Typ-Stub an.
- **Concurrency:** je Umgebung höchstens ein Deploy gleichzeitig, laufende werden nicht
  abgebrochen.

### Lokal mit wrangler (Ausweichweg)

Setzt `pnpm exec wrangler login` voraus. Die Migrationen laufen hier **nicht** mit:

```bash
pnpm exec wrangler d1 migrations apply ATHLETE_DB --remote --env staging
pnpm deploy:staging    # oder deploy:prod mit --env production
```

## Secrets

Drei Orte, die nichts voneinander wissen. Hier stehen nur die **Namen**, Werte nie.
Das Repo ist öffentlich.

### 1. GitHub-Environments (für den Deploy)

In **beiden** Environments, `staging` und `production`, als *Environment secrets*,
nicht als Repo-Secrets, damit PR-Läufe sie nie sehen:

| Secret | Inhalt |
|---|---|
| `CLOUDFLARE_API_TOKEN` | API-Token, Berechtigungen siehe unten |
| `CLOUDFLARE_ACCOUNT_ID` | Account-ID des Cloudflare-Kontos |

Je Environment ein eigener Token mit denselben Rechten. Pflege: Repo → Settings → Environments.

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
IP-Filter, weil die GitHub-Runner wechselnde Adressen haben.

> **Tragweite:** Cloudflare lässt Workers, D1 und KV nicht pro Worker
> einschränken. Der Token im Environment `staging` kann also auch die Produktion
> deployen und die Produktions-D1 beschreiben. Die Trennung leistet allein der
> Workflow (Produktion nur von `main`). Deshalb gilt: **Änderungen
> an `.github/workflows/` in einem PR immer selbst lesen.** Ein Workflow auf einem
> Branch kann das Environment `staging` benutzen.

Token rotieren: im Cloudflare-Dashboard neuen Token mit denselben Rechten anlegen,
in beiden Environments ersetzen, alten Token löschen.

### 2. Worker-Secrets (zur Laufzeit)

Am jeweiligen Worker (`athlete-staging`, `athlete`) gesetzt, mit
`wrangler secret put` / `wrangler secret bulk` (lokal, mit
`--env staging` oder `--env production`). Bedeutung und Herkunft jedes Schlüssels:
[`.dev.vars.example`](../.dev.vars.example).

- `NUXT_SESSION_PASSWORD`, je Umgebung ein eigener Wert
- `NUXT_OAUTH_GOOGLE_CLIENT_ID`, `NUXT_OAUTH_GOOGLE_CLIENT_SECRET`
- `NUXT_OAUTH_APPLE_CLIENT_ID`, `NUXT_OAUTH_APPLE_TEAM_ID`,
  `NUXT_OAUTH_APPLE_KEY_ID`, `NUXT_OAUTH_APPLE_PRIVATE_KEY`
- `NUXT_OPERATOR_SUBS`

Die beiden `…_REDIRECT_URL` sind **keine** Secrets, sondern `vars` in
`wrangler.jsonc`, und überschreiben beim Deploy, was im Dashboard steht. Weder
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
  `api.cloudflare.com` und die eigenen Domains (`staging.training…`, `training…`).
- **Setup-Script:** leer. Node 24 und die Pakete richtet der Hook
  `.claude/hooks/cloud-setup.sh` beim Start ein, das Plugin mit den Skills kommt über
  `.claude/settings.json`.
- **Secrets und Variablen:** keine. Das ist eine bewusste Entscheidung: Ein
  Cloudflare-Token in der Session wäre Schreibzugriff auf die Produktion aus einem
  flüchtigen Container. Deploys laufen deshalb ausschließlich über GitHub Actions.

### Was geht, was nicht

| Geht | Geht nicht |
|---|---|
| `pnpm test`, `pnpm typecheck`, `nuxt build`, `wrangler deploy --dry-run` | `wrangler login`, jeder Aufruf gegen Cloudflare (KV, D1, R2, deploy) |
| Branch pushen, PR öffnen (`gh api`) | auf `main` pushen oder ohne Zustimmung mergen |
| Staging-Deploy eines PRs über das Label `staging` (siehe oben) | den Release-PR nach `main` ohne Pauls Zustimmung mergen |
| Läufe und Job-Logs lesen (`gh api …/actions/runs`, `…/jobs/<id>/logs`) | GitHub-Environments und -Secrets lesen oder ändern (vom Proxy gesperrt) |
| | Staging oder Produktion per HTTP ansehen, `spiegel:staging`, `zaehle:staging`, Backfill-CLI, Worker-Secrets |

### Ablauf für ein Feature

1. Auf dem Session-Branch arbeiten, `pnpm test` und `pnpm typecheck` grün halten.
2. Pushen und einen PR öffnen. `pruefen` läuft im PR.
3. Bei Bedarf dem PR das Label `staging` geben und den Lauf beobachten. Liegen neue
   Migrationen im Branch, laufen sie dabei gegen die D1 von Staging. Ob Staging
   funktioniert, prüft der Mensch im Browser.
4. Nach der Zustimmung des Menschen nach `develop` mergen, Staging folgt automatisch.
5. Produktion: Release-PR `develop` → `main`. Paul gibt ihn frei, der Merge deployt.

Lauf beobachten:

```bash
gh api "repos/pauldiepold/athlete-mcp/actions/runs?branch=<branch>&per_page=3" \
  --jq '.workflow_runs[] | [.id,.event,.status,.conclusion] | @tsv'
gh api repos/pauldiepold/athlete-mcp/actions/runs/<id>/jobs \
  --jq '.jobs[] | [.name,.conclusion] | @tsv'
```

## Umgebungen im Detail

`staging.training.pauldiepold.de` ist die Testumgebung mit **eigener D1 und eigenem
KV** und bewusst **ohne Cron** — zwei Läufe gegen dieselben Garmin-Konten wären
ein unnötiges Rate-Limit-Risiko.

Die Produktion ist seit dem Cutover (Issue #45) `training.pauldiepold.de` und wird
wie die Testumgebung aus diesem Repo gebaut (`pnpm deploy:prod`).

Die alten Worker `athlete-mcp` und `athlete-web` sind **noch deployt**, werden aber
nicht mehr aus diesem Repo gebaut und von keinem Code hier mehr bedient: Sie halten
den Zugang der Bestandsathleten offen, bis die auf die Anmeldung per Identität
umgezogen sind. Mit ihnen leben die `pathsecret:`- und `viewsecret:`-Einträge in der
alten KV weiter — sie sind der letzte Rest der alten Welt und werden zusammen mit den
Workern abgeräumt (Issue #56).

> **Das lokale Backfill-CLI bedient immer Staging** und hat bewusst keinen Schalter dafür: Ein Flag hätte in
> der alten Fassung nur die *ausgegebene* URL verstellt, nicht das Ziel-KV — ein Lauf
> „für die Produktion" hätte still in die Testumgebung geschrieben.

### Was je Umgebung im KV liegt

Beide Umgebungen haben ein eigenes `SESSION_KV` (und ein eigenes `OAUTH_KV` für den
Grant-Store). Darin liegt je Umgebung:

| Eintrag | Schlüssel | Spiegelbar | Warum (nicht) |
|---|---|---|---|
| Identitäten | `google:<sub>`, `apple:<sub>` | nein | Jede Umgebung hat ihre eigene Anmeldung; ein Konto auf Staging entsteht über einen Invite-Code auf Staging. |
| Profil | `user:<id>:profile` | nein | Gehört zur Anmeldung dieser Umgebung, nicht zu den Fachdaten. |
| Connector-Marker | `user:<id>:connector` | nein | Sagt, ob Claudes Connector **zu dieser** Umgebung eingerichtet ist — der zu prod ist ein anderer. |
| Final-Surge-Zugang | `user:<id>:finalsurge` | mit `--mit-zugaengen` | Dieselben Zugangsdaten tragen auf beiden Umgebungen. Die Session-Kopie (`…:finalsurge:session`) entsteht von selbst neu. |
| Garmin-Zugang | `user:<id>:garmin` | mit `--mit-zugaengen` | Derselbe Personal API Key gilt auf beiden: Ein zweiter Token entwertet den ersten nicht (shared/garmin/ADR-0004). |
| Fehler-Marker | `user:<id>:<quelle>:fehler` | nein | Beobachtet die Abrufe **dieser** Umgebung. |
| Erstbefüllungs-Zustand | `user:<id>:garmin:erstbefuellung`, je Monat `…:erstbefuellung:<YYYY-MM>` | nein | Beschreibt einen Lauf **dieser** Umgebung (läuft nach 90 Tagen ab). |
| Invites | `invite:<code>` | nein | Eine Einladung gilt für die Umgebung, in der sie ausgestellt wurde. |

### Spiegel prod → Staging

Um auf Staging mit echten Daten zu prüfen, kopiert der Spiegel die Fachdaten **eines**
Athleten aus der Produktion:

```bash
pnpm spiegel:staging                       # paul, nur D1
pnpm spiegel:staging --user jonas          # ein anderer Athlet
pnpm spiegel:staging --mit-zugaengen       # zusätzlich Final-Surge- und Garmin-Zugang
```

- **D1:** `koerperdaten`, `steuerungsplan`, `steuerung_woche` und, sobald prod sie hat,
  `aktivitaet`, `aktivitaet_tag` und die Tabellen des Trainingsbuchs
  (`steuerung_eintrag`, `steuerung_fassung`, `steuerung_umzug`). Auf Staging werden zuerst
  alle Zeilen dieses Athleten gelöscht, auch in Tabellen, die prod noch nicht hat, dann
  die von prod eingefügt (in Batches über `--file`). Solange prod noch kein
  Trainingsbuch aus Einträgen hat, steht der Athlet auf Staging danach wieder vor dem
  Umzug seiner alten Grundlagen.
- **`--mit-zugaengen`:** zusätzlich die beiden Zugänge aus der Tabelle oben — sonst
  nichts. Fehlt einer auf prod, wird er auf Staging gelöscht. Werte werden nie ausgegeben.
- **R2** wird nicht gespiegelt. Neue Aktivitäten holt Staging mit Zugang über den
  Read-Through samt Blobs; für gespiegelte Aktivitäten fehlen die Blobs auf Staging —
  `get_activity` liefert dort keine Verläufe (die Tage sind als abgefragt markiert und
  werden nicht neu geholt).
- Das **Ziel ist immer Staging**, fest verdrahtet: Gelesen wird mit `--env production`,
  jeder Schreibaufruf läuft durch eine Sperre, die alles mit Bezug auf prod abweist.

Welche Variante wann: **Ohne Flag** für alles, was nur das Archiv und das
Trainingsbuch braucht — Dashboard, Trainingsbuch, Verfahren und die Antworten ohne
gültigen Key (Staging fragt dann weder Garmin noch Final Surge). **Mit Zugängen**, wenn
die Live-Pfade auf Staging laufen sollen: Read-Through, Erstbefüllung, Coach-Plan. Liegt
auf prod noch ein Garmin-Login von vor dem Umstieg, landet genau der auf Staging — der
Zustand der Bestandsathleten, nachstellbar.

### Zählskript für die Abnahme

Für die Abnahme des Trainingsbuchs (#95, #99) zählt ein Skript je Athlet, was im Buch
steht, und misst die Antworten. Es gibt **nur Zahlen** aus, keine Titel oder Texte; die
Ausgabe darf in ein Issue.

```bash
pnpm zaehle:staging                        # jeder Athlet mit Grundlagen auf Staging
pnpm zaehle:staging --user paul            # ein Athlet
pnpm zaehle:staging --kw 2026-W50          # eine bestimmte Woche messen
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
- Voraussetzung wie beim Spiegel: `pnpm exec wrangler login`, also nur auf dem Rechner des
  Menschen, nicht in einer Cloud-Session.

Das D1-Schema einer frischen Umgebung anlegen:

```bash
pnpm exec wrangler d1 migrations apply ATHLETE_DB --remote --env staging
```

Die Migrationen liegen im Repo-Root unter `migrations/`; `wrangler.jsonc`
zeigt über `migrations_dir` dorthin, damit beide Umgebungen dasselbe Schema
bekommen.

### Queues der Erstbefüllung

Die Erstbefüllung über ein Jahr (Issue #78) läuft über eine Queue je Umgebung, dazu je
eine Dead-Letter-Queue. Producer und Consumer stehen in `wrangler.jsonc`, der
Consumer hängt sich beim Deploy an. **Anlegen muss der Mensch die Queues einmal selbst**,
vor dem ersten Deploy, der sie enthält:

```bash
pnpm exec wrangler queues create athlete-staging-erstbefuellung
pnpm exec wrangler queues create athlete-staging-erstbefuellung-dlq
pnpm exec wrangler queues create athlete-mcp-erstbefuellung
pnpm exec wrangler queues create athlete-mcp-erstbefuellung-dlq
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
- Nachsehen: `pnpm exec wrangler queues info athlete-staging-erstbefuellung` (Rückstand,
  Consumer). Die Logzeilen des Consumers beginnen mit `Erstbefüllung <userId> <Monat>`.
