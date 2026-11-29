/**
 * Der tägliche Körperdaten-Cron als Orchestrierung ohne Framework-Bezug: pro Athlet
 * mit Garmin-Bündel die offenen Tage bestimmen, live holen und ins Archiv upserten.
 *
 * Lag früher als `scheduled`-Export in der Worker-Shell (`src/index.ts`) und war
 * damit weder aufrufbar noch testbar. Seit ADR-0007 ist der Cron ein Nitro-Task
 * des einen Deployables; die Fachlichkeit gehört aber in den Garmin-Kontext, nicht
 * in den Task-Adapter. Der Adapter reicht nur KV, D1 und „heute" herein.
 *
 * Archive-first (ADR-0001): Welche Tage geholt werden, entscheidet allein
 * `nachzuholendeTage` — der Cron holt also nicht nur den Vortag, sondern schließt
 * zurückliegende Lücken gleich mit. Damit repariert er sich selbst: ein an einem
 * Morgen gescheiterter Abruf ist am nächsten Morgen wieder ein Kandidat, statt ein
 * Loch zu hinterlassen, das nur ein manueller Backfill je schließt (ADR-0003).
 *
 * Fehler bleiben lokal: ein gescheiterter Tag blockiert die übrigen Tage desselben
 * Athleten nicht und ein gescheiterter Athlet nicht die übrigen.
 *
 * Seit ADR-0004 holt derselbe Lauf auch die **Aktivitäten** des Nachlauffensters —
 * gleiche Quelle, gleicher Key. Er sucht dafür jeden Morgen das ganze Fenster ab: Die
 * Suche kostet einen Abruf, schon archivierte Aktivitäten werden nicht noch einmal
 * heruntergeladen, und so fällt auch eine Einheit auf, die die Uhr erst Tage später
 * synchronisiert hat.
 */

import { listKvKeys } from "../kvKeys.js";
import type { AktivitaetStore } from "./aktivitaetImport.js";
import { holeAktivitaetenZeitraum } from "./aktivitaetenZeitraum.js";
import type { AktivitaetenLaufBilanz } from "./aktivitaetenZeitraum.js";
import { meldeFehler } from "../verbindungen.js";
import type { Koerperdaten } from "./formatKoerperdaten.js";
import type { GarminClient } from "./garminClient.js";
import { GarminKeyFehlt } from "./garminZugang.js";
import { holeKoerperdatenTage } from "./koerperdatenHolLauf.js";
import { garminFehlerMeldung } from "./koerperdatenLive.js";
import {
  addDays,
  fensterStart,
  nachzuholendeTage,
} from "./koerperdatenNachlauf.js";
import type { KoerperdatenStore } from "./koerperdatenReadThrough.js";

/**
 * Was ein Lauf pro Athlet erreicht hat. Ohne diese Bilanz wäre ein dauerhaft
 * klemmender Athlet von einem gesunden nicht zu unterscheiden — beim Cron sieht
 * niemand zu, also muss jeder Lauf von sich aus Rechenschaft ablegen.
 *
 * Sie geht als Logzeile raus (das Betriebs-Signal) **und** kommt als Rückgabewert
 * heraus, den der Nitro-Task als Task-Ergebnis weiterreicht.
 */
export interface KoerperdatenCronBilanz {
  userId: string;
  /** Wie viele Tage als nachzuholen erkannt wurden. */
  offen: number;
  /** Wie viele davon tatsächlich im Archiv gelandet sind. */
  geschrieben: number;
  /** Die Tage, deren Live-Abruf scheiterte. */
  gescheitert: string[];
  /**
   * Gesetzt, wenn der Nutzer schon vor dem ersten Tag scheiterte (etwa kein gültiger
   * Key mehr). Dann ist `offen` 0, obwohl Tage offen wären.
   */
  fehler?: string;
  /** Was der Aktivitäts-Teil desselben Laufs erreicht hat; fehlt, wenn er nicht lief. */
  aktivitaeten?: AktivitaetenLaufBilanz;
}

export interface KoerperdatenCronOptions {
  kv: KVNamespace;
  /** Dieselbe Archiv-Schnittstelle wie im Read-through; `KoerperdatenArchive` erfüllt sie. */
  archiv: KoerperdatenStore;
  /**
   * Das Aktivitäten-Archiv (`AktivitaetArchive`). Ohne läuft nur der Körperdaten-Teil —
   * optional, damit die Tests des Körperdaten-Teils ohne zweites Archiv auskommen; der
   * Nitro-Task reicht es immer herein.
   */
  aktivitaeten?: AktivitaetStore;
  /** Heutiges Datum YYYY-MM-DD in der Zeitzone des Athleten. */
  heute: string;
  /**
   * Nur für Tests: der Weg zu Garmin und die Log-Senken. Defaults sind der echte
   * Live-Pfad und die Konsole — injiziert werden sie, damit ein Testlauf nicht
   * vierzehn Fehlerzeilen pro Fall in die Ausgabe schreibt.
   */
  buildClient?: (kv: KVNamespace, userId: string) => Promise<GarminClient>;
  fetchLive?: (client: GarminClient, start: string, end: string) => Promise<Koerperdaten[]>;
  log?: (nachricht: string) => void;
  logFehler?: (nachricht: string) => void;
}

/**
 * Alle userIds mit einem Garmin-Eintrag im KV (`user:<id>:garmin`). Der Anker auf
 * `$` ist wesentlich: `user:<id>:garmin:fehler` darf nicht matchen.
 *
 * Ob der Eintrag einen gültigen Key trägt, entscheidet hier niemand — das stellt erst
 * `buildGarminClient` fest, und der Lauf überspringt den Athleten dann still
 * (`GarminKeyFehlt`). Ein Listen-Scan mit `get` je Treffer wäre dieselbe Frage zweimal.
 */
export async function listGarminUsers(kv: KVNamespace): Promise<string[]> {
  const ids: string[] = [];
  for (const name of await listKvKeys(kv, "user:")) {
    const match = name.match(/^user:(.+):garmin$/);
    if (match) ids.push(match[1]!);
  }
  return ids;
}

/** Ein vollständiger Cron-Lauf über alle Athleten mit Garmin-Bündel; eine Bilanz je Athlet. */
export async function laufeKoerperdatenCron({
  kv,
  archiv,
  aktivitaeten,
  heute,
  buildClient,
  fetchLive,
  log = console.log,
  logFehler = console.error,
}: KoerperdatenCronOptions): Promise<KoerperdatenCronBilanz[]> {
  const bilanzen: KoerperdatenCronBilanz[] = [];

  for (const userId of await listGarminUsers(kv)) {
    try {
      const vorhanden = await archiv.readRange(
        userId,
        fensterStart(heute),
        addDays(heute, -1),
      );

      // Der Cron ist der verlässlichste Beobachter der Garmin-Verbindung (Issue #44):
      // Er ruft jeden Morgen wirklich an, während ein Athlet wochenlang nichts
      // abfragen kann. Den Fehler-Marker setzt der Hol-Lauf — asymmetrisch, und für
      // beide Läufe nach derselben Regel (Issue #55). Ohne Pause: im Normalfall steht
      // genau ein Tag an.
      const bilanz = await holeKoerperdatenTage({
        kv,
        archiv,
        userId,
        tage: nachzuholendeTage({ vorhanden, heute }),
        etikett: "Cron Körperdaten",
        buildClient,
        fetchLive,
        log,
        logFehler,
      });

      // Die Aktivitäten erst nach den Körperdaten: Scheitert schon der Client
      // (kein Key), ist der Athlet im `catch` unten gelandet und hier gar nicht erst.
      const aktivitaetenBilanz = aktivitaeten
        ? await holeAktivitaetenZeitraum({
            kv,
            store: aktivitaeten,
            userId,
            start: fensterStart(heute),
            end: addDays(heute, -1),
            etikett: "Cron Aktivitäten",
            buildClient,
            log,
            logFehler,
          })
        : undefined;

      bilanzen.push({
        userId,
        ...bilanz,
        ...(aktivitaetenBilanz ? { aktivitaeten: aktivitaetenBilanz } : {}),
      });
    } catch (err) {
      const fehler = (err as Error).message;

      // Kein gültiger Key: ein DI-Bündel von vor dem Umstieg (harter Schnitt,
      // ADR-0004) oder ein abgelaufener Key. Kein Aufruf ging raus, also kein Marker
      // — „fehlt" bzw. „abgelaufen" leitet die Oberfläche selbst aus dem KV ab.
      if (err instanceof GarminKeyFehlt) {
        log(`Cron Körperdaten ${userId}: übersprungen, kein gültiger Key`);
        bilanzen.push({ userId, offen: 0, geschrieben: 0, gescheitert: [], fehler });
        continue;
      }

      // Vor dem ersten Tag gescheitert — etwa ein unlesbares Archiv. Genau der Fall,
      // den der Athlet sonst nie erfährt: Das Archiv füllt sich still nicht mehr. Die
      // übrigen Athleten laufen weiter.
      logFehler(`Cron Körperdaten ${userId}: ${fehler}`);
      await meldeFehler(kv, userId, "garmin", garminFehlerMeldung(err));
      bilanzen.push({
        userId,
        offen: 0,
        geschrieben: 0,
        gescheitert: [],
        fehler,
      });
    }
  }

  return bilanzen;
}
