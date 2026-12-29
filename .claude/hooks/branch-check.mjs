// SessionStart-Hook: nennt lokale Branches und Worktrees, deren Branch auf GitHub gelöscht ist.
// Löscht nichts und bleibt sonst still, auch ohne Netz. Was dann zu tun ist: `.claude/rules/arbeitsweise.md`, „Aufräumen“.
import { spawnSync } from 'node:child_process';

function git(...args) {
  const lauf = spawnSync('git', args, {
    cwd: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
    encoding: 'utf8',
    timeout: 8000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (lauf.status !== 0) process.exit(0);
  return lauf.stdout.split('\n').filter(Boolean);
}

const verfolgt = git('for-each-ref', '--format=%(refname:short)%09%(upstream:remotename)%09%(upstream:remoteref)%09%(worktreepath)', 'refs/heads')
  .map((zeile) => zeile.split('\t'))
  .filter(([, remote]) => remote === 'origin');
if (!verfolgt.length) process.exit(0);

const aufGithub = new Set(git('ls-remote', '--heads', 'origin').map((zeile) => zeile.split('\t')[1]));
const weg = verfolgt.filter(([, , ref]) => !aufGithub.has(ref));

if (weg.length) {
  console.log('Auf GitHub gelöscht, lokal noch da (aufräumen nach .claude/rules/arbeitsweise.md):');
  for (const [branch, , , worktree] of weg) console.log(`- ${branch}${worktree ? ` (ausgecheckt in ${worktree})` : ''}`);
}
