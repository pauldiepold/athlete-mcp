/**
 * Wo ein Block zeitlich liegt, aus seinen Kalenderwochen und der Woche des Stichtags
 * (Issue #112): **läuft**, **kommt** oder **vorbei**. Abgeleitet, nie gespeichert — ein
 * Status „geplant“ müsste Claude von Hand umstellen, und vergäße es, liefen zwei Blöcke
 * zugleich (Glossar *Block*).
 *
 * Rein: Die Woche des Stichtags kommt herein, `YYYY-Www` ist als Text sortierbar.
 */

import type { Stand } from './arten'

export type BlockLage = 'läuft' | 'kommt' | 'vorbei'

/** Die Lage eines Blocks in der Woche `kw`; `null`, wenn ihm von oder bis fehlt. */
export function blockLage({ von_kw: von, bis_kw: bis }: Pick<Stand, 'von_kw' | 'bis_kw'>, kw: string): BlockLage | null {
  if (!von || !bis) return null
  if (kw < von) return 'kommt'
  if (kw > bis) return 'vorbei'
  return 'läuft'
}
