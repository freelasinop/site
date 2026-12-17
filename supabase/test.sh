#!/usr/bin/env bash
# Testa o schema.sql num Postgres 16 local temporário com stubs mínimos do Supabase.
# Uso: bash supabase/test.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PGBIN=/usr/lib/postgresql/16/bin
DATA=/tmp/freelasinop-pgtest
PORT=54329
RUN_AS=()
if [ "$(id -u)" = "0" ]; then RUN_AS=(su postgres -s /bin/bash -c); fi
run() { if [ ${#RUN_AS[@]} -gt 0 ]; then "${RUN_AS[@]}" "$*"; else bash -c "$*"; fi; }

cleanup() { run "$PGBIN/pg_ctl -D $DATA -m immediate stop" >/dev/null 2>&1 || true; rm -rf "$DATA"; }
trap cleanup EXIT
cleanup
mkdir -p "$DATA"; [ "$(id -u)" = "0" ] && chown postgres "$DATA"
run "$PGBIN/initdb -D $DATA -U postgres -A trust >/dev/null"
run "$PGBIN/pg_ctl -D $DATA -o '-p $PORT -k /tmp' -l $DATA/log.txt start -w >/dev/null"

cp "$DIR/schema.sql" /tmp/freelasinop-schema.sql; chmod 644 /tmp/freelasinop-schema.sql
PSQL="psql -X -q -v ON_ERROR_STOP=1 -h /tmp -p $PORT -U postgres -d postgres"

echo "== stubs do Supabase"
$PSQL <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text);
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

echo "== aplicando schema.sql (1ª vez)"
$PSQL -f /tmp/freelasinop-schema.sql 2>&1 | grep -v NOTICE || true
$PSQL -c "select 1" >/dev/null
echo "== aplicando schema.sql (2ª vez, idempotência)"
$PSQL -f /tmp/freelasinop-schema.sql 2>&1 | grep -v NOTICE || true
# conferir que as duas aplicações não deram erro
$PSQL -v ON_ERROR_STOP=1 -f /tmp/freelasinop-schema.sql >/dev/null 2>/tmp/freelasinop-err.txt || { cat /tmp/freelasinop-err.txt; exit 1; }
# campanha de lançamento (contatos grátis) desligada nos testes gerais; testada à parte no fim
$PSQL -c 'create or replace function public._campanha_vagas() returns int language sql immutable as $$ select 0 $$;' >/dev/null
$PSQL -c "create or replace function public._contatos_gratis_ate() returns date language sql immutable as \$\$ select date '2000-01-01' \$\$;" >/dev/null

echo "== roteiro de testes"
$PSQL <<'SQL' 2>&1 | tee /tmp/freelasinop-test.txt
\set W1 '11111111-1111-1111-1111-111111111111'
\set C1 '22222222-2222-2222-2222-222222222222'
\set AD '33333333-3333-3333-3333-333333333333'
\set W2 '44444444-4444-4444-4444-444444444444'
insert into auth.users values (:'W1','w1@t.com'), (:'C1','c1@t.com'), (:'AD','ad@t.com'), (:'W2','w2@t.com');
insert into profiles (id, tipo) values (:'AD', 'admin');

-- helper para esperar erro
create function pg_temp.espera_erro(sql text, trecho text) returns void language plpgsql as $f$
begin
  begin execute sql;
  exception when others then
    if position(trecho in sqlerrm) = 0 then raise exception 'Erro inesperado: % (esperado: %)', sqlerrm, trecho; end if;
    raise notice 'ok (rejeitado): %', sqlerrm; return;
  end;
  raise exception 'FALHOU: deveria rejeitar: %', sql;
end $f$;
grant execute on function pg_temp.espera_erro(text, text) to authenticated, anon;

\echo '-- trabalhador: cadastro'
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select (definir_tipo('trabalhador'))->>'tipo' = 'trabalhador' as ok \gset
\if :ok \else \echo 'FALHOU definir_tipo' \q \endif
select pg_temp.espera_erro($$select salvar_trabalhador('{"nome":"João Pereira","nascimento":"1999-03-12","foto_path":"x/f.jpg","whatsapp":"(66) 99999-1111","cpf":"123.456.789-00","rua":"Rua A","numero":"1","bairro":"Centro","cidade":"Sinop-MT","apresentacao":"Servente de obra há 3 anos.","lgpd":true}')$$, 'CPF inválido');
select pg_temp.espera_erro($$select salvar_trabalhador('{"nome":"João Pereira","nascimento":"2015-03-12","foto_path":"x/f.jpg","whatsapp":"(66) 99999-1111","cpf":"529.982.247-25","rua":"Rua A","numero":"1","bairro":"Centro","cidade":"Sinop-MT","apresentacao":"Servente de obra há 3 anos.","lgpd":true}')$$, 'maiores de 18');
select pg_temp.espera_erro($$select salvar_trabalhador('{"nome":"João Pereira","nascimento":"1999-03-12","foto_path":"x/f.jpg","whatsapp":"(66) 99999-1111","cpf":"529.982.247-25","rua":"Rua A","numero":"1","bairro":"Centro","cidade":"Sinop-MT","apresentacao":"Servente de obra há 3 anos.","lgpd":false}')$$, 'aceitar os termos');
select pg_temp.espera_erro($$select salvar_trabalhador('{"nome":"João Pereira","nascimento":"1999-03-12","foto_path":"x/f.jpg","whatsapp":"(66) 99999-1111","cpf":"529.982.247-25","rua":"Rua A","numero":"1","bairro":"Centro","cidade":"Sinop-MT","apresentacao":"Pedreiro experiente","lgpd":true}')$$, 'entre 3 e 200');
select (salvar_trabalhador('{"nome":"João Pereira","nascimento":"1999-03-12","foto_path":"x/f.jpg","whatsapp":"(66) 99999-1111","cpf":"529.982.247-25","rua":"Rua A","numero":"1","bairro":"Jardim Botânico","cidade":"Sinop-MT","apresentacao":"Servente de obra há 3 anos, sei fazer massa e carregar laje.","lgpd":true}'))->>'cpf' = '52998224725' as ok \gset
\if :ok \echo 'ok cadastro trabalhador' \else \echo 'FALHOU cadastro trabalhador' \q \endif
select count(*) = 1 as ok from trabalhadores \gset
\if :ok \echo 'ok trabalhador vê a própria linha' \else \echo 'FALHOU RLS trabalhador' \q \endif
reset role;

select (select file_size_limit from storage.buckets where id = 'fotos') = 8388608
   and not (select 'application/pdf' = any(allowed_mime_types) from storage.buckets where id = 'fotos')
   and (select 'application/pdf' = any(allowed_mime_types) from storage.buckets where id = 'provas') as ok \gset
\if :ok \echo 'ok limites de upload no servidor (8 MB, só imagem/PDF)' \else \echo 'FALHOU limites do storage' \q \endif
\echo '-- contratante: cadastro e vaga'
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select definir_tipo('contratante');
select pg_temp.espera_erro($$select salvar_contratante('{"tipo_doc":"pj","nome":"Construtora Teste","documento":"11.222.333/0001-00","whatsapp":"66999000001","lgpd":true}')$$, 'CNPJ inválido');
select salvar_contratante('{"tipo_doc":"pj","nome":"Construtora Teste","documento":"11.222.333/0001-81","responsavel":"Ana","whatsapp":"(66) 99900-0001","endereco":"Av. X, 1","lgpd":true}');
select preco_contato() = 20 as ok \gset
\if :ok \echo 'ok preço do contato = 20 (sem desconto no 1º)' \else \echo 'FALHOU preço 20' \q \endif
select (criar_vaga(jsonb_build_object('funcao','Servente de obra','dias',jsonb_build_array(public.hoje()+1,public.hoje()+2),
  'valor_diaria',150,'hora_inicio','07:00','hora_fim','17:00','endereco','Av. das Indústrias, 1200','bairro','Setor Industrial',
  'lat',-11.86,'lng',-55.50,'qtd',2,'pagamento','PIX no fim do dia','extras',jsonb_build_array('EPI fornecido'),'info','Levar bota')))->>'id' as vaga1 \gset
select count(*) = 0 as ok from trabalhadores \gset
\if :ok \echo 'ok contratante NÃO lê trabalhadores' \else \echo 'FALHOU RLS: contratante leu trabalhadores' \q \endif
select count(*) = 0 as ok from candidaturas \gset
\if :ok \echo 'ok contratante NÃO lê candidaturas direto' \else \echo 'FALHOU RLS candidaturas' \q \endif
reset role;

\echo '-- trabalhador: vagas e candidatura'
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select count(*) = 1 as ok from vagas_disponiveis(array[public.hoje()+1]) \gset
\if :ok \echo 'ok vagas_disponiveis' \else \echo 'FALHOU vagas_disponiveis' \q \endif
select count(*) = 1 and min((x->>'dist_km')::numeric) < 2 as ok from vagas_disponiveis(array[public.hoje()+1], -11.865, -55.505, 10) x \gset
\if :ok \echo 'ok raio 10 km com distância' \else \echo 'FALHOU raio 10 km' \q \endif
select count(*) = 0 as ok from vagas_disponiveis(array[public.hoje()+1], -12.5, -55.5, 10) \gset
\if :ok \echo 'ok vaga fora do raio some' \else \echo 'FALHOU filtro de raio' \q \endif
select (candidatar(:'vaga1', array[public.hoje()+1, public.hoje()+2]))->>'id' as cand1 \gset
select count(*) = 0 as ok from vagas_disponiveis(array[public.hoje()+1]) \gset
\if :ok \echo 'ok vaga some depois de candidatar' \else \echo 'FALHOU vaga ainda aparece' \q \endif
select dispensar_vaga(:'vaga1');
select vagas_dispensadas_qtd() = 1 as ok \gset
\if :ok \echo 'ok não tenho interesse grava' \else \echo 'FALHOU dispensar_vaga' \q \endif
select dispensar_vaga(:'vaga1', true);
select vagas_dispensadas_qtd() = 0 as ok \gset
\if :ok \echo 'ok desfazer não tenho interesse' \else \echo 'FALHOU desfazer dispensa' \q \endif
select dispensar_vaga(:'vaga1');
select recuperar_vagas_dispensadas() = 1 as ok \gset
\if :ok \echo 'ok mostrar de novo as dispensadas' \else \echo 'FALHOU recuperar dispensadas' \q \endif
select pg_temp.espera_erro($$select count(*) from vagas_dispensadas$$, 'permission denied');
reset role;

\echo '-- contratante: candidatos e liberação'
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select (x->>'whatsapp') is null and x->>'nome' = 'João P.' and x ? 'idade' and not x ? 'cpf' as ok from candidatos_da_vaga(:'vaga1') x \gset
\if :ok \echo 'ok candidato sem whatsapp e nome abreviado antes de pagar' \else \echo 'FALHOU privacidade candidato' \q \endif
select r->>'status' = 'pagamento' and (r->>'valor')::numeric = 20 as ok, r->>'pagamento_id' as pag1
  from solicitar_liberacao(:'cand1', false) r \gset
\if :ok \echo 'ok pagamento pendente de 20' \else \echo 'FALHOU solicitar_liberacao' \q \endif
select pg_temp.espera_erro(format('select confirmar_pagamento(%L)', :'pag1'), 'restrito');
select count(*) = 1 as ok from pagamentos where status = 'pendente' \gset
\if :ok \echo 'ok contratante lê seus pagamentos' \else \echo 'FALHOU RLS pagamentos' \q \endif
reset role;

\echo '-- admin confirma pagamento'
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select (confirmar_pagamento(:'pag1'))->>'status' = 'pago' as ok \gset
\if :ok \echo 'ok pagamento confirmado' \else \echo 'FALHOU confirmar_pagamento' \q \endif
reset role;
select (select status from candidaturas where id = :'cand1') = 'liberada' as ok \gset
\if :ok \echo 'ok candidatura liberada' \else \echo 'FALHOU liberação' \q \endif

select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select preco_contato() = 20 as ok \gset
\if :ok \echo 'ok preço passa a 20' \else \echo 'FALHOU preço 20' \q \endif
select (x->>'whatsapp') = '66999991111' and x->>'nome' = 'João Pereira' as ok from candidatos_da_vaga(:'vaga1') x \gset
\if :ok \echo 'ok whatsapp visível após liberar' \else \echo 'FALHOU whatsapp após liberar' \q \endif
reset role;

\echo '-- trabalhador confirma, faz check-in'
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select (x->>'contratante_whatsapp') = '66999000001' as ok from minhas_candidaturas() x \gset
\if :ok \echo 'ok trabalhador vê whatsapp do contratante' \else \echo 'FALHOU minhas_candidaturas' \q \endif
select confirmar_presenca(:'cand1');
select pg_temp.espera_erro(format('select fazer_checkin(%L, -11.86, -55.50, null)', :'cand1'), '3 horas antes');
reset role;
update candidaturas set dias = array[public.hoje()-1] where id = :'cand1';
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select fazer_checkin(%L, -11.86, -55.50, null, null, %L)', :'cand1', '000000'), 'não confere');
select (fazer_checkin(:'cand1', -11.8601, -55.5001, 'w1/ck.jpg'))->>'checkin_dist_m' is not null as ok \gset
\if :ok \echo 'ok check-in com distância' \else \echo 'FALHOU check-in' \q \endif
reset role;
update candidaturas set dias = array[public.hoje()+1, public.hoje()+2] where id = :'cand1';
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select dias_ocupados() = array[public.hoje()+1, public.hoje()+2] as ok \gset
\if :ok \echo 'ok dias ocupados' \else \echo 'FALHOU dias_ocupados' \q \endif
reset role;

\echo '-- contratante pede crédito (faltou); trabalhador contesta; admin decide presença'
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select pedir_credito(%L, %L, %L, null)', :'cand1', 'faltou', 'Não apareceu no serviço.'), 'depois do horário');
reset role;
update candidaturas set dias = array[public.hoje()-1] where id = :'cand1';
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select pedir_credito(:'cand1', 'faltou', 'Não apareceu no serviço.', null);
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select responder_ocorrencia(%L, %L, %L, null)', :'cand1', 'contestou', 'curto'), 'mínimo 10');
select responder_ocorrencia(:'cand1', 'contestou', 'Cheguei às 6h58 e fui mandado embora às 9h.', array['w1/prova.jpg']);
select (x->'ocorrencia'->>'trabalhador_resposta') = 'contestou' as ok from minhas_candidaturas() x where x->>'id' = :'cand1' \gset
\if :ok \echo 'ok trabalhador vê a ocorrência' \else \echo 'FALHOU ocorrência em minhas_candidaturas' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select count(*) = 1 as ok from admin_ocorrencias() \gset
\if :ok \echo 'ok admin vê ocorrência' \else \echo 'FALHOU admin_ocorrencias' \q \endif
select resolver_ocorrencia((select (x->>'id')::uuid from admin_ocorrencias() x limit 1), 'presenca_comprovada', 'check-in confere');
reset role;
select (select status from candidaturas where id = :'cand1') = 'concluida'
   and (select status from contratantes where id = :'C1') = 'advertida'
   and (select faltas from trabalhadores where id = :'W1') = 0
   and (select credito from contratantes where id = :'C1') = 0 as ok \gset
\if :ok \echo 'ok presença comprovada: sem crédito, contratante advertida' \else \echo 'FALHOU resolver_ocorrencia' \q \endif

\echo '-- avaliações às cegas'
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select avaliar(%L, 4, null, null)', :'cand1'), 'pelo menos um motivo');
select avaliar(:'cand1', 4, array['Passou do horário combinado'], 'ok');
reset role;
select (select n_avaliacoes from contratantes where id = :'C1') = 0 as ok \gset
\if :ok \echo 'ok nota ainda não aplicada (às cegas)' \else \echo 'FALHOU às cegas' \q \endif
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select avaliar(:'cand1', 5, null, null);
reset role;
select (select n_avaliacoes from contratantes where id = :'C1') = 1 and (select nota from contratantes where id = :'C1') = 4
   and (select n_avaliacoes from trabalhadores where id = :'W1') = 1 as ok \gset
\if :ok \echo 'ok notas aplicadas após os dois avaliarem' \else \echo 'FALHOU aplicar notas' \q \endif
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select r->'itens'->0->>'nome' = 'Construtora Teste' and (r->'itens'->0->>'estrelas')::int = 5 as ok from avaliacoes_recebidas(:'cand1', 'candidatura') r \gset
\if :ok \echo 'ok contratante vê as avaliações do candidato (empresa aparece pelo nome)' \else \echo 'FALHOU avaliacoes_recebidas candidatura' \q \endif
select r->'itens'->0->>'nome' = 'João' and r->'itens'->0->>'comentario' = 'ok' and r->'itens'->0->'motivos' ? 'Passou do horário combinado' as ok
  from avaliacoes_recebidas(null, 'eu') r \gset
\if :ok \echo 'ok contratante vê as avaliações que recebeu (nome, motivo, comentário)' \else \echo 'FALHOU avaliacoes_recebidas eu' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select jsonb_array_length(r->'itens') = 1 as ok from avaliacoes_recebidas(:'vaga1', 'vaga') r \gset
\if :ok \echo 'ok trabalhador vê as avaliações do contratante' \else \echo 'FALHOU avaliacoes_recebidas vaga' \q \endif
select pg_temp.espera_erro(format('select avaliacoes_recebidas(%L, %L)', :'cand1', 'candidatura'), 'Não encontrado');
reset role;

\echo '-- plano mensal e desistência'
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select r->>'pagamento_id' as pagp, (r->>'valor')::numeric = 200 as ok from assinar_plano() r \gset
\if :ok \echo 'ok cobrança do plano 200' \else \echo 'FALHOU assinar_plano' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select confirmar_pagamento(:'pagp');
reset role;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select preco_contato() = 0 as ok \gset
\if :ok \echo 'ok plano ativo: contato grátis' \else \echo 'FALHOU plano ativo' \q \endif
select (criar_vaga(jsonb_build_object('funcao','Ajudante','dias',jsonb_build_array(public.hoje()+3),'valor_diaria',140,
  'endereco','Rua B, 2','bairro','Centro','lat',-11.87,'lng',-55.51)))->>'id' as vaga2 \gset
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select (candidatar(:'vaga2', array[public.hoje()+3]))->>'id' as cand2 \gset
reset role;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select (solicitar_liberacao(:'cand2', false))->>'status' = 'liberada' as ok \gset
\if :ok \echo 'ok plano libera direto' \else \echo 'FALHOU liberação no plano' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select desistir(:'cand2');
reset role;
select (select desconto_prox from contratantes where id = :'C1') = 20 as ok \gset
\if :ok \echo 'ok desistência no plano: desconto de 20' \else \echo 'FALHOU desconto_prox' \q \endif

\echo '-- cancelar a renovação mantém o plano até plano_ate'
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select (cancelar_plano())->>'plano_renovar' = 'false' and preco_contato() = 0 as ok \gset
\if :ok \echo 'ok plano continua valendo depois de cancelar a renovação' \else \echo 'FALHOU cancelar_plano' \q \endif
reset role;
update contratantes set plano_ate = public.hoje() - 1 where id = :'C1';
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select preco_contato() > 0 as ok \gset
\if :ok \echo 'ok plano vencido volta a cobrar' \else \echo 'FALHOU plano vencido' \q \endif
reset role;

\echo '-- crédito no avulso e limites'
update contratantes set plano = 'avulso' where id = :'C1';
select (select credito from contratantes where id = :'C1') = 0 as ok \gset
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select (criar_vaga(jsonb_build_object('funcao','Servente','dias',jsonb_build_array(public.hoje()+4),'valor_diaria',150,
  'endereco','Rua C, 3','bairro','Centro','lat',-11.87,'lng',-55.51)))->>'id' as vaga3 \gset
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select (candidatar(:'vaga3', array[public.hoje()+4]))->>'id' as cand3 \gset
reset role;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select r->>'pagamento_id' as pag3 from solicitar_liberacao(:'cand3', false) r \gset
reset role;
select set_config('request.jwt.claim.sub', '', false) as _sc \gset
select confirmar_pagamento(:'pag3');   -- sem usuário (como service_role/webhook)
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select desistir(:'cand3');
reset role;
select (select credito from contratantes where id = :'C1') = 20 as ok \gset
\if :ok \echo 'ok desistência no avulso: crédito de 20' \else \echo 'FALHOU crédito' \q \endif
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select criar_vaga(jsonb_build_object('funcao','V'||g,'dias',jsonb_build_array(public.hoje()+5),'valor_diaria',100,
  'endereco','Rua D','bairro','Centro','lat',-11.87,'lng',-55.51)) from generate_series(1,2) g;
select pg_temp.espera_erro($$select criar_vaga(jsonb_build_object('funcao','Excedente','dias',jsonb_build_array(public.hoje()+5),'valor_diaria',100,'endereco','Rua D','bairro','Centro','lat',-11.87,'lng',-55.51))$$, 'Limite de 5');
select count(*) >= 5 as ok from minhas_vagas() \gset
\if :ok \echo 'ok minhas_vagas' \else \echo 'FALHOU minhas_vagas' \q \endif
select count(*) >= 3 as ok from meus_pagamentos() \gset
\if :ok \echo 'ok meus_pagamentos' \else \echo 'FALHOU meus_pagamentos' \q \endif
reset role;

\echo '-- falta não contestada vira strike (processar_pendencias)'
select set_config('request.jwt.claim.sub', :'W2', false) as _sc \gset
set role authenticated;
select definir_tipo('trabalhador');
select salvar_trabalhador('{"nome":"Maria Souza","nascimento":"1990-01-01","foto_path":"y/f.jpg","whatsapp":"66999992222","cpf":"935.411.347-80","rua":"Rua B","numero":"2","bairro":"Centro","cidade":"Sinop-MT","apresentacao":"Faço limpeza pós-obra.","lgpd":true}');
select count(*) = 1 as ok from trabalhadores \gset
\if :ok \echo 'ok W2 vê só a própria linha' \else \echo 'FALHOU RLS W2' \q \endif
select (candidatar(:'vaga1', array[public.hoje()+1]))->>'id' as cand4 \gset
reset role;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select solicitar_liberacao(:'cand4', true);  -- usa o crédito de 20
reset role;
select (select credito from contratantes where id = :'C1') = 0 and (select status from candidaturas where id = :'cand4') = 'liberada' as ok \gset
\if :ok \echo 'ok liberação com crédito' \else \echo 'FALHOU crédito na liberação' \q \endif
select set_config('request.jwt.claim.sub', :'W2', false) as _sc \gset
set role authenticated;
select confirmar_presenca(:'cand4');
reset role;
update candidaturas set dias = array[public.hoje()-1] where id = :'cand4';
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select pedir_credito(:'cand4', 'faltou', 'Não apareceu e não avisou.', null);
reset role;
update ocorrencias set created_at = now() - interval '49 hours' where candidatura_id = :'cand4';
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select processar_pendencias();
select jsonb_array_length(admin_usuarios()->'trabalhadores') = 2 as ok \gset
\if :ok \echo 'ok admin_usuarios' \else \echo 'FALHOU admin_usuarios' \q \endif
select count(*) = 0 as ok from admin_pagamentos_pendentes() \gset
\if :ok \echo 'ok admin_pagamentos_pendentes' \else \echo 'FALHOU admin_pagamentos_pendentes' \q \endif
reset role;
select (select strikes from trabalhadores where id = :'W2') = 1 and (select suspenso_ate from trabalhadores where id = :'W2') > now()
   and (select credito from contratantes where id = :'C1') = 20 and (select status from candidaturas where id = :'cand4') = 'falta' as ok \gset
\if :ok \echo 'ok sem resposta em 48 h: falta, suspensão de 7 dias e crédito de volta' \else \echo 'FALHOU falta automática' \q \endif
select set_config('request.jwt.claim.sub', :'W2', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro('select * from vagas_disponiveis(array[public.hoje()+1])', 'suspensa');
reset role;

select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select confirmar_pagamento(%L)', :'pag1'), 'já foi confirmado');
select (x->>'trabalhador_nome') is not null and (x->>'funcao') is not null and x ? 'checkin_dist_m' as ok from admin_ocorrencias() x limit 1 \gset
\if :ok \echo 'ok admin_ocorrencias campos planos' \else \echo 'FALHOU campos admin_ocorrencias' \endif
select (admin_usuarios()->'trabalhadores'->0->>'situacao') is not null as ok \gset
\if :ok \echo 'ok situacao em admin_usuarios' \else \echo 'FALHOU situacao' \endif
reset role;
\echo '-- lgpd_aceite e check-in sem localização'
insert into auth.users values ('55555555-5555-5555-5555-555555555555','w3@t.com');
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555555', false) as _sc \gset
set role authenticated;
select definir_tipo('trabalhador');
select (salvar_trabalhador('{"nome":"Rafa Lima","nascimento":"1985-05-05","foto_path":"z/f.jpg","whatsapp":"66999993333","cpf":"39053344705","cep":"78550000","rua":"Rua E","numero":"5","bairro":"Centro","cidade":"Sinop-MT","apresentacao":"Pedreiro com experiência.","lgpd_aceite":true,"lgpd_aceite_em":null,"extra_desconhecida":1}'))->>'lgpd_aceite_em' is not null as ok \gset
\if :ok \echo 'ok lgpd_aceite' \else \echo 'FALHOU lgpd_aceite' \endif
select (candidatar(:'vaga1', array[public.hoje()+2]))->>'id' as cand5 \gset
reset role;
update candidaturas set status='confirmada' where id = :'cand5';
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555555', false) as _sc \gset
set role authenticated;
reset role;
update candidaturas set dias = array[public.hoje()-1] where id = :'cand5';
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555555', false) as _sc \gset
set role authenticated;
select (r->>'checkin_em') is not null and (r->>'checkin_dist_m') is null as ok from fazer_checkin(:'cand5', null, null, null) r \gset
\if :ok \echo 'ok check-in sem localização' \else \echo 'FALHOU check-in sem GPS' \endif
reset role;

\set C2 '66666666-6666-6666-6666-666666666666'
\set W3 '55555555-5555-5555-5555-555555555555'
\echo '-- troca de perfil (trabalhar e contratar na mesma conta)'
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select (r->>'tipo') = 'contratante' and (r->'dados') = 'null'::jsonb and (r->>'tem_trabalhador')::boolean as ok from definir_tipo('contratante') r \gset
\if :ok \echo 'ok trocou para contratante' \else \echo 'FALHOU troca de perfil' \q \endif
select salvar_contratante('{"tipo_doc":"pf","nome":"João Pereira","documento":"529.982.247-25","whatsapp":"66999991111","endereco":"Rua A, 1","logo_path":"w1/logo.png","lgpd":true}');
select (criar_vaga(jsonb_build_object('funcao','Ajudante de mudança','dias',jsonb_build_array(public.hoje()+9),'valor_diaria',120,
  'endereco','Rua A, 1','bairro','Centro','lat',-11.86,'lng',-55.50)))->>'id' as vagaw \gset
select pg_temp.espera_erro($$select criar_vaga(jsonb_build_object('funcao','Sem mapa','dias',jsonb_build_array(public.hoje()+9),'valor_diaria',120,'endereco','Rua A','bairro','Centro'))$$, 'mapa');
select (r->>'tipo') = 'trabalhador' and (r->'dados'->>'nome') = 'João Pereira' as ok from definir_tipo('trabalhador') r \gset
\if :ok \echo 'ok voltou para trabalhador com cadastro mantido' \else \echo 'FALHOU voltar perfil' \q \endif
select pg_temp.espera_erro(format('select candidatar(%L, array[public.hoje()+9])', :'vagaw'), 'própria vaga');
select count(*) = 1 as ok from vagas_disponiveis(array[public.hoje()+9]) x where x->>'id' = :'vagaw' and (x->>'minha')::boolean \gset
\if :ok \echo 'ok vê a própria vaga marcada como sua (sem poder se candidatar)' \else \echo 'FALHOU própria vaga na lista' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro($$select definir_tipo('contratante')$$, 'moderação');
reset role;

\echo '-- situação 1: liberou, pagou e a pessoa sumiu (sem resposta)'
insert into auth.users values (:'C2','c2@t.com');
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select definir_tipo('contratante');
select salvar_contratante('{"tipo_doc":"pj","nome":"Loja Dois","documento":"11.444.777/0001-61","whatsapp":"66999000002","endereco":"Av. Y, 2","lgpd":true}');
select (criar_vaga(jsonb_build_object('funcao','Repositor','dias',jsonb_build_array(public.hoje()+6),'valor_diaria',130,
  'endereco','Av. Y, 2','bairro','Centro','lat',-11.86,'lng',-55.50)))->>'id' as vaga5 \gset
select (criar_vaga(jsonb_build_object('funcao','Carga','dias',jsonb_build_array(public.hoje()+7),'valor_diaria',130,
  'endereco','Av. Y, 2','bairro','Centro','lat',-11.86,'lng',-55.50)))->>'id' as vaga6 \gset
select (criar_vaga(jsonb_build_object('funcao','Garçom','dias',jsonb_build_array(public.hoje()+8),'valor_diaria',130,
  'endereco','Av. Y, 2','bairro','Centro','lat',-11.86,'lng',-55.50)))->>'id' as vaga7 \gset
select (criar_vaga(jsonb_build_object('funcao','Faxina','dias',jsonb_build_array(public.hoje()+8),'valor_diaria',130,
  'endereco','Av. Y, 2','bairro','Centro','lat',-11.86,'lng',-55.50)))->>'id' as vaga8 \gset
reset role;
select set_config('request.jwt.claim.sub', :'W3', false) as _sc \gset
set role authenticated;
select (candidatar(:'vaga5', array[public.hoje()+6]))->>'id' as cand6 \gset
select (candidatar(:'vaga6', array[public.hoje()+7]))->>'id' as cand7 \gset
reset role;
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select r->>'pagamento_id' as pag6 from solicitar_liberacao(:'cand6', false) r \gset
reset role;
select set_config('request.jwt.claim.sub', '', false) as _sc \gset
select confirmar_pagamento(:'pag6');
update candidaturas set liberada_em = now() - interval '13 hours' where id = :'cand6';
select processar_pendencias();
select (select status from candidaturas where id = :'cand6') = 'sem_resposta'
   and (select credito from contratantes where id = :'C2') = 0 as ok \gset
\if :ok \echo 'ok 12 h sem confirmar: sem_resposta, sem crédito automático' \else \echo 'FALHOU sem_resposta' \q \endif
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select pedir_credito(%L, %L, %L, null)', :'cand6', 'sem_resposta', 'Mandei mensagem e liguei, nada.'), 'Anexe');
select pedir_credito(:'cand6', 'sem_resposta', 'Mandei mensagem e liguei, nada.', array['c2/print.png']);
select complementar_ocorrencia(:'cand6', 'Mais um print.', array['c2/print2.png']);
reset role;
select set_config('request.jwt.claim.sub', :'W3', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select responder_ocorrencia(%L, %L, %L, null)', :'cand6', 'justificou', 'Fiquei internado no hospital.'), 'prova');
select responder_ocorrencia(:'cand6', 'justificou', 'Fiquei internado no hospital.', array['w3/atestado.pdf']);
reset role;
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select resolver_ocorrencia((select (x->>'id')::uuid from admin_ocorrencias() x where x->>'candidatura_id' = :'cand6'), 'justificada', null);
reset role;
select (select credito from contratantes where id = :'C2') = 20 and (select strikes from trabalhadores where id = :'W3') = 0
   and (select status from candidaturas where id = :'cand6') = 'justificada' as ok \gset
\if :ok \echo 'ok situação 2: justificada = crédito sem negativar' \else \echo 'FALHOU justificada' \q \endif

\echo '-- situação 3: confirmou e desmarcou com menos de 12 h, sem justificativa'
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select r->>'pagamento_id' as pag7 from solicitar_liberacao(:'cand7', false) r \gset
reset role;
select set_config('request.jwt.claim.sub', '', false) as _sc \gset
select confirmar_pagamento(:'pag7');
select set_config('request.jwt.claim.sub', :'W3', false) as _sc \gset
set role authenticated;
select confirmar_presenca(:'cand7');
reset role;
update candidaturas set dias = array[public.hoje()] where id = :'cand7';
update vagas set hora_inicio = ((now() at time zone 'America/Cuiaba') + interval '3 hours')::time where id = :'vaga6';
select set_config('request.jwt.claim.sub', :'W3', false) as _sc \gset
set role authenticated;
select (desistir(:'cand7'))->>'resultado' = 'falta' as ok \gset
\if :ok \echo 'ok desmarcou em cima da hora sem justificar = falta' \else \echo 'FALHOU desistir < 12 h' \q \endif
reset role;
select (select credito from contratantes where id = :'C2') = 40 and (select strikes from trabalhadores where id = :'W3') = 1 as ok \gset
\if :ok \echo 'ok crédito ao contratante e penalidade ao trabalhador' \else \echo 'FALHOU efeitos da situação 3' \q \endif

\echo '-- quem fecha uma diária libera as outras candidaturas do mesmo dia'
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select (candidatar(:'vaga7', array[public.hoje()+8]))->>'id' as cand8 \gset
select (candidatar(:'vaga8', array[public.hoje()+8]))->>'id' as cand9 \gset
reset role;
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select (solicitar_liberacao(:'cand8', true))->>'status' = 'liberada' as ok \gset
\if :ok \echo 'ok liberou com crédito' \else \echo 'FALHOU liberar com crédito' \q \endif
select pg_temp.espera_erro(format('select solicitar_liberacao(%L, true)', :'cand9'), 'já fechou outra diária');
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select confirmar_presenca(:'cand8');
reset role;
select (select status from candidaturas where id = :'cand9') = 'cancelada' and (select credito from contratantes where id = :'C2') = 20 as ok \gset
\if :ok \echo 'ok candidatura do mesmo dia cancelada, nada cobrado' \else \echo 'FALHOU cancelar sobrepostas' \q \endif

\echo '-- cancelar candidatura cancela o PIX pendente'
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select (candidatar(:'vaga5', array[public.hoje()+6]))->>'id' as cand10 \gset
reset role;
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select r->>'pagamento_id' as pag10 from solicitar_liberacao(:'cand10', false) r \gset
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select cancelar_candidatura(:'cand10');
reset role;
select (select status from pagamentos where id = :'pag10') = 'cancelado' as ok \gset
\if :ok \echo 'ok PIX pendente cancelado junto com a candidatura' \else \echo 'FALHOU PIX pendente de candidatura cancelada' \q \endif

\echo '-- horário de Sinop, vaga para hoje (SOS), presença só depois do início e check-in sem internet'
select public.hoje() = (now() at time zone 'America/Cuiaba')::date as ok \gset
\if :ok \echo 'ok hoje() no horário de Sinop' \else \echo 'FALHOU hoje()' \q \endif
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format($$select criar_vaga(jsonb_build_object('funcao','Já passou','dias',jsonb_build_array(public.hoje()),'valor_diaria',100,'hora_inicio',%L,'hora_fim','23:59','endereco','Rua','bairro','Centro','lat',-11.86,'lng',-55.50))$$,
  to_char(public.agora_local() - interval '1 minute', 'HH24:MI')), 'já passou');
reset role;
update vagas set status = 'encerrada' where contratante_id = :'C2';
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select (criar_vaga(jsonb_build_object('funcao','Urgente','dias',jsonb_build_array(public.hoje()+1),'valor_diaria',150,
  'hora_inicio', to_char(public.agora_local() + interval '2 hours', 'HH24:MI'), 'hora_fim', '23:59',
  'endereco','Rua S','bairro','Centro','lat',-11.86,'lng',-55.50)))->>'id' as vsos \gset
select (criar_vaga(jsonb_build_object('funcao','Tranquila','dias',jsonb_build_array(public.hoje()+5),'valor_diaria',150,
  'endereco','Rua S','bairro','Centro','lat',-11.86,'lng',-55.50)))->>'id' as vcalma \gset
reset role;
-- a "urgente" vira hoje, começando em 2 h (sem passar pelo trigger de horário)
update vagas set dias = array[public.hoje()] where id = :'vsos';
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select (select (x->>'sos')::boolean from minhas_vagas() x where x->>'id' = :'vsos')
   and not (select (x->>'sos')::boolean from minhas_vagas() x where x->>'id' = :'vcalma') as ok \gset
\if :ok \echo 'ok etiqueta SOS só para quem começa em menos de 12 h' \else \echo 'FALHOU SOS contratante' \q \endif
select codigo_segredo as segredo from vagas where id = :'vsos' \gset
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select (x->>'sos')::boolean and (x->>'proximo_inicio') is not null and not (x ? 'codigo_segredo') as ok
  from vagas_disponiveis(array[public.hoje()]) x where x->>'id' = :'vsos' \gset
\if :ok \echo 'ok trabalhador vê SOS e não vê o segredo' \else \echo 'FALHOU SOS trabalhador' \q \endif
select (candidatar(:'vsos', array[public.hoje()]))->>'id' as csos \gset
reset role;
update candidaturas set status = 'liberada', liberada_em = now() where id = :'csos';
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select confirmar_presenca(:'csos');
reset role;
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select registrar_presenca(%L)', :'csos'), 'depois que a diária começar');
reset role;
-- o início passou há 30 min; o trabalhador registrou sem internet há 25 min com o código daquele momento
update vagas set hora_inicio = (public.agora_local() - interval '30 minutes')::time where id = :'vsos';
select public._codigo_presenca(:'segredo', floor(extract(epoch from now() - interval '25 minutes') / 300)::bigint) as cod \gset
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select (r->>'checkin_offline')::boolean and (r->>'checkin_codigo_ok')::boolean and abs((r->>'checkin_relogio_dif_s')::int) < 5
   and (r->>'checkin_em')::timestamptz < now() - interval '20 minutes' as ok
  from fazer_checkin(:'csos', -11.8601, -55.5001, null, now() - interval '25 minutes', :'cod', 12, now()) r \gset
\if :ok \echo 'ok check-in sem internet guarda a hora do registro e confere o código' \else \echo 'FALHOU check-in offline' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select (x->>'checkin_offline')::boolean and (x->>'checkin_codigo_ok')::boolean and x ? 'checkin_recebido_em' as ok
  from candidatos_da_vaga(:'vsos') x \gset
\if :ok \echo 'ok contratante vê que o check-in foi sem internet e com código' \else \echo 'FALHOU candidatos offline' \q \endif
select (registrar_presenca(:'csos'))->>'status' = 'concluida' as ok \gset
\if :ok \echo 'ok presença depois do início' \else \echo 'FALHOU presença' \q \endif
select (desfazer_presenca(:'csos'))->>'status' = 'confirmada' as ok \gset
\if :ok \echo 'ok desfazer Compareceu volta para confirmada' \else \echo 'FALHOU desfazer presença' \q \endif
select (registrar_presenca(:'csos'))->>'status' = 'concluida' as ok \gset
reset role;

\echo '-- moderador mantém o próprio perfil'
update profiles set moderador = true where id = :'W1';
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select (meu_perfil()->>'moderador')::boolean and meu_perfil()->>'tipo' = 'trabalhador' and is_admin() as ok \gset
\if :ok \echo 'ok moderador continua trabalhador e acessa a moderação' \else \echo 'FALHOU moderador' \q \endif
select count(*) >= 1 as ok from admin_ocorrencias() \gset
\if :ok \echo 'ok moderador vê pedidos de crédito' \else \echo 'FALHOU moderador admin_ocorrencias' \q \endif
reset role;
update profiles set moderador = false where id = :'W1';

\echo '-- editar vaga'
update contratantes set plano = 'mensal', plano_ate = public.hoje() + 30 where id = :'C1';
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select (criar_vaga(jsonb_build_object('funcao','Pintor','dias',jsonb_build_array(public.hoje()+10,public.hoje()+11),'valor_diaria',150,
  'hora_inicio','07:00','hora_fim','17:00','endereco','Rua E, 5','bairro','Centro','lat',-11.87,'lng',-55.51)))->>'id' as ved \gset
select (x->>'avisados')::int = 0 and jsonb_array_length(x->'mudancas') = 1 as ok from (select editar_vaga(:'ved', jsonb_build_object('funcao','Pintor','dias',jsonb_build_array(public.hoje()+10,public.hoje()+11),'valor_diaria',160,
  'hora_inicio','07:00','hora_fim','17:00','endereco','Rua E, 5','bairro','Centro','lat',-11.87,'lng',-55.51)) x) s \gset
\if :ok \echo 'ok editar vaga sem candidatos' \else \echo 'FALHOU editar sem candidatos' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select (candidatar(:'ved', array[public.hoje()+10, public.hoje()+11]))->>'id' as ced \gset
reset role;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select solicitar_liberacao(:'ced', false);
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select confirmar_presenca(:'ced');
reset role;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format($q$select editar_vaga(%L, jsonb_build_object('funcao','Pintor','dias',jsonb_build_array(public.hoje()+10),'valor_diaria',160,'endereco','Rua E, 5','bairro','Centro','lat',-11.87,'lng',-55.51))$q$, :'ved'), 'tirou');
select (editar_vaga(:'ved', jsonb_build_object('funcao','Pintor','dias',jsonb_build_array(public.hoje()+10,public.hoje()+11),'valor_diaria',200,
  'hora_inicio','08:00','hora_fim','17:00','endereco','Rua E, 5','bairro','Centro','lat',-11.87,'lng',-55.51)))->>'avisados' = '1' as ok \gset
\if :ok \echo 'ok editar vaga com confirmado avisa o trabalhador' \else \echo 'FALHOU aviso de alteração' \q \endif
select (x->>'alteracao_pendente')::boolean as ok from candidatos_da_vaga(:'ved') x \gset
\if :ok \echo 'ok contratante vê que o trabalhador foi avisado' \else \echo 'FALHOU alteracao_pendente no contratante' \q \endif
reset role;
select alteracao_txt like '%valor: R$ 200,00%' and alteracao_txt like '%horário: 08:00–17:00%' as ok from candidaturas where id = :'ced' \gset
\if :ok \echo 'ok texto da alteração' \else \echo 'FALHOU texto da alteração' \q \endif
-- diária em menos de 12 h: com a vaga alterada, a desistência é sem penalidade
select extract(hour from public.agora_local()) < 21 as cedo \gset
\if :cedo
update vagas set dias = array[public.hoje()], hora_inicio = (public.agora_local() + interval '2 hours')::time where id = :'ved';
update candidaturas set dias = array[public.hoje()] where id = :'ced';
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select (desistir(:'ced'))->>'resultado' = 'sem_penalidade' as ok \gset
\if :ok \echo 'ok desistência sem penalidade após vaga alterada (< 12 h)' \else \echo 'FALHOU desistência por alteração' \q \endif
reset role;
\endif
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select ciente_alteracao(%L)', gen_random_uuid()), 'não encontrada');
reset role;

\echo '-- profissionais: anúncio, fundador, vitrine'
\set P1 'a5555555-5555-5555-5555-555555555555'
\set P2 'a6666666-6666-6666-6666-666666666666'
\set CL 'a7777777-7777-7777-7777-777777777777'
insert into auth.users values (:'P1','p1@t.com'), (:'P2','p2@t.com'), (:'CL','cl@t.com');
select set_config('request.jwt.claim.sub', :'P1', false) as _sc \gset
set role authenticated;
select definir_tipo('profissional');
select pg_temp.espera_erro($$select salvar_profissional('{"nome":"Carlos Souza","foto_path":"x/c.jpg","whatsapp":"66999112233","documento":"111.444.777-35","servicos":["cassino"],"lgpd":true}')$$, 'fora da lista');
select pg_temp.espera_erro($$select salvar_profissional('{"nome":"Carlos Souza","foto_path":"x/c.jpg","whatsapp":"66999112233","documento":"111.444.777-35","servicos":["pedreiro","pintor","eletricista","encanador"],"lgpd":true}')$$, 'de 1 a 3');
select pg_temp.espera_erro($$select salvar_profissional('{"nome":"Carlos Souza","foto_path":"x/c.jpg","whatsapp":"66999112233","documento":"111.444.777-00","servicos":["pedreiro"],"lgpd":true}')$$, 'CPF ou CNPJ inválido');
select (x->>'fundador')::boolean = (public.hoje() <= public._prof_promo_ate())
  and (x->>'pago_ate')::date is not distinct from case when public.hoje() <= public._prof_promo_ate() then (public.hoje() + interval '3 months')::date end
  and x->>'slug' = 'carlos-pedreiro' as ok
  from (select salvar_profissional('{"nome":"Carlos Souza","foto_path":"x/c.jpg","whatsapp":"(66) 99911-2233","documento":"111.444.777-35","servicos":["pedreiro","personal"],"descricao":"Reboco, contrapiso e muro.","toda_sinop":true,"lgpd":true}') x) s \gset
\if :ok \echo 'ok anúncio criado: lançamento com 3 meses grátis' \else \echo 'FALHOU salvar_profissional' \q \endif
select meu_perfil()->>'tipo' = 'profissional' and meu_perfil()->'dados'->>'documento' is null as ok \gset
\if :ok \echo 'ok perfil profissional sem expor documento' \else \echo 'FALHOU meu_perfil profissional' \q \endif
select (publicar_horario('pedreiro', public.hoje() + 1, '13:00', '17:00', 40, 'Cliente desmarcou'))->>'status' = 'aberto' as ok \gset
\if :ok \echo 'ok horário livre publicado' \else \echo 'FALHOU publicar_horario' \q \endif
select pg_temp.espera_erro($$select publicar_horario('pedreiro', public.hoje() + 1, '14:00', '15:00')$$, 'nesse período');
select pg_temp.espera_erro($$select publicar_horario('personal', public.hoje() + 1, '18:00', '19:00')$$, 'serviços do seu anúncio');
select pg_temp.espera_erro($$select publicar_horario('pedreiro', public.hoje() + 20, '08:00', '09:00')$$, '14 dias');
select gerar_convite_prof() as convite \gset
reset role;
select set_config('request.jwt.claim.sub', :'P2', false) as _sc \gset
set role authenticated;
select definir_tipo('profissional');
select pg_temp.espera_erro($$select salvar_profissional('{"nome":"Outro","foto_path":"x/o.jpg","whatsapp":"66999000222","documento":"11144477735","servicos":["pintor"],"lgpd":true}')$$, 'Já existe um anúncio');
reset role;

select set_config('request.jwt.claim.sub', '', false) as _sc \gset
set role anon;
select count(*) = 1 and bool_and(x->'servicos' = '["pedreiro"]'::jsonb) as ok from listar_profissionais('pedreiro') x \gset
\if :ok \echo 'ok vitrine pública mostra o profissional (serviço com documento fica de fora)' \else \echo 'FALHOU vitrine' \q \endif
select count(*) = 0 as ok from listar_profissionais('personal') x \gset
\if :ok \echo 'ok personal sem CREF não aparece' \else \echo 'FALHOU exige_doc' \q \endif
select count(*) = 1 as ok from horarios_livres(null) \gset
\if :ok \echo 'ok horários livres públicos' \else \echo 'FALHOU horarios_livres' \q \endif
select count(*) = 1 as ok from listar_profissionais(null, null, null, null, array['horario_livre']) \gset
\if :ok \echo 'ok filtro "tem horário livre"' \else \echo 'FALHOU filtro horario_livre' \q \endif
select (perfil_profissional('carlos-pedreiro'))->>'nome' = 'Carlos Souza' as ok \gset
\if :ok \echo 'ok página pública do profissional' \else \echo 'FALHOU perfil público' \q \endif
select pg_temp.espera_erro($$select avaliar_profissional('a5555555-5555-5555-5555-555555555555', '{}')$$, 'permission denied');
reset role;

\echo '-- avaliações verificadas'
select set_config('request.jwt.claim.sub', :'CL', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format($q$select avaliar_profissional(%L, '{"pontualidade":"no_horario","qualidade":5,"preco":"sim","atendimento":5,"contrataria":true}')$q$, :'P1'), '24 h');
select registrar_contato_prof(:'P1', 'pedreiro');
select pg_temp.espera_erro(format($q$select avaliar_profissional(%L, '{"pontualidade":"no_horario","qualidade":5,"preco":"sim","atendimento":5,"contrataria":true}')$q$, :'P1'), '24 h');
reset role;
update prof_contatos set created_at = now() - interval '25 hours' where cliente_id = :'CL';
select set_config('request.jwt.claim.sub', :'CL', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format($q$select avaliar_profissional(%L, '{"pontualidade":"no_horario"}')$q$, :'P1'), 'qualidade');
select (avaliar_profissional(:'P1', '{"pontualidade":"pouco","qualidade":5,"preco":"sim","limpeza":4,"atendimento":5,"contrataria":true,"comentario":"Ótimo serviço."}'))->>'origem' = 'verificado' as ok \gset
\if :ok \echo 'ok avaliação verificada depois de 24 h do contato' \else \echo 'FALHOU avaliar' \q \endif
select pg_temp.espera_erro(format($q$select avaliar_profissional(%L, '{"pontualidade":"no_horario","qualidade":5,"preco":"sim","atendimento":5}')$q$, :'P1'), '30 dias');
reset role;
select nota = 4.6 as ok from prof_avaliacoes where cliente_id = :'CL' \gset
\if :ok \echo 'ok nota da avaliação = média das 5 perguntas' \else \echo 'FALHOU nota' \q \endif
select set_config('request.jwt.claim.sub', :'P1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select avaliar_profissional(%L, %L, %L)', :'P1', '{"pontualidade":"no_horario","qualidade":5,"preco":"sim","atendimento":5}', :'convite'), 'próprio anúncio');
reset role;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select (avaliar_profissional(:'P1', '{"pontualidade":"faltou"}', :'convite'))->>'origem' = 'indicado' as ok \gset
\if :ok \echo 'ok avaliação pelo link do profissional = indicada' \else \echo 'FALHOU convite' \q \endif
reset role;
select (r->>'n')::int = 2 and (r->>'ajustada')::numeric = (r->>'media')::numeric and (r->>'pontual_pct')::int = 0 as ok
  from (select _prof_reputacao(:'P1') r) x \gset
\if :ok \echo 'ok nota = média simples' \else \echo 'FALHOU reputação' \q \endif

\echo '-- resposta, denúncia, documentos e pagamentos'
select id as av_falta from prof_avaliacoes where origem = 'indicado' \gset
select set_config('request.jwt.claim.sub', :'P1', false) as _sc \gset
set role authenticated;
select (responder_avaliacao_prof(:'av_falta', 'Nunca atendi esta pessoa.'))->>'resposta' is not null as ok \gset
\if :ok \echo 'ok profissional responde publicamente' \else \echo 'FALHOU responder' \q \endif
select denunciar_prof(:'P1', :'av_falta', 'Avaliação falsa', 'Não conheço');
select enviar_documento_prof('personal', array['a5555555-5555-5555-5555-555555555555/cref.pdf']);
select pg_temp.espera_erro($$select criar_pagamento_prof('anual')$$, 'só o plano mensal');
select (criar_pagamento_prof('mensal'))->>'id' as pagp1 \gset
reset role;
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select jsonb_array_length(admin_profissionais()->'denuncias') = 1 as ok \gset
\if :ok \echo 'ok moderação vê denúncia' \else \echo 'FALHOU admin_profissionais' \q \endif
select admin_decidir_denuncia((select (admin_profissionais()->'denuncias'->0->>'id')::uuid), true, 'Sem contato no app');
select admin_decidir_documento((select (admin_profissionais()->'documentos'->0->>'id')::uuid), true, null);
select ((confirmar_pagamento_prof(:'pagp1'))->>'pago_ate')::date = (public.hoje() + interval '3 months' + interval '1 month')::date as ok \gset
\if :ok \echo 'ok mensal soma 1 mês depois do período grátis' \else \echo 'FALHOU confirmar_pagamento_prof' \q \endif
reset role;
select count(*) = 1 as ok from prof_avaliacoes where status = 'oculta' \gset
\if :ok \echo 'ok denúncia procedente oculta a avaliação' \else \echo 'FALHOU ocultar' \q \endif
set role anon;
select count(*) = 1 as ok from listar_profissionais('personal') \gset
\if :ok \echo 'ok CREF aprovado: aparece em Personal' \else \echo 'FALHOU documento aprovado' \q \endif
reset role;
-- webhook do Asaas (sem usuário = service_role)
select set_config('request.jwt.claim.sub', '', false) as _sc \gset
select registrar_assinatura_prof(:'P1', 'sub_teste', 'cus_teste', 'cartao', 'mensal');
select (confirmar_pagamento_prof(null, 'sub_teste', 'pay_1', 10))->>'ok' = 'true' as ok \gset
\if :ok \echo 'ok webhook confirma mensalidade' \else \echo 'FALHOU webhook prof' \q \endif
select (confirmar_pagamento_prof(null, 'sub_teste', 'pay_1', 10))->>'repetido' = 'true' as ok \gset
\if :ok \echo 'ok evento repetido não soma duas vezes' \else \echo 'FALHOU idempotência' \q \endif
select set_config('request.jwt.claim.sub', :'CL', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select confirmar_pagamento_prof(%L)', :'pagp1'), 'restrito');
select pg_temp.espera_erro($$select registrar_assinatura_prof('a5555555-5555-5555-5555-555555555555', 'x', 'y', 'cartao', 'mensal')$$, 'restrito');
reset role;
-- anúncio vencido some da vitrine (3 dias de tolerância)
update profissionais set pago_ate = public.hoje() - 4 where id = :'P1';
set role anon;
select count(*) = 0 as ok from listar_profissionais(null) \gset
\if :ok \echo 'ok anúncio vencido sai da vitrine' \else \echo 'FALHOU vencido' \q \endif
reset role;

\echo '-- cupons de desconto'
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select (admin_salvar_cupom('{"codigo":"promo50","tipo":"percentual","valor":50,"aplica":["contato","plano"]}'))->>'codigo' = 'PROMO50' as ok \gset
\if :ok \echo 'ok moderação cria cupom (código em maiúsculas)' \else \echo 'FALHOU admin_salvar_cupom' \q \endif
select admin_salvar_cupom('{"codigo":"VITRINE100","tipo":"percentual","valor":100,"aplica":["vitrine"],"max_usos":1}');
select admin_salvar_cupom('{"codigo":"VELHO","tipo":"valor","valor":5,"aplica":["plano"],"valido_ate":"2020-01-01"}');
select pg_temp.espera_erro($$select admin_salvar_cupom('{"codigo":"PROMO50","tipo":"valor","valor":5,"aplica":["plano"]}')$$, 'Já existe');
select pg_temp.espera_erro($$select admin_salvar_cupom('{"codigo":"com espaço","tipo":"valor","valor":5,"aplica":["plano"]}')$$, 'Código');
select pg_temp.espera_erro($$select admin_salvar_cupom('{"codigo":"MUITO","tipo":"percentual","valor":150,"aplica":["plano"]}')$$, 'até 100');
select jsonb_array_length(admin_cupons()) = 3 as ok \gset
\if :ok \echo 'ok lista de cupons' \else \echo 'FALHOU admin_cupons' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro('select admin_cupons()', 'restrito');
select r->>'pagamento_id' as pagc, (r->>'valor')::numeric as base from assinar_plano() r \gset
select pg_temp.espera_erro(format('select aplicar_cupom(%L, %L)', :'pagc', 'NAOEXISTE'), 'inválido');
select pg_temp.espera_erro(format('select aplicar_cupom(%L, %L)', :'pagc', 'VELHO'), 'expirou');
select pg_temp.espera_erro(format('select aplicar_cupom(%L, %L)', :'pagc', 'VITRINE100'), 'não vale');
select (r->>'valor')::numeric = round(:base / 2, 2) and (r->>'liberado')::boolean = false as ok
  from aplicar_cupom(:'pagc', ' promo50 ') r \gset
\if :ok \echo 'ok cupom de 50% no plano' \else \echo 'FALHOU aplicar_cupom' \q \endif
select (r->>'valor')::numeric = round(:base / 2, 2) as ok from aplicar_cupom(:'pagc', 'PROMO50') r \gset
\if :ok \echo 'ok reaplicar não dá desconto em cima de desconto' \else \echo 'FALHOU reaplicar' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select aplicar_cupom(%L, %L)', :'pagc', 'PROMO50'), 'encontrad');
reset role;
select set_config('request.jwt.claim.sub', '', false) as _sc \gset
select (confirmar_pagamento(:'pagc'))->>'status' = 'pago' as ok \gset
\if :ok \echo 'ok webhook confirma o valor com desconto' \else \echo 'FALHOU confirmar com cupom' \q \endif
update contratantes set plano_ate = null where id = :'C1';
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select r->>'pagamento_id' as pagc2 from assinar_plano() r \gset
select pg_temp.espera_erro(format('select aplicar_cupom(%L, %L)', :'pagc2', 'PROMO50'), 'já usou');
reset role;
select pago_ate as antes from profissionais where id = :'P1' \gset
select set_config('request.jwt.claim.sub', :'P1', false) as _sc \gset
set role authenticated;
select (criar_pagamento_prof('mensal'))->>'id' as pagv \gset
select (r->>'liberado')::boolean and (r->>'valor')::numeric = 0 as ok from aplicar_cupom_prof(:'pagv', 'vitrine100') r \gset
\if :ok \echo 'ok cupom de 100% libera o anúncio sem cobrar' \else \echo 'FALHOU aplicar_cupom_prof' \q \endif
reset role;
select status = 'pago' and valor_original = 5 as ok from prof_pagamentos where id = :'pagv' \gset
\if :ok \echo 'ok pagamento registrado com valor original' \else \echo 'FALHOU registro cupom prof' \q \endif
select pago_ate > :'antes'::date as ok from profissionais where id = :'P1' \gset
\if :ok \echo 'ok período somado ao anúncio' \else \echo 'FALHOU período cupom' \q \endif
select set_config('request.jwt.claim.sub', :'P1', false) as _sc \gset
set role authenticated;
select (criar_pagamento_prof('mensal'))->>'id' as pagv2 \gset
select pg_temp.espera_erro(format('select aplicar_cupom_prof(%L, %L)', :'pagv2', 'VITRINE100'), 'esgotou');
reset role;
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select (admin_cupons()->0->>'usos')::int + (admin_cupons()->1->>'usos')::int + (admin_cupons()->2->>'usos')::int = 2 as ok \gset
\if :ok \echo 'ok contagem de usos' \else \echo 'FALHOU usos' \q \endif
select (admin_cupom_ativo((select (x->>'id')::uuid from jsonb_array_elements(admin_cupons()) x where x->>'codigo' = 'PROMO50'), false))->>'ativo' = 'false' as ok \gset
\if :ok \echo 'ok desativar cupom' \else \echo 'FALHOU desativar' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select aplicar_cupom(%L, %L)', :'pagc2', 'PROMO50'), 'inválido');
select pg_temp.espera_erro('select _efetivar_pagamento(gen_random_uuid())', 'permission denied');
reset role;

\echo '-- outro serviço, mini currículo sem contato, sugestão de cadastro'
select set_config('request.jwt.claim.sub', :'P2', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro($$select salvar_profissional('{"nome":"Rita Lima","foto_path":"x/r.jpg","whatsapp":"66999000333","documento":"529.982.247-25","servicos":["outros"],"lgpd":true}')$$, 'outro serviço');
select (salvar_profissional('{"nome":"Rita Lima","foto_path":"x/r.jpg","whatsapp":"66999000333","documento":"529.982.247-25","servicos":["pintor","outros"],"servico_outro":"Afiação  de facas","lgpd":true}'))->>'servico_outro' = 'Afiação de facas'
  and not (meu_anuncio()->>'servico_outro_ok')::boolean and meu_anuncio()->'servicos_ok' = '["pintor"]'::jsonb as ok \gset
\if :ok \echo 'ok outro serviço salvo e aguardando moderação' \else \echo 'FALHOU outro serviço' \q \endif
select sugestao_trabalhador()->>'cpf' = '52998224725' and sugestao_trabalhador()->>'nome' = 'Rita Lima' and sugestao_trabalhador()->>'whatsapp' = '66999000333' as ok \gset
\if :ok \echo 'ok sugestão de cadastro Trabalhar' \else \echo 'FALHOU sugestao_trabalhador' \q \endif
reset role;
select id as pedout from prof_pedidos_servico where profissional_id = :'P2' and outro and status = 'aberto' \gset
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select admin_pedido_servico(:'pedout', true) is not null as _x \gset
reset role;
select 'outros' = any(_prof_servicos_ok(p)) and (_prof_card(p))->>'servico_outro' = 'Afiação de facas' as ok from profissionais p where id = :'P2' \gset
\if :ok \echo 'ok moderação liberou o outro serviço' \else \echo 'FALHOU liberar outro serviço' \q \endif
select set_config('request.jwt.claim.sub', :'P2', false) as _sc \gset
set role authenticated;
select not (salvar_profissional('{"nome":"Rita Lima","foto_path":"x/r.jpg","whatsapp":"66999000333","documento":"__manter__","servicos":["pintor","outros"],"servico_outro":"Conserto de bicicleta"}')->>'servico_outro_ok')::boolean as ok \gset
\if :ok \echo 'ok outro serviço mudado volta para moderação' \else \echo 'FALHOU outro serviço mudado' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro($$select salvar_trabalhador('{"nome":"João Pereira","nascimento":"1999-03-12","foto_path":"x/f.jpg","whatsapp":"(66) 99999-1111","cpf":"529.982.247-25","rua":"Rua A","numero":"1","bairro":"Centro","cidade":"Sinop-MT","apresentacao":"Servente de obra, me chama no 66 9 9999-1111.","lgpd":true}')$$, 'Tire da apresentação');
select pg_temp.espera_erro($$select salvar_trabalhador('{"nome":"João Pereira","nascimento":"1999-03-12","foto_path":"x/f.jpg","whatsapp":"(66) 99999-1111","cpf":"529.982.247-25","rua":"Rua A","numero":"1","bairro":"Centro","cidade":"Sinop-MT","apresentacao":"Servente de obra, chama no zap.","lgpd":true}')$$, 'Tire da apresentação');
select sugestao_trabalhador() is null as ok \gset
\if :ok \echo 'ok sem sugestão para quem já é trabalhador' \else \echo 'FALHOU sugestao trabalhador existente' \q \endif
reset role;
select _esconder_contato('Ligue 66 99999-1111 ou a@b.com, de 2015-2020.') = 'Ligue [contato oculto] ou [contato oculto] de 2015-2020.' as ok \gset
\if :ok \echo 'ok contato escondido na apresentação antiga' \else \echo 'FALHOU _esconder_contato' \q \endif

\echo '-- fale conosco'
select set_config('request.jwt.claim.sub', '', false) as _sc \gset
set role anon;
select pg_temp.espera_erro($$select enviar_fale_conosco('{"tipo":"sugestao","nome":"Maria","telefone":"66999990000","mensagem":"Poderiam ter vaga de garçom."}')$$, 'nome completo');
select pg_temp.espera_erro($$select enviar_fale_conosco('{"tipo":"sugestao","nome":"Maria Silva","telefone":"999","mensagem":"Poderiam ter vaga de garçom."}')$$, 'Telefone inválido');
select pg_temp.espera_erro($$select enviar_fale_conosco('{"tipo":"sugestao","nome":"Maria Silva","telefone":"66999990000","email":"x@","mensagem":"Poderiam ter vaga de garçom."}')$$, 'E-mail inválido');
select pg_temp.espera_erro($$select enviar_fale_conosco('{"tipo":"spam","nome":"Maria Silva","telefone":"66999990000","mensagem":"Poderiam ter vaga de garçom."}')$$, 'assunto');
select (enviar_fale_conosco('{"tipo":"reclamacao","nome":"Maria  Silva","telefone":"(66) 99999-0000","mensagem":"O contratante não apareceu no horário."}'))->>'ok' = 'true' as ok \gset
\if :ok \echo 'ok fale conosco sem login' \else \echo 'FALHOU fale conosco anon' \q \endif
select pg_temp.espera_erro('select admin_fale_conosco()', 'permission denied');
reset role;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select (enviar_fale_conosco('{"tipo":"sugestao","nome":"Carlos Lima","telefone":"6633334444","email":"carlos@ex.com","mensagem":"Coloquem filtro por bairro."}'))->>'ok' = 'true' as ok \gset
\if :ok \echo 'ok fale conosco logado' \else \echo 'FALHOU fale conosco logado' \q \endif
select pg_temp.espera_erro('select admin_fale_conosco()', 'restrito');
select pg_temp.espera_erro($$select count(*) from fale_conosco$$, 'permission denied');
select enviar_fale_conosco('{"tipo":"outro","nome":"Carlos Lima","telefone":"6633334444","mensagem":"Mensagem de teste número 2."}') is not null as _x \gset
select enviar_fale_conosco('{"tipo":"outro","nome":"Carlos Lima","telefone":"6633334444","mensagem":"Mensagem de teste número 3."}') is not null as _x \gset
select enviar_fale_conosco('{"tipo":"outro","nome":"Carlos Lima","telefone":"6633334444","mensagem":"Mensagem de teste número 4."}') is not null as _x \gset
select enviar_fale_conosco('{"tipo":"outro","nome":"Carlos Lima","telefone":"6633334444","mensagem":"Mensagem de teste número 5."}') is not null as _x \gset
select pg_temp.espera_erro($$select enviar_fale_conosco('{"tipo":"outro","nome":"Carlos Lima","telefone":"6633334444","mensagem":"Mensagem de teste número 6."}')$$, 'várias mensagens');
reset role;
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select (select x->>'id' from jsonb_array_elements(admin_fale_conosco()) x where x->>'nome' = 'Maria Silva') as fc1 \gset
select (admin_fale_resolver(:'fc1', 'Respondido no WhatsApp'))->>'status' = 'resolvido'
  and jsonb_array_length(admin_fale_conosco()) = 6 as ok \gset
\if :ok \echo 'ok moderação vê e resolve o fale conosco' \else \echo 'FALHOU admin fale conosco' \q \endif
reset role;

\echo '-- moderação de conteúdo'
update vagas set status = 'encerrada' where contratante_id = :'C1';
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select r->>'id' as vgrave, r->>'moderacao' = 'analise' and r->'alertas' ? 'garota de programa' as ok
  from (select criar_vaga(jsonb_build_object('funcao','Recepcionista','dias',jsonb_build_array(public.hoje()+5),'valor_diaria',150,
  'endereco','Rua X, 1','bairro','Centro','lat',-11.86,'lng',-55.50,'info','Procuro Garota de Programa discreta')) r) x \gset
\if :ok \echo 'ok vaga com palavra grave fica oculta para análise' \else \echo 'FALHOU vaga grave' \q \endif
select r->>'id' as vzap, r->>'moderacao' = 'ok' and r->'alertas' ? 'whatsapp' and r->'alertas' ? 'telefone no texto' and not (r->>'alertas_revisado')::boolean as ok
  from (select criar_vaga(jsonb_build_object('funcao','Garçom','dias',jsonb_build_array(public.hoje()+5),'valor_diaria',150,
  'endereco','Rua X, 1','bairro','Centro','lat',-11.86,'lng',-55.50,'info','Me chama no WhatsApp 66 99999-0000')) r) x \gset
\if :ok \echo 'ok vaga com atenção continua no ar e vai para conferência' \else \echo 'FALHOU vaga atenção' \q \endif
select r->>'moderacao' = 'ok' and r->'alertas' = '[]'::jsonb as ok
  from (select criar_vaga(jsonb_build_object('funcao','Coleta de lixo e limpeza de terreno','dias',jsonb_build_array(public.hoje()+5),'valor_diaria',150,
  'endereco','Rua X, 1','bairro','Centro','lat',-11.86,'lng',-55.50,'info','Drogaria precisa de ajudante')) r) x \gset
\if :ok \echo 'ok texto comum não gera alerta' \else \echo 'FALHOU falso positivo' \q \endif
select pg_temp.espera_erro('select admin_moderacao()', 'restrito');
select pg_temp.espera_erro(format('select admin_moderar(%L, %L, %L, %L)', 'vaga', :'vgrave', 'liberar', null), 'restrito');
reset role;
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select exists (select 1 from jsonb_array_elements(admin_moderacao()->'analise') x where x->>'id' = :'vgrave' and x->'graves' ? 'garota de programa')
  and exists (select 1 from jsonb_array_elements(admin_moderacao()->'atencao') x where x->>'id' = :'vzap') as ok \gset
\if :ok \echo 'ok moderação vê itens em análise e de atenção' \else \echo 'FALHOU admin_moderacao' \q \endif
select pg_temp.espera_erro(format('select admin_moderar(%L, %L, %L)', 'vaga', :'vgrave', 'ocultar'), 'motivo');
select (admin_moderar('vaga', :'vgrave', 'ocultar', 'Exploração sexual'))->>'ok' = 'true' as ok \gset
select (admin_moderar('vaga', :'vzap', 'revisado'))->>'ok' = 'true' as ok \gset
select not exists (select 1 from jsonb_array_elements(admin_moderacao()->'atencao') x where x->>'id' = :'vzap')
  and exists (select 1 from jsonb_array_elements(admin_moderacao()->'ocultas') x where x->>'id' = :'vgrave' and x->>'motivo' = 'Exploração sexual') as ok \gset
\if :ok \echo 'ok ocultar e marcar como conferido' \else \echo 'FALHOU admin_moderar' \q \endif
select exists (select 1 from jsonb_array_elements(admin_moderacao()->'aprovados') x where x->>'id' = :'vzap') as ok \gset
\if :ok \echo 'ok aprovado aparece em Aprovados' \else \echo 'FALHOU lista de aprovados' \q \endif
select (admin_moderar('vaga', :'vzap', 'desfazer'))->>'ok' = 'true' as ok \gset
select not exists (select 1 from jsonb_array_elements(admin_moderacao()->'aprovados') x where x->>'id' = :'vzap')
  and exists (select 1 from jsonb_array_elements(admin_moderacao()->'analise') x where x->>'id' = :'vzap') as ok \gset
\if :ok \echo 'ok desfazer aprovação volta para análise' \else \echo 'FALHOU desfazer aprovação' \q \endif
select pg_temp.espera_erro(format('select admin_moderar(%L, %L, %L)', 'vaga', :'vzap', 'desfazer'), 'não está aprovado');
select (admin_moderar('vaga', :'vzap', 'liberar'))->>'ok' = 'true' as ok \gset
select (admin_listar_conteudo('vaga'))->'total' is not null
  and exists (select 1 from jsonb_array_elements(admin_listar_conteudo('vaga')->'itens') x where x->>'id' = :'vzap') as ok \gset
\if :ok \echo 'ok moderação lista todas as vagas' \else \echo 'FALHOU admin_listar_conteudo' \q \endif
select jsonb_array_length(admin_buscar_conteudo('programa')) >= 1 as ok \gset
\if :ok \echo 'ok busca livre de conteúdo' \else \echo 'FALHOU admin_buscar_conteudo' \q \endif
select (admin_termo('Rinha de Galo', 'grave', 'crime'))->>'termo' = 'rinha de galo' as ok \gset
\if :ok \echo 'ok moderação inclui palavra' \else \echo 'FALHOU admin_termo' \q \endif
select pg_temp.espera_erro($$select admin_termo('a<b>', 'grave')$$, 'letras');
select admin_termo('sexo') is not null as _x \gset
select not exists (select 1 from jsonb_array_elements(admin_moderacao()->'termos') x where x->>'termo' = 'sexo') as ok \gset
\if :ok \echo 'ok moderação tira palavra da lista' \else \echo 'FALHOU remover termo' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select (criar_vaga(jsonb_build_object('funcao','Tratador de galo para rinha de galo','dias',jsonb_build_array(public.hoje()+5),'valor_diaria',150,
  'endereco','Rua X, 1','bairro','Centro','lat',-11.86,'lng',-55.50)))->>'moderacao' = 'analise' as ok \gset
\if :ok \echo 'ok palavra nova já vale' \else \echo 'FALHOU palavra nova' \q \endif
select (select m->>'moderacao' from minhas_vagas() m where m->>'id' = :'vgrave') = 'oculta' as ok \gset
\if :ok \echo 'ok contratante vê a vaga oculta' \else \echo 'FALHOU minhas_vagas oculta' \q \endif
reset role;
update vagas set info = 'Recepcionista para clínica' where id = :'vgrave';
select moderacao = 'oculta' as ok from vagas where id = :'vgrave' \gset
\if :ok \echo 'ok vaga oculta pela moderação continua oculta depois de editada' \else \echo 'FALHOU oculta editada' \q \endif
-- bloqueio de conta
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select admin_bloquear(%L, %L, true)', 'contratante', :'C1'), 'motivo');
select admin_bloquear('contratante', :'C1', true, 'Vagas ilegais') is not null as _x \gset
reset role;
select (select status from contratantes where id = :'C1') = 'banida'
  and not exists (select 1 from vagas where contratante_id = :'C1' and status = 'aberta' and moderacao = 'ok') as ok \gset
\if :ok \echo 'ok bloquear contratante oculta todas as vagas' \else \echo 'FALHOU bloquear contratante' \q \endif
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select admin_bloquear('contratante', :'C1', false) is not null as _x \gset
select admin_bloquear('trabalhador', :'W2', true, 'Mini currículo ofensivo') is not null as _x \gset
reset role;
select (select status from contratantes where id = :'C1') = 'ativa'
  and (select moderacao from vagas where id = :'vzap') = 'ok' and (select moderacao from vagas where id = :'vgrave') = 'oculta'
  and _trabalhador_bloqueio(t) like '%moderação: Mini currículo ofensivo' as ok from trabalhadores t where t.id = :'W2' \gset
\if :ok \echo 'ok desbloquear devolve as vagas; trabalhador bloqueado vê o motivo' \else \echo 'FALHOU desbloquear' \q \endif
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select admin_excluir_conteudo(%L, %L, %L)', 'vaga', :'vzap', ''), 'motivo');
select (admin_excluir_conteudo('vaga', :'vzap', 'Vaga duplicada'))->>'ok' = 'true' as ok \gset
select not exists (select 1 from jsonb_array_elements(admin_listar_conteudo('vaga')->'itens') x where x->>'id' = :'vzap') as ok \gset
\if :ok \echo 'ok moderação exclui vaga publicada' \else \echo 'FALHOU excluir vaga' \q \endif
select pg_temp.espera_erro(format('select admin_excluir_conteudo(%L, %L, %L)', 'vaga', :'vzap', 'x'), 'não encontrada');
reset role;
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select admin_bloquear('trabalhador', :'W2', false) is not null as _x \gset
reset role;
-- anúncio de profissional com palavra grave some da vitrine
update profissionais set descricao = 'Faço massagem tântrica a domicílio' where id = :'P2';
select moderacao = 'analise' and not _prof_visivel(p) as ok from profissionais p where id = :'P2' \gset
\if :ok \echo 'ok anúncio com palavra grave sai da vitrine' \else \echo 'FALHOU anúncio grave' \q \endif

\echo '-- versão do app'
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select registrar_versao('1.6.0') is null as _x \gset
select registrar_versao('<script>') is null as _x \gset
reset role;
select versao_app = '1.6.0' as ok from profiles where id = :'W1' \gset
\if :ok \echo 'ok registra a versão do app' \else \echo 'FALHOU registrar_versao' \q \endif
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select exists (select 1 from jsonb_array_elements(admin_usuarios()->'versoes') x where x->>'versao' = '1.6.0')
  and exists (select 1 from jsonb_array_elements(admin_usuarios()->'trabalhadores') x where x->>'id' = :'W1' and x->>'versao' = '1.6.0') as ok \gset
\if :ok \echo 'ok moderação vê a versão de cada um' \else \echo 'FALHOU versão no admin' \q \endif
reset role;

\echo '-- valor a combinar e campanha de lançamento'
update vagas set status = 'encerrada' where contratante_id in (:'C1', :'C2');
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro($$select criar_vaga(jsonb_build_object('funcao','Mecânico','dias',jsonb_build_array(public.hoje()+4),'endereco','Rua X, 1','bairro','Centro','lat',-11.86,'lng',-55.50))$$, 'Valor a combinar');
select r->>'id' as vcomb, r->>'moderacao' = 'analise' and (r->>'valor_combinar')::boolean and r->>'valor_diaria' is null as ok
  from (select criar_vaga(jsonb_build_object('funcao','Arrumar meu carro','dias',jsonb_build_array(public.hoje()+4),'valor_combinar',true,
  'endereco','Rua X, 1','bairro','Centro','lat',-11.86,'lng',-55.50)) r) x \gset
\if :ok \echo 'ok vaga com valor a combinar vai para a moderação' \else \echo 'FALHOU valor a combinar' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select exists (select 1 from jsonb_array_elements(admin_moderacao()->'analise') x where x->>'id' = :'vcomb' and (x->>'valor_combinar')::boolean) as ok \gset
\if :ok \echo 'ok moderação vê a vaga a combinar' \else \echo 'FALHOU admin a combinar' \q \endif
select admin_moderar('vaga', :'vcomb', 'liberar') is not null as _x \gset
reset role;
select moderacao = 'ok' as ok from vagas where id = :'vcomb' \gset
\if :ok \echo 'ok moderação libera a vaga a combinar' \else \echo 'FALHOU liberar a combinar' \q \endif
update vagas set info = 'Trocar pastilha de freio' where id = :'vcomb';
select moderacao = 'ok' as ok from vagas where id = :'vcomb' \gset
\if :ok \echo 'ok vaga liberada continua no ar depois de editar o texto' \else \echo 'FALHOU a combinar editada' \q \endif
-- campanha: os 50 primeiros que publicam vaga liberam contatos grátis por 30 dias
create or replace function public._campanha_vagas() returns int language sql immutable as $$ select 50 $$;
update contratantes set gratis_ate = null;
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select (r->>'gratis_ate')::date = public.hoje() + 30 as ok
  from (select criar_vaga(jsonb_build_object('funcao','Ajudante','dias',jsonb_build_array(public.hoje()+4),'valor_diaria',120,
  'endereco','Rua X, 1','bairro','Centro','lat',-11.86,'lng',-55.50)) r) x \gset
\if :ok \echo 'ok contratante entra na campanha ao publicar vaga' \else \echo 'FALHOU campanha' \q \endif
select preco_contato() = 0 as ok \gset
\if :ok \echo 'ok contato grátis durante a campanha' \else \echo 'FALHOU preço campanha' \q \endif
reset role;
set role anon;
select (campanhas()->>'contratantes_restantes')::int = 49 and (campanhas()->>'prof_preco')::numeric = 5 as ok \gset
\if :ok \echo 'ok vagas restantes da campanha' \else \echo 'FALHOU campanhas()' \q \endif
reset role;
create or replace function public._campanha_vagas() returns int language sql immutable as $$ select 1 $$;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select criar_vaga(jsonb_build_object('funcao','Servente','dias',jsonb_build_array(public.hoje()+4),'valor_diaria',120,
  'endereco','Rua X, 1','bairro','Centro','lat',-11.86,'lng',-55.50))->>'gratis_ate' is null as ok \gset
\if :ok \echo 'ok campanha acaba quando completa as vagas' \else \echo 'FALHOU limite da campanha' \q \endif
reset role;
-- lançamento: contatos grátis para todos até a data
create or replace function public._contatos_gratis_ate() returns date language sql immutable as $$ select public.hoje() + 5 $$;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select preco_contato() = 0 and (campanhas()->>'contatos_gratis_ate')::date = public.hoje() + 5 as ok \gset
\if :ok \echo 'ok contatos grátis para todos no lançamento' \else \echo 'FALHOU grátis para todos' \q \endif
reset role;
create or replace function public._campanha_vagas() returns int language sql immutable as $$ select 50 $$;
update contratantes set gratis_ate = null where id = :'C1';
set role authenticated;
select criar_vaga(jsonb_build_object('funcao','Ajudante geral','dias',jsonb_build_array(public.hoje()+4),'valor_diaria',120,
  'endereco','Rua X, 1','bairro','Centro','lat',-11.86,'lng',-55.50))->>'gratis_ate' is null as ok \gset
\if :ok \echo 'ok lançamento não gasta as vagas da campanha dos 50' \else \echo 'FALHOU campanha gasta no lançamento' \q \endif
reset role;
create or replace function public._campanha_vagas() returns int language sql immutable as $$ select 0 $$;
create or replace function public._contatos_gratis_ate() returns date language sql immutable as $$ select date '2000-01-01' $$;
select set_config('request.jwt.claim.sub', :'C1', false) as _sc \gset
set role authenticated;
select preco_contato() = 20 and campanhas()->>'contatos_gratis_ate' is null as ok \gset
\if :ok \echo 'ok depois da data volta a cobrar' \else \echo 'FALHOU fim do grátis para todos' \q \endif
reset role;

\echo '-- notificações'
select (select count(*) from notificacoes where usuario_id = :'C1' and tipo = 'candidato') > 0
   and (select count(*) from notificacoes where usuario_id = :'W1' and tipo = 'liberado') > 0
   and (select count(*) from notificacoes where usuario_id = :'C1' and tipo = 'confirmou') > 0 as ok \gset
\if :ok \echo 'ok avisos de candidato, contato liberado e confirmação' \else \echo 'FALHOU avisos de candidatura' \q \endif
select (select count(*) from notificacoes where tipo = 'vaga_mudou') > 0 as ok \gset
\if :ok \echo 'ok aviso de vaga alterada' \else \echo 'FALHOU aviso vaga mudou' \q \endif
update vagas set status = 'encerrada' where contratante_id = :'C2';
select set_config('request.jwt.claim.sub', :'W2', false) as _sc \gset
set role authenticated;
select salvar_alerta_vagas(array[public.hoje() + 6], -11.86, -55.50, 10) is null as _x \gset
select pg_temp.espera_erro($$select salvar_push('{"endpoint":"http://x","p256dh":"a","auth":"b"}')$$, 'Inscrição inválida');
select (salvar_push(jsonb_build_object('endpoint','https://push.exemplo.com/abc','p256dh',repeat('A', 87),'auth',repeat('B', 22),'aparelho','teste')))->>'ok' = 'true' as ok \gset
\if :ok \echo 'ok inscrição de push salva' \else \echo 'FALHOU salvar_push' \q \endif
reset role;
select set_config('request.jwt.claim.sub', :'C2', false) as _sc \gset
set role authenticated;
select criar_vaga(jsonb_build_object('funcao','Garçom de evento','dias',jsonb_build_array(public.hoje()+6),'valor_diaria',130,
  'endereco','Rua X, 1','bairro','Centro','lat',-11.861,'lng',-55.501)) is not null as _x \gset
select criar_vaga(jsonb_build_object('funcao','Longe demais','dias',jsonb_build_array(public.hoje()+6),'valor_diaria',130,
  'endereco','Rua X, 1','bairro','Centro','lat',-12.5,'lng',-55.50)) is not null as _x \gset
reset role;
select (select count(*) from notificacoes where usuario_id = :'W2' and tipo = 'vaga_nova' and titulo like '%Garçom de evento') = 1
   and (select count(*) from notificacoes where usuario_id = :'W2' and titulo like '%Longe demais') = 0 as ok \gset
\if :ok \echo 'ok aviso de vaga nova perto nos dias livres (longe não avisa)' \else \echo 'FALHOU aviso vaga nova' \q \endif
select set_config('request.jwt.claim.sub', :'W2', false) as _sc \gset
set role authenticated;
select notificacoes_nao_lidas() > 0 and jsonb_array_length(minhas_notificacoes()) > 0 as ok \gset
\if :ok \echo 'ok sininho mostra os avisos' \else \echo 'FALHOU minhas_notificacoes' \q \endif
select marcar_notificacoes_lidas() is null as _x \gset
select notificacoes_nao_lidas() = 0 as ok \gset
\if :ok \echo 'ok marcar como lidas' \else \echo 'FALHOU marcar lidas' \q \endif
select pg_temp.espera_erro('select count(*) from notificacoes', 'permission denied');
reset role;
update profissionais set pago_ate = public.hoje() + 3, renovar = false, status = 'ativo' where id = :'P1';
select set_config('request.jwt.claim.sub', '', false) as _sc \gset
select public._notificar_vencimentos() >= 1 as _x \gset
select public._notificar_vencimentos() >= 1 as _x \gset
select (select count(*) from notificacoes where usuario_id = :'P1' and tipo = 'vence') = 1 as ok \gset
\if :ok \echo 'ok aviso de anúncio vencendo (sem repetir)' \else \echo 'FALHOU aviso vencimento' \q \endif
select (select count(*) from notificacoes where usuario_id = :'P1' and tipo = 'avaliacao') > 0 as ok \gset
\if :ok \echo 'ok aviso de nova avaliação para o profissional' \else \echo 'FALHOU aviso avaliação prof' \q \endif

\echo '-- cadastro sem foto, data de nascimento e excluir conta'
insert into auth.users values ('77777777-7777-7777-7777-777777777777','x7@t.com');
select set_config('request.jwt.claim.sub', '77777777-7777-7777-7777-777777777777', false) as _sc \gset
set role authenticated;
select definir_tipo('trabalhador') is not null as _x \gset
select pg_temp.espera_erro($$select salvar_trabalhador('{"nome":"Zé Teste","nascimento":"1900-01-01","whatsapp":"66999887766","cpf":"418.273.650-80","rua":"Rua B","numero":"2","bairro":"Centro","cidade":"Sinop-MT","apresentacao":"Ajudante geral com experiência em obra.","lgpd":true}')$$, 'Confira a data');
select (salvar_trabalhador('{"nome":"Zé Teste","nascimento":"1990-01-01","whatsapp":"66999887766","cpf":"418.273.650-80","rua":"Rua B","numero":"2","bairro":"Centro","cidade":"Sinop-MT","apresentacao":"Ajudante geral com experiência em obra.","lgpd":true}'))->>'foto_path' is null as ok \gset
\if :ok \echo 'ok cadastro de trabalhador sem foto' \else \echo 'FALHOU sem foto' \q \endif
select pg_temp.espera_erro($$select excluir_minha_conta('sim')$$, 'EXCLUIR');
select (excluir_minha_conta('excluir'))->>'ok' = 'true' as ok \gset
reset role;
select not exists (select 1 from auth.users where id = '77777777-7777-7777-7777-777777777777')
   and not exists (select 1 from trabalhadores where id = '77777777-7777-7777-7777-777777777777') as ok \gset
\if :ok \echo 'ok conta excluída com os dados' \else \echo 'FALHOU excluir conta' \q \endif
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro($$select excluir_minha_conta('EXCLUIR')$$, 'moderação');
reset role;

\echo '-- anon não executa nada'
select set_config('request.jwt.claim.sub', '', false) as _sc \gset
set role anon;
select pg_temp.espera_erro('select confirmar_pagamento(gen_random_uuid())', 'permission denied');
reset role;

\echo '-- cadastro guiado: diária + empresa própria num cadastro só'
insert into auth.users values ('a8888888-8888-8888-8888-888888888888','ambos@t.com');
select set_config('request.jwt.claim.sub', 'a8888888-8888-8888-8888-888888888888', false) as _sc \gset
set role authenticated;
-- vitrine inválida: nada é salvo (nem o cadastro de diária)
select pg_temp.espera_erro($$select salvar_ambos('{"nome":"Ana Lima","nascimento":"1990-05-01","whatsapp":"66999001122","cpf":"735.126.480-53","rua":"Rua C","numero":"3","bairro":"Centro","cidade":"Sinop-MT","apresentacao":"Diarista e faxina pesada.","lgpd_aceite":true}', '{"nome":"Ana Lima","whatsapp":"66999001122","documento":"73512648053","servicos":[],"toda_sinop":true,"lgpd":true}')$$, 'de 1 a 3');
reset role;
select not exists (select 1 from trabalhadores where id = 'a8888888-8888-8888-8888-888888888888') as ok \gset
\if :ok \echo 'ok cadastro duplo é tudo ou nada' \else \echo 'FALHOU salvar_ambos atômico' \q \endif
set role authenticated;
select (x->>'pago_ate')::date is not distinct from case when public.hoje() <= public._prof_promo_ate() then (public.hoje() + interval '3 months')::date end as ok
  from (select salvar_ambos('{"nome":"Ana Lima","nascimento":"1990-05-01","whatsapp":"66999001122","cpf":"735.126.480-53","rua":"Rua C","numero":"3","bairro":"Centro","cidade":"Sinop-MT","apresentacao":"Diarista e faxina pesada.","lgpd_aceite":true}', '{"nome":"Ana Limpeza","whatsapp":"66999001122","documento":"73512648053","servicos":["diarista"],"descricao":"Faxina residencial.","toda_sinop":true,"lgpd":true}') x) s \gset
\if :ok \echo 'ok cadastro duplo: vitrine segue a regra do lançamento' \else \echo 'FALHOU salvar_ambos' \q \endif
select meu_perfil()->>'tipo' = 'trabalhador' and (meu_perfil()->>'tem_trabalhador')::boolean and (meu_perfil()->>'tem_profissional')::boolean as ok \gset
\if :ok \echo 'ok conta com os dois perfis, no modo Diárias' \else \echo 'FALHOU perfis do cadastro duplo' \q \endif
reset role;
-- vitrine vencida e sem pagamento: só o anúncio sai do ar, a diária continua
update profissionais set pago_ate = public.hoje() - 10 where id = 'a8888888-8888-8888-8888-888888888888';
select exists (select 1 from trabalhadores where id = 'a8888888-8888-8888-8888-888888888888')
   and (select count(*) from profissionais where id = 'a8888888-8888-8888-8888-888888888888' and pago_ate >= public.hoje() - 3) = 0 as ok \gset
\if :ok \echo 'ok vitrine vencida não derruba a diária' \else \echo 'FALHOU vitrine vencida' \q \endif
-- anúncio novo depois de 10/01/2027: paga desde o início (sem meses grátis nem selo)
create or replace function public._prof_promo_ate() returns date language sql immutable as $$ select date '2000-01-01' $$;
insert into auth.users values ('a9999999-9999-9999-9999-999999999999','depois@t.com');
select set_config('request.jwt.claim.sub', 'a9999999-9999-9999-9999-999999999999', false) as _sc \gset
set role authenticated;
select definir_tipo('profissional') is not null as _x \gset
select x->>'plano' is null and not (x->>'fundador')::boolean and x->>'pago_ate' is null as ok
  from (select salvar_profissional('{"nome":"Bruno Reis","whatsapp":"66999003344","documento":"284.019.736-78","servicos":["jardinagem"],"toda_sinop":true,"lgpd":true}') x) s \gset
reset role;
create or replace function public._prof_promo_ate() returns date language sql immutable as $$ select date '2027-01-10' $$;
\if :ok \echo 'ok depois de 10/01: sem meses grátis, R$ 5/mês desde o início' \else \echo 'FALHOU regra depois do lançamento' \q \endif

\echo '-- moderação classifica onde a conta aparece (sem apagar dados)'
select set_config('request.jwt.claim.sub', :'P1', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro($$select admin_classificar_conta(auth.uid(), array['contratante'])$$, 'restrito');
reset role;
select count(*) > 0 as vis_antes from public.listar_profissionais() x where x->>'id' = :'P1' \gset
select pago_ate::text as pa_antes, fundador::text as fu_antes from public.profissionais where id = :'P1' \gset
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select pg_temp.espera_erro(format('select admin_classificar_conta(%L, array[]::text[])', :'P1'), 'pelo menos um');
select pg_temp.espera_erro(format('select admin_classificar_conta(%L, array[''chefe''])', :'P1'), 'inválido');
select (admin_classificar_conta(:'P1', array['contratante','trabalhador']))->>'tipo' = 'trabalhador' as ok \gset
\if :ok \echo 'ok classificação troca o modo atual para um perfil marcado' \else \echo 'FALHOU classificar' \q \endif
select exists (select 1 from jsonb_array_elements(admin_contas()) x where x->>'id' = :'P1' and x->'perfis' = '["trabalhador","contratante"]'::jsonb and (x->>'cad_profissional')::boolean) as ok \gset
\if :ok \echo 'ok admin_contas mostra a classificação e os cadastros existentes' \else \echo 'FALHOU admin_contas' \q \endif
reset role;
select not exists (select 1 from public.listar_profissionais() x where x->>'id' = :'P1')
   and (select pago_ate::text = :'pa_antes' and fundador::text = :'fu_antes' from public.profissionais where id = :'P1') as ok \gset
\if :ok \echo 'ok fora da vitrine, sem apagar anúncio, meses grátis nem selo' \else \echo 'FALHOU esconder da vitrine' \q \endif
select set_config('request.jwt.claim.sub', :'P1', false) as _sc \gset
set role authenticated;
select not (meu_perfil()->>'tem_profissional')::boolean and (meu_perfil()->>'tem_contratante')::boolean and meu_perfil()->>'tipo' = 'trabalhador' as ok \gset
\if :ok \echo 'ok a conta vê só os perfis marcados' \else \echo 'FALHOU meu_perfil classificado' \q \endif
-- a própria pessoa ativa de novo ("Quero também anunciar meu negócio"): volta para a classificação
select (definir_tipo('profissional')->>'tem_profissional')::boolean as ok \gset
\if :ok \echo 'ok "Quero também" acrescenta o perfil na classificação' \else \echo 'FALHOU definir_tipo classificado' \q \endif
reset role;
select (select count(*) > 0 from public.listar_profissionais() x where x->>'id' = :'P1') = :'vis_antes'::boolean as ok \gset
\if :ok \echo 'ok volta para a vitrine como estava' \else \echo 'FALHOU voltar para a vitrine' \q \endif
-- contratante escondido: as vagas dele saem da lista de diárias
select set_config('request.jwt.claim.sub', :'AD', false) as _sc \gset
set role authenticated;
select admin_classificar_conta(:'C1', array['trabalhador']) is not null as _x \gset
reset role;
select set_config('request.jwt.claim.sub', :'W1', false) as _sc \gset
set role authenticated;
select not exists (select 1 from vagas_disponiveis(array(select public.hoje() + g from generate_series(0, 14) g), null, null, null) x
  join public.vagas v on v.id = (x->>'id')::uuid where v.contratante_id = :'C1') as ok \gset
reset role;
\if :ok \echo 'ok vagas de quem não divulga vaga saem da lista' \else \echo 'FALHOU esconder vagas' \q \endif
update public.profiles set perfis = null where id = :'C1';

\echo 'TODOS OS TESTES PASSARAM'
SQL
if grep -q "FALHOU\|ERROR" /tmp/freelasinop-test.txt || ! grep -q "TODOS OS TESTES PASSARAM" /tmp/freelasinop-test.txt; then echo "RESULTADO: FALHA"; exit 1; fi
echo "RESULTADO: OK"
