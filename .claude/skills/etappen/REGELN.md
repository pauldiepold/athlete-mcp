# Regeln für Subagenten einer Etappe

`CLAUDE.md` des Projekts gilt. Bei Widerspruch zwischen Quellen gilt die Reihenfolge aus dem Abschnitt `## Etappen` der Spec, sonst die Spec.

## Grenzen

- **Checkout:** Arbeite im Hauptcheckout auf dem Branch der Etappe. Merges und PRs macht nur der Etappenleiter. Nimm nur eigene Pfade einzeln in den Commit auf (`git add <Pfad>`), fremde Dateien bleiben unberührt.
- **Remote:** Datenbanken, Deployments, Seeds und Syncs auf Staging und Produktion bleiben unangetastet. Externe Dienste täuschst du vor, echte Nachrichten gehen nie raus.
- **Umgebung des Users:** Sein Dev-Server, seine lokale Datenbank und `.env` bleiben, wie sie sind. Beende nur Prozesse, die du selbst gestartet hast, per PID.
- **Blockierte Befehle** meldest du, statt einen anderen Weg zu suchen.
- Du arbeitest allein, ohne weitere Subagenten.

## Implementer

1. Arbeite mit dem Skill `mattpocock-skills:tdd`.
2. Erst Lint mit Auto-Fix, danach Typecheck und Tests, alles grün. Build und Typecheck laufen nacheinander.
3. Zieh die Doku nach, die das Projekt für Features verlangt.
4. Berichte und warte. Committe erst, wenn der Etappenleiter es sagt: ein Commit je Ticket mit Verweis darauf, pushen, Ticket schließen.
5. Betrifft eine Stolperfalle oder Entscheidung spätere Tickets, halte sie als kurzen Kommentar an der Sammelstelle fest.

## Browser-Prüfung

Sie soll App-Fehler finden, die Tests nicht sehen, und nach etwa 10 Minuten samt Build fertig sein.

- Nimm das Harness, dessen Pfad du bekommen hast, und lies zuerst sein README. Gibt es keins, bau es minimal im Scratchpad: Produktions-Build, eigene Test-Datenbank mit erfundenen Daten, eigener Port, kurzes README.
- Ein Build und ein Skript mit höchstens drei Abläufen, nur 360 px dunkel, gleichzeitig in eigenen Browser-Kontexten, fertig nach etwa einer Minute.
- Es zählen nur die Abläufe dieses Tickets, frühere Skripte bleiben liegen.
- Scheitert das Skript an sich selbst statt an der App, repariere es einmal. Danach meldest du den Ablauf als „nicht geprüft“.
- Der Code bleibt unverändert, Fehler meldest du. Am Ende stoppst du den Server.

## Bericht

Ohne Arbeitsprotokoll: was fertig ist, Abweichungen von der Spec, Offenes, Ungeprüftes. Fehlschläge nennst du offen.
