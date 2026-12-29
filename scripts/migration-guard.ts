/**
 * Migration-Guard: erkennt destruktive Statements in D1-Migrationen (Regel: .claude/rules/umgebungen.md).
 *
 * Aufruf (CI, nur neue Migrationsdateien des PRs):
 *   node scripts/migration-guard.ts [--allow-destructive] <datei.sql> [...]
 * Exit-Code 1, wenn mindestens ein destruktives Statement gefunden wurde.
 * Mit --allow-destructive (PR-Label "destructive-migration") nur Warnungen, Exit-Code 0.
 *
 * Bewusst ohne Abhängigkeiten, damit Node es per Type-Stripping direkt ausführt.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface DestructiveFinding {
  statement: string
  reason: string
}

// Reihenfolge = Priorität: pro Statement wird nur der erste Treffer gemeldet.
// DROP INDEX fehlt absichtlich: Ein fehlender Index bricht alten Code nicht
// (nur Performance), und Drizzle erzeugt DROP INDEX + CREATE INDEX bei jeder Index-Änderung.
const RULES: { reason: string, pattern: RegExp }[] = [
  { reason: 'Tabellen-Rebuild (__new_)', pattern: /__new_/i },
  { reason: 'DROP TABLE', pattern: /\bDROP\s+TABLE\b/i },
  { reason: 'RENAME', pattern: /\bALTER\s+TABLE\b[\s\S]*\bRENAME\b/i },
  { reason: 'DROP COLUMN', pattern: /\bALTER\s+TABLE\b[\s\S]*\bDROP\b/i },
]

function stripComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
}

export function findDestructiveStatements(sql: string): DestructiveFinding[] {
  const findings: DestructiveFinding[] = []
  const statements = stripComments(sql)
    .split(';')
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)

  for (const statement of statements) {
    const rule = RULES.find(r => r.pattern.test(statement))
    if (rule) findings.push({ statement, reason: rule.reason })
  }
  return findings
}

function main(args: string[]): number {
  const allow = args.includes('--allow-destructive')
  const files = args.filter(a => a !== '--allow-destructive')
  const level = allow ? 'warning' : 'error'
  let total = 0
  for (const file of files) {
    const findings = findDestructiveStatements(readFileSync(file, 'utf8'))
    for (const { statement, reason } of findings) {
      total++
      console.log(`::${level} file=${file}::Destruktive Migration (${reason}): ${statement}`)
    }
  }

  if (total > 0) {
    console.log('')
    console.log(`${total} destruktive(s) Statement(s) in neuen Migrationen gefunden.`)
    if (allow) {
      console.log('Label "destructive-migration" gesetzt: bewusster Contract-Schritt, Check bleibt grün.')
      return 0
    }
    console.log('Migrationen innerhalb eines Releases müssen additiv sein (expand/contract), siehe .claude/rules/umgebungen.md.')
    console.log('Bewusster Contract-Schritt im Folge-Release? PR-Label "destructive-migration" setzen.')
    return 1
  }
  console.log(`Keine destruktiven Statements in ${files.length} neuen Migration(en).`)
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)))
}
