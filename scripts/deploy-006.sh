#!/usr/bin/env bash
# Run from Git Bash. Only the non-secret migration is sent in the SSH command.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
server=${1:?Supply the SSH destination}
db=${2:?Supply the Coolify database hostname}
app=${3:?Supply the Coolify backend resource ID}
[[ $server =~ ^[a-zA-Z0-9_.@-]+$ && $server != -* && $db =~ ^[a-z0-9]+$ && $app =~ ^[a-z0-9]+$ ]] || exit 2
sql=$(base64 < db/006.sql | tr -d '\r\n')
remote=$(cat <<'REMOTE'
set -euo pipefail
image=$(docker ps --filter "name=^${app}-" --format '{{.Image}}' | head -1)
if [[ -z $image ]]; then
  image=$(docker ps --format '{{.Names}} {{.Image}}' | awk -v p="$app-" 'index($1,p)==1 {print $2; exit}')
fi
[[ $image == "$app:"* ]] || { echo 'Cannot identify running backend image.'; exit 1; }
dir=$(mktemp -d)
trap 'unset password; rm -f "$dir/006.sql"; rmdir "$dir"' EXIT
printf '%s' "$sql" | base64 -d > "$dir/006.sql"
chmod 644 "$dir/006.sql"
IFS= read -rs -p 'Enter the ensa_migration password: ' password
echo
[[ -n $password ]] || exit 1
printf '%s' "$password" | docker run --rm -i --pull never --network coolify \
  --mount "type=bind,src=$dir/006.sql,dst=/app/db/006.sql,readonly" \
  -e PGHOST="$db" "$image" node --input-type=module -e '
    import pg from "pg";
    import fs from "node:fs";
    let password="";
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) password+=chunk;
    const uri="postgresql://ensa_migration:"+encodeURIComponent(password)+"@"+process.env.PGHOST+":5432/ensa_production";
    process.env.MIGRATION_DATABASE_URL=uri;
    const db=new pg.Client({connectionString:uri,connectionTimeoutMillis:6000});
    await db.connect();
    try {
      const files=fs.readdirSync("db").filter(f=>f.endsWith(".sql")).sort();
      const applied=(await db.query("SELECT name FROM ensa.migrations ORDER BY name")).rows.map(r=>r.name);
      if(files.join()!=="001.sql,002.sql,003.sql,004.sql,005.sql,006.sql" ||
         ![files.slice(0,5).join(),files.join()].includes(applied.join())) throw Error("Unexpected migration history");
      await import("./scripts/migrate.js");
      const result=await db.query("SELECT count(*) AS total FROM ensa.role_profiles WHERE base=id");
      if(Number(result.rows[0].total)!==14) throw Error("Check role profiles");
      console.log("Verified 006.sql and 14 built-in roles.");
    } finally {await db.end()}
  '
REMOTE
)
MSYS_NO_PATHCONV=1 ssh -t "$server" "db=$db; app=$app; sql=$sql; $remote"
