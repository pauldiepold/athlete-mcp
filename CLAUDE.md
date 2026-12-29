# CLAUDE.md

Regeln, die für alle Repos gleich sind (Ablauf, Umgebungen, Arbeitsweise, Texte), stehen in `.claude/rules/`. Hier steht, was nur dieses Repo betrifft.

## Projekt

**athlete-mcp**, in der Oberfläche „Trainermodus“: ein MCP-Server, über den Claude die Trainingsdaten mehrerer Athleten liest und ihr Trainingsbuch führt, dazu eine Weboberfläche zum Lesen und Einrichten. Nuxt 4 in einem einzigen Cloudflare Worker.

Das Repo ist **öffentlich**: keine Zugangsdaten, keine Gesundheitsdaten, keine Schwachstellen in Issues und PRs. Alle Doku ist auf Deutsch.

## Befehle

```bash
pnpm dev              # localhost:3000, hängt an den echten Daten von Staging
pnpm dev:cron         # Build + wrangler dev: mit OAuth, /mcp und auslösbarem Cron
pnpm typecheck
pnpm lint:fix
pnpm test
```

`pnpm dev` und `pnpm dev:cron` startet Paul: Sie schreiben auf Staging, mit `CF_DEV_ENV=production` sogar auf die Produktion. Eine lokale Datenbank gibt es nicht. Ohne Cloudflare-Zugang bleiben Tests, Typecheck, Lint und `pnpm build`.

## Architektur

Ausführlich: `docs/architektur.md`.

- `shared/` ist die Domänen-Bibliothek, ein Ordner je Kontext (`finalsurge`, `garmin`, `steuerung`), ohne Bezug zu Nuxt, Nitro oder MCP. Import über `#shared/…`, in `shared/` selbst relativ. Auch reiner Server-Code liegt hier (ADR-0017).
- `server/` verdrahtet: MCP-Endpunkt (`routes/mcp.ts`, Tools in `utils/mcpServer.ts`), API der Weboberfläche, Cron als Nitro-Task.
- `worker/index.ts` ist der Einstieg des Workers: Der OAuth-Provider umschließt das fertige Nitro-Bundle, der Queue-Consumer läuft daran vorbei.
- `app/` liest nur. Ins Trainingsbuch schreibt allein Claude über den Connector (ADR-0011).

## Umgebungen

Hoster ist **Cloudflare Workers**, deployt wird über `.github/workflows/deploy.yml`. Previews je PR gibt es nicht.

| | Produktion | Staging | Lokal |
|---|---|---|---|
| Adresse | `training.pauldiepold.de` | `staging.training.pauldiepold.de` | `localhost:3000` |
| Datenbank | `athlete-mcp-koerperdaten` | `athlete-staging` | die von Staging |
| Deploy | Push auf `main` | Push auf `develop`, PR mit Label `staging` | |
| Migration | CI vor dem Deploy | CI vor dem Deploy | |
| Login | Google, Apple | Google, Apple | Google |

- **Einen PR auf Staging prüfen:** `gh pr edit <nr> --add-label staging`. Seine Migrationen bleiben danach auf Staging.
- **Migrationen** sind von Hand geschriebenes SQL, fortlaufend nummeriert. Eine angewendete Datei nie umbenennen, sonst läuft sie noch einmal.
- **Echte Daten auf Staging** bringt `pnpm spiegel:staging`, nur Paul.
- Secrets, KV, Queues und Cloud-Sessions: vor jeder Arbeit daran `docs/betrieb.md` lesen.

## Fallstricke

- **wrangler immer mit `--env`.** `env.staging` und `env.production` erben weder Bindings noch `vars`: Neues muss in beide.
- **Der alte Worker `athlete-mcp`** bedient noch Bestandsathleten und wird aus diesem Repo nicht mehr gebaut (#56). Nie dorthin deployen.
- **Änderungen an `.github/workflows/`** im PR hervorheben: Auch der Token für Staging kann technisch die Produktion deployen.
- **Neuer Cron-Zeitplan:** zeichengleich in `nuxt.config.ts` und `wrangler.jsonc`, sonst läuft der Task still nicht.
- **MCP-Tool umbenennen oder entfernen:** Laufende Chats kennen noch den alten Namen, siehe `GLOSSARY-MAP.md`.

## Doku

- `GLOSSARY-MAP.md`: Begriffe der gemeinsamen Teile und Verweis auf das `GLOSSARY.md` je Kontext
- `docs/adr/` und `shared/<kontext>/docs/adr/`: Entscheidungen
- `docs/architektur.md`, `docs/betrieb.md`
- `docs/testing.md`: was und wie getestet wird
- `docs/release.md`: was beim Release nur dieses Repo betrifft
- `docs/agents/`: für die Skills
