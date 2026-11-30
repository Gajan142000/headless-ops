#!/bin/sh
# Sets up one Linux box (Debian or Ubuntu). Run it as root from the checkout, and again after each `git pull`:
#
#   git clone https://github.com/asteroidai/headless-ops /opt/headless-ops
#   sh /opt/headless-ops/deploy/install.sh
#
# It makes two Unix users. `ops` runs the server and the bridge, and reads the keys. `agent` runs Claude, and
# cannot read them. docs/security.md says why.
set -eu

REPO=$(cd "$(dirname "$0")/.." && pwd)
ETC=/etc/headless-ops
LIBEXEC=/usr/local/libexec/headless-ops
STATE=/var/lib/headless-ops
# The tools the agent may run as `ops`. run-agent is never on this list: it would run Claude as `ops`.
AGENT_TOOLS="ops-api exa-api attio-api slack-api"

[ "$(id -u)" -eq 0 ] || { echo "install.sh: run it as root" >&2; exit 1; }
for bin in node pnpm sudo visudo rsync curl systemctl; do
  command -v "$bin" >/dev/null || { echo "install.sh: $bin is not installed" >&2; exit 1; }
done
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)' ||
  { echo "install.sh: Node 22.12 or later is needed" >&2; exit 1; }
[ ! -e "$REPO/.env" ] || { echo "install.sh: $REPO/.env exists and the agent can read it. Move it to $ETC/env" >&2; exit 1; }

id ops >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin ops
id agent >/dev/null 2>&1 || useradd --create-home --shell /bin/bash agent
AGENT_HOME=$(getent passwd agent | cut -d: -f6)

# The keys. Only `ops` reads this file.
install -d -m 755 "$ETC"
if [ ! -e "$ETC/env" ]; then
  install -o ops -g ops -m 600 "$REPO/.env.example" "$ETC/env"
  sed -i 's/^ACCESS_MODE=off$/# ACCESS_MODE is not set: the server checks every login/; s/^RUN_AS=$/RUN_AS=agent/' "$ETC/env"
  echo "install.sh: wrote $ETC/env. Fill it in, then run this script again."
  exit 0
fi
chown ops:ops "$ETC/env"
chmod 600 "$ETC/env"
if grep -q '^ACCESS_MODE=off' "$ETC/env"; then
  echo "install.sh: $ETC/env has ACCESS_MODE=off. On a box, every local user would be an admin. Delete the line" >&2
  exit 1
fi
grep -q '^RUN_AS=agent$' "$ETC/env" || { echo "install.sh: set RUN_AS=agent in $ETC/env" >&2; exit 1; }

install -d -o ops -g ops -m 700 "$STATE"

# The tools. root owns them, so neither user can change what sudo runs.
install -d -o root -g root -m 755 "$LIBEXEC"
for tool in $AGENT_TOOLS run-agent; do
  install -o root -g root -m 755 "$REPO/tools/$tool" "$LIBEXEC/$tool"
done

# sudo: the agent may run each tool as `ops`. `ops` may start the agent's program as `agent`. Nothing else.
rules=$(mktemp)
{
  for tool in $AGENT_TOOLS; do
    echo "agent ALL=(ops) NOPASSWD: $LIBEXEC/$tool"
  done
  echo "ops ALL=(agent) NOPASSWD: $LIBEXEC/run-agent"
} > "$rules"
visudo -cf "$rules" >/dev/null
install -o root -g root -m 440 "$rules" /etc/sudoers.d/headless-ops
rm -f "$rules"

# The agent's side: a shim for each tool, and the folder it works in.
install -d -o agent -g agent -m 755 "$AGENT_HOME/.local" "$AGENT_HOME/.local/bin"
install -d -o agent -g agent -m 700 "$AGENT_HOME/.config" "$AGENT_HOME/.config/headless-ops"
for tool in $AGENT_TOOLS; do
  install -o agent -g agent -m 755 "$REPO/tools/agent-shim" "$AGENT_HOME/.local/bin/$tool"
done
# Mirror only what the repo owns. The agent's own files in the workspace stay.
install -d -o agent -g agent -m 755 "$AGENT_HOME/workspace"
rsync -a --chown=agent:agent --exclude=/.claude --exclude=/icp "$REPO/agent/" "$AGENT_HOME/workspace/"
for dir in .claude icp; do
  rsync -a --delete --chown=agent:agent "$REPO/agent/$dir/" "$AGENT_HOME/workspace/$dir/"
done

(cd "$REPO" && pnpm install --frozen-lockfile --prod)

for unit in headless-ops-server headless-ops-bridge headless-ops-tunnel; do
  sed "s|@REPO@|$REPO|g" "$REPO/deploy/$unit.service" > "/etc/systemd/system/$unit.service"
done
systemctl daemon-reload
systemctl enable --now headless-ops-server headless-ops-bridge
systemctl restart headless-ops-server headless-ops-bridge
if [ -e "$ETC/tunnel.env" ]; then
  chown ops:ops "$ETC/tunnel.env"
  chmod 600 "$ETC/tunnel.env"
  systemctl enable --now headless-ops-tunnel
else
  # With the token gone, the public path must go too.
  systemctl disable --now headless-ops-tunnel 2>/dev/null || true
  echo "install.sh: no $ETC/tunnel.env, so the tunnel is stopped. See deploy/README.md, step 2"
fi

sudo -u agent test ! -r "$ETC/env" || { echo "install.sh: the agent can read $ETC/env. Stop and fix it" >&2; exit 1; }
[ -x "$AGENT_HOME/.local/bin/claude" ] || command -v claude >/dev/null ||
  echo "install.sh: claude is not installed for the agent user. See deploy/README.md, step 4"
echo "install.sh: done. Logs: journalctl -u headless-ops-server -u headless-ops-bridge -f"
