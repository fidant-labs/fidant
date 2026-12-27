#!/bin/sh
# Makes an Ubuntu 24.04 server a Fidant relay. Run as root with RELAY_ID, RELAY_NAME and APP_URL set.
set -eux

need() {
  case $2 in
  *[!a-z0-9.:/-]*) ;;
  *) printf '%s\n' "$2" | grep -Eqx "$3" && return ;;
  esac
  echo "fidant-relay: $1 must match ^$3\$" >&2
  exit 1
}
need RELAY_ID "${RELAY_ID-}" '[a-z][a-z0-9]{1,15}'
need RELAY_NAME "${RELAY_NAME-}" '([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])?'
need APP_URL "${APP_URL-}" 'https://[a-z0-9.-]+'

# The same retention as the app box. The name must sort after Ubuntu's syslog.conf drop-in.
install -d /etc/systemd/journald.conf.d
cat >/etc/systemd/journald.conf.d/zz-retention.conf <<'EOF'
[Journal]
MaxRetentionSec=29day
MaxFileSec=1day
ForwardToSyslog=no
EOF
systemctl restart systemd-journald
# journald keeps the last value it reads, so a later file would undo the drop-in.
systemd-analyze cat-config systemd/journald.conf | awk '
  { sub(/^[ \t]+/, ""); sub(/[ \t]+$/, "") }
  /^\[/ { journal = ($0 == "[Journal]"); next }
  journal && /^[^#;]/ && index($0, "=") {
    key = value = $0
    sub(/[ \t]*=.*/, "", key)
    sub(/^[^=]*=[ \t]*/, "", value)
    last[key] = value
  }
  END { exit !(last["ForwardToSyslog"] == "no" && last["MaxRetentionSec"] == "29day" && last["MaxFileSec"] == "1day") }
' || {
  echo "fidant-relay: journald's last ForwardToSyslog, MaxRetentionSec and MaxFileSec must be no, 29day and 1day" >&2
  exit 1
}

export DEBIAN_FRONTEND=noninteractive
dpkg -s coturn certbot sqlite3 ufw curl logrotate >/dev/null 2>&1 || {
  # Else the package starts coturn with its default config, which has no auth.
  systemctl mask coturn
  apt-get -o DPkg::Lock::Timeout=600 update
  apt-get -o DPkg::Lock::Timeout=600 install -y coturn certbot sqlite3 ufw curl logrotate
}

private_ip=$(ip -4 -o addr show scope global | awk '{ sub("/.*", "", $4); print $4; exit }')
printf '%s\n' "$private_ip" | grep -Eqx '([0-9]{1,3}\.){3}[0-9]{1,3}'

install -d -m 755 /etc/fidant-relay
if [ ! -e /etc/fidant-relay/relay.key ]; then
  key=
  trap 'rm -f "$key"' EXIT
  trap 'exit 1' HUP INT TERM
  key=$(mktemp /etc/fidant-relay/relay.key.XXXXXX)
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$key"
  mv "$key" /etc/fidant-relay/relay.key
  trap - EXIT HUP INT TERM
fi
openssl pkey -in /etc/fidant-relay/relay.key -pubout -out /etc/fidant-relay/relay.pub
chmod 644 /etc/fidant-relay/relay.pub
printf 'RELAY_ID=%s\nRELAY_NAME=%s\nAPP_URL=%s\n' "$RELAY_ID" "$RELAY_NAME" "$APP_URL" >/etc/fidant-relay/relay.env
chmod 644 /etc/fidant-relay/relay.env

install -d -m 750 -g turnserver /etc/fidant-relay/tls /var/lib/fidant-relay
# coturn reads the secrets from here; it never sees a database made after it started.
if [ ! -e /var/lib/fidant-relay/turndb ]; then
  (umask 027 && sqlite3 /var/lib/fidant-relay/turndb </usr/share/coturn/schema.sql)
  chgrp turnserver /var/lib/fidant-relay/turndb
  chmod 640 /var/lib/fidant-relay/turndb
fi

# Both writers of the config lock this file: the config's own inode changes with each rename.
(umask 077 && : >>/run/fidant-relay-conf.lock)
chmod 600 /run/fidant-relay-conf.lock
exec 9>/run/fidant-relay-conf.lock
flock -w 60 9 || { echo 'fidant-relay: the config lock is still held after 60 s' >&2; exit 1; }
external_ip=$(grep '^external-ip=' /etc/turnserver.conf || true)
tmp=
trap 'rm -f "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
tmp=$(mktemp /etc/turnserver.conf.XXXXXX)
install -m 640 -g turnserver /dev/null "$tmp"
cat >>"$tmp" <<EOF
listening-port=3478
tls-listening-port=443
min-port=49152
max-port=65535
realm=$RELAY_NAME
use-auth-secret
userdb=/var/lib/fidant-relay/turndb
cert=/etc/fidant-relay/tls/turn.crt
pkey=/etc/fidant-relay/tls/turn.key
relay-ip=$private_ip
total-quota=200
max-allocate-lifetime=600
no-dtls
no-cli
no-multicast-peers
no-tcp-relay
no-stdout-log
simple-log
# Never deny the box's own public address: relay-to-relay transfers go through it.
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=::1
denied-peer-ip=::ffff:0.0.0.0-::ffff:255.255.255.255
denied-peer-ip=64:ff9b::-64:ff9b::ffff:ffff
denied-peer-ip=2002::-2002:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
EOF
if [ -n "$external_ip" ]; then
  printf '%s\n' "$external_ip" >>"$tmp"
fi
mv "$tmp" /etc/turnserver.conf
trap - EXIT HUP INT TERM
exec 9>&-

install -d /etc/systemd/system/coturn.service.d
cat >/etc/systemd/system/coturn.service.d/online.conf <<'EOF'
[Unit]
Wants=network-online.target
After=network-online.target
EOF
# Else the package unit's fast restarts hit systemd's start limit, and nothing starts coturn again.
cat >/etc/systemd/system/coturn.service.d/restart.conf <<'EOF'
[Unit]
StartLimitIntervalSec=0
[Service]
Restart=on-failure
RestartSec=5s
EOF
# Ubuntu's unit runs coturn as turnserver with no capabilities, which can't bind 443.
cat >/etc/systemd/system/coturn.service.d/bind443.conf <<'EOF'
[Service]
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
EOF

# coturn 4.6.1 prefers a log-file in turnserver.conf, and a full log makes it try /var/tmp, /tmp, then stdout.
cat >/etc/systemd/system/coturn.service.d/log.conf <<'EOF'
[Service]
Environment=RELAY_LOG=--log-file=/dev/null
EnvironmentFile=-/run/fidant-relay-log/on
ExecStart=
ExecStart=/usr/bin/turnserver -c /etc/turnserver.conf --pidfile= $RELAY_LOG
ReadOnlyPaths=/tmp /var/tmp
StandardOutput=null
EOF
# Emptied after coturn's restart, else it writes more. The last line keeps a restart from starting 6 new days.
cat >/etc/systemd/system/fidant-relay-log.service <<'EOF'
[Unit]
Description=Log the relay's traffic for 6 days, then delete the log

[Service]
TimeoutSec=5min
ExecStartPre=/usr/bin/mount -t tmpfs -o X-mount.mkdir,size=64m,mode=750,gid=turnserver tmpfs /run/fidant-relay-log
ExecStartPre=/usr/bin/install -m 660 -g turnserver /dev/null /run/fidant-relay-log/turn.log
ExecStartPre=/bin/sh -c 'echo "RELAY_LOG=--verbose --new-log-timestamp --log-file=/run/fidant-relay-log/turn.log" >/run/fidant-relay-log/on'
ExecStartPre=-/usr/bin/systemctl try-restart coturn
ExecStart=/usr/bin/sleep 6d
ExecStopPost=-/usr/bin/rm -f /run/fidant-relay-log/on
ExecStopPost=-/usr/bin/systemctl try-restart coturn
ExecStopPost=-/usr/bin/truncate -c -s 0 /run/fidant-relay-log/turn.log
ExecStopPost=-/usr/bin/umount -l /run/fidant-relay-log
ExecStopPost=-/usr/bin/systemctl --no-block stop fidant-relay-log
EOF

# Reads a hand-out on stdin and gives coturn its secret and the previous one. No set -x: it holds them.
cat >/usr/local/bin/fidant-relay-apply-secret <<'EOF'
#!/bin/sh
set -eu
umask 077
. /etc/fidant-relay/relay.env
dir=/var/lib/fidant-relay
db=$dir/turndb
# Rolls back a journal left by a writer that died, which would make coturn refuse every allocation.
sqlite3 "$db" 'SELECT count(*) FROM turn_secret' >/dev/null
if ! secret=$(base64 -d 2>/dev/null | openssl pkeyutl -decrypt -inkey /etc/fidant-relay/relay.key \
  -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -pkeyopt rsa_mgf1_md:sha256 2>/dev/null && echo .); then
  echo 'fidant-relay: cannot open the secret' >&2
  exit 1
fi
secret=${secret%.}
case $secret in
*[!0-9a-f]*) secret= ;;
esac
if [ ${#secret} -ne 64 ]; then
  echo 'fidant-relay: not a secret' >&2
  exit 1
fi
now=$(date +%s)
current=$(cat "$dir/current" 2>/dev/null || true)
if [ "$secret" != "$current" ]; then
  if [ -n "$current" ]; then
    printf '%s\n' "$now" >"$dir/previous-since"
    mv "$dir/current" "$dir/previous"
  fi
  printf '%s\n' "$secret" >"$dir/current"
fi
if [ -e "$dir/previous" ]; then
  since=$(cat "$dir/previous-since" 2>/dev/null || true)
  case $since in
  *[!0-9]* | 0?* | ???????????*) since= ;;
  esac
  if [ -z "$since" ] || [ "$since" -gt "$now" ]; then
    since=$now
    printf '%s\n' "$now" >"$dir/previous-since"
  fi
  if [ $((now - since)) -gt 86400 ]; then
    rm -f "$dir/previous" "$dir/previous-since"
  fi
fi
wanted=$(cat "$dir/current" "$dir/previous" 2>/dev/null | LC_ALL=C sort -u)
have=$(sqlite3 "$db" "SELECT value FROM turn_secret WHERE realm='$RELAY_NAME' ORDER BY value")
# Each write makes coturn refuse new allocations until it commits, so write only a change.
if [ "$wanted" != "$have" ]; then
  {
    echo '.timeout 2000'
    echo 'BEGIN;'
    printf "DELETE FROM turn_secret WHERE realm='%s';\n" "$RELAY_NAME"
    for value in $wanted; do
      printf "INSERT INTO turn_secret(realm,value) VALUES('%s','%s');\n" "$RELAY_NAME" "$value"
    done
    echo 'COMMIT;'
  } | sqlite3 -bail "$db" 2>/dev/null || {
    echo 'fidant-relay: cannot write the secrets' >&2
    exit 1
  }
fi
EOF
chmod 700 /usr/local/bin/fidant-relay-apply-secret

# Posts relay.pub signed with the certificate's key (record 0139); only a body shaped like a hand-out goes on.
cat >/usr/local/bin/fidant-relay-secret <<'EOF'
#!/bin/sh
set -eu
if [ "${1-}" != - ]; then
  . /etc/fidant-relay/relay.env
  [ -e /etc/fidant-relay/tls/turn.key ] || exit 0
  {
    {
      { printf 'fidant-relay-key v1\n%s\n' "$RELAY_ID" && cat /etc/fidant-relay/relay.pub; } |
        openssl dgst -sha256 -sign /etc/fidant-relay/tls/turn.key | openssl base64 -A &&
        echo && cat /etc/fidant-relay/relay.pub
    } | curl -fs --max-time 10 --proto =https -H 'content-type: text/plain' --data-binary @- \
      "$APP_URL/relay-secret/$RELAY_ID" || echo '!'
  } 2>/dev/null | /usr/local/bin/fidant-relay-secret -
  exit
fi
body=$(head -c 2049; echo .)
body=${body%.}
[ ${#body} -le 2048 ] || exit 0
body=${body%'
'}
case $body in
'' | *[!A-Za-z0-9+/=]*) exit 0 ;;
esac
printf '%s\n' "$body" | LC_ALL=C grep -Eqx '[A-Za-z0-9+/]+={0,2}' || exit 0
printf '%s\n' "$body" | /usr/local/bin/fidant-relay-apply-secret
EOF
chmod 700 /usr/local/bin/fidant-relay-secret
cat >/etc/systemd/system/fidant-relay-secret.service <<'EOF'
[Unit]
Description=Fetch the relay's secret from the app

[Service]
Type=oneshot
ExecStart=/usr/local/bin/fidant-relay-secret
EOF
cat >/etc/systemd/system/fidant-relay-secret.timer <<'EOF'
[Timer]
OnActiveSec=10s
OnUnitInactiveSec=60s
AccuracySec=1s

[Install]
WantedBy=timers.target
EOF

# certbot's deploy hook, run on the first certificate and on every renewal. No set -x: it handles a key.
cat >/usr/local/bin/fidant-relay-cert-installed <<'EOF'
#!/bin/sh
set -eu
tls=/etc/fidant-relay/tls
had_cert=no
if [ -e $tls/turn.crt ]; then
  had_cert=yes
fi
new=
trap 'rm -rf "$new"' EXIT
trap 'exit 1' HUP INT TERM
new=$(mktemp -d $tls/new.XXXXXX)
install -m 640 -g turnserver /dev/null "$new/turn.key"
cat "$RENEWED_LINEAGE/privkey.pem" >"$new/turn.key"
install -m 644 /dev/null "$new/turn.crt"
cat "$RENEWED_LINEAGE/fullchain.pem" >"$new/turn.crt"
openssl pkey -pubout -in "$new/turn.key" >"$new/turn.pub"
if ! openssl x509 -pubkey -noout -in "$new/turn.crt" | cmp -s - "$new/turn.pub"; then
  echo "fidant-relay: the certificate and key in $RENEWED_LINEAGE don't match" >&2
  exit 1
fi
mv "$new/turn.key" $tls/turn.key
mv "$new/turn.crt" $tls/turn.crt
# USR2 keeps relayed transfers, but a coturn that started without a certificate opens TLS only on restart.
if [ "$had_cert" = yes ] && systemctl is-active --quiet coturn; then
  systemctl kill -s USR2 coturn
else
  systemctl try-restart coturn
fi
EOF
chmod 700 /usr/local/bin/fidant-relay-cert-installed

# Gets the first certificate. certbot keeps the hook in the renewal config, and certbot.timer renews.
cat >/usr/local/bin/fidant-relay-cert <<'EOF'
#!/bin/sh
set -eu
. /etc/fidant-relay/relay.env
if [ -d "/etc/letsencrypt/live/$RELAY_NAME" ]; then
  # certbot got the certificate, but its deploy hook never finished.
  if [ ! -e /etc/fidant-relay/tls/turn.crt ]; then
    RENEWED_LINEAGE=/etc/letsencrypt/live/$RELAY_NAME /usr/local/bin/fidant-relay-cert-installed
  fi
  exit 0
fi
# Let's Encrypt pauses a name after 1,152 failed validations, and an unresolvable name fails each one.
if [ -z "$(getent ahostsv4 "$RELAY_NAME" | awk '{ print $1; exit }')" ]; then
  exit 0
fi
exec certbot certonly --standalone --non-interactive --agree-tos --register-unsafely-without-email \
  --preferred-challenges http -d "$RELAY_NAME" --deploy-hook /usr/local/bin/fidant-relay-cert-installed
EOF
chmod 700 /usr/local/bin/fidant-relay-cert
cat >/etc/systemd/system/fidant-relay-cert.service <<'EOF'
[Unit]
Description=Get the relay's first certificate

[Service]
Type=oneshot
ExecStart=/usr/local/bin/fidant-relay-cert
EOF
# Every 15 minutes: Let's Encrypt allows 5 failed validations per host name an hour.
cat >/etc/systemd/system/fidant-relay-cert.timer <<'EOF'
[Timer]
OnActiveSec=30s
OnUnitInactiveSec=15min

[Install]
WantedBy=timers.target
EOF
# certbot logs each address that reaches port 80. By mtime: rotating a log renames it, which renews its ctime.
echo 'e /var/log/letsencrypt - - - m:29d' >/etc/tmpfiles.d/fidant-relay-letsencrypt.conf

# A public address that isn't on the box (Lightsail's NAT) reaches coturn through the relay's own name.
cat >/usr/local/bin/fidant-relay-address <<'EOF'
#!/bin/sh
set -eu
. /etc/fidant-relay/relay.env
conf=/etc/turnserver.conf
address=$(getent ahostsv4 "$RELAY_NAME" | awk '$1 !~ /^127\./ { print $1; exit }')
(umask 077 && : >>/run/fidant-relay-conf.lock)
chmod 600 /run/fidant-relay-conf.lock
exec 9>/run/fidant-relay-conf.lock
flock -w 60 9 || { echo 'fidant-relay: the config lock is still held after 60 s' >&2; exit 1; }
relay_ip=$(sed -n 's/^relay-ip=//p' $conf)
# A failed lookup changes nothing: the restart would drop every relayed transfer.
if [ -z "$address" ] || [ -z "$relay_ip" ]; then
  exit 0
fi
wanted="external-ip=$address/$relay_ip"
if ip -4 -o addr show | grep -qF " $address/"; then
  wanted=
fi
if [ "$wanted" = "$(grep '^external-ip=' $conf || true)" ]; then
  exit 0
fi
tmp=
trap 'rm -f "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
tmp=$(mktemp "$conf.XXXXXX")
install -m 640 -g turnserver /dev/null "$tmp"
grep -v '^external-ip=' $conf >>"$tmp"
if [ -n "$wanted" ]; then
  printf '%s\n' "$wanted" >>"$tmp"
fi
mv "$tmp" $conf
trap - EXIT HUP INT TERM
exec 9>&-
systemctl try-restart coturn
EOF
chmod 700 /usr/local/bin/fidant-relay-address
cat >/etc/systemd/system/fidant-relay-address.service <<'EOF'
[Unit]
Description=Keep coturn's external-ip in step with the relay's name

[Service]
Type=oneshot
ExecStart=/usr/local/bin/fidant-relay-address
EOF
cat >/etc/systemd/system/fidant-relay-address.timer <<'EOF'
[Timer]
OnActiveSec=5s
OnUnitInactiveSec=5min

[Install]
WantedBy=timers.target
EOF

# Logging off: each blocked packet would put its source address in the journal.
ufw logging off
ufw default deny incoming
ufw default allow outgoing
for rule in 22/tcp 80/tcp 443/tcp 3478/udp 49152:65535/udp; do
  ufw allow "$rule"
done
ufw --force enable

systemctl daemon-reload
systemctl unmask coturn
systemctl enable coturn
systemctl enable --now fidant-relay-secret.timer fidant-relay-cert.timer fidant-relay-address.timer

set +x
echo "fidant-relay: public key for $RELAY_ID"
cat /etc/fidant-relay/relay.pub
echo "fidant-relay: end of public key"
# Last, so a coturn that won't start still leaves the timers running and the key printed.
systemctl restart coturn
