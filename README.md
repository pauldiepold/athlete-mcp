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

## Betrieb

Umgebungen (dev/prod), Deploy per GitHub Actions, Secrets, KV-Inhalt, Spiegel
prod → dev und das Arbeiten aus einer Claude-Cloud-Session:
**[docs/betrieb.md](./docs/betrieb.md)**.

Kurz: Ein Merge auf `main` deployt nach dev. Die Produktion startet man über
„Run workflow" (`ziel=production`) und gibt sie im GitHub-Environment `production`
frei.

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

Der nächtliche Cron schaut 14 Tage zurück, die Erstbefüllung ein Jahr. Was davor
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
