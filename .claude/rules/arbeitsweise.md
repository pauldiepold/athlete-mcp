# Arbeitsweise

Branches, PRs, Merge und Deploy: `.claude/rules/ablauf.md`.

- Ein Ticket setzt Claude selbst um, auch direkt nach einem Grilling: mit `mattpocock-skills:tdd`, unterwegs Typecheck und einzelne Tests, am Ende alle Prüfungen aus `CLAUDE.md`. Danach `mattpocock-skills:code-review` gegen den Stand vor der Arbeit, die Funde beheben und weiter nach `ablauf.md`. Wer als Subagent ein Ticket bekommt, folgt stattdessen seinem Auftrag.
- Reine Doku- und Werkzeug-PRs (Markdown, Regeln, Skills, Hooks, Konfiguration der Entwicklungswerkzeuge) bekommen kein `code-review`: Die zwei Subagenten kosten dort viel und finden nur Kleinigkeiten.
- Große Specs mit mehreren Tickets laufen über den Skill `etappen`. Starten kann ihn nur der User, deshalb `/etappen <Spec>` vorschlagen.
- Ändert ein PR nur Markdown-Dateien, nicht auf die CI warten: Sobald er gemergt werden darf, gleich mergen.
- Änderungen an Deploy-Workflows und Annahmen über den Prod-Betrieb (Queue, Cron, Server) nur nach Rückfrage bei Paul, auch wenn ein Review sie vorschlägt. Nichts über Prod behaupten, was das Repo nicht belegt.
- Kleine Aufräumarbeiten im Umfeld des Tickets (Review-Funde, Inkonsistenzen in angefassten Dateien) gleich mit erledigen; nur Größeres als eigenes Issue abgrenzen.
- Kleine Anfragen klein lösen. Übersteigt der „richtige“ Weg den Nutzen deutlich, die einfachste Variante wählen und in wenigen Sätzen begründen.
- Fehlt in der Shell ein Tool oder das Netzwerk, den User um die Ausführung bitten.

## Aufräumen

Nach dem Merge ohne Aufforderung. Hat der User außerhalb der Session gemergt, zu Beginn der nächsten: `branch-check.mjs` meldet dann beim Start, was übrig ist.

- Auf den Arbeitsbranch wechseln (siehe `ablauf.md`), `git pull`, `git fetch --prune`.
- Worktree und lokalen Branch entfernen.
- Selbst gestartete Dev-Server und Hintergrundprozesse beenden, eigene temporäre Dateien löschen.
- Das Issue schließen, falls der Merge es nicht getan hat.

Gelöscht wird nur, was nachweislich gemergt ist: `gh pr view <branch> --json state,headRefOid` meldet `MERGED` und den Commit, auf dem der lokale Branch steht, und nichts ist uncommittet. Dann `git branch -D`, denn `-d` erkennt einen Squash nicht. Alles andere bleibt liegen und wird dem User genannt.

## Wissen festhalten

Die private Memory von Claude Code bleibt ungenutzt, auch wenn die Session eine anbietet: Cloud-Sessions sehen nur das Repo.

- Dauerhaftes zum Projekt (Betrieb, Datenmengen, Fallstricke, Entscheidungen) gehört ins Repo: `CLAUDE.md`, `docs/` oder ein ADR.
- Dauerhaftes zu Werkzeugen und Arbeitsweise gehört ins Home Repo, siehe `.claude/rules/home.md`.
