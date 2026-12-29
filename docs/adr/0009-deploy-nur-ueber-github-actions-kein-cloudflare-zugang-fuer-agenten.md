# Deploy nur über GitHub Actions, kein Cloudflare-Zugang für Agenten

Status: accepted, geändert am 29.12.2026 (#133): `develop` und Staging, keine zusätzliche Freigabe für die Produktion

Gebaut und deployt wird über [`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml). Ein Merge nach `develop` geht automatisch nach Staging, ebenso jeder PR mit dem Label `staging`. Ein Merge nach `main` geht automatisch in die Produktion; die Freigabe ist der Merge des Release-PRs, den immer Paul veranlasst. Eine Claude-Code-Cloud-Session bekommt **keinen** Cloudflare-Token. Betriebsdetails: [docs/betrieb.md](../betrieb.md).

Bis zum 29.12.2026 hieß die Testumgebung dev und hing an `main`, und die Produktion brauchte einen manuellen Lauf samt Freigabe im GitHub-Environment. Paul wollte beides nicht mehr: Der Merge soll genügen. Der Text unten nennt noch die alten Namen.

## Warum

Bis Dezember 2026 hing jeder Deploy an einem lokalen `wrangler login`. Aus einer Cloud-Session ließ sich zwar programmieren, aber nichts ausliefern. Die Arbeit blieb ein halber Workflow, bis jemand am eigenen Rechner deployte.

Der kürzere Weg wäre ein Cloudflare-Token in der Cloud-Umgebung gewesen. Er scheitert an der Granularität von Cloudflare: Rechte auf Workers-Skripte, D1 und KV gibt es nur pro Konto, nicht pro Worker oder Datenbank. Ein Token, der dev deployen kann, kann auch die Produktion deployen und die Produktions-D1 mit den Gesundheitsdaten echter Athleten beschreiben. In einem flüchtigen Container mit einem Agenten ist das der falsche Ort dafür.

## Considered Options

- **GitHub Actions mit Environment-Secrets und Freigabe für prod** (gewählt). Jeder Deploy ist ein nachvollziehbarer Lauf zu einem Commit, die Produktion hat einen Menschen als Tor, der Agent hält keinen Schlüssel.
- **Cloudflare-Token in der Claude-Umgebung.** Verworfen, siehe oben. Er hätte zusätzlich `spiegel:dev`, das Backfill-CLI und direkte D1-Abfragen aus der Session möglich gemacht. Genau diese Bequemlichkeit ist die Tragweite.
- **Cloudflare Workers Builds (Git-Integration im Dashboard).** Nicht gewählt: Die Konfiguration läge im Dashboard statt im Repo, und eine Freigabe-Stufe für prod hätte man außerhalb nachbauen müssen.

## Consequences

- **Der Token in GitHub kann trotzdem prod.** Die Trennung dev/prod leistet allein der Workflow. Ein geänderter Workflow auf einem Branch könnte das `dev`-Environment und damit den Token benutzen. Änderungen an `.github/workflows/` sind deshalb im Review Pflichtlektüre.
- **Migrationen laufen bei jedem Deploy mit**, vor dem Upload und gegen die Zielumgebung. Eine Migration in einem Feature-Branch erreicht die dev-D1, sobald der Branch nach dev deployt wird. Das ist gewollt, aber nicht rückgängig zu machen.
- **Was weiter lokal bleibt:** Worker-Secrets setzen, `spiegel:dev`, Backfill, Invite-Bootstrap im KV. Alles, was Cloudflare-Daten liest oder schreibt, ohne zu deployen, braucht weiter `wrangler login` am eigenen Rechner.
- **Eine Session sieht dev nicht.** Die eigenen Domains sind in der Claude-Umgebung nicht freigegeben. Ob ein Deploy *funktioniert*, prüft der Mensch.

**Nachtrag 29.12.2026:** Deploy-Rechte lassen sich inzwischen auf einzelne Worker begrenzen (Account-Token, `docs/betrieb.md`). D1 gilt weiter fürs ganze Konto, die Entscheidung bleibt.
