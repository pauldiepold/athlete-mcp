---
name: release
description: Release von develop nach main vorbereiten und auf Ansage mergen. Nutzen, wenn der User releasen will oder einen Hotfix auf Produktion braucht.
---

# Release

Lies zuerst `docs/release.md`, falls vorhanden: Dort steht, was nur dieses Repo betrifft (externe Dienste, weitere Deployments, feste Prüfpunkte). Ob das Repo auf Pages oder Workers läuft, steht im `CLAUDE.md` unter „Umgebungen“.

Alle Schritte mit `pnpm db:remote:*` und `pnpm deployments:cleanup` brauchen Pauls Cloudflare-Zugang. Ohne ihn auslassen und im Release-PR unter „Vor dem Merge“ als offen für Paul eintragen.

Tag und GitHub-Release legt `.github/workflows/release.yml` nach jedem Merge nach `main` an, mit Titel und Text des PRs. Der PR-Text ist also die Release-Notiz.

## 1. Bestand aufnehmen

`git fetch origin`, dann:

- **Rückstand:** `git log --no-merges origin/develop..origin/main` muss leer sein. Sonst fehlt `develop` etwas, das auf `main` liegt: zuerst `main` nach `develop` mergen, bei einem Konflikt mit dem User.
- **Änderungen:** `git log --first-parent origin/main..origin/develop`. Jeden PR darin mit `gh pr view` lesen, dazu die direkten Commits. Leer heißt: nichts zu releasen, Ende.
- **Migrationen:** neue Dateien aus `git diff --name-only --diff-filter=A origin/main...origin/develop -- 'server/db/migrations/sqlite/*.sql'`.
  - **Workers:** Die CI wendet sie vor dem Deploy an. Löscht eine davon eine Spalte, muss der Code, der sie nicht mehr kennt, schon auf Produktion sein. Sonst anhalten und mit dem User klären.
  - **Pages:** gegen `pnpm db:remote:prod` halten. Der Befehl vergleicht Produktion mit den Dateien im **aktuellen Checkout**: Fehlt dort eine der neuen Dateien, erst in einen Checkout auf `origin/develop` wechseln.
    Löscht eine davon eine Spalte, läuft sie erst **nach** dem Deploy und gehört in der Release-Notiz unter „Nach dem Deploy“, nicht unter „Vor dem Merge“. Sind daneben additive Migrationen offen, wendet Paul diese vorher aus einem Checkout des Commits direkt vor der löschenden an, denn Wrangler wendet immer alle offenen an. Ist eine additive neuer als die löschende, geht das nicht: anhalten und mit Paul klären.
- **Hinweise:** alle Abschnitte `## Beim Release` aus den PRs, dazu selbst im Diff `origin/main...origin/develop` suchen: neue Env-Variablen (`.env.example`, `runtimeConfig`), Abhängigkeiten von externen Diensten und was `docs/release.md` nennt.
- **CI:** Status von `ci` auf `origin/develop`.

Fertig, wenn jeder PR und jeder direkte Commit einem Punkt der Release-Notiz zugeordnet oder bewusst als intern weggelassen ist.

## 2. Release-PR

PR `develop` → `main` öffnen; gibt es schon einen offenen, dessen Text aktualisieren. Titel: `Release: <die ein bis drei wichtigsten Themen>`. Trägt ein enthaltener PR das Label `destructive-migration`, bekommt es auch der Release-PR.

```markdown
## Neu
- **<Bereich>:** <was sich für die Menschen ändert, die die App nutzen> (#PR)

## Intern
- <nur Nennenswertes> (#PR)

## Vor dem Merge
- [ ] <Secrets, Einstellungen, auf Pages offene Migrationen mit Name>

## Nach dem Deploy
- [ ] <nur auf Pages: Migrationen, die eine Spalte löschen, mit Name>

## Danach auf Produktion prüfen
- [ ] <konkreter Handgriff und was zu sehen sein muss>
```

Leere Abschnitte weglassen. Unter „Danach auf Produktion prüfen“ steht nur, was Staging nicht zeigen kann (echter Versand, Cron, externe Dienste, echte Daten) oder was bei einem Fehler besonders weh tut (Login).

Dem User dasselbe kurz im Chat zeigen, mit Link.

**Nur Pages:** Offene Migrationen wendet Paul selbst an, aus einem Checkout auf dem Stand von `develop`, sonst gehen Migrationen eines Feature-Branches mit auf Produktion: `pnpm db:remote:migrate:prod`. Ausnahme ist eine Migration unter „Nach dem Deploy“: Solange sie offen ist, vor dem Merge nie aus dem Stand von `develop` migrieren, sondern wie in Schritt 1.

## 3. Merge

Erst wenn Paul es sagt. Direkt davor:

- Ist `develop` seit Schritt 1 weitergelaufen, Schritt 1 und 2 für das Neue nachholen und dem User zeigen.
- „Vor dem Merge“ ist erledigt. Auf Pages zeigt `pnpm db:remote:prod` keine Migration des Releases mehr, außer denen unter „Nach dem Deploy“.
- `ci` und `migration-guard` sind grün.

```bash
gh pr merge <nr> --merge --match-head-commit <geprüfter Commit>
```

Immer Merge-Commit: Ein Squash ließe `develop` und `main` auseinanderlaufen.

Danach prüfen, dass das Release angelegt und der Deploy auf `main` grün ist: auf Pages der Check „Cloudflare Pages“, auf Workers der Workflow aus `deploy.yml`. Dann dem User den Link und die Liste „Danach auf Produktion prüfen“ geben.

Steht etwas unter „Nach dem Deploy“: Erst wenn der Deploy grün ist und Paul den Login auf Produktion geprüft hat, führt Paul `pnpm db:remote:migrate:prod` aus. Danach gibt es kein Rollback auf das vorige Deployment mehr. Mit `pnpm db:remote:prod` prüfen, dass nichts mehr offen ist, und den Login noch einmal prüfen lassen.

## 4. Alte Deployments löschen (nur Pages)

Erst wenn der User die Prüfung auf Produktion bestätigt hat, denn bis dahin ist das vorige Deployment das Rollback-Ziel.

Paul führt `pnpm deployments:cleanup` selbst im Terminal aus. Ohne Terminal zeigt der Befehl nur, was bliebe und was wegfiele: Damit danach prüfen, dass nichts Altes übrig ist.

## Hotfix

Nur wenn Produktion nicht auf den nächsten Release warten kann: Branch von `main`, PR nach `main` mit Merge-Commit, danach `main` in `develop` mergen und pushen. Schritt 3 und 4 gelten auch hier.
