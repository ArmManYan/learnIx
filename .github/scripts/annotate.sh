#!/usr/bin/env bash
# Run a command; if it fails, surface the tail of its output as a GitHub
# error annotation, so the failure is readable on the PR page (and through the
# public API) without opening the raw job log.
#
#   .github/scripts/annotate.sh "Typecheck" pnpm typecheck
set -uo pipefail

title="$1"
shift

log="$(mktemp)"
"$@" 2>&1 | tee "$log"
status=${PIPESTATUS[0]}

if [ "$status" -ne 0 ]; then
  # Annotation messages are one line; GitHub decodes %0A back to newlines.
  body="$(tail -n 200 "$log" | sed -e 's/%/%25/g' -e 's/\r//g' | sed ':a;N;$!ba;s/\n/%0A/g')"
  echo "::error title=${title} failed (exit ${status})::${body}"
fi

rm -f "$log"
exit "$status"
