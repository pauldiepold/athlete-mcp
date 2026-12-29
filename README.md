# athlete-mcp

Selbst-gehosteter MCP-Server (ein Cloudflare-Worker, eine MCP-URL), der **pro
Nutzer** Trainingsdaten aus mehreren Quellen bereitstellt, damit Claude sie live
lesen kann — auch mobil. Fachlicher Überblick: [GLOSSARY-MAP.md](./GLOSSARY-MAP.md).

Seit [ADR-0007](./docs/adr/0007-oauth-identitaet-statt-url-secrets-ein-deployable.md)
ist alles **ein Deployable**, ein Nuxt-Projekt im Root: `app/` ist die Weboberfläche,
`server/` enthält den MCP-Endpunkt als Nitro-Route und den Körperdaten-Cron als
Nitro-Task, `shared/` die Domänen-Bibliothek ohne Framework-Bezug, `worker/` den Einstieg
davor. Mehr dazu: [docs/architektur.md](./docs/architektur.md).

## Entwicklung

```bash
pnpm install
pnpm dev           # localhost:3000, gegen die Ressourcen von Staging
pnpm typecheck
pnpm lint:fix
pnpm test
pnpm dev:cron      # Build + wrangler dev, mit OAuth-Wrapper und auslösbarem Cron
```

## Betrieb

`develop` deployt automatisch nach `staging.training.pauldiepold.de`, `main` nach
`training.pauldiepold.de`. Ein PR mit dem Label `staging` deployt seinen Branch nach
Staging. Umgebungen, Secrets, KV-Inhalt, Spiegel und das Arbeiten aus einer
Claude-Cloud-Session: **[docs/betrieb.md](./docs/betrieb.md)**.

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
[ADR-0004](./shared/garmin/docs/adr/0004-garmin-personal-api-aktivitaeten-statt-strava.md)
mit einem selbst angelegten **Personal API Key**; die Anleitung steht im Formular.
Das alte Onboarding-CLI samt Garmin-Seed-Login ist mit dem SSO-Code entfallen.

## Körperdaten-Backfill

Der nächtliche Cron schaut 14 Tage zurück, die Erstbefüllung ein Jahr. Was davor
liegt oder länger gescheitert ist, füllt ein lokales CLI — es setzt ein angemeldetes
`npx wrangler login` voraus, spricht KV und D1 von Staging an und braucht einen gültigen Personal API Key des Athleten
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
