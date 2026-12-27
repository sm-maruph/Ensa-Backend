#!/usr/bin/env bash
# Run with Git Bash. This migrates the database only, using the running Coolify image.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [[ $# != 3 || ! $1 =~ ^[a-zA-Z0-9_.@-]+$ || $1 == -* || ! $2 =~ ^[a-z0-9]+$ || ! $3 =~ ^[a-z0-9]+$ ]]; then
  echo 'Usage: bash scripts/deploy.sh USER@VPS DATABASE_CONTAINER BACKEND_RESOURCE_ID' >&2
  exit 2
fi
shopt -s nullglob
files=()
for file in db/*.sql; do
  [[ $file =~ ^db/[0-9]+\.sql$ ]] || continue
  [[ -f $file && ! -L $file && -s $file ]] || { echo "Invalid migration: $file" >&2; exit 1; }
  files+=("$file")
done
(( ${#files[@]} )) || { echo 'No numbered migrations found in db/' >&2; exit 1; }
printf 'Found %d local migration files.\n' "${#files[@]}"

remote=$(cat <<'REMOTE'
set -euo pipefail
IFS= read -r password
[[ -n $password ]] || exit 1
dir=$(mktemp -d)
trap 'unset password; rm -rf -- "$dir"' EXIT
tar -xf - -C "$dir" --no-same-owner
chmod 755 "$dir/db"
chmod 644 "$dir"/db/*.sql "$dir/scripts/migrate.js"
image=$(docker ps --format '{{.Names}} {{.Image}}' | awk -v p="$app-" 'index($1,p)==1 && !found {print $2; found=1}')
[[ $image == "$app:"* ]] || { echo 'Cannot identify running backend image.' >&2; exit 1; }
printf '%s' "$password" | docker run --rm -i --pull never --network coolify \
  --mount "type=bind,src=$dir/db,dst=/app/db,readonly" \
  --mount "type=bind,src=$dir/scripts/migrate.js,dst=/app/scripts/migrate.js,readonly" \
  -e PGHOST="$db" "$image" node --input-type=module -e '
    let password = "";
    process.stdin.setEncoding("utf8");
    for await (const part of process.stdin) password += part;
    process.env.MIGRATION_DATABASE_URL = "postgresql://ensa_migration:" +
      encodeURIComponent(password) + "@" + process.env.PGHOST + ":5432/ensa_production";
    await import("./scripts/migrate.js");
  '
REMOTE
)

# Stream SQL over SSH, avoiding command length limits and secrets in command arguments.
IFS= read -rs -p 'Enter the ensa_migration database password: ' password
printf '\n'
[[ -n $password ]] || exit 1
trap 'unset password' EXIT
{
  printf '%s\n' "$password"
  tar -cf - scripts/migrate.js "${files[@]}"
} | MSYS_NO_PATHCONV=1 ssh -T "$1" "db=$2 app=$3 bash -c \"\$(echo $(printf '%s' "$remote" | base64 | tr -d '\r\n') | base64 -d)\""
