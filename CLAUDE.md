# athlete-mcp

## Agent skills

### Issue tracker

Issues and PRDs are tracked as GitHub issues (`pauldiepold/athlete-mcp`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles, each mapped to a label string equal to its name. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: `CONTEXT-MAP.md` + `docs/adr/` at the repo root, dazu je eine `CONTEXT.md` (und teils `docs/adr/`) unter `shared/finalsurge/`, `shared/garmin/`, `shared/steuerung/`. See `docs/agents/domain.md`.

Alle Doku in diesem Repo (CONTEXT.md, ADRs, handoff, READMEs) wird auf **Deutsch** geschrieben.

## Betrieb und Cloud-Sessions

Vor Arbeit an Deploy, Umgebungen oder Secrets, und zu Beginn jeder Claude-Cloud-Session: [`docs/betrieb.md`](./docs/betrieb.md). Das Wichtigste daraus:

- Eine Cloud-Session hat **keinen Cloudflare-Zugang**. Kein `wrangler login`, keine Aufrufe gegen KV, D1 oder R2. Deployt wird nur über `.github/workflows/deploy.yml`.
- `develop` ist der Arbeitsbranch und deployt nach Staging, `main` in die Produktion.
- Einen PR auf Staging prüfen: `gh pr edit <nr> --add-label staging`, danach den Lauf beobachten.
- Nach `main` geht es nur über einen Release-PR, den Paul freigibt.
- Änderungen an `.github/workflows/` im PR ausdrücklich hervorheben: Der Deploy-Token kann auch prod.
