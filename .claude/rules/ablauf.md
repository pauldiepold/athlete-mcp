# Branches, PRs und Release

`develop` ist Standard- und Arbeitsbranch und zeigt Staging. `main` ist Produktion: Dorthin geht es nur über den Skill `release`, auch bei Hotfixes. Ausnahmen nennt das `CLAUDE.md`.

## Umsetzen

- TDD ist der Standard (Skill `mattpocock-skills:tdd`). Was und wie getestet wird: `docs/testing.md`. Tests liegen unter `test/unit/`, gespiegelt zum Code.
- Vor dem PR sind `pnpm typecheck`, `pnpm lint` und `pnpm test` grün, die CI prüft dasselbe. Beim Commit korrigiert `.githooks/pre-commit` die gestagten Dateien mit ESLint; in einem frischen Worktree vorher `pnpm install`.
- Fertiges ohne Rückfrage auf einem Branch von `develop` (`feat/470-kurzname`) committen, pushen und den PR nach `develop` öffnen (Skill `pr`). Winziges darf direkt auf `develop`; die Commit-Message sagt, was und warum.
- Ein PR braucht kein Issue. Ein Issue gibt es, wenn Arbeit vorher geplant, aufgeschoben oder auf mehrere PRs verteilt wird; dann steht `Closes #n` im PR.
- Braucht eine Änderung beim Release Handarbeit oder eine Prüfung auf Produktion (Secret, einmaliger Klick, echter Versand, Cron), bekommt der PR den Abschnitt `## Beim Release`.

## Commits

`<type>(<scope>): <kurze deutsche Beschreibung>` mit feat, fix, refactor, docs, chore, test. PR-Titel im selben Format: Er wird beim Squash zur Commit-Message. Kein `Co-Authored-By`.

## Merge

- **Nach `develop`** per Squash, sobald `ci` und `migration-guard` grün sind (reine Markdown-PRs sofort). Claude mergt erst, wenn der User zugestimmt hat; das darf auch jemand anderes als Paul sein.
- **PR mit Migration, solange das Repo auf Pages läuft:** Nur Paul mergt, und erst, wenn seine Session Staging migriert hat (Ausnahme: gelöschte Spalten, siehe `umgebungen.md`). Arbeitest du mit jemand anderem, schreib das in den PR.
- **Nach `main`** gibt immer Paul frei, als Merge-Commit.
- Auf den Check „Cloudflare Pages“ nicht warten, also kein `gh pr checks --watch` ohne Auswahl.
