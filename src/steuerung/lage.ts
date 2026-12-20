/**
 * Wo ein Block oder Termin zeitlich liegt (Issue #112): **läuft**, **kommt** oder
 * **vorbei** — beim Block aus seinen Kalenderwochen und der Woche des Stichtags, beim
 * Termin aus seinen Tagen und dem Stichtag. Abgeleitet, nie gespeichert — ein Status
 * „geplant“ müsste Claude von Hand umstellen, und vergäße es, liefen zwei Blöcke zugleich
 * (Glossar *Block*), und ein vergangener Urlaub stünde weiter in den Grundlagen.
 *
 * Rein: Der Stichtag kommt herein, `YYYY-Www` und `YYYY-MM-DD` sind als Text sortierbar.
 */

import { beschreibung } from './arten'
import type { Eintrag, Stand } from './arten'

export type Lage = 'läuft' | 'kommt' | 'vorbei'

/** Die Lage eines Blocks in der Woche `kw`; `null`, wenn ihm von oder bis fehlt. */
export function blockLage({ von_kw: von, bis_kw: bis }: Pick<Stand, 'von_kw' | 'bis_kw'>, kw: string): Lage | null {
  if (!von || !bis) return null
  return zwischen(von, bis, kw)
}

/** Die Lage eines Termins am Tag `heute`; ohne `bis` ist er nur `datum`, ohne Datum `null`. */
export function terminLage({ datum, bis }: Pick<Stand, 'datum' | 'bis'>, heute: string): Lage | null {
  if (!datum) return null
  return zwischen(datum, bis ?? datum, heute)
}

/** Ist `e` ein Termin, der am Tag `heute` vorbei ist? Dann fällt er aus den Grundlagen. */
export function terminVorbei(e: Eintrag, heute: string): boolean {
  return beschreibung(e.art)?.zeitraumInTagen === true && terminLage(e.stand, heute) === 'vorbei'
}

/** Berührt ein Termin mindestens einen Tag von `von` bis `bis` (etwa eine Woche)? */
export function terminBeruehrt(stand: Pick<Stand, 'datum' | 'bis'>, von: string, bis: string): boolean {
  return terminLage(stand, von) !== 'vorbei' && terminLage(stand, bis) !== 'kommt'
}

function zwischen(von: string, bis: string, stichtag: string): Lage {
  if (stichtag < von) return 'kommt'
  if (stichtag > bis) return 'vorbei'
  return 'läuft'
}
