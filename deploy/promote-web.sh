#!/bin/sh
# GitHub can finish the deploy job before its branch protection sees the result.
set -eu

revision=${1:-}
if [ "${#revision}" -ne 40 ] || ! printf '%s\n' "$revision" | grep -Eq '^[a-f0-9]{40}$'; then
  printf '%s\n' 'A full release SHA is required.' >&2
  exit 1
fi

pending='^(Required status check "[^"]+" (is in progress|is expected)|[0-9]+ of [0-9]+ required status checks are expected)\.[[:space:]]*$'
for delay in 0 5 10 20 30 30; do
  if [ "$delay" -ne 0 ]; then
    sleep "$delay"
  fi
  if output=$(git push origin "$revision:refs/heads/production" 2>&1); then
    printf '%s\n' "$output"
    exit 0
  fi
  printf '%s\n' "$output" >&2
  if ! printf '%s\n' "$output" | grep -Fq 'GH006: Protected branch update failed for refs/heads/production.'; then
    exit 1
  fi
  reasons=$(printf '%s\n' "$output" | sed -n 's/^remote:[[:space:]]*-[[:space:]]*//p')
  if [ -z "$reasons" ] || printf '%s\n' "$reasons" | grep -Evq "$pending"; then
    exit 1
  fi
done

printf '%s\n' 'GitHub required checks did not settle in time for web promotion.' >&2
exit 1
