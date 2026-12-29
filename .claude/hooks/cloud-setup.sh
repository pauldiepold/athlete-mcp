#!/bin/bash
# SessionStart-Hook: richtet eine Cloud-Session so ein, dass Typecheck, Lint und Tests laufen.
# Lokal (ohne CLAUDE_CODE_REMOTE=true) tut er nichts. Jeder Schritt wird übersprungen, wenn er schon erledigt ist.
# Die Ausgabe landet im Kontext der Session, deshalb meldet er knapp, was fehlt.
[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0

# Das Cloud-Image nutzt standardmäßig Node 22 und bringt andere Versionen unter /opt mit.
soll=$(cat .node-version)
if [ "$(node -p 'process.versions.node.split(".")[0]')" != "$soll" ]; then
  if [ -x "/opt/node$soll/bin/node" ]; then
    export PATH="/opt/node$soll/bin:$PATH"
    [ -z "${CLAUDE_ENV_FILE:-}" ] || echo "export PATH=\"/opt/node$soll/bin:\$PATH\"" >> "$CLAUDE_ENV_FILE"
  else
    echo "cloud-setup: Node $soll fehlt im Image, es läuft $(node -v)."
  fi
fi

# Die Version kommt aus "packageManager" in package.json; `pnpm install` ruft auch `nuxt prepare` auf.
[ -d node_modules ] || pnpm install --frozen-lockfile > /tmp/cloud-setup-pnpm.log 2>&1 \
  || { echo "cloud-setup: pnpm install fehlgeschlagen (Log: /tmp/cloud-setup-pnpm.log)."; exit 0; }

echo "cloud-setup: fertig (node $(node -v), pnpm $(pnpm -v))."
