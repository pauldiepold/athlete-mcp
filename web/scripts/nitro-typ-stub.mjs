// Legt für den Typcheck einen Typ-Stub für das Nitro-Bundle an.
//
// `worker/index.ts` importiert `../.output/server/index.mjs`, das erst `nuxt build`
// erzeugt. Für `nuxt typecheck` (und damit die CI) genügt ein Typ: Existiert das Bundle
// nicht, entsteht daneben `index.d.mts` mit `export default unknown`. Ein gebauter Baum
// bleibt unangetastet — dort liefert Nitro den Import selbst.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const wurzel = join(dirname(fileURLToPath(import.meta.url)), '..')
const ordner = join(wurzel, '.output', 'server')

if (!existsSync(join(ordner, 'index.mjs'))) {
  mkdirSync(ordner, { recursive: true })
  writeFileSync(
    join(ordner, 'index.d.mts'),
    '// Typ-Stub für den Typcheck (scripts/nitro-typ-stub.mjs), kein Build.\ndeclare const nitro: unknown\nexport default nitro\n',
  )
}
