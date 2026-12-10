#!/bin/bash
# Låter dashboarden installera Pi:ns uppdateringar och starta om Pi:n: knapparna "Install updates", "Full upgrade" och "Restart Pi"
# i rutan Raspberry Pi. Körs en gång (igen efter en ändring i det här skriptet), från datorn:
#   ssh -t pi "sudo bash glucose/pi/allow-upgrade.sh"
# eller på Pi:n själv:   sudo bash ~/glucose/pi/allow-upgrade.sh
#
# Uppdateringen är en egen tjänst (glucose-upgrade.service) som kör apt-get update och apt-get upgrade
# --with-new-pkgs, med utskriften i
# /var/log/glucose-upgrade.log. Som egen tjänst fortsätter den även om dashboarden startas om under tiden (t.ex. när
# Node uppdateras). Användaren pi får starta just den tjänsten och starta om Pi:n (systemctl reboot) utan lösenord,
# inget annat: dashboarden kan inte välja paket eller kommandon. upgrade (inte full-upgrade) tar aldrig bort paket, och
# ändrade inställningsfiler behålls. --with-new-pkgs gör att paket som behöver nya beroenden (t.ex. en ny kernel)
# installeras i stället för att hållas tillbaka ("kept back"). Full upgrade (glucose-full-upgrade.service, samma skript
# med argumentet full) kör apt full-upgrade, som också får ta bort paket när ett bibliotek byts ut; dashboarden visar
# vad som tas bort innan den körs. Paket som systemet inte klarar sig utan (Essential) tas aldrig bort.
# Ta bort det igen:
#   sudo rm /etc/sudoers.d/021_glucose-upgrade /etc/systemd/system/glucose-upgrade.service \
#     /etc/systemd/system/glucose-full-upgrade.service /usr/local/sbin/glucose-upgrade
#   sudo systemctl daemon-reload
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo: sudo bash $0" >&2; exit 1; }

USER_NAME="${SUDO_USER:-pi}"
RULE=/etc/sudoers.d/021_glucose-upgrade
SCRIPT=/usr/local/sbin/glucose-upgrade
UNIT=/etc/systemd/system/glucose-upgrade.service
UNITF=/etc/systemd/system/glucose-full-upgrade.service
SYSTEMCTL=$(command -v systemctl)

cat > "$SCRIPT" <<'EOF'
#!/bin/bash
# Installerar uppdateringarna (startas av glucose-upgrade.service, från dashboardens knapp Install updates, eller med
# argumentet full av glucose-full-upgrade.service, knappen Full upgrade)
set -uo pipefail
chmod 644 /var/log/glucose-upgrade.log 2>/dev/null || true
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l APT_LISTCHANGES_FRONTEND=none
if [ "${1:-}" = full ]; then CMD=(full-upgrade); NOTE=" (full upgrade)"; else CMD=(--with-new-pkgs upgrade); NOTE=""; fi
echo "Started $(date '+%Y-%m-%d %H:%M')$NOTE"
nv0=$(node --version 2>/dev/null || true)
# Väntar upp till 10 min om de automatiska uppdateringarna eller pistatus använder apt just då
apt-get -o DPkg::Lock::Timeout=600 update || { echo "Could not fetch the list of updates."; exit 1; }
apt-get -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -y "${CMD[@]}"
rc=$?
if [ $rc = 0 ]; then echo "Finished $(date '+%Y-%m-%d %H:%M')."; else echo "Stopped with an error (code $rc) $(date '+%Y-%m-%d %H:%M')."; fi
[ -f /run/reboot-required ] && echo "A restart of the Pi is needed to finish."
# En ny Node används först när dashboarden startar om (apt startar inte om den själv): görs här, sist, utan att vänta
nv1=$(node --version 2>/dev/null || true)
if [ -n "$nv1" ] && [ "$nv0" != "$nv1" ]; then echo "Node $nv0 -> $nv1: restarting the dashboard."; systemctl restart --no-block glucose-dashboard; fi
exit $rc
EOF
chmod 755 "$SCRIPT"; chown root:root "$SCRIPT"

unit() { # fil, beskrivning, argument till skriptet
  cat > "$1" <<EOF
[Unit]
Description=$2 (started from the glucose dashboard)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=$SCRIPT$3
StandardOutput=truncate:/var/log/glucose-upgrade.log
StandardError=inherit
Nice=10
IOSchedulingClass=idle
TimeoutStartSec=1h
EOF
}
unit "$UNIT" "Install updates" ""
unit "$UNITF" "Full upgrade" " full"
"$SYSTEMCTL" daemon-reload

tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
printf '%s\n' \
  "# The glucose dashboard: $USER_NAME may start the update service and restart the Pi without a password" \
  "# (Install updates, Full upgrade and Restart Pi in the dashboard)." \
  "$USER_NAME ALL=(root) NOPASSWD: $SYSTEMCTL start --no-block glucose-upgrade.service, $SYSTEMCTL start --no-block glucose-full-upgrade.service, $SYSTEMCTL reboot" > "$tmp"
visudo -cf "$tmp" >/dev/null
install -m 0440 -o root -g root "$tmp" "$RULE"
visudo -c >/dev/null
echo "Done: the dashboard can now install the Pi's updates and restart the Pi (Raspberry Pi > Updates)."
