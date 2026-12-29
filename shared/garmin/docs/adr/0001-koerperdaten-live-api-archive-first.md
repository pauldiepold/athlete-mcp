# Körperdaten: Live-API, archive-first, externes Token-Seeding

> **Zugang ersetzt durch [ADR-0004](./0004-garmin-personal-api-aktivitaeten-statt-strava.md).**
> Inoffizielle Connect-App-API, Seed-Login per CLI und Refresh-Token im Worker gibt es
> nicht mehr; der Athlet hinterlegt einen *Personal API Key*, aus dem bei Bedarf ein
> 24-h-*Token* getauscht wird. Weiter gilt die Architektur: archive-first, D1 als
> Archiv, fehlende Tage live nachholen.

Garmin-Körperdaten werden über die **inoffizielle Connect-App-API als JSON** bezogen — nicht über den manuellen FIT-ZIP-Tagesexport. Sie werden **archive-first** gehalten: ein täglicher Cron schreibt die Körperdaten pro Nutzer in **D1**, das MCP-Tool liest aus D1 und holt fehlende Tage live nach. Die Auth wird **einmal extern geseedet** (lokales CLI, MFA interaktiv → OAuth-Token-Bündel ins KV); der Worker refresht nur noch.

> Der Discovery-Spike (Issue #4) hat Flow, Endpoints und Datenform gegen das echte Konto verifiziert — Details in [garmin-connect-api.md](../garmin-connect-api.md). Die Fixtures mit echten Körperdaten bleiben **lokal/gitignored** (nur die Struktur ist dokumentiert).

## Considered Options

- **Manuellen FIT-ZIP-Download automatisieren + FIT parsen** — verworfen: der Tages-Klick bliebe manuell, dazu komplexes Binär-Parsing. Die Live-API liefert dieselben Daten als sauberes JSON. (Die `.fit`-Exporte bleiben nur als lokale Referenz, sind gitignored.)
- **Live-Passthrough ohne Archiv** — verworfen: jede Claude-Frage hämmert die inoffizielle API, keine garantierte Historie, und bei einer Garmin-Sperre wäre die Vergangenheit verloren.
- **Passwort als Secret, Worker loggt sich selbst ein** (wie Final Surge) — verworfen: scheitert an Garmins MFA im headless Worker und legte das Passwort ins Backend.

## Consequences

- **Risiko inoffizielle API:** ToS-Grauzone, kann jederzeit brechen. Das Archiv (D1) entkoppelt die Historie von der Verfügbarkeit der API.
- **Token-Lebenszyklus (Spike-verifiziert):** Garmin nutzt das **DI-OAuth2-Modell**. Das Bündel ist `di_token` (kurzlebig, Bearer) + `di_refresh_token` (langlebig) + `di_client_id`. Der Worker refresht über einen **Standard-OAuth2-Refresh-Grant** (`POST diauth.garmin.com/di-oauth2-service/oauth/token`, `grant_type=refresh_token`) — headless, ohne MFA, ohne OAuth1. Reißt der Refresh-Token ab, ist ein erneuter lokaler Seed-Login nötig (MFA).
- **Seed-Login ist die fragile Stelle:** Garmin/Cloudflare rate-limitet den Login (429) und resettet curl-Impersonation-Verbindungen. Verlässlich war im Spike nur der Web-SSO-Embed-Flow. Das betrifft ausschließlich das einmalige CLI-Seeding, nicht den laufenden Worker (der nur refresht).
- **Garmin liefert nur Körperdaten, keine absolvierten Läufe** — die bleiben beim Strava-Connector (siehe [shared/finalsurge/docs/adr/0001](../../../finalsurge/docs/adr/0001-nur-plan-keine-ist-daten.md)).

## Nachtrag (Issue #76): Zugang über die Personal API

Der **Zugangsteil** dieses ADR ist durch [ADR-0004](./0004-garmin-personal-api-aktivitaeten-statt-strava.md) ersetzt: Statt inoffizieller Connect-App-API mit einmal geseedetem DI-Bündel (später SSO-Widget-Flow im Worker) hinterlegt jeder Athlet unter `/einstellungen` einen selbst angelegten **Personal API Key**, gegen den der Worker bei Bedarf ein 24-h-Token tauscht. SSO, MFA-Zwischenzustand, DI-Bündel und Refresh-Grant sind samt Code entfernt; die Konsequenzen „Risiko inoffizielle API", „Token-Lebenszyklus" und „Seed-Login ist die fragile Stelle" gelten nicht mehr.

Die **Architektur** dieses ADR bleibt: archive-first, D1 als Archiv, heute und gestern live, Lücken per Read-Through, nächtlicher Cron mit Nachlauffenster. Geholt wird seither über Range-Endpunkte je Zeitraum (höchstens 31 Tage) statt fünf Endpunkte je Tag. Auch die letzte Konsequenz ist überholt: Garmin liefert jetzt auch absolvierte Aktivitäten (Issue #77), nach demselben archive-first-Muster; der Strava-Connector ist keine Ist-Quelle mehr.
