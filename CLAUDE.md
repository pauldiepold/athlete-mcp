# athlete-mcp

## Agent skills

### Issue tracker

Issues and PRDs are tracked as GitHub issues (`pauldiepold/athlete-mcp`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles, each mapped to a label string equal to its name. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: `CONTEXT-MAP.md` + `docs/adr/` at the repo root, dazu je eine `CONTEXT.md` (und teils `docs/adr/`) unter `src/finalsurge/`, `src/garmin/`, `src/steuerung/`. See `docs/agents/domain.md`.

Alle Doku in diesem Repo (CONTEXT.md, ADRs, handoff, READMEs) wird auf **Deutsch** geschrieben.

## Betrieb und Cloud-Sessions

Vor Arbeit an Deploy, Umgebungen oder Secrets, und zu Beginn jeder Claude-Cloud-Session: [`docs/betrieb.md`](./docs/betrieb.md). Das Wichtigste daraus:

- Eine Cloud-Session hat **keinen Cloudflare-Zugang**. Kein `wrangler login`, keine Aufrufe gegen KV, D1 oder R2. Deployt wird nur über `.github/workflows/ci.yml`.
- Einen Branch auf dev deployen: `gh api -X POST repos/pauldiepold/athlete-mcp/actions/workflows/ci.yml/dispatches -f ref=<branch> -f 'inputs[ziel]=dev'`, danach den Lauf beobachten.
- Die Produktion gibt nur der Mensch frei. Einen prod-Lauf nicht starten, ohne dass er es verlangt.
- Änderungen an `.github/workflows/` im PR ausdrücklich hervorheben: Der Deploy-Token kann auch prod.
