# Projekt-Skills

Kopie der Skills aus [mattpocock/skills](https://github.com/mattpocock/skills) (MIT, siehe `LICENSE-mattpocock-skills`), damit sie in jeder Session verfügbar sind, auch wenn das Plugin nicht lädt.

- Stand: Commit `1fffdf0c54d934d4cde43044cdf7477ec5284dfd` (Plugin-Version 1.3.2)
- Übernommen: alle 27 Skills aus `.claude-plugin/plugin.json` (engineering + productivity), ohne `in-progress/` und `misc/`
- Weggelassen: `agents/openai.yaml` je Skill (nur für Codex relevant)

## Aktualisieren

```bash
git clone --depth 1 https://github.com/mattpocock/skills.git /tmp/mp-skills
# je Skill aus plugin.json: rm -rf .claude/skills/<name> && cp -r /tmp/mp-skills/skills/<gruppe>/<name> .claude/skills/ && rm -rf .claude/skills/<name>/agents
```

Danach Commit-Hash oben anpassen.

## Hinweis

Ist das Plugin `mattpocock-skills` zusätzlich installiert, erscheint jeder Skill doppelt (einmal als `mattpocock-skills:<name>`, einmal ohne Präfix). Lokal am besten eins von beiden nutzen.
