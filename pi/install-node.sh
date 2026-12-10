#!/bin/bash
# Byter Debians Node 20 mot Node 24 LTS från NodeSource. Node 20 får inga säkerhetsuppdateringar sedan april 2026, och
# Debian 13 har ingen nyare version. Körs en gång på Pi:n:
#   sudo bash ~/glucose/pi/install-node.sh
#
# NodeSource blir en apt-källa (nyckeln i /etc/apt/keyrings), så Install updates i dashboarden och apt upgrade håller
# Node 24 uppdaterad. En pin gör att paketet nodejs alltid tas därifrån och inte från Debian. apt frågar innan något
# installeras: NodeSource-paketet ersätter Debians nodejs och tar bort nodejs-doc, som det inte går ihop med.
# Ångra (tillbaka till Debians Node 20):
#   sudo rm /etc/apt/sources.list.d/nodesource.sources /etc/apt/preferences.d/nodesource /etc/apt/keyrings/nodesource.gpg
#   sudo apt-get update && sudo apt-get install --allow-downgrades nodejs=20.* && sudo systemctl restart glucose-dashboard
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo: sudo bash $0" >&2; exit 1; }

MAJOR=24
KEY=/etc/apt/keyrings/nodesource.gpg
echo "Now: Node $(node --version 2>/dev/null || echo 'not installed')"

install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o "$KEY"
chmod 644 "$KEY"
cat > /etc/apt/sources.list.d/nodesource.sources <<EOF
Types: deb
URIs: https://deb.nodesource.com/node_$MAJOR.x
Suites: nodistro
Components: main
Architectures: $(dpkg --print-architecture)
Signed-By: $KEY
EOF
cat > /etc/apt/preferences.d/nodesource <<EOF
Package: nodejs
Pin: origin deb.nodesource.com
Pin-Priority: 600
EOF

apt-get update
apt-get install nodejs
echo "Installed: Node $(node --version)"
systemctl restart glucose-dashboard
echo "Done: the dashboard runs on Node $(node --version) (Raspberry Pi > Glucose dashboard shows it)."
