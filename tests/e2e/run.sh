#!/usr/bin/env bash
# Testes de ponta a ponta do freelaSinop (navegador de verdade + Postgres local com o schema.sql).
# Uso: bash tests/e2e/run.sh            (todos os roteiros, desktop e celular)
#      E2E_SO=trabalhador bash tests/e2e/run.sh   (só roteiros cujo nome contém o texto)
#      E2E_MANTER=1 ...  deixa o Postgres e o servidor no ar no fim (porta em E2E_PORT, padrão 8787)
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$AQUI/../.." && pwd)"
PGBIN=/usr/lib/postgresql/16/bin
DATA=/tmp/freelasinop-e2e-pg
export E2E_PGPORT="${E2E_PGPORT:-54339}"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then RUN_AS=(su postgres -s /bin/bash -c); fi
run() { if [ ${#RUN_AS[@]} -gt 0 ]; then "${RUN_AS[@]}" "$*"; else bash -c "$*"; fi; }

parar() { run "$PGBIN/pg_ctl -D $DATA -m immediate stop" >/dev/null 2>&1 || true; rm -rf "$DATA"; }
if [ "${E2E_MANTER:-}" = "" ]; then trap parar EXIT; fi
parar
mkdir -p "$DATA"; [ "$(id -u)" = "0" ] && chown postgres "$DATA"
run "$PGBIN/initdb -D $DATA -U postgres -A trust >/dev/null"
# Supabase roda em UTC.
run "$PGBIN/pg_ctl -D $DATA -o '-p $E2E_PGPORT -k /tmp -c timezone=UTC -c max_connections=200' -l $DATA/log.txt start -w >/dev/null"

PSQL="psql -X -q -v ON_ERROR_STOP=1 -h /tmp -p $E2E_PGPORT -U postgres -d postgres"
echo "== stubs do Supabase"
$PSQL <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text unique, senha text, confirmado boolean not null default true);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema public, storage to anon, authenticated, service_role;
SQL
echo "== schema.sql"
cp "$RAIZ/supabase/schema.sql" /tmp/freelasinop-e2e-schema.sql; chmod 644 /tmp/freelasinop-e2e-schema.sql
$PSQL -f /tmp/freelasinop-e2e-schema.sql 2>&1 | grep -v NOTICE || true
$PSQL -c "select 1" >/dev/null
# campanha de lançamento (contatos grátis) desligada: os testes conferem os preços normais
$PSQL -c 'create or replace function public._campanha_vagas() returns int language sql immutable as $$ select 0 $$;' >/dev/null
$PSQL -c "create or replace function public._contatos_gratis_ate() returns date language sql immutable as \$\$ select date '2000-01-01' \$\$;" >/dev/null

echo "== navegador"
export NODE_PATH=/opt/npm-tools/node_modules
# faz o page/context.route valer também para as requisições do service worker
export PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1
cd "$RAIZ"
node "$AQUI/test.mjs"
