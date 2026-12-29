# Steuerung

Das vom Athleten mit Claude **selbst fortgeschriebene** Trainingsbuch für die Wettkampfvorbereitung: Grundlagen plus Wochen. Anders als Final Surge und Garmin ist dies **kein** Read-Connector zu einer externen API, sondern das erste **eigene Write-Modell** des Workers. Es besteht aus *Einträgen* mit *Fassungen* ([ADR-0010](../../docs/adr/0010-trainingsbuch-aus-eintraegen-mit-fassungen.md)), und geschrieben wird es nur von Claude über den Connector ([ADR-0011](../../docs/adr/0011-claude-ist-einziger-schreiber-des-trainingsbuchs.md)). Coach-Plan und Ist stehen nicht darin, sie werden beim Lesen dazugeholt ([ADR-0013](../../docs/adr/0013-plan-und-ist-werden-beim-lesen-dazugeholt.md)).

## Language

**Steuerungsplan**:
Alle Einträge ohne Woche: was länger gilt als eine Woche (Ziel, Form, Blöcke, Regeln, Begriffe …). Am Nutzer heißt er **Grundlagen** (Issue #59, siehe unten), und so heißt er inzwischen auch im Repo meist. Das Lese-Tool heißt `get_training_foundations` (Titel: „Grundlagen lesen“).
_Avoid_: Trainingsplan (im Repo für die Final-Surge-Coach-Vorgaben reserviert), Makroplan

**Trainingsbuch** (Sprache am Nutzer):
Das Wort für diesen Kontext in **jeder Nutzerfläche** — Navigation, Überschriften, Consent-Text, Verfahrenstexte, alles, was der Athlet liest (Issue #59). „Steuerung" klingt nach Regelkreis; was dahintersteht, ist ein fortgeschriebenes Trainingstagebuch. Der Steuerungsplan darin heißt am Nutzer **Grundlagen** (Ziel, Form, Paces, Phase — was länger gilt), die Wochen bleiben **Wochen**. Für das *Versprechen* auf der Startseite gilt daneben **Gedächtnis**: zwei Wörter für zwei Jobs — ein Ort braucht ein Substantiv zum Anklicken, ein Versprechen braucht ein Bild.
Die Umbenennung ist **ausdrücklich nur die Oberfläche**: Bounded Context, Route (`/steuerung`), Tabellen (`steuerungsplan`, `steuerung_woche`), das Feld `steuerung` in `get_web_links` und die Sprache im Repo heißen weiter `steuerung`. Das ist die Trennung zwischen der Ubiquitous Language des Teams und der Sprache am Nutzer: Sie darf auseinanderlaufen, solange beide Seiten hier benannt sind — was sie teuer machte, wäre eine Migration ohne Gewinn für den Athleten.
_Avoid_: Steuerung / Steuerungsplan (in Nutzerflächen), Logbuch, Tagebuch (das Buch trägt auch die Vorausplanung, nicht nur den Rückblick)

**Woche**:
Die Einträge einer Kalenderwoche, adressiert über den Wochen-Key im ISO-Format `YYYY-Www` (z. B. `2026-W25`, sortierbar; es muss die Woche geben: W01 bis W52, W53 nur in Jahren mit 53 ISO-Wochen, geprüft von `istKalenderwoche` in `isoWoche.ts` für Schema, Store, Registry und Web-Routen, das Web antwortet mit 400, der MCP-Server mit Fehlermeldung); im Store heißt er `kw`, als Parameter von `get_week` und im Eintrag `woche`. Ihr Status ist der Status ihres *Wochenkopfs*. `get_week` stellt je Tag Coach-Plan, Körperdaten (kompakt) und Aktivitäten daneben, dazu die Summe der Woche, zuerst die Läufe, darunter je andere Sportart eine Zeile; was als Laufen zählt, sagt `istLauf` im Garmin-Kontext ([ADR-0013](../../docs/adr/0013-plan-und-ist-werden-beim-lesen-dazugeholt.md), Issue #110). Die Zusammensetzung steht einmal in `woche.ts`; woher Ist und Coach-Plan kommen, verdrahtet `server/utils/wochenQuellen.ts` über die Read-Throughs von Garmin und die Stelle der Coach-Plan-Tools. Ist Final Surge nicht verbunden, hat der Athlet keinen Coach-Plan (Entscheidung vom 10.12.2026, #94). Ist es verbunden und für die Woche steht nichts drin, sagt die Woche „für diese Woche nichts eingetragen“, so dass sich alle drei Lagen (nicht verbunden, ausgefallen, leer) unterscheiden lassen. Unter ihrer Überschrift nennt `get_week` den Block, der in ihr läuft (Woche n von m), und die Termine, die sie berühren. `list_weeks` nennt jede Woche mit altem Markdown, eigenem Eintrag oder Aktivität im Archiv (#110).
Die Weboberfläche zeigt die Woche aus demselben `leseWoche` an, sie stellt nur dar (#92); ob sie etwas zu zeigen hat, sagt `hatInhalt` an der Woche. Bearbeiten im Browser gibt es nicht mehr: Geschrieben wird nur von Claude ([ADR-0011](../../docs/adr/0011-claude-ist-einziger-schreiber-des-trainingsbuchs.md)).
_Avoid_: Wochenlog, Wochen-Key (in Nutzerflächen)

**Schlüsseleinheit**:
Eine Einheit der Woche, an der sich die Woche entscheidet und die nach dem Lauf gegen ihr Soll bewertet wird (z. B. Schwelle, Intervalle, Longrun mit Tempoanteil). Ein Trainingsbegriff, keine Art: Er bestimmt, welche Aktivitäten das Verfahren von sich aus *bewertet*. Im Trainingsbuch hält der *Tag* fest, dass er eine Schlüsseleinheit trägt (Merkmal `schluessel`). Der Server erkennt sie nicht selbst.
_Avoid_: Key Session und Qualitätseinheit (Synonyme, die Claude versteht, aber nicht schreibt), Anker

**Qualitätstag**:
Ein Tag mit mindestens einer harten Schlüsseleinheit. Eine Doppelschwelle ist *ein* Qualitätstag mit zwei Schlüsseleinheiten.

**Regel**:
Eine persönliche, dauerhaft oder für einen Block geltende Vorgabe des Athleten, die Claude von selbst prüft, ohne dass der Athlet daran erinnert, z. B. „vor Qualitätstagen nicht nach Mitternacht ins Bett“. Auch Messkonventionen („auf der Bahn gelten die Lap-Zeiten“) und Arbeitsanweisungen, die nur für diesen Athleten gelten, sind Regeln. Regeln stehen immer in den Grundlagen.
_Avoid_: Gate, Ampel (als Oberbegriff), Freigabe, Bedingung

### Das Modell

**Eintrag**:
Die kleinste Einheit des Trainingsbuchs: Art, Titel in einer Zeile, Text, Status und Urheber, dazu je nach Art Woche, Datum, Aktivität, Block oder Sperre. Ohne Woche gehört er zu den *Grundlagen*. Seine Art ist fest: Wird aus einer Beobachtung eine Regel, entsteht ein neuer Eintrag, und der alte wird *erledigt*, mit Verweis im *Warum*. Ein Eintrag gehört genau einem Athleten, niemand sonst liest oder ändert ihn.
Geschrieben wird mit `save_training_entries` (Titel: „Trainingsbuch schreiben“), einer Liste von Einträgen je Aufruf, gespeichert ganz oder gar nicht. Gesucht wird mit `search_training_entries` („Trainingsbuch durchsuchen“). Beide liefern das **Lieferformat**: ein Markdown-Block je Eintrag mit einer Kopfzeile in den Feldnamen des Schreib-Tools (`id: e57 · art: regel · status: aktiv · …`), Daten in ISO. Die ID ist kurz und je Athlet fortlaufend. Eine fremde ID verhält sich wie eine unbekannte.
_Avoid_: Abschnitt, Key

**Art**:
Was ein Eintrag ist. Eine **Kern-Art** sprechen Verfahren und Web gezielt an. Alles andere ist ein **Thema** mit einem Titel von Claude.
- Kern-Arten der Grundlagen: Konfiguration, Profil, Form, Baseline (je einmal) · Rennen, Block, Termin, Regel, Beobachtung, Begriff, Offener Punkt, Entscheidung, Beschwerde.
- Kern-Arten der Woche: Wochenkopf, Tag, Bewertung, Meldung, Rückblick, dazu Entscheidung, Offener Punkt und Beobachtung.
- „Je einmal“ und alle anderen Obergrenzen zählen jeden Eintrag, der nicht *verworfen* ist. Ein neuer Stand ist eine neue Fassung desselben Eintrags, kein zweiter Eintrag.
Die Arten mit ihren Feldern und Prüfungen stehen in der **Art-Registry** (`shared/steuerung/arten.ts`, [ADR-0015](../../docs/adr/0015-art-registry-als-einzige-quelle-der-pruefregeln.md)), nicht hier. Dieses Glossar sagt, was eine Art bedeutet, die Registry, was für sie gilt.
_Avoid_: Typ, Kategorie

**Thema**:
Ein Eintrag außerhalb der Kern-Arten, mit einem Titel von Claude, z. B. „Ernährung im Rennen“. Im Schreib-Tool `art: thema`. Häufen sich Themen mit ähnlichem Titel, fehlt eine Kern-Art.
_Avoid_: freier Abschnitt (bis Issue #94 so genannt), Abschnitt, Sonstiges

**Fassung**:
Ein Stand eines Eintrags. Jede Änderung legt eine neue Fassung an, die neueste gilt, ältere bleiben abrufbar. Ab der zweiten Fassung trägt jede ein **Warum**. Wurde sie in einer *Vertretung* geschrieben ([GLOSSARY-MAP](../../GLOSSARY-MAP.md)), trägt sie den Vertreter; das sagt, wer am Chat saß, nicht wer entschieden hat (das ist der *Urheber*). Das *Änderungslog* ist die Liste aller Fassungen und wird nicht mehr geschrieben.
_Avoid_: Version (im Gespräch erlaubt), Verlauf (ist die Messkurve einer Aktivität), Revision

**Status**:
vorgeschlagen · aktiv · erledigt · verworfen. *Vorgeschlagen* ist, was Claude anregt und der Athlet noch nicht angenommen hat; es gilt noch nicht, Claude richtet nichts danach aus. *Erledigt* galt und gilt nicht mehr, ohne widerlegt zu sein, und darf wieder aktiv werden. *Verworfen* ist widerlegt oder zurückgenommen, mit Warum.
_Avoid_: abgeschlossen, ersetzt, zurückgezogen

**Urheber**:
Wessen Aussage oder Vorgabe ein Eintrag ist: Athlet · Coach · Claude · Dritte. Urheber ist, **wer entschieden hat**, nicht wer formuliert hat: Gibt der Athlet einen Rahmen vor und Claude arbeitet ihn aus, ist es der Athlet. Ob ein Wert gemessen, abgeleitet oder nur gesagt ist, steht im Text.
_Avoid_: gemeinsam (als Urheber)

**Sperre**:
Das Merkmal an einem verworfenen Eintrag, das Claude daran hindern soll, denselben Fehler zu wiederholen. Gesetzt, wenn ein Fehler zum zweiten Mal passiert oder der Athlet es verlangt. Deckt eine Regel oder das Profil den Fehler schon positiv ab, braucht es keine Sperre, außer er ist trotz der Regel wiederholt passiert (mindestens zweimal). Höchstens `HOECHSTENS_SPERREN` je Athlet (derzeit zehn), nur ihr Titel geht ins Verfahren. Der Titel muss deshalb für sich verständlich sein. Wird ein gesperrter Eintrag wieder aktiv, fällt die Sperre weg. Die **Sperrliste** ist die Menge der gesperrten Einträge und wird nicht als eigenes Dokument geführt.
_Avoid_: Verbotsliste

**Block**:
Ein zusammenhängender Zeitraum der Vorbereitung mit *einem* Zweck, als Kalenderwochen von–bis (`von_kw`, `bis_kw`), optional mit Zielrennen (Verweis auf einen Eintrag der Art Rennen). Auch eine Regeneration ist ein Block. Blöcke überschneiden sich nicht, Lücken sind erlaubt. Phasen (Grundlage, Spezifik, Taper) stehen im Text des Blocks. Ein Eintrag mit Block gilt nur für ihn, einer ohne gilt dauerhaft. Ob ein Block **läuft**, **kommt** oder **vorbei** ist, wird aus `von_kw`/`bis_kw` und der heutigen Woche abgeleitet, nicht gespeichert: Einen Status „geplant“ gibt es nicht (#112). Die Verfahrensantwort nennt die Lage an jedem Block, und was für einen kommenden Block gilt, steht unter ihm („Gilt ab KWxx“) statt bei den geltenden Einträgen. Ist ein Block vorbei und gelten noch Einträge für ihn, steht das unter *Zu klären*.
_Avoid_: Zyklus, Plan, Trainingsplan (Final Surge), Archiv

**Termin**:
Ein befristeter Zeitraum, der den Plan betrifft: Urlaub, Reise, Trainingslager, Dienstreise; ein Feiertag nur, wenn er den Plan ändert. Er hat einen ersten und einen letzten Tag (`datum`, `bis`), ein eintägiger nur den ersten. Er gehört nicht ins Profil, das beschreibt, was dauerhaft gilt. Ob er **läuft**, **kommt** oder **vorbei** ist, wird wie beim Block abgeleitet; ist er vorbei, fällt er von selbst aus den Grundlagen, ohne erledigt zu werden.
_Avoid_: Abwesenheit (als Thema), Kalender

### Kern-Arten mit eigener Bedeutung

**Beobachtung**:
Eine Hypothese über den Athleten, die sich an Daten bestätigen oder widerlegen lässt, z. B. ein wiederkehrendes Muster beim Longrun oder eine Erklärung für eine Tagesform.
_Avoid_: Watch, Muster-Watch, Flag, Erkenntnis

**Begriff**:
Ein Trainingsbegriff, wie ihn dieser Athlet versteht (Schwelle, ST, LT1 …). Das Trainingsglossar steht pro Athlet in den Grundlagen. Die Begriffe des Trainingsbuchs selbst stehen in den Verfahren.

**Offener Punkt**:
Eine Frage oder Aufgabe, die noch beantwortet oder erledigt werden muss. Er bleibt *aktiv*, bis er erledigt ist, auch über die Woche hinaus, in der er entstand. Er wird nie in die nächste Woche abgeschrieben: Die Woche zeigt die aktiven offenen Punkte früherer Wochen mit.
_Avoid_: Übergabe, To-do

**Wochenkopf**:
Zweck und Leitplanken einer Woche. Sein Status ist der Status der Woche: vorgeschlagen = Entwurf, aktiv = läuft, erledigt = abgeschlossen.
_Avoid_: Wochenplan, Entwurf (als eigener Abschnitt)

**Tag**:
Das mit dem Athleten vereinbarte Soll eines Tages, mit Kurztitel und Beschreibung. Seine Fassungen zeigen, was vorher vereinbart war. Den Coach-Plan und das Ist trägt er nicht, sie werden daneben gestellt. Höchstens ein Tag je Datum, seine Woche ergibt sich aus dem Datum. Einen Tag gibt es nur, wo das Soll vom Coach-Plan abweicht oder ihn genauer fasst, und ohne Coach immer. Fehlt er, ist der Coach-Plan das Soll.
_Avoid_: Tageszeile, Soll/Ist-Tabelle

**Bewertung**:
Claudes Urteil über eine Aktivität: Soll gegen Ist, welche Zahl gilt, Ampel-Ergebnis. Höchstens eine je Aktivität, sie darf sich über Fassungen ändern. Datum und Woche setzt der Server aus der Aktivität im Archiv; steht die Aktivität nicht mehr in der Woche, erscheint die Bewertung mit Hinweis unter ihrem Tag. Eine Schlüsseleinheit gilt als besprochen, sobald eine Aktivität ihres Tages eine Bewertung hat.
_Avoid_: Auswertung, Fazit, Einordnung

**Meldung**:
Eine Aussage zu einem Zeitpunkt, meist vom Athleten: wie sich eine Einheit angefühlt hat, wie er geschlafen hat. Sie wird nicht überarbeitet, denn gegen sie prüft Claude. Ihr Titel ist nur ein Etikett, die Worte des Athleten stehen unverändert im Text.
_Avoid_: Subjektiv, Feedback, Notiz

**Legacy**:
Grundlagen oder Wochen im alten Markdown-Format. Legacy-Grundlagen zieht Claude einmalig in Einträge um (der **Umzug**, [ADR-0014](../../docs/adr/0014-umzug-der-grundlagen-durch-claude-statt-migrationsskript.md)). Alte Wochen bleiben Legacy. Die Woche, in der umgestellt wird, ist beides: Ihr altes Markdown bleibt stehen, neue Einträge kommen daneben.
Der Umzug ist erst **abgeschlossen**, wenn Claude es im letzten Schreibaufruf ausdrücklich meldet (`umzug_abgeschlossen: true`, die Liste darf dann leer sein). Bis dahin liefert die Verfahrensantwort die Legacy-Grundlagen, die Umzugsanleitung (`verfahren/umzug.md`), die Liste der Legacy-Wochen und die schon angelegten Einträge, damit ein neuer Chat fortsetzen kann (#95). Sind schon Einträge angelegt, steht im Umzug vor ihnen eine Prüfliste für den Abschluss: Doppelungen, Sperren, die nur eine Regel verneinen (außer bei einem trotz Regel wiederholten Fehler), und die Zahl der Sperren. `get_training_foundations` ist im Umzug der Prüfschritt und liefert nur die Prüfliste und die angelegten Einträge, nicht noch einmal Anleitung und Legacy-Grundlagen. Steigt ein Chat nicht über die Verfahren ein, beginnt `get_week` bis zum Abschluss mit einem Umzugshinweis, der auf `get_playbook` verweist (#110); die Schreib-Antwort trägt ihn nicht, sie käme beim Umzug Stufe für Stufe. Der Umzug hat Vorrang: Eine Frage des Athleten beantwortet Claude vorher nur lesend, geschrieben wird erst nach dem Abschluss, das Beantwortete dann auch. Angekündigt wird er mit dem Namen des Operators (`BETREIBER_NAME`), die einzige Nutzerfläche, die ihn nennt. Danach sind die Legacy-Grundlagen nur noch auf Wunsch abrufbar: `get_training_foundations` mit `legacy: true`.
Neuer Legacy-Bestand entsteht nicht mehr: Die alten Schreib-Tools `set_training_profile` und `set_week` sind seit #97 entfernt. Neue Tools erscheinen ohne Neueinrichtung des Connectors (geprüft in #89), Hinweis-Stummel braucht es deshalb nicht.
_Avoid_: Altdaten, Migration (es gibt kein Skript)

### Arbeitsweise

**Verfahren**:
Die Arbeitsweise, nach der Claude mit den Daten dieses Athleten arbeitet. Zwei Texte liegen als Markdown unter `verfahren/` und gehen über den Connector als Tool-Antwort raus, nicht als installierter Skill ([ADR-0008](../../docs/adr/0008-verfahren-ueber-den-connector-statt-installierter-skills.md)): das laufende Verfahren (`training.md`: Woche, Saison und Buchregeln in einem Text, [ADR-0016](../../docs/adr/0016-ein-laufendes-verfahren-statt-woche-und-saison.md)) und das *Onboarding*. Sie liegen **hier**, weil sie den Steuerungs-Store bedienen: Sie enthalten nur Arbeitsweise, die Athleten-Fakten stehen im Trainingsbuch. Die Antwort des laufenden Verfahrens trägt die aktiven Grundlagen des Athleten und seine Sperren gleich mit ([ADR-0012](../../docs/adr/0012-verfahrensantwort-traegt-die-grundlagen-des-athleten.md)), seit #112 **kompakt**: Was ganz und was als eine Zeile steht, sagt die Registry; `get_training_foundations` liefert alles ganz. Leere Grundlagen sind das Signal „noch nicht onboarded“: Dann verweist es aufs Onboarding, statt selbst zu interviewen. Weil der Server nicht weiß, ob ein Chat das Verfahren schon geladen hat, trägt jede Lese-Antwort, mit der ein Trainingsgespräch beginnen kann, eine Zeile, die zuerst zu `get_playbook` schickt (die *Verfahrenszeile*); leere Antworten und Fehler tragen sie nicht, und im Umzug ersetzt sie der Umzugshinweis.
Nach außen heißen sie `get_playbook` und `get_playbook_onboarding`: Tool-Namen sind englisch, weil sie Prompt-Material sind, und tragen ihr deutsches `title` („Arbeitsweise“, „Arbeitsweise: Einstieg“) für den Athleten (Issue #58). Im Repo und im Gespräch bleibt es das **Verfahren**.
_Avoid_: Skill, Prompt, Anleitung (das ist die Fläche für den Menschen), Playbook (nur der Tool-Name)

**Zu klären**:
Ein kurzer Block in der Verfahrensantwort, den der Server berechnet: was im Buch aufgeräumt werden muss, z. B. ein vorbeigegangener Block mit noch geltenden Einträgen, ein gelaufenes Rennen ohne Ergebnis (Feld `ergebnis`), eine vergangene Woche, deren Wochenkopf nicht erledigt ist, ein Eintrag, der länger als eine Woche *vorgeschlagen* ist, oder ein fälliges *Aufräumen*. Er hält das Buch sauber, ohne dass Claude von selbst daran denken muss. Claude spricht ihn in jedem Trainingschat an, höchstens drei Punkte als nummerierte Liste am Ende der Antwort, nur was der Athlet gleich beantworten kann.
_Avoid_: Warnungen, Aufgaben

**Aufräumen**:
Claude geht alle Grundlagen ganz durch und verdichtet sie: Doppelungen auflösen (jede Aussage nur einmal), Veraltetes erledigen oder verwerfen, Sperren zurücknehmen, die nur verneinen, was eine Regel sagt (außer bei einem trotz Regel wiederholten Fehler), zu lange Einträge kürzen und Trainingsfakten aus Claudes eigenem Gedächtnis zum Löschen anbieten. Claude zeigt die geplanten Änderungen zuerst in wenigen Sätzen und schreibt erst nach der Antwort des Athleten, jede Änderung als neue Fassung mit Warum. Zum Schluss trägt es den Tag an der Konfiguration ein (`aufgeraeumt`).
Ausgelöst vom Athleten („Räum mein Trainingsbuch auf“, auch als Hinweis auf der Startseite), beim Blockwechsel oder über *Zu klären*: Fällig ist es 14 Tage nach dem letzten Aufräumen (ohne eines nach der ersten Fassung der Konfiguration) und, solange die Grundlagen im Anhang von `get_playbook` länger als 20.000 Zeichen sind, in jedem Chat.
_Avoid_: Bereinigung, Migration, Review

**Onboarding**:
Das einmalige Verfahren vom leeren Store zum ersten Steuerungsplan (Issue #50): Zustand über die vorhandenen Tools lesen, einmal inhaltlich interviewen (Zielrennen, Form, Phase), Starter-Plan schreiben, die Weboberfläche erklären (Startseite, Trainingsbuch, Körperdaten), in einen **neuen** Chat übergeben. Das Technische — Verbindungen, Zugangsdaten — bleibt in der Weboberfläche; das Verfahren fragt **nie** danach. Sein Auslöser ist eng: der `STARTSATZ` aus `startsatz.ts`, den die Einrichtung zum Kopieren anbietet, plus der leere Plan als objektives Merkmal.
Am Nutzer heißt es **Einstieg** (so schon das Tool-`title` „Arbeitsweise: Einstieg") bzw. schlicht „dein Trainingsbuch anlegen": „Onboarding" ist ein Wort aus dem Repo und steht in keiner Nutzerfläche mehr (Issue #59). Die Schritt-ID `onboarding` in `shared/einrichtung.ts` bleibt.
_Avoid_: Einrichtung (das sind die vier Schritte im Browser, Issue #52 — der Einstieg ist ihr vierter), Setup-Assistent (es gibt kein Tor, durch das man erst hindurch müsste), Onboarding (in Nutzerflächen)

**Startsatz**:
Der eine vorgegebene Satz, mit dem der Athlet sein Trainingsbuch anlegen lässt. Er steht als `STARTSATZ` in `startsatz.ts` und nur dort: Die Einrichtung bietet ihn zum Kopieren an, die `description` von `get_playbook_onboarding` nennt ihn wörtlich als Auslöser. Driften die beiden auseinander, tippt der Athlet einen Satz, auf den nichts mehr zielt.
Er trägt seit Issue #59 den Produktnamen („schalt bitte in den Trainermodus und leg mein Trainingsbuch an"): Der Auslöser heißt damit wie das Produkt, und der Athlet muss sich ein Wort weniger merken. Hieß bis dahin *Erstkontakt-Satz* — ein Kunstwort, das außerhalb dieses Repos niemand kannte.
_Avoid_: Trigger, Erstkontakt-Satz, Zauberwort (er ist keine Geheimformel, sondern der Auslöser eines einzelnen, absichtlich eng gefassten Tools)
