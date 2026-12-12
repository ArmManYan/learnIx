#!/usr/bin/env bash
# Fail if prisma/migrations and schema.prisma disagree. `prisma migrate diff
# --script` prints the SQL that would reconcile them; an in-sync pair prints
# only an "empty migration" comment.
set -euo pipefail

drift="$(pnpm --silent db:drift)"
echo "$drift"

if [ -n "$(echo "$drift" | grep -v '^-- This is an empty migration' | tr -d '[:space:]')" ]; then
  echo "schema.prisma and prisma/migrations disagree (SQL above reconciles them)."
  exit 1
fi
