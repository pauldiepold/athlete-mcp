# athlete-mcp: ein Worker, mehrere Kontexte, mandantenfähig

Status: accepted in Teilen — die **Mandantentrennung** ist von [ADR-0007](./0007-oauth-identitaet-statt-url-secrets-ein-deployable.md) abgelöst: kein Pfad-Secret mehr in der URL, kein manuelles Provisionieren, kein `McpAgent`/Durable Object. Was gilt, ist der Schnitt selbst — **ein Endpunkt, mehrere Kontexte als getrennte Bounded Contexts**, Per-Athleten-Credentials im KV unter `user:<id>:<context>` und die Risikolage der Klartext-Credentials.

Aus dem Single-Purpose-Server `finalsurge-mcp` wird **athlete-mcp**: ein Cloudflare-Worker mit *einer* MCP-URL, der mehrere unabhängige Read-Connectoren (heute Final Surge = Plan, Garmin = Körperdaten) als getrennte Bounded Contexts bündelt (`GLOSSARY-MAP.md` + `src/<context>/`). Wir haben das einer zweiten, separaten MCP-URL vorgezogen, weil der Nutzer genau *einen* Endpunkt in seinen Chats haben will und die Server-Shell (`McpAgent`, KV-Auth-Cache, Pfad-Secret) ohnehin generisch ist.

## Considered Options

- **Zwei getrennte MCP-Server/Worker** — verworfen: zwei URLs, zwei Deployments, zwei Secret-Sets in jedem Chat; widerspricht dem „ein MCP"-Wunsch.
- **Alles in einem flachen Kontext vermischen** — verworfen: Final Surge (Plan) und Garmin (Körperdaten) haben andere Quelle, Auth und Verantwortung; die scharfe Trennung hält jeden Connector eindeutig.

## Consequences

- **Mandantenfähig, aber manuell provisioniert.** Ein Pfad-Secret in der URL (`/{secret}/mcp`) identifiziert den Nutzer; `pathsecret → userId` und alle Per-Nutzer-Credentials/Tokens liegen im KV (`user:<id>:<context>`). Kein Self-Service-Onboarding — Paul legt die KV-Einträge pro Freund von Hand an (lokaler Login, dann `wrangler kv key put`).
- **Credentials liegen im Klartext im KV.** Bewusst keine App-Layer-Verschlüsselung (kein `MASTER_KEY`), da nur Paul Account-Zugriff hat. Bei mehr Betreibern neu zu bewerten.
  **Nachtrag:** Der Trigger war falsch geraten — nicht *mehr Betreiber* ändert die Risikolage, sondern **Self-Service-Onboarding** ([ADR-0007](./0007-oauth-identitaet-statt-url-secrets-ein-deployable.md)): dann tippt ein Fremder sein Final-Surge-Passwort in ein Webformular statt es Paul persönlich zu geben. Betrifft nur Final Surge (Garmin hält bloß einen Refresh-Token, seit Garmin-ADR-0004 einen rein lesenden Personal API Key). Klartext bleibt bis auf Weiteres bewusst bestehen, siehe Issue #35.
- **Asymmetrisches Auth-Artefakt je Connector.** Final Surge re-loggt sich im Worker → Passwort muss im KV liegen. Garmin nutzt einen Refresh-Token → kein Passwort im Backend. Siehe [Garmin-ADR-0001](../../shared/garmin/docs/adr/0001-koerperdaten-live-api-archive-first.md).
  **Nachtrag:** Seit [Garmin-ADR-0004](../../shared/garmin/docs/adr/0004-garmin-personal-api-aktivitaeten-statt-strava.md) liegt statt des Refresh-Tokens ein **Personal API Key** im KV (`user:<id>:garmin` = `{ key, ablauf, token, token_ablauf }`). Die Asymmetrie bleibt: weiterhin kein Garmin-Passwort im Backend, aber ein Key, der rein lesend ist und von selbst abläuft.
- **Rename mit Folgen:** Repo, `McpServer`-Name und globale Env-Secrets ziehen mit. Die bestehende Plan-vs-Ist-Entscheidung bleibt auf den Final-Surge-Kontext beschränkt ([shared/finalsurge/docs/adr/0001](../../shared/finalsurge/docs/adr/0001-nur-plan-keine-ist-daten.md)).
