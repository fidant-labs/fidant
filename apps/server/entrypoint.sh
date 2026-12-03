#!/bin/sh
set -eu
umask 077
if [ "${RELAY_MASTER+set}" != set ]; then
  echo "RELAY_MASTER is not set, and the server would make a master of its own" >&2
  exit 1
fi
printf '%s\n' "$RELAY_MASTER" >"$RELAY_MASTER_FILE"
unset RELAY_MASTER
if [ "${SLACK_SIGNING_SECRET+set}" = set ] && [ -n "${SLACK_SIGNING_SECRET_FILE-}" ]; then
  printf '%s\n' "$SLACK_SIGNING_SECRET" >"$SLACK_SIGNING_SECRET_FILE"
fi
unset SLACK_SIGNING_SECRET
if [ "${SLACK_TARGET_KEY+set}" = set ] && [ -n "${SLACK_TARGET_KEY_FILE-}" ]; then
  printf '%s\n' "$SLACK_TARGET_KEY" >"$SLACK_TARGET_KEY_FILE"
fi
unset SLACK_TARGET_KEY
if [ "${SLACK_CLIENT_SECRET+set}" = set ] && [ -n "${SLACK_CLIENT_SECRET_FILE-}" ]; then
  printf '%s\n' "$SLACK_CLIENT_SECRET" >"$SLACK_CLIENT_SECRET_FILE"
fi
unset SLACK_CLIENT_SECRET
exec "$@"
