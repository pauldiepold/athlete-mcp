# Release: was nur dieses Repo betrifft

Ergänzt den Skill `release` (`.claude/skills/release/SKILL.md`). Hoster ist Cloudflare Workers.

**Der Merge deployt sofort die Produktion**, samt Migrationen und ohne weitere Freigabe. Ob es geklappt hat, zeigt der Workflow „Deploy“ auf `main`.

## Vor dem Merge

- **Neues Secret:** muss vorher am Worker `athlete` liegen (`wrangler secret put … --env production`, nur Paul).
- **Neue Ressource** (Queue, KV, R2, D1): muss vorher angelegt sein, sonst scheitert der Deploy.
- **Neue Bindings und `vars`** stehen in `env.staging` und in `env.production`.

## Danach auf Produktion prüfen

In die Release-Notiz kommt nur, was der Release berührt:

- **Cron:** Die Körperdaten holt nur die Produktion automatisch, täglich um 5 Uhr UTC. Geprüft wird nach dem nächsten Lauf.
- **Login** mit Google und Apple: geht auch auf Staging, ein Fehler tut aber besonders weh.
- **Connector:** In einem neuen Chat ein Tool aufrufen. Geänderte Tool-Listen sehen laufende Chats nicht.
- **Verfahren:** Geänderte Texte gelten für alle Athleten sofort ab dem nächsten Abruf.
