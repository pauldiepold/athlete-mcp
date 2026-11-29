/**
 * Tiefes Modul: kapselt die **Garmin Personal API** (ADR-0004) — Pendant zu
 * FinalSurgeClient. Token-Quelle rein, rohe Körperdaten eines Zeitraums raus.
 * Versteckt Basis-URL, Endpunkte, ihre jeweilige Hülle (`{ data }`,
 * `{ hrvSummaries }`, nackte Liste), Bearer-Auth und den einmaligen Neu-Tausch bei
 * einem 401. Die Formatierung auf die schlanke Körperdaten-Form bleibt bei
 * `formatKoerperdaten`.
 *
 * Ersetzt den Client gegen die inoffizielle Connect-App-API, der je **Tag** fünf
 * Endpunkte abfragte. Die Personal API hat Range-Endpunkte; ein Zeitraum kostet hier
 * vier Abrufe, egal ob er einen Tag oder einen Monat umfasst.
 */

import type {
  RawDailySummary,
  RawHrvSummary,
  RawKoerperdatenZeitraum,
  RawMaxMet,
  RawSleepSummary,
} from "./formatKoerperdaten.js";
import { GarminKeyUngueltig, PERSONAL_API_BASIS } from "./garminZugang.js";
import type { TokenQuelle } from "./garminZugang.js";

/**
 * Die längste Spanne, die ein einzelner Abruf abdecken darf. Die Schlaf-Summaries sind
 * laut Spec auf 31 Tage begrenzt (Dailies und HRV vertragen ein Jahr) — der engste
 * Endpunkt bestimmt die Stückgröße, damit ein Zeitraum für alle vier gleich bleibt.
 */
export const HOECHSTENS_TAGE_JE_ABRUF = 31;

/** Tage von `start` bis `end`, beide inklusive. */
function spanne(start: string, end: string): number {
  return (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 + 1;
}

export class GarminClient {
  constructor(
    private readonly tokens: TokenQuelle,
    private readonly basis: string = PERSONAL_API_BASIS,
  ) {}

  /**
   * Rohe Körperdaten für [start, end] (inklusive), höchstens 31 Tage.
   *
   * **Sequentiell**, nicht parallel: Rate-Limits sind weder dokumentiert noch werden
   * sie gesendet (ADR-0004), also bleiben wir defensiv. Ein Endpunkt mit HTTP-Fehler
   * lässt den ganzen Zeitraum scheitern — „wir konnten nicht nachsehen" darf nicht als
   * leerer Block im Archiv landen, sonst wäre eine Störung eine Lücke, die niemandem
   * mehr auffällt (ADR-0003).
   */
  async getKoerperdaten(start: string, end: string): Promise<RawKoerperdatenZeitraum> {
    const tage = spanne(start, end);
    if (!(tage >= 1 && tage <= HOECHSTENS_TAGE_JE_ABRUF)) {
      throw new Error(
        `Zeitraum ${start} bis ${end} umfasst ${tage} Tage — erlaubt sind 1 bis ${HOECHSTENS_TAGE_JE_ABRUF}.`,
      );
    }
    const bereich = `startDate=${start}&endDate=${end}`;

    const dailies = await this.get<{ data?: RawDailySummary[] }>(
      `/usersummary-service/v2/dailysummaries?${bereich}`,
    );
    const schlaf = await this.get<RawSleepSummary[]>(
      `/sleep-service/sleep/dailySleepSummariesByDate?${bereich}`,
    );
    const hrv = await this.get<{ hrvSummaries?: RawHrvSummary[] }>(
      `/hrv-service/hrv/daily/${start}/${end}`,
    );
    const vo2max = await this.get<RawMaxMet[]>(
      `/metrics-service/metrics/maxmet/daily/${start}/${end}`,
    );

    return {
      dailies: dailies?.data ?? [],
      schlaf: Array.isArray(schlaf) ? schlaf : [],
      hrv: hrv?.hrvSummaries ?? [],
      vo2max: Array.isArray(vo2max) ? vo2max : [],
    };
  }

  /**
   * Ein Abruf. Ein leerer Body (204 No Content) ist kein Fehler, sondern „für diesen
   * Zeitraum gibt es nichts" und wird zu `null` — der Aufrufer macht daraus die leere
   * Liste (ADR-0003).
   *
   * Ein **401** heißt, dass Garmin das Token nicht mehr nimmt — womöglich früher, als
   * `exp` behauptet. Dann wird genau einmal neu getauscht und wiederholt. Scheitert
   * schon der Tausch, wirft er `GarminKeyUngueltig`; kommt nach frischem Token noch
   * einmal 401, gilt der Key ebenso als ungültig.
   */
  private async get<T>(pfad: string): Promise<T | null> {
    let res = await this.abruf(pfad, await this.tokens.token());
    if (res.status === 401) {
      res = await this.abruf(pfad, await this.tokens.token({ erzwingen: true }));
      if (res.status === 401) throw new GarminKeyUngueltig(401);
    }

    if (!res.ok) {
      throw new Error(`Garmin Personal API HTTP ${res.status} (${pfad.split("?")[0]})`);
    }

    const body = await res.text();
    return body.trim() === "" ? null : (JSON.parse(body) as T);
  }

  private abruf(pfad: string, token: string): Promise<Response> {
    return fetch(`${this.basis}${pfad}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
  }
}
