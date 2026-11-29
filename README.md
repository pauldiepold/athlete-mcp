# athlete-mcp

Selbst-gehosteter MCP-Server (ein Cloudflare-Worker, eine MCP-URL), der **pro
Nutzer** Trainingsdaten aus mehreren Quellen bereitstellt, damit Claude sie live
lesen kann — auch mobil. Fachlicher Überblick: [CONTEXT-MAP.md](./CONTEXT-MAP.md).

Seit [ADR-0007](./docs/adr/0007-oauth-identitaet-statt-url-secrets-ein-deployable.md)
ist alles **ein Deployable**: `web/` ist die Nuxt-App und enthält den MCP-Endpunkt
als Nitro-Route, die Weboberfläche und den Körperdaten-Cron als Nitro-Task. `src/`
ist die Domänen-Bibliothek ohne Framework-Bezug. Es gibt genau eine
`wrangler.jsonc`, und sie liegt in `web/`.

## Entwicklung

Im Repo-Root — deckt beide Testläufe und die Domänen-Bibliothek ab:

```bash
npm test           # Vitest (src/) + Vitest (web/)
npm run typecheck  # tsc --noEmit über src/
```

In `web/` — die App selbst:

```bash
pnpm dev           # Nuxt-Dev-Server gegen die dev-Ressourcen
pnpm typecheck     # nuxt typecheck
pnpm dev:cron      # Build + wrangler dev --test-scheduled (Cron lokal auslösen)
pnpm deploy:dev    # Build + Deploy nach dev.training.pauldiepold.de
```

Den Körperdaten-Cron lokal auslösen (`pnpm dev:cron` muss laufen):

```bash
curl "http://localhost:8787/__scheduled?cron=0+5+*+*+*"
```

> Wrangler wird über `npx`/die Paket-Scripts aufgerufen — keine globale Installation nötig.

### Umgebungen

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

Das D1-Schema einer frischen Umgebung anlegen (in `web/`):

```bash
npx wrangler d1 migrations apply ATHLETE_DB --remote
```

Die Migrationen liegen im Repo-Root unter `migrations/`; `web/wrangler.jsonc`
zeigt über `migrations_dir` dorthin, damit beide Umgebungen dasselbe Schema
bekommen.

## Ein Konto entsteht

Der Operator stellt in `/admin` einen **Invite-Code** aus — *frei* für ein neues
Konto, *kontogebunden* für einen Verfahrenswechsel an einem bestehenden. Der Athlet
löst ihn unter `/invite` ein, meldet sich per Google oder Apple an und richtet seine
**Verbindungen** zu Final Surge und Garmin unter `/einstellungen` selbst ein; den
Connector trägt er in Claude mit der nackten Origin ein. Kein CLI, keine
Geheim-URL, kein fremdes Passwort in der Konsole des Operators
([ADR-0007](./docs/adr/0007-oauth-identitaet-statt-url-secrets-ein-deployable.md)).

Der **allererste** Code muss von Hand ins KV: Ohne Konto kein `/admin`, ohne
`/admin` kein Code.

Garmin verbindet der Athlet seit
[ADR-0004](./src/garmin/docs/adr/0004-garmin-personal-api-aktivitaeten-statt-strava.md)
mit einem selbst angelegten **Personal API Key**; die Anleitung steht im Formular.
Das alte Onboarding-CLI samt Garmin-Seed-Login ist mit dem SSO-Code entfallen.

## Körperdaten-Backfill

Der nächtliche Cron schaut 14 Tage zurück, die Erstbefüllung 30 Tage. Was davor
liegt oder länger gescheitert ist, füllt ein lokales CLI — es setzt ein angemeldetes
`npx wrangler login` voraus, spricht KV und D1 der in `web/wrangler.jsonc`
konfigurierten Umgebung an und braucht einen gültigen Personal API Key des Athleten
im KV:

```bash
pnpm backfill:koerperdaten -- --user <name>[,<name>…] --start YYYY-MM-DD --end YYYY-MM-DD \
                              [--delay 2000] [--yes]
```

- `--start` und `--end` sind Pflicht — ein offener Bereich wären Jahre an Abrufen.
- Geschrieben werden **nur Kalenderlücken**. Vorhandene Zeilen bleiben, wie sie sind:
  Altzeilen tragen noch Readiness und Hauttemperatur, die die Personal API nicht
  liefert, und ein Neuschreiben verlöre beides.
- Geholt wird in Stücken von höchstens 31 Tagen (vier Abrufe je Stück),
  **sequentiell mit Pause**. Heute wird nie geschrieben.
- Ein Fehler bricht den Lauf nicht ab; am Ende stehen die fehlgeschlagenen Stücke
  und wie viele Kalendertage im Bereich noch fehlen. Ein zweiter Lauf holt genau
  diese nach.
