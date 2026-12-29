# Dateien aus dem Home Repo

Regeln, Settings, Hooks und Skripte, die Pauls Repos teilen, liegen im privaten Repo `pauldiepold/home`. Hier im Repo sind es Kopien. Welche Dateien das sind, listet `.claude/home-sync.json`; die CI prüft, dass sie unverändert sind.

- Diese Dateien hier nicht ändern. Der nächste Sync überschreibt die Änderung, und die CI schlägt vorher fehl.
- Soll sich eine davon ändern, ein Issue in `pauldiepold/home` anlegen (`gh issue create -R pauldiepold/home`) und Paul darauf hinweisen. Ohne Zugriff darauf das Issue in diesem Repo anlegen und Paul zuweisen. Auf Pauls Rechnern geht es auch direkt im Klon des Home Repos (Pfad in Pauls persönlicher `CLAUDE.md`). Verteilt wird die Änderung erst auf Pauls Wunsch, dort mit `node scripts/sync.mjs`.
- Projektspezifische Werte für die geteilten Skripte stehen in `.claude/projekt.json`, falls ein Skript welche braucht; die gehört dem Repo.
