/**
 * Der Live-Pfad zu Garmin, an einer Stelle: aus dem Zugang eines Athleten einen
 * GarminClient bauen und damit die Körperdaten eines Zeitraums roh holen und in die
 * schlanke Form bringen.
 *
 * Bewusst ein eigenes Modul statt privater Funktionen in der Server-Shell: es gibt
 * vier Aufrufer — MCP-Tool (Read-Through), Cron, Erstbefüllung und das lokale
 * Backfill-CLI. Ein zweiter, nachgebauter Pfad im CLI würde beim nächsten
 * Formatwechsel vergessen; genau davor warnt ADR-0002.
 *
 * Seit ADR-0004 holt der Pfad **Zeiträume** statt einzelner Tage. Wie ein beliebiger
 * Satz offener Tage in abrufbare Stücke zerfällt, steht hier ebenfalls
 * (`zeitraumStuecke`) — sonst rechnete jeder der vier Aufrufer das selbst.
 */

import { FEHLER_MELDUNG } from "../verbindungen.js";
import { formatKoerperdatenZeitraum } from "./formatKoerperdaten.js";
import type { Koerperdaten } from "./formatKoerperdaten.js";
import { GarminClient, HOECHSTENS_TAGE_JE_ABRUF } from "./garminClient.js";
import {
  GARMIN_KEY_ABGELEHNT,
  GarminKeyFehlt,
  GarminKeyUngueltig,
  GarminTokenQuelle,
  istGueltig,
  leseGarminZugang,
} from "./garminZugang.js";
import { addDays } from "./koerperdatenNachlauf.js";

/**
 * Baut den GarminClient eines Athleten. **Wirft `GarminKeyFehlt`**, wenn kein
 * gültiger Key hinterlegt ist — dann geht gar nicht erst ein Abruf raus. Getauscht
 * wird hier noch nicht: Das Token entsteht beim ersten echten Abruf, damit ein Lauf
 * ohne offene Tage Garmin gar nicht erst anspricht.
 */
export async function buildGarminClient(
  kv: KVNamespace,
  userId: string,
): Promise<GarminClient> {
  if (!istGueltig(await leseGarminZugang(kv, userId))) {
    throw new GarminKeyFehlt(userId);
  }
  return new GarminClient(new GarminTokenQuelle(kv, userId));
}

/**
 * Roh holen → schlanke Form, für [start, end] (höchstens 31 Tage). Die eine Stelle,
 * an der aus Garmin Körperdaten werden. Liefert **jeden** Kalendertag, auch die ohne
 * Messung — als leeren Tag (ADR-0003).
 */
export async function fetchKoerperdatenLive(
  client: GarminClient,
  start: string,
  end: string,
): Promise<Koerperdaten[]> {
  return formatKoerperdatenZeitraum(start, end, await client.getKoerperdaten(start, end));
}

/** Ein abrufbares Stück: ein Zeitraum plus die Tage darin, die tatsächlich gebraucht werden. */
export interface ZeitraumStueck {
  start: string;
  end: string;
  /** Die gebrauchten Tage dieses Stücks, aufsteigend. Nur sie werden geschrieben. */
  tage: string[];
}

/**
 * Zerlegt einen Satz gebrauchter Tage in Stücke von höchstens 31 Tagen Spanne.
 *
 * Gebraucht und abgerufen sind nicht dasselbe: Liegen zwischen zwei offenen Tagen
 * vorhandene, werden sie mitgeholt (ein Abruf kostet dasselbe, ob er einen Tag oder
 * einen Monat umfasst) — geschrieben werden aber nur die gebrauchten. Ein archivierter
 * Tag bleibt damit, wie er ist, auch wenn er noch Felder von vor dem Umstieg trägt.
 */
export function zeitraumStuecke(
  tage: string[],
  hoechstens: number = HOECHSTENS_TAGE_JE_ABRUF,
): ZeitraumStueck[] {
  const sortiert = [...new Set(tage)].sort();
  const stuecke: ZeitraumStueck[] = [];

  for (const tag of sortiert) {
    const letztes = stuecke.at(-1);
    if (letztes && tag <= addDays(letztes.start, hoechstens - 1)) {
      letztes.end = tag;
      letztes.tage.push(tag);
    } else {
      stuecke.push({ start: tag, end: tag, tage: [tag] });
    }
  }
  return stuecke;
}

/**
 * Welcher Satz in den Fehler-Marker gehört. Ein abgelehnter Key ist eine andere
 * Aufgabe für den Athleten („leg einen neuen an") als eine Störung bei Garmin, die
 * der Cron morgen von selbst überwindet — beide gleich zu melden hieße, ihn im
 * zweiten Fall unnötig an seinen Key zu schicken.
 */
export function garminFehlerMeldung(err: unknown): string {
  return err instanceof GarminKeyUngueltig ? GARMIN_KEY_ABGELEHNT : FEHLER_MELDUNG.garmin;
}
