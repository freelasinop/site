-- =====================================================================
-- freelaSinop – banco de dados (Supabase / Postgres)
-- Rode este arquivo inteiro no SQL Editor do Supabase. Pode rodar de novo
-- sem perder dados (é idempotente).
--
-- Tornar a dona administradora (depois de criar a conta dela no site):
--   insert into profiles (id, tipo)
--     select id, 'admin' from auth.users where email = 'SEU_EMAIL'
--   on conflict (id) do update set tipo = 'admin';
-- =====================================================================

create extension if not exists pgcrypto;

-- Data e hora de Sinop (America/Cuiaba, UTC-4). O Supabase roda em UTC: entre 20h e 24h em Sinop
-- o "current_date" do servidor já seria o dia seguinte. Use sempre public.hoje().
create or replace function public.hoje() returns date
language sql stable as $$ select (now() at time zone 'America/Cuiaba')::date $$;
create or replace function public.agora_local() returns timestamp
language sql stable as $$ select now() at time zone 'America/Cuiaba' $$;

-- ---------------------------------------------------------------------
-- Funções utilitárias
-- ---------------------------------------------------------------------
create or replace function public.so_digitos(t text) returns text
language sql immutable as $$ select regexp_replace(coalesce(t, ''), '\D', '', 'g') $$;

create or replace function public.cpf_valido(t text) returns boolean
language plpgsql immutable as $$
declare s text := public.so_digitos(t); soma int; d int; i int;
begin
  if length(s) <> 11 or s ~ '^(\d)\1{10}$' then return false; end if;
  soma := 0;
  for i in 1..9 loop soma := soma + substr(s, i, 1)::int * (11 - i); end loop;
  d := (soma * 10) % 11; if d = 10 then d := 0; end if;
  if d <> substr(s, 10, 1)::int then return false; end if;
  soma := 0;
  for i in 1..10 loop soma := soma + substr(s, i, 1)::int * (12 - i); end loop;
  d := (soma * 10) % 11; if d = 10 then d := 0; end if;
  return d = substr(s, 11, 1)::int;
end $$;

create or replace function public.cnpj_valido(t text) returns boolean
language plpgsql immutable as $$
declare s text := public.so_digitos(t);
  w1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2];
  w2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
  soma int; r int; d1 int; d2 int; i int;
begin
  if length(s) <> 14 or s ~ '^(\d)\1{13}$' then return false; end if;
  soma := 0;
  for i in 1..12 loop soma := soma + substr(s, i, 1)::int * w1[i]; end loop;
  r := soma % 11; d1 := case when r < 2 then 0 else 11 - r end;
  soma := 0;
  for i in 1..13 loop soma := soma + substr(s, i, 1)::int * w2[i]; end loop;
  r := soma % 11; d2 := case when r < 2 then 0 else 11 - r end;
  return d1 = substr(s, 13, 1)::int and d2 = substr(s, 14, 1)::int;
end $$;

create or replace function public.contar_palavras(t text) returns int
language sql immutable as $$
  select case when btrim(coalesce(t, '')) = '' then 0
    else array_length(regexp_split_to_array(btrim(t), '\s+'), 1) end
$$;

-- ---------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  tipo text not null check (tipo in ('trabalhador','contratante','admin')),
  created_at timestamptz not null default now()
);
-- Moderador: pode abrir a moderação sem perder o próprio perfil de trabalhador/contratante.
alter table public.profiles add column if not exists moderador boolean not null default false;

create table if not exists public.trabalhadores (
  id uuid primary key references public.profiles(id) on delete cascade,
  nome text not null,
  nascimento date not null,
  foto_path text,
  whatsapp text not null,
  cpf text not null unique,
  cep text, rua text, numero text, complemento text, bairro text, cidade text,
  apresentacao text not null,
  lgpd_aceite_em timestamptz,
  nota numeric not null default 5,
  n_avaliacoes int not null default 0,
  presencas int not null default 0,
  faltas int not null default 0,
  strikes int not null default 0,
  suspenso_ate timestamptz,
  banido boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.contratantes (
  id uuid primary key references public.profiles(id) on delete cascade,
  tipo_doc text not null check (tipo_doc in ('pj','pf')),
  nome text not null,
  documento text not null unique,
  responsavel text,
  whatsapp text,
  endereco text,
  plano text not null default 'avulso' check (plano in ('avulso','mensal')),
  plano_ate date,
  credito numeric not null default 0,
  desconto_prox numeric not null default 0,
  nota numeric not null default 5,
  n_avaliacoes int not null default 0,
  strikes int not null default 0,
  status text not null default 'ativa' check (status in ('ativa','advertida','banida')),
  lgpd_aceite_em timestamptz,
  created_at timestamptz not null default now()
);
alter table public.contratantes add column if not exists logo_path text;
-- false = contratante cancelou a renovação: o plano vale até plano_ate e depois volta sozinho para o avulso.
alter table public.contratantes add column if not exists plano_renovar boolean not null default true;

create table if not exists public.documentos_bonus (
  documento text primary key,
  usado_em timestamptz not null default now()
);

create table if not exists public.vagas (
  id uuid primary key default gen_random_uuid(),
  contratante_id uuid not null references public.contratantes(id) on delete cascade,
  funcao text not null,
  dias date[] not null,
  valor_diaria numeric not null check (valor_diaria > 0),
  hora_inicio time not null,
  hora_fim time not null,
  endereco text not null,
  bairro text not null,
  lat double precision,
  lng double precision,
  qtd int not null default 1 check (qtd >= 1),
  pagamento text,
  extras text[] not null default '{}',
  info text,
  status text not null default 'aberta' check (status in ('aberta','encerrada')),
  created_at timestamptz not null default now()
);
create index if not exists vagas_contratante_idx on public.vagas(contratante_id);
-- Segredo do "código de presença": só o contratante vê. O app dele gera um código de 6 dígitos que muda
-- a cada 5 minutos (funciona sem internet); o trabalhador digita no check-in e isso prova a hora em que esteve lá.
alter table public.vagas add column if not exists codigo_segredo text not null
  default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

create table if not exists public.candidaturas (
  id uuid primary key default gen_random_uuid(),
  vaga_id uuid not null references public.vagas(id) on delete cascade,
  trabalhador_id uuid not null references public.trabalhadores(id) on delete cascade,
  dias date[] not null,
  status text not null default 'enviada',
  liberada_em timestamptz,
  valor_pago numeric not null default 0,
  confirmada_em timestamptz,
  checkin_em timestamptz,
  checkin_lat double precision,
  checkin_lng double precision,
  checkin_dist_m int,
  checkin_foto text,
  falta_em timestamptz,
  falta_processada boolean not null default false,
  aval_trab boolean not null default false,
  aval_contr boolean not null default false,
  created_at timestamptz not null default now(),
  unique (vaga_id, trabalhador_id)
);
create index if not exists cand_trab_idx on public.candidaturas(trabalhador_id);
-- Check-in sem internet: o app guarda no aparelho e envia depois.
alter table public.candidaturas add column if not exists checkin_offline boolean not null default false;
alter table public.candidaturas add column if not exists concluida_em timestamptz;
alter table public.candidaturas add column if not exists checkin_recebido_em timestamptz;
alter table public.candidaturas add column if not exists checkin_precisao_m int;
alter table public.candidaturas add column if not exists checkin_codigo_ok boolean;
alter table public.candidaturas add column if not exists checkin_relogio_dif_s int;
-- Vaga alterada pelo contratante depois da candidatura: o trabalhador é avisado e pode desistir sem penalidade
-- até o início da diária (ou tocar em "Continuo na vaga").
alter table public.candidaturas add column if not exists alteracao_pendente boolean not null default false;
alter table public.candidaturas add column if not exists alteracao_txt text;
alter table public.candidaturas add column if not exists alteracao_em timestamptz;
alter table public.vagas add column if not exists alterada_em timestamptz;
-- sem_resposta: liberada e não confirmada em 12 h | ocorrencia: pedido de crédito em análise
-- justificada: faltou com justificativa aceita | encerrada: pedido de crédito negado
alter table public.candidaturas drop constraint if exists candidaturas_status_check;
alter table public.candidaturas add constraint candidaturas_status_check check (status in
  ('enviada','liberada','confirmada','concluida','falta','contestada','recusada','dispensada','cancelada',
   'sem_resposta','ocorrencia','justificada','encerrada'));

create table if not exists public.pagamentos (
  id uuid primary key default gen_random_uuid(),
  contratante_id uuid not null references public.contratantes(id) on delete cascade,
  tipo text not null check (tipo in ('contato','plano')),
  candidatura_id uuid references public.candidaturas(id) on delete set null,
  valor numeric not null,
  status text not null default 'pendente' check (status in ('pendente','pago','cancelado')),
  metodo text not null default 'manual' check (metodo in ('manual','asaas')),
  asaas_id text,
  pix_copia_cola text,
  pix_qr_base64 text,
  created_at timestamptz not null default now(),
  pago_em timestamptz
);
create index if not exists pag_contr_idx on public.pagamentos(contratante_id);

create table if not exists public.avaliacoes (
  id uuid primary key default gen_random_uuid(),
  candidatura_id uuid not null references public.candidaturas(id) on delete cascade,
  autor_id uuid not null references public.profiles(id) on delete cascade,
  alvo_id uuid not null references public.profiles(id) on delete cascade,
  alvo_tipo text not null check (alvo_tipo in ('trabalhador','contratante')),
  estrelas int not null check (estrelas between 1 and 5),
  motivos text[] not null default '{}',
  comentario text,
  created_at timestamptz not null default now(),
  aplicada boolean not null default false,
  unique (candidatura_id, autor_id)
);

create table if not exists public.disputas (
  id uuid primary key default gen_random_uuid(),
  candidatura_id uuid not null unique references public.candidaturas(id) on delete cascade,
  texto text not null,
  arquivos text[] not null default '{}',
  status text not null default 'aberta' check (status in ('aberta','falta_confirmada','presenca_comprovada')),
  created_at timestamptz not null default now(),
  resolvida_em timestamptz
);

-- Pedido de crédito / ocorrência (substitui "disputas").
-- motivo: sem_resposta (sumiu após liberar), faltou (confirmou e não foi), desmarcou (< 12 h do início)
create table if not exists public.ocorrencias (
  id uuid primary key default gen_random_uuid(),
  candidatura_id uuid not null unique references public.candidaturas(id) on delete cascade,
  motivo text not null check (motivo in ('sem_resposta','faltou','desmarcou')),
  aberta_por text not null check (aberta_por in ('contratante','trabalhador')),
  contratante_texto text,
  contratante_arquivos text[] not null default '{}',
  trabalhador_resposta text check (trabalhador_resposta in ('justificou','contestou')),
  trabalhador_texto text,
  trabalhador_arquivos text[] not null default '{}',
  respondida_em timestamptz,
  status text not null default 'aberta'
    check (status in ('aberta','falta','justificada','improcedente','presenca_comprovada')),
  automatica boolean not null default false,
  decisao_obs text,
  created_at timestamptz not null default now(),
  resolvida_em timestamptz
);

-- ---------------------------------------------------------------------
-- Triggers de validação
-- ---------------------------------------------------------------------
create or replace function public.trg_trabalhador_valida() returns trigger
language plpgsql as $$
declare n int;
begin
  new.cpf := public.so_digitos(new.cpf);
  new.whatsapp := public.so_digitos(new.whatsapp);
  if not public.cpf_valido(new.cpf) then raise exception 'CPF inválido.'; end if;
  if length(new.whatsapp) <> 11 then raise exception 'WhatsApp inválido: use DDD + 9 dígitos.'; end if;
  if new.nascimento is null or new.nascimento > (public.hoje() - interval '18 years')::date then
    raise exception 'Cadastro permitido apenas para maiores de 18 anos.';
  end if;
  if length(btrim(coalesce(new.nome, ''))) < 3 or position(' ' in btrim(new.nome)) = 0 then
    raise exception 'Informe nome e sobrenome.';
  end if;
  n := public.contar_palavras(new.apresentacao);
  if n < 1 or n > 200 then raise exception 'A apresentação deve ter entre 1 e 200 palavras (agora: %).', n; end if;
  return new;
end $$;
drop trigger if exists trabalhador_valida on public.trabalhadores;
create trigger trabalhador_valida before insert or update of cpf, whatsapp, nascimento, nome, apresentacao
  on public.trabalhadores for each row execute function public.trg_trabalhador_valida();

create or replace function public.trg_contratante_valida() returns trigger
language plpgsql as $$
begin
  new.documento := public.so_digitos(new.documento);
  new.whatsapp := nullif(public.so_digitos(new.whatsapp), '');
  if new.tipo_doc = 'pj' and not public.cnpj_valido(new.documento) then raise exception 'CNPJ inválido.'; end if;
  if new.tipo_doc = 'pf' and not public.cpf_valido(new.documento) then raise exception 'CPF inválido.'; end if;
  if length(btrim(coalesce(new.nome, ''))) < 3 then raise exception 'Informe o nome.'; end if;
  if new.whatsapp is not null and length(new.whatsapp) <> 11 then
    raise exception 'WhatsApp inválido: use DDD + 9 dígitos.';
  end if;
  return new;
end $$;
drop trigger if exists contratante_valida on public.contratantes;
create trigger contratante_valida before insert or update of documento, tipo_doc, whatsapp, nome
  on public.contratantes for each row execute function public.trg_contratante_valida();

create or replace function public.plano_ativo(c public.contratantes) returns boolean
language sql stable as $$ select c.plano = 'mensal' and c.plano_ate is not null and c.plano_ate >= public.hoje() $$;

create or replace function public.trg_vaga_valida() returns trigger
language plpgsql as $$
declare c public.contratantes; ativas int; lim int;
begin
  select * into c from public.contratantes where id = new.contratante_id;
  if c.status = 'banida' then raise exception 'Conta banida: não é possível publicar vagas.'; end if;
  if new.dias is null or cardinality(new.dias) = 0 then raise exception 'Escolha pelo menos um dia.'; end if;
  if exists (select 1 from unnest(new.dias) d where d < public.hoje()) then
    raise exception 'Não é possível publicar vaga para dias que já passaram.';
  end if;
  if tg_op = 'INSERT' and public.hoje() = any(new.dias) and new.hora_inicio <= public.agora_local()::time then
    raise exception 'Para hoje, o horário de início já passou. Escolha um horário mais tarde ou outro dia.';
  end if;
  select array_agg(distinct d order by d) into new.dias from unnest(new.dias) d;
  select count(*) into ativas from public.vagas v
    where v.contratante_id = new.contratante_id and v.status = 'aberta'
      and (select max(d) from unnest(v.dias) d) >= public.hoje();
  lim := case when public.plano_ativo(c) then 20 else 5 end;
  if ativas >= lim then
    raise exception 'Limite de % vagas ativas atingido.%', lim,
      case when lim = 5 then ' No Plano Mensal o limite é 20.' else '' end;
  end if;
  return new;
end $$;
drop trigger if exists vaga_valida on public.vagas;
create trigger vaga_valida before insert on public.vagas
  for each row execute function public.trg_vaga_valida();

-- ---------------------------------------------------------------------
-- RLS (o acesso de verdade passa pelas funções abaixo)
-- ---------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.trabalhadores enable row level security;
alter table public.contratantes enable row level security;
alter table public.documentos_bonus enable row level security;
alter table public.vagas enable row level security;
alter table public.candidaturas enable row level security;
alter table public.pagamentos enable row level security;
alter table public.avaliacoes enable row level security;
alter table public.disputas enable row level security;
alter table public.ocorrencias enable row level security;

drop policy if exists profiles_proprio on public.profiles;
create policy profiles_proprio on public.profiles for select to authenticated using (id = auth.uid());
drop policy if exists trab_proprio on public.trabalhadores;
create policy trab_proprio on public.trabalhadores for select to authenticated using (id = auth.uid());
drop policy if exists contr_proprio on public.contratantes;
create policy contr_proprio on public.contratantes for select to authenticated using (id = auth.uid());
drop policy if exists vagas_proprias on public.vagas;
create policy vagas_proprias on public.vagas for select to authenticated using (contratante_id = auth.uid());
drop policy if exists cand_proprias on public.candidaturas;
create policy cand_proprias on public.candidaturas for select to authenticated using (trabalhador_id = auth.uid());
drop policy if exists pag_proprios on public.pagamentos;
create policy pag_proprios on public.pagamentos for select to authenticated using (contratante_id = auth.uid());
drop policy if exists aval_proprias on public.avaliacoes;
create policy aval_proprias on public.avaliacoes for select to authenticated using (autor_id = auth.uid());
drop policy if exists disp_proprias on public.disputas;
create policy disp_proprias on public.disputas for select to authenticated using (
  exists (select 1 from public.candidaturas c where c.id = candidatura_id and c.trabalhador_id = auth.uid()));

drop policy if exists oc_partes on public.ocorrencias;
create policy oc_partes on public.ocorrencias for select to authenticated using (
  exists (select 1 from public.candidaturas c join public.vagas v on v.id = c.vaga_id
          where c.id = candidatura_id and (c.trabalhador_id = auth.uid() or v.contratante_id = auth.uid())));

revoke all on all tables in schema public from anon;
grant select on public.profiles, public.trabalhadores, public.contratantes, public.vagas,
  public.candidaturas, public.pagamentos, public.avaliacoes, public.disputas, public.ocorrencias to authenticated;
revoke insert, update, delete on all tables in schema public from authenticated;
grant all on all tables in schema public to service_role;

-- ---------------------------------------------------------------------
-- Funções internas
-- ---------------------------------------------------------------------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and (tipo = 'admin' or moderador))
$$;

-- Sem usuário logado (service_role, cron, SQL Editor) ou admin.
create or replace function public._pode_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is null or public.is_admin()
$$;

create or replace function public._exigir_trabalhador() returns public.trabalhadores
language plpgsql stable security definer set search_path = public as $$
declare t public.trabalhadores;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  select * into t from public.trabalhadores where id = auth.uid();
  if t.id is null then raise exception 'Complete seu cadastro de trabalhador primeiro.'; end if;
  return t;
end $$;

create or replace function public._exigir_contratante() returns public.contratantes
language plpgsql stable security definer set search_path = public as $$
declare c public.contratantes;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  select * into c from public.contratantes where id = auth.uid();
  if c.id is null then raise exception 'Complete seu cadastro de contratante primeiro.'; end if;
  return c;
end $$;

create or replace function public._trabalhador_bloqueio(t public.trabalhadores) returns text
language sql stable as $$
  select case
    when t.banido then 'Sua conta foi banida por faltas repetidas.'
    when t.suspenso_ate is not null and t.suspenso_ate > now()
      then 'Conta suspensa até ' || to_char(t.suspenso_ate at time zone 'America/Cuiaba', 'DD/MM/YYYY') || '.'
    else null end
$$;

create or replace function public._penalizar_trabalhador(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s int;
begin
  update public.trabalhadores set strikes = strikes + 1 where id = p_id returning strikes into s;
  if s = 1 then update public.trabalhadores set suspenso_ate = now() + interval '7 days' where id = p_id;
  elsif s = 2 then update public.trabalhadores set suspenso_ate = now() + interval '30 days' where id = p_id;
  elsif s >= 3 then update public.trabalhadores set banido = true where id = p_id;
  end if;
end $$;

create or replace function public._penalizar_contratante(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.contratantes set strikes = strikes + 1,
    status = case when strikes + 1 >= 2 then 'banida' else 'advertida' end
  where id = p_id;
end $$;

create or replace function public._liberar(p_cand uuid, p_valor numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.candidaturas set status = 'liberada', liberada_em = now(), valor_pago = coalesce(p_valor, 0)
  where id = p_cand;
end $$;

-- Devolução quando o trabalhador desiste ou não confirma.
create or replace function public._devolver(p_cand uuid) returns void
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas; c public.contratantes;
begin
  select * into ca from public.candidaturas where id = p_cand;
  select c2.* into c from public.contratantes c2 join public.vagas v on v.contratante_id = c2.id where v.id = ca.vaga_id;
  if ca.valor_pago > 0 then
    update public.contratantes set credito = credito + ca.valor_pago where id = c.id;
  elsif public.plano_ativo(c) then
    update public.contratantes set desconto_prox = 20 where id = c.id;
  end if;
end $$;

create or replace function public._aplicar_avaliacao(p_av uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.avaliacoes;
begin
  select * into a from public.avaliacoes where id = p_av and not aplicada;
  if a.id is null then return; end if;
  if a.alvo_tipo = 'trabalhador' then
    update public.trabalhadores set nota = round((nota * n_avaliacoes + a.estrelas) / (n_avaliacoes + 1), 2),
      n_avaliacoes = n_avaliacoes + 1 where id = a.alvo_id;
  else
    update public.contratantes set nota = round((nota * n_avaliacoes + a.estrelas) / (n_avaliacoes + 1), 2),
      n_avaliacoes = n_avaliacoes + 1 where id = a.alvo_id;
  end if;
  update public.avaliacoes set aplicada = true where id = a.id;
end $$;

create or replace function public._dist_m(lat1 float8, lng1 float8, lat2 float8, lng2 float8) returns int
language sql immutable as $$
  select round(2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))::int
$$;

create or replace function public._jsonb_text_array(j jsonb) returns text[]
language sql immutable as $$
  select case when jsonb_typeof(j) = 'array' then array(select jsonb_array_elements_text(j)) else '{}'::text[] end
$$;

-- Código de presença: HMAC-SHA256(segredo, janela de 5 min) -> 6 dígitos. Igual ao calculado no app (js/codigo.js).
create or replace function public._codigo_presenca(p_segredo text, p_janela bigint) returns text
language sql immutable set search_path = public, extensions as $$
  select lpad(((('x' || '00000000' || substr(encode(hmac(p_janela::text, p_segredo, 'sha256'), 'hex'), 1, 8))::bit(64)::bigint)
    % 1000000)::text, 6, '0')
$$;
-- Confere o código para o momento informado (aceita a janela anterior e a seguinte: ±5 min).
create or replace function public._codigo_confere(p_segredo text, p_quando timestamptz, p_codigo text) returns boolean
language sql immutable set search_path = public, extensions as $$
  select exists (select 1 from generate_series(-1, 1) k
    where public._codigo_presenca(p_segredo, floor(extract(epoch from p_quando) / 300)::bigint + k) = btrim(coalesce(p_codigo, '')))
$$;

-- Próximo início ainda não passado de uma vaga (dia + hora de início, horário de Sinop); null se todos passaram.
create or replace function public._proximo_inicio(v public.vagas) returns timestamptz
language sql stable as $$
  select min((d + v.hora_inicio) at time zone 'America/Cuiaba') from unnest(v.dias) d
  where (d + v.hora_inicio) at time zone 'America/Cuiaba' > now()
$$;

-- Início combinado da diária (1º dia + hora de início, horário de Sinop).
create or replace function public._inicio_cand(p_cand uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select ((select min(d) from unnest(ca.dias) d) + v.hora_inicio) at time zone 'America/Cuiaba'
  from public.candidaturas ca join public.vagas v on v.id = ca.vaga_id where ca.id = p_cand
$$;

create or replace function public._oc_json(p_cand uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', o.id, 'motivo', o.motivo, 'aberta_por', o.aberta_por, 'status', o.status,
    'trabalhador_resposta', o.trabalhador_resposta, 'respondida_em', o.respondida_em,
    'prazo_resposta', o.created_at + interval '48 hours', 'automatica', o.automatica,
    'decisao_obs', o.decisao_obs, 'created_at', o.created_at)
  from public.ocorrencias o where o.candidatura_id = p_cand
$$;

-- Decide uma ocorrência:
--  falta               -> crédito ao contratante + falta e penalidade ao trabalhador
--  justificada         -> crédito ao contratante, trabalhador não é negativado
--  improcedente        -> sem crédito, sem penalidade
--  presenca_comprovada -> sem crédito; presença conta para o trabalhador; contratante leva advertência
create or replace function public._decidir_ocorrencia(p_oc uuid, p_status text, p_obs text, p_auto boolean) returns void
language plpgsql security definer set search_path = public as $$
declare o public.ocorrencias; ca public.candidaturas; v public.vagas;
begin
  select * into o from public.ocorrencias where id = p_oc for update;
  if o.id is null then raise exception 'Ocorrência não encontrada.'; end if;
  if o.status <> 'aberta' then raise exception 'Esta ocorrência já foi decidida.'; end if;
  if p_status not in ('falta','justificada','improcedente','presenca_comprovada') then
    raise exception 'Decisão inválida.';
  end if;
  select * into ca from public.candidaturas where id = o.candidatura_id;
  select * into v from public.vagas where id = ca.vaga_id;
  update public.ocorrencias set status = p_status, decisao_obs = nullif(btrim(coalesce(p_obs, '')), ''),
    automatica = coalesce(p_auto, false), resolvida_em = now() where id = o.id;
  if p_status = 'falta' then
    perform public._devolver(ca.id);
    update public.candidaturas set status = 'falta', falta_em = coalesce(falta_em, now()), falta_processada = true
      where id = ca.id;
    update public.trabalhadores set faltas = faltas + 1 where id = ca.trabalhador_id;
    perform public._penalizar_trabalhador(ca.trabalhador_id);
  elsif p_status = 'justificada' then
    perform public._devolver(ca.id);
    update public.candidaturas set status = 'justificada', falta_processada = true where id = ca.id;
  elsif p_status = 'improcedente' then
    update public.candidaturas set status = 'encerrada', falta_processada = true where id = ca.id;
  else
    update public.candidaturas set status = 'concluida', falta_processada = true where id = ca.id;
    update public.trabalhadores set presencas = presencas + coalesce(cardinality(ca.dias), 1) where id = ca.trabalhador_id;
    perform public._penalizar_contratante(v.contratante_id);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- RPC: perfil e cadastro
-- ---------------------------------------------------------------------
create or replace function public.meu_perfil() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare tp text; d jsonb;
begin
  if auth.uid() is null then return jsonb_build_object('tipo', null, 'dados', null); end if;
  select tipo into tp from public.profiles where id = auth.uid();
  if tp = 'trabalhador' then select to_jsonb(t) into d from public.trabalhadores t where id = auth.uid();
  elsif tp = 'contratante' then select to_jsonb(c) into d from public.contratantes c where id = auth.uid();
  end if;
  return jsonb_build_object('tipo', tp, 'dados', d,
    'moderador', coalesce((select moderador or tipo = 'admin' from public.profiles where id = auth.uid()), false),
    'tem_trabalhador', exists (select 1 from public.trabalhadores where id = auth.uid()),
    'tem_contratante', exists (select 1 from public.contratantes where id = auth.uid()));
end $$;

-- Escolhe ou troca o modo da conta (trabalhar / contratar). Os dois cadastros ficam guardados.
create or replace function public.definir_tipo(p_tipo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare atual text;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  if p_tipo not in ('trabalhador','contratante') then raise exception 'Tipo de cadastro inválido.'; end if;
  select tipo into atual from public.profiles where id = auth.uid();
  if atual = 'admin' then raise exception 'A conta de moderação não troca de perfil.'; end if;
  insert into public.profiles (id, tipo) values (auth.uid(), p_tipo)
    on conflict (id) do update set tipo = excluded.tipo;
  return public.meu_perfil();
end $$;

create or replace function public.salvar_trabalhador(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tp text; r public.trabalhadores; existe boolean;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  select tipo into tp from public.profiles where id = auth.uid();
  if tp is distinct from 'trabalhador' then raise exception 'Esta conta não é de trabalhador.'; end if;
  select exists (select 1 from public.trabalhadores where id = auth.uid()) into existe;
  if not existe and not (coalesce((p->>'lgpd')::boolean, false) or coalesce((p->>'lgpd_aceite')::boolean, false) or nullif(p->>'lgpd_aceite_em', '') is not null) then
    raise exception 'É preciso aceitar os termos de uso e a política de privacidade.';
  end if;
  if not existe and nullif(p->>'foto_path', '') is null then raise exception 'Envie uma foto do rosto.'; end if;
  begin
    insert into public.trabalhadores as t (id, nome, nascimento, foto_path, whatsapp, cpf, cep, rua, numero,
      complemento, bairro, cidade, apresentacao, lgpd_aceite_em)
    values (auth.uid(), btrim(p->>'nome'), (p->>'nascimento')::date, nullif(p->>'foto_path', ''), p->>'whatsapp',
      p->>'cpf', p->>'cep', p->>'rua', p->>'numero', p->>'complemento', p->>'bairro', p->>'cidade',
      btrim(p->>'apresentacao'), now())
    on conflict (id) do update set
      nome = excluded.nome, nascimento = excluded.nascimento,
      foto_path = coalesce(excluded.foto_path, t.foto_path),
      whatsapp = excluded.whatsapp, cpf = excluded.cpf, cep = excluded.cep, rua = excluded.rua,
      numero = excluded.numero, complemento = excluded.complemento, bairro = excluded.bairro,
      cidade = excluded.cidade, apresentacao = excluded.apresentacao,
      lgpd_aceite_em = coalesce(t.lgpd_aceite_em, excluded.lgpd_aceite_em)
    returning * into r;
  exception when unique_violation then
    raise exception 'Este CPF já tem cadastro.';
  end;
  if r.rua is null or r.bairro is null or r.cidade is null or r.numero is null then
    raise exception 'Preencha o endereço completo.';
  end if;
  return to_jsonb(r);
end $$;

create or replace function public.salvar_contratante(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tp text; r public.contratantes; existe boolean;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  select tipo into tp from public.profiles where id = auth.uid();
  if tp is distinct from 'contratante' then raise exception 'Esta conta não é de contratante.'; end if;
  select exists (select 1 from public.contratantes where id = auth.uid()) into existe;
  if not existe and not (coalesce((p->>'lgpd')::boolean, false) or coalesce((p->>'lgpd_aceite')::boolean, false) or nullif(p->>'lgpd_aceite_em', '') is not null) then
    raise exception 'É preciso aceitar os termos de uso e a política de privacidade.';
  end if;
  begin
    insert into public.contratantes as c (id, tipo_doc, nome, documento, responsavel, whatsapp, endereco, logo_path, lgpd_aceite_em)
    values (auth.uid(), coalesce(p->>'tipo_doc', 'pj'), btrim(p->>'nome'), p->>'documento', p->>'responsavel',
      p->>'whatsapp', p->>'endereco', nullif(p->>'logo_path', ''), now())
    on conflict (id) do update set
      tipo_doc = excluded.tipo_doc, nome = excluded.nome, documento = excluded.documento,
      responsavel = excluded.responsavel, whatsapp = excluded.whatsapp, endereco = excluded.endereco,
      logo_path = case when p ? 'logo_path' then nullif(p->>'logo_path', '') else c.logo_path end,
      lgpd_aceite_em = coalesce(c.lgpd_aceite_em, excluded.lgpd_aceite_em)
    returning * into r;
  exception when unique_violation then
    raise exception 'Este CPF/CNPJ já tem cadastro.';
  end;
  return to_jsonb(r);
end $$;

-- ---------------------------------------------------------------------
-- RPC: trabalhador
-- ---------------------------------------------------------------------
create or replace function public.dias_ocupados() returns date[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct d order by d), '{}'::date[])
  from public.candidaturas c, unnest(c.dias) d
  where c.trabalhador_id = auth.uid() and c.status in ('liberada','confirmada')
$$;

-- Lista de vagas abertas nos dias escolhidos. Com p_lat/p_lng informa a distância;
-- com p_raio_km filtra pelo raio (vagas antigas sem localização continuam aparecendo).
drop function if exists public.vagas_disponiveis(date[]);
create or replace function public.vagas_disponiveis(p_dias date[], p_lat float8 default null,
  p_lng float8 default null, p_raio_km numeric default null) returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
declare t public.trabalhadores; ocup date[]; bloq text;
begin
  t := public._exigir_trabalhador();
  bloq := public._trabalhador_bloqueio(t);
  if bloq is not null then raise exception '%', bloq; end if;
  ocup := public.dias_ocupados();
  return query
  with base as (
    select v.*, c.nome as c_nome, c.nota as c_nota, c.n_avaliacoes as c_n, c.tipo_doc as c_tipo,
      c.logo_path as c_logo, public.plano_ativo(c) as c_plano, public._proximo_inicio(v) as prox,
      case when p_lat is not null and p_lng is not null and v.lat is not null and v.lng is not null
        then round(public._dist_m(p_lat, p_lng, v.lat, v.lng) / 1000.0, 1) end as dist_km
    from public.vagas v join public.contratantes c on c.id = v.contratante_id
    where v.status = 'aberta' and c.status <> 'banida' and v.contratante_id <> t.id
      and not exists (select 1 from public.candidaturas x where x.vaga_id = v.id and x.trabalhador_id = t.id)
      and exists (select 1 from unnest(v.dias) d
                  where (d > public.hoje() or (d = public.hoje() and v.hora_inicio > public.agora_local()::time))
                    and d = any(coalesce(p_dias, '{}')) and not d = any(ocup))
      and (select count(*) from public.candidaturas x where x.vaga_id = v.id
             and x.status in ('liberada','confirmada','concluida')) < v.qtd
  )
  select jsonb_build_object(
    'id', b.id, 'funcao', b.funcao, 'dias', b.dias, 'valor_diaria', b.valor_diaria,
    'hora_inicio', to_char(b.hora_inicio, 'HH24:MI'), 'hora_fim', to_char(b.hora_fim, 'HH24:MI'),
    'bairro', b.bairro, 'qtd', b.qtd, 'pagamento', b.pagamento,
    'extras', b.extras, 'info', b.info, 'dist_km', b.dist_km,
    'proximo_inicio', b.prox, 'sos', coalesce(b.prox < now() + interval '12 hours', false),
    'contratante_nome', b.c_nome, 'contratante_nota', b.c_nota, 'contratante_n', b.c_n,
    'contratante_logo', b.c_logo, 'contratante_plano', b.c_plano, 'contratante_pf', b.c_tipo = 'pf',
    'confirmados', (select count(*) from public.candidaturas x where x.vaga_id = b.id
                      and x.status in ('liberada','confirmada','concluida')))
  from base b
  where p_raio_km is null or b.dist_km is null or b.dist_km <= p_raio_km
  order by b.dist_km nulls last, b.valor_diaria desc, b.created_at desc;
end $$;

create or replace function public.candidatar(p_vaga uuid, p_dias date[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.trabalhadores; v public.vagas; c public.contratantes; bloq text; ocup date[]; ds date[]; r public.candidaturas;
begin
  t := public._exigir_trabalhador();
  bloq := public._trabalhador_bloqueio(t);
  if bloq is not null then raise exception '%', bloq; end if;
  select * into v from public.vagas where id = p_vaga;
  if v.id is null or v.status <> 'aberta' then raise exception 'Vaga não disponível.'; end if;
  select * into c from public.contratantes where id = v.contratante_id;
  if c.status = 'banida' then raise exception 'Vaga não disponível.'; end if;
  if v.contratante_id = t.id then raise exception 'Você não pode se candidatar à sua própria vaga.'; end if;
  ocup := public.dias_ocupados();
  select array_agg(distinct d order by d) into ds from unnest(p_dias) d
    where d = any(v.dias) and not d = any(ocup)
      and (d > public.hoje() or (d = public.hoje() and v.hora_inicio > public.agora_local()::time));
  if ds is null then raise exception 'Nenhum dos dias escolhidos está disponível nesta vaga.'; end if;
  if exists (select 1 from public.candidaturas where vaga_id = v.id and trabalhador_id = t.id) then
    raise exception 'Você já se candidatou a esta vaga.';
  end if;
  insert into public.candidaturas (vaga_id, trabalhador_id, dias) values (v.id, t.id, ds) returning * into r;
  return to_jsonb(r);
end $$;

create or replace function public.minhas_candidaturas() returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_trabalhador();
  return query
  select to_jsonb(ca) || jsonb_build_object(
    'vaga', jsonb_build_object('funcao', v.funcao, 'valor_diaria', v.valor_diaria,
       'hora_inicio', to_char(v.hora_inicio, 'HH24:MI'), 'hora_fim', to_char(v.hora_fim, 'HH24:MI'),
       'endereco', v.endereco, 'bairro', v.bairro, 'dias', v.dias, 'pagamento', v.pagamento),
    'contratante_nome', c.nome, 'contratante_logo', c.logo_path,
    'contratante_whatsapp', case when ca.status in ('liberada','confirmada','concluida','sem_resposta','ocorrencia')
      then c.whatsapp end,
    'inicio', public._inicio_cand(ca.id),
    'ocorrencia', public._oc_json(ca.id),
    'disputa_status', (select d.status from public.disputas d where d.candidatura_id = ca.id))
  from public.candidaturas ca
  join public.vagas v on v.id = ca.vaga_id
  join public.contratantes c on c.id = v.contratante_id
  where ca.trabalhador_id = auth.uid() and ca.status <> 'cancelada'
  order by ca.created_at desc;
end $$;

create or replace function public._cand_do_trabalhador(p_cand uuid) returns public.candidaturas
language plpgsql stable security definer set search_path = public as $$
declare ca public.candidaturas;
begin
  select * into ca from public.candidaturas where id = p_cand and trabalhador_id = auth.uid();
  if ca.id is null then raise exception 'Candidatura não encontrada.'; end if;
  return ca;
end $$;

create or replace function public.cancelar_candidatura(p_cand uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas;
begin
  ca := public._cand_do_trabalhador(p_cand);
  if ca.status <> 'enviada' then raise exception 'Só dá para cancelar candidatura que ainda não foi liberada.'; end if;
  update public.candidaturas set status = 'cancelada' where id = ca.id returning * into ca;
  -- PIX gerado e ainda não pago para este contato deixa de valer (como em dispensar)
  update public.pagamentos set status = 'cancelado' where candidatura_id = ca.id and status = 'pendente';
  return to_jsonb(ca);
end $$;

create or replace function public.confirmar_presenca(p_cand uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas;
begin
  ca := public._cand_do_trabalhador(p_cand);
  if ca.status <> 'liberada' then raise exception 'Esta diária não está aguardando confirmação.'; end if;
  update public.candidaturas set status = 'confirmada', confirmada_em = now() where id = ca.id returning * into ca;
  -- fechou esta diária: retira as outras candidaturas ainda não liberadas nos mesmos dias
  update public.pagamentos set status = 'cancelado'
    where status = 'pendente' and candidatura_id in (select id from public.candidaturas
      where trabalhador_id = ca.trabalhador_id and id <> ca.id and status = 'enviada' and dias && ca.dias);
  update public.candidaturas set status = 'cancelada'
    where trabalhador_id = ca.trabalhador_id and id <> ca.id and status = 'enviada' and dias && ca.dias;
  return to_jsonb(ca);
end $$;

-- Trabalhador avisa que não vai.
--  liberada (ainda não confirmou)           -> contratante recebe crédito, sem penalidade
--  confirmada, 12 h ou mais antes do início  -> contratante recebe crédito, sem penalidade
--  confirmada, menos de 12 h antes do início -> com justificativa e prova: vai para análise (situação 2);
--                                               sem justificativa: falta (crédito + penalidade, situação 3)
drop function if exists public.desistir(uuid);
create or replace function public.desistir(p_cand uuid, p_texto text default null, p_arquivos text[] default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas; ini timestamptz; o public.ocorrencias; justifica boolean;
begin
  ca := public._cand_do_trabalhador(p_cand);
  if ca.status not in ('liberada','confirmada') then raise exception 'Esta diária não está ativa.'; end if;
  ini := public._inicio_cand(ca.id);
  if ca.status = 'liberada' or now() <= ini - interval '12 hours' or (ca.alteracao_pendente and now() < ini) then
    perform public._devolver(ca.id);
    update public.candidaturas set status = 'recusada' where id = ca.id returning * into ca;
    return to_jsonb(ca) || jsonb_build_object('resultado', 'sem_penalidade');
  end if;
  justifica := length(btrim(coalesce(p_texto, ''))) >= 10;
  if justifica and coalesce(cardinality(p_arquivos), 0) = 0 then
    raise exception 'Para justificar, anexe uma prova (atestado, declaração, foto).';
  end if;
  insert into public.ocorrencias (candidatura_id, motivo, aberta_por, trabalhador_resposta, trabalhador_texto,
      trabalhador_arquivos, respondida_em)
    values (ca.id, 'desmarcou', 'trabalhador', case when justifica then 'justificou' end,
      nullif(btrim(coalesce(p_texto, '')), ''), coalesce(p_arquivos, '{}'), case when justifica then now() end)
    returning * into o;
  update public.candidaturas set status = 'ocorrencia', falta_em = now() where id = ca.id;
  if not justifica then
    perform public._decidir_ocorrencia(o.id, 'falta', 'Desmarcou com menos de 12 h, sem justificativa.', true);
    return jsonb_build_object('resultado', 'falta');
  end if;
  return jsonb_build_object('resultado', 'em_analise');
end $$;

-- Check-in. Online: horário do servidor. Sem internet: o app guarda no aparelho (GPS, foto, hora e o código de
-- presença do contratante, se houver) e envia depois com p_quando = hora do registro e p_relogio = hora do aparelho
-- no momento do envio (para medir se o relógio do aparelho estava certo). O código confere a hora (±5 min).
drop function if exists public.fazer_checkin(uuid, float8, float8, text);
create or replace function public.fazer_checkin(p_cand uuid, p_lat float8, p_lng float8, p_foto text,
  p_quando timestamptz default null, p_codigo text default null, p_precisao int default null,
  p_relogio timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare ca public.candidaturas; v public.vagas; dist int; ini timestamptz; quando timestamptz; offline boolean;
  cod_ok boolean; dif int; o public.ocorrencias;
begin
  ca := public._cand_do_trabalhador(p_cand);
  select * into o from public.ocorrencias where candidatura_id = ca.id and status = 'aberta';
  if not (ca.status = 'confirmada' or (ca.status = 'ocorrencia' and o.motivo = 'faltou')) then
    raise exception 'Check-in só para diária confirmada.';
  end if;
  if ca.checkin_em is not null then raise exception 'Check-in já registrado.'; end if;
  select * into v from public.vagas where id = ca.vaga_id;
  ini := public._inicio_cand(ca.id);
  offline := p_quando is not null and p_quando < now() - interval '2 minutes';
  quando := case when offline then p_quando else now() end;
  if quando > now() + interval '5 minutes' then raise exception 'Horário do check-in inválido.'; end if;
  if quando < ini - interval '3 hours' then
    raise exception 'O check-in abre 3 horas antes do início da diária.';
  end if;
  if offline and p_relogio is not null then dif := round(extract(epoch from (now() - p_relogio)))::int; end if;
  if nullif(btrim(coalesce(p_codigo, '')), '') is not null then
    cod_ok := public._codigo_confere(v.codigo_segredo, quando, p_codigo);
    if not cod_ok and not offline then
      raise exception 'Código de presença não confere. Peça o código atual ao contratante (ele muda a cada 5 minutos).';
    end if;
  end if;
  if v.lat is not null and v.lng is not null and p_lat is not null and p_lng is not null then
    dist := public._dist_m(p_lat, p_lng, v.lat, v.lng);
  end if;
  update public.candidaturas set checkin_em = quando, checkin_lat = p_lat, checkin_lng = p_lng,
    checkin_dist_m = dist, checkin_foto = nullif(p_foto, ''), checkin_offline = offline,
    checkin_recebido_em = now(), checkin_precisao_m = p_precisao, checkin_codigo_ok = cod_ok,
    checkin_relogio_dif_s = dif
  where id = ca.id returning * into ca;
  return to_jsonb(ca) - 'checkin_lat' - 'checkin_lng';
end $$;

-- Resposta do trabalhador a um pedido de crédito do contratante (prazo de 48 h).
--  justificou: faltou com motivo válido (atestado etc.) – prova obrigatória
--  contestou:  "eu fui" ou "eu respondi" – prova obrigatória se não houver check-in
drop function if exists public.contestar_falta(uuid, text, text[]);
create or replace function public.responder_ocorrencia(p_cand uuid, p_tipo text, p_texto text, p_arquivos text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas; o public.ocorrencias;
begin
  ca := public._cand_do_trabalhador(p_cand);
  select * into o from public.ocorrencias where candidatura_id = ca.id;
  if o.id is null or o.status <> 'aberta' or o.aberta_por <> 'contratante' then
    raise exception 'Não há pedido aguardando sua resposta.';
  end if;
  if o.respondida_em is not null then raise exception 'Você já respondeu. Aguarde a análise.'; end if;
  if o.created_at < now() - interval '48 hours' then raise exception 'O prazo de 48 horas para responder terminou.'; end if;
  if p_tipo not in ('justificou','contestou') then raise exception 'Escolha uma opção de resposta.'; end if;
  if length(btrim(coalesce(p_texto, ''))) < 10 then raise exception 'Conte o que aconteceu (mínimo 10 caracteres).'; end if;
  if coalesce(cardinality(p_arquivos), 0) = 0 and (p_tipo = 'justificou' or ca.checkin_em is null) then
    raise exception 'Anexe pelo menos uma prova.';
  end if;
  update public.ocorrencias set trabalhador_resposta = p_tipo, trabalhador_texto = btrim(p_texto),
    trabalhador_arquivos = coalesce(p_arquivos, '{}'), respondida_em = now() where id = o.id returning * into o;
  return to_jsonb(o);
end $$;

-- ---------------------------------------------------------------------
-- RPC: contratante
-- ---------------------------------------------------------------------
create or replace function public.preco_contato() returns numeric
language plpgsql stable security definer set search_path = public as $$
declare c public.contratantes;
begin
  c := public._exigir_contratante();
  if public.plano_ativo(c) then return 0; end if;
  if not exists (select 1 from public.documentos_bonus where documento = c.documento) then return 10; end if;
  return 20;
end $$;

create or replace function public.minhas_vagas() returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_contratante();
  return query
  select to_jsonb(v) || jsonb_build_object(
    'hora_inicio', to_char(v.hora_inicio, 'HH24:MI'), 'hora_fim', to_char(v.hora_fim, 'HH24:MI'),
    'n_candidatos', (select count(*) from public.candidaturas x where x.vaga_id = v.id and x.status not in ('cancelada')),
    'n_novos', (select count(*) from public.candidaturas x where x.vaga_id = v.id and x.status = 'enviada'),
    'n_confirmados', (select count(*) from public.candidaturas x where x.vaga_id = v.id and x.status in ('confirmada','concluida')),
    'proximo_inicio', public._proximo_inicio(v),
    'sos', v.status = 'aberta' and coalesce(public._proximo_inicio(v) < now() + interval '12 hours', false))
  from public.vagas v
  where v.contratante_id = auth.uid()
  order by ((select max(d) from unnest(v.dias) d) < public.hoje()), (select min(d) from unnest(v.dias) d);
end $$;

create or replace function public.criar_vaga(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.contratantes; r public.vagas; ds date[];
begin
  c := public._exigir_contratante();
  select array_agg(x::date) into ds from jsonb_array_elements_text(coalesce(p->'dias', '[]'::jsonb)) x;
  if length(btrim(coalesce(p->>'funcao', ''))) < 2 then raise exception 'Diga o que a pessoa vai fazer.'; end if;
  if coalesce((p->>'valor_diaria')::numeric, 0) <= 0 then raise exception 'Informe o valor da diária.'; end if;
  if nullif(btrim(p->>'endereco'), '') is null or nullif(btrim(p->>'bairro'), '') is null then
    raise exception 'Informe endereço e bairro.';
  end if;
  if nullif(p->>'lat', '') is null or nullif(p->>'lng', '') is null then
    raise exception 'Marque no mapa o local do serviço.';
  end if;
  insert into public.vagas (contratante_id, funcao, dias, valor_diaria, hora_inicio, hora_fim, endereco, bairro,
    lat, lng, qtd, pagamento, extras, info)
  values (c.id, btrim(p->>'funcao'), ds, (p->>'valor_diaria')::numeric,
    coalesce(nullif(p->>'hora_inicio', ''), '07:00')::time, coalesce(nullif(p->>'hora_fim', ''), '17:00')::time,
    btrim(p->>'endereco'), btrim(p->>'bairro'),
    nullif(p->>'lat', '')::float8, nullif(p->>'lng', '')::float8,
    greatest(coalesce((p->>'qtd')::int, 1), 1), p->>'pagamento',
    public._jsonb_text_array(p->'extras'), p->>'info')
  returning * into r;
  return to_jsonb(r);
end $$;

create or replace function public.encerrar_vaga(p_vaga uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.vagas;
begin
  perform public._exigir_contratante();
  update public.vagas set status = 'encerrada' where id = p_vaga and contratante_id = auth.uid() returning * into r;
  if r.id is null then raise exception 'Vaga não encontrada.'; end if;
  return to_jsonb(r);
end $$;

-- Editar vaga. Sem candidatos: muda livremente. Com candidatos: muda também, mas cada candidato ativo é avisado
-- do que mudou e pode desistir sem penalidade (o contratante recebe o crédito de volta, como numa desistência comum).
-- Não dá para editar depois que a vaga começou, nem tirar dias de quem já foi liberado/confirmado.
create or replace function public.editar_vaga(p_vaga uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.contratantes; v public.vagas; r public.vagas; ds date[]; hi time; hf time; mud text[] := '{}';
  txt text; n int := 0; ocup int; ca record; nd date[];
begin
  c := public._exigir_contratante();
  select * into v from public.vagas where id = p_vaga and contratante_id = c.id for update;
  if v.id is null then raise exception 'Vaga não encontrada.'; end if;
  if v.status <> 'aberta' then raise exception 'Vaga encerrada não pode ser editada.'; end if;
  if ((select min(d) from unnest(v.dias) d) + v.hora_inicio) <= public.agora_local() then
    raise exception 'A vaga já começou e não pode mais ser editada. Encerre e publique uma nova, se precisar.';
  end if;
  select array_agg(distinct x::date order by x::date) into ds from jsonb_array_elements_text(coalesce(p->'dias', '[]'::jsonb)) x;
  hi := coalesce(nullif(p->>'hora_inicio', ''), '07:00')::time;
  hf := coalesce(nullif(p->>'hora_fim', ''), '17:00')::time;
  if length(btrim(coalesce(p->>'funcao', ''))) < 2 then raise exception 'Diga o que a pessoa vai fazer.'; end if;
  if ds is null then raise exception 'Escolha pelo menos um dia.'; end if;
  if exists (select 1 from unnest(ds) d where d < public.hoje()) then raise exception 'Não é possível usar dias que já passaram.'; end if;
  if public.hoje() = any(ds) and hi <= public.agora_local()::time then
    raise exception 'Para hoje, o horário de início já passou. Escolha um horário mais tarde ou outro dia.';
  end if;
  if coalesce((p->>'valor_diaria')::numeric, 0) <= 0 then raise exception 'Informe o valor da diária.'; end if;
  if nullif(btrim(p->>'endereco'), '') is null or nullif(btrim(p->>'bairro'), '') is null then
    raise exception 'Informe endereço e bairro.';
  end if;
  if nullif(p->>'lat', '') is null or nullif(p->>'lng', '') is null then raise exception 'Marque no mapa o local do serviço.'; end if;
  if exists (select 1 from public.candidaturas x cross join unnest(x.dias) d
             where x.vaga_id = v.id and x.status in ('liberada','confirmada') and not d = any(ds)) then
    raise exception 'Há trabalhador liberado ou confirmado em um dos dias que você tirou. Mantenha esse dia ou combine com ele a desistência.';
  end if;
  select count(*) into ocup from public.candidaturas x where x.vaga_id = v.id and x.status in ('liberada','confirmada');
  if greatest(coalesce((p->>'qtd')::int, 1), 1) < ocup then
    raise exception 'Você já tem % pessoa(s) liberada(s) ou confirmada(s). A quantidade não pode ser menor.', ocup;
  end if;

  if btrim(p->>'funcao') <> v.funcao then mud := mud || ('função: ' || btrim(p->>'funcao')); end if;
  if ds <> v.dias then mud := mud || ('dias: ' || (select string_agg(to_char(d, 'DD/MM'), ', ') from unnest(ds) d)); end if;
  if (p->>'valor_diaria')::numeric <> v.valor_diaria then
    mud := mud || ('valor: R$ ' || replace(to_char((p->>'valor_diaria')::numeric, 'FM999G990D00'), '.', ',')); end if;
  if hi <> v.hora_inicio or hf <> v.hora_fim then
    mud := mud || ('horário: ' || to_char(hi, 'HH24:MI') || '–' || to_char(hf, 'HH24:MI')); end if;
  if btrim(p->>'endereco') <> v.endereco or btrim(p->>'bairro') <> v.bairro
     or public._dist_m((p->>'lat')::float8, (p->>'lng')::float8, coalesce(v.lat, 0), coalesce(v.lng, 0)) > 50 then
    mud := mud || ('local: ' || btrim(p->>'endereco') || ' – ' || btrim(p->>'bairro')); end if;
  if coalesce(p->>'pagamento', '') <> coalesce(v.pagamento, '') then mud := mud || ('pagamento: ' || coalesce(p->>'pagamento', '')); end if;
  if public._jsonb_text_array(p->'extras') <> v.extras then mud := mud || 'o que é oferecido'::text; end if;
  if coalesce(p->>'info', '') <> coalesce(v.info, '') then mud := mud || 'informações complementares'::text; end if;

  update public.vagas set funcao = btrim(p->>'funcao'), dias = ds, valor_diaria = (p->>'valor_diaria')::numeric,
    hora_inicio = hi, hora_fim = hf, endereco = btrim(p->>'endereco'), bairro = btrim(p->>'bairro'),
    lat = (p->>'lat')::float8, lng = (p->>'lng')::float8, qtd = greatest(coalesce((p->>'qtd')::int, 1), 1),
    pagamento = p->>'pagamento', extras = public._jsonb_text_array(p->'extras'), info = p->>'info',
    alterada_em = case when cardinality(mud) > 0 then now() else alterada_em end
  where id = v.id returning * into r;

  if cardinality(mud) > 0 then
    txt := array_to_string(mud, '; ');
    for ca in select * from public.candidaturas x where x.vaga_id = v.id and x.status in ('enviada','liberada','confirmada') loop
      select array_agg(d order by d) into nd from unnest(ca.dias) d where d = any(ds);
      if nd is null then
        -- candidatura ainda não liberada e todos os dias dela saíram da vaga: deixa de valer
        update public.candidaturas set status = 'cancelada' where id = ca.id;
        update public.pagamentos set status = 'cancelado' where candidatura_id = ca.id and status = 'pendente';
      else
        update public.candidaturas set dias = nd, alteracao_pendente = true, alteracao_em = now(),
          alteracao_txt = case when ca.alteracao_pendente and ca.alteracao_txt is not null
                               then ca.alteracao_txt || '; ' || txt else txt end
        where id = ca.id;
        n := n + 1;
      end if;
    end loop;
  end if;
  return to_jsonb(r) || jsonb_build_object('mudancas', mud, 'avisados', n);
end $$;

-- Trabalhador viu a alteração e continua na vaga (volta às regras normais de desistência).
create or replace function public.ciente_alteracao(p_cand uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas;
begin
  ca := public._cand_do_trabalhador(p_cand);
  update public.candidaturas set alteracao_pendente = false where id = ca.id returning * into ca;
  return to_jsonb(ca);
end $$;

create or replace function public.candidatos_da_vaga(p_vaga uuid) returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.contratantes;
begin
  c := public._exigir_contratante();
  if not exists (select 1 from public.vagas where id = p_vaga and contratante_id = c.id) then
    raise exception 'Vaga não encontrada.';
  end if;
  return query
  with base as (
    select ca.*, t.nome as t_nome, t.nascimento, t.bairro as t_bairro, t.foto_path, t.nota as t_nota,
      t.n_avaliacoes as t_n, t.presencas, t.faltas as t_faltas, t.apresentacao, t.whatsapp as t_wa
    from public.candidaturas ca join public.trabalhadores t on t.id = ca.trabalhador_id
    where ca.vaga_id = p_vaga and ca.status <> 'cancelada'
  ), hist as (
    select b.id as cand_id, d
    from base b
    join public.candidaturas x on x.trabalhador_id = b.trabalhador_id and x.status in ('confirmada','concluida')
    join public.vagas vx on vx.id = x.vaga_id and vx.contratante_id = c.id
    cross join unnest(x.dias) d
    where d between public.hoje() - 30 and public.hoje() + 30
  )
  select jsonb_build_object(
    'cand_id', b.id, 'status', b.status, 'dias', b.dias, 'alteracao_pendente', b.alteracao_pendente,
    'nome', case when b.status in ('enviada','dispensada') then
        split_part(btrim(b.t_nome), ' ', 1) ||
        case when position(' ' in btrim(b.t_nome)) > 0
          then ' ' || left(regexp_replace(btrim(b.t_nome), '^.*\s', ''), 1) || '.' else '' end
      else b.t_nome end,
    'idade', date_part('year', age(public.hoje(), b.nascimento))::int,
    'bairro', b.t_bairro, 'foto_path', b.foto_path, 'nota', b.t_nota, 'n_avaliacoes', b.t_n,
    'presencas', b.presencas, 'faltas', b.t_faltas, 'apresentacao', b.apresentacao,
    'whatsapp', case when b.status in ('liberada','confirmada','concluida','falta','contestada',
                     'sem_resposta','ocorrencia','justificada','encerrada') then b.t_wa end,
    'checkin_em', b.checkin_em, 'checkin_dist_m', b.checkin_dist_m, 'aval_contr', b.aval_contr,
    'checkin_offline', b.checkin_offline, 'checkin_recebido_em', b.checkin_recebido_em, 'checkin_codigo_ok', b.checkin_codigo_ok, 'checkin_relogio_dif_s', b.checkin_relogio_dif_s, 'checkin_precisao_m', b.checkin_precisao_m,
    'valor_pago', b.valor_pago, 'liberada_em', b.liberada_em, 'concluida_em', b.concluida_em,
    'inicio', public._inicio_cand(b.id), 'ocorrencia', public._oc_json(b.id),
    'dias_30', (select count(distinct h.d) from hist h where h.cand_id = b.id),
    'max_semana', coalesce((select max((select count(distinct h2.d) from hist h2
                    where h2.cand_id = b.id and h2.d between h1.d and h1.d + 6)) from hist h1 where h1.cand_id = b.id), 0))
  from base b
  order by case b.status when 'enviada' then 0 when 'liberada' then 1 when 'confirmada' then 2 else 3 end, b.created_at;
end $$;

create or replace function public._cand_do_contratante(p_cand uuid) returns public.candidaturas
language plpgsql stable security definer set search_path = public as $$
declare ca public.candidaturas;
begin
  select ca2.* into ca from public.candidaturas ca2 join public.vagas v on v.id = ca2.vaga_id
    where ca2.id = p_cand and v.contratante_id = auth.uid();
  if ca.id is null then raise exception 'Candidatura não encontrada.'; end if;
  return ca;
end $$;

create or replace function public.solicitar_liberacao(p_cand uuid, p_usar_credito boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.contratantes; ca public.candidaturas; preco numeric; pg public.pagamentos;
begin
  c := public._exigir_contratante();
  if c.status = 'banida' then raise exception 'Conta banida.'; end if;
  ca := public._cand_do_contratante(p_cand);
  if ca.status <> 'enviada' then raise exception 'Este contato já foi liberado ou a candidatura não está mais ativa.'; end if;
  if exists (select 1 from public.candidaturas x where x.trabalhador_id = ca.trabalhador_id and x.id <> ca.id
             and x.status in ('liberada','confirmada') and x.dias && ca.dias) then
    raise exception 'Esta pessoa já fechou outra diária nesses dias. Nada foi cobrado.';
  end if;
  preco := public.preco_contato();
  if preco = 0 then
    perform public._liberar(ca.id, 0);
    return jsonb_build_object('status', 'liberada');
  end if;
  if coalesce(p_usar_credito, false) and c.credito >= preco then
    update public.contratantes set credito = credito - preco where id = c.id;
    if preco = 10 then
      insert into public.documentos_bonus (documento) values (c.documento) on conflict do nothing;
    end if;
    perform public._liberar(ca.id, preco);
    return jsonb_build_object('status', 'liberada');
  end if;
  select * into pg from public.pagamentos
    where candidatura_id = ca.id and status = 'pendente' and tipo = 'contato' limit 1;
  if pg.id is null then
    insert into public.pagamentos (contratante_id, tipo, candidatura_id, valor)
      values (c.id, 'contato', ca.id, preco) returning * into pg;
  end if;
  return jsonb_build_object('status', 'pagamento', 'pagamento_id', pg.id, 'valor', pg.valor);
end $$;

create or replace function public.dispensar(p_cand uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas;
begin
  ca := public._cand_do_contratante(p_cand);
  if ca.status <> 'enviada' then raise exception 'Só dá para dispensar candidatura nova.'; end if;
  update public.candidaturas set status = 'dispensada' where id = ca.id returning * into ca;
  update public.pagamentos set status = 'cancelado' where candidatura_id = ca.id and status = 'pendente';
  return to_jsonb(ca);
end $$;

create or replace function public.registrar_presenca(p_cand uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas;
begin
  ca := public._cand_do_contratante(p_cand);
  if ca.status not in ('confirmada','liberada','sem_resposta') then
    raise exception 'Só dá para registrar presença de diária ativa.';
  end if;
  if now() < public._inicio_cand(ca.id) then
    raise exception 'A presença só pode ser registrada depois que a diária começar.';
  end if;
  update public.candidaturas set status = 'concluida', concluida_em = now() where id = ca.id returning * into ca;
  update public.trabalhadores set presencas = presencas + coalesce(cardinality(ca.dias), 1) where id = ca.trabalhador_id;
  return to_jsonb(ca);
end $$;

-- Marcou "Compareceu" por engano: desfaz em até 12 h, se ninguém avaliou ainda. A diária volta a "confirmada"
-- e o contratante pode informar a falta (pedir crédito).
create or replace function public.desfazer_presenca(p_cand uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas;
begin
  ca := public._cand_do_contratante(p_cand);
  if ca.status <> 'concluida' or ca.concluida_em is null then raise exception 'Não há presença para desfazer.'; end if;
  if ca.concluida_em < now() - interval '12 hours' then raise exception 'Só dá para desfazer em até 12 horas.'; end if;
  if ca.aval_contr or ca.aval_trab or exists (select 1 from public.avaliacoes where candidatura_id = ca.id) then
    raise exception 'Já houve avaliação nesta diária: não dá para desfazer.';
  end if;
  update public.candidaturas set status = 'confirmada', concluida_em = null where id = ca.id returning * into ca;
  update public.trabalhadores set presencas = greatest(0, presencas - coalesce(cardinality(ca.dias), 1)) where id = ca.trabalhador_id;
  return to_jsonb(ca);
end $$;

-- Contratante pede crédito com provas (situações 1 e 3). O trabalhador tem 48 h para responder;
-- sem resposta, vira falta automaticamente; com resposta, a moderação decide.
drop function if exists public.registrar_falta(uuid);
create or replace function public.pedir_credito(p_cand uuid, p_motivo text, p_texto text, p_arquivos text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas; ini timestamptz; o public.ocorrencias;
begin
  ca := public._cand_do_contratante(p_cand);
  ini := public._inicio_cand(ca.id);
  if p_motivo = 'sem_resposta' then
    if not (ca.status = 'sem_resposta' or (ca.status = 'liberada' and now() >= ini)) then
      raise exception 'O pedido por falta de resposta fica disponível depois das 12 h sem confirmação.';
    end if;
    if coalesce(cardinality(p_arquivos), 0) = 0 then
      raise exception 'Anexe as provas: prints das mensagens e das ligações sem resposta.';
    end if;
  elsif p_motivo = 'faltou' then
    if ca.status <> 'confirmada' then raise exception 'Só dá para informar falta de diária confirmada.'; end if;
    if now() < ini then raise exception 'Só dá para informar a falta depois do horário de início.'; end if;
  else
    raise exception 'Motivo inválido.';
  end if;
  if length(btrim(coalesce(p_texto, ''))) < 10 then raise exception 'Conte o que aconteceu (mínimo 10 caracteres).'; end if;
  insert into public.ocorrencias (candidatura_id, motivo, aberta_por, contratante_texto, contratante_arquivos)
    values (ca.id, p_motivo, 'contratante', btrim(p_texto), coalesce(p_arquivos, '{}')) returning * into o;
  update public.candidaturas set status = 'ocorrencia', falta_em = now() where id = ca.id;
  return to_jsonb(o);
end $$;

-- Contratante complementa um pedido (ex.: provas da justificativa da situação 2).
create or replace function public.complementar_ocorrencia(p_cand uuid, p_texto text, p_arquivos text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas; o public.ocorrencias;
begin
  ca := public._cand_do_contratante(p_cand);
  select * into o from public.ocorrencias where candidatura_id = ca.id and status = 'aberta';
  if o.id is null then raise exception 'Não há pedido em análise nesta diária.'; end if;
  if length(btrim(coalesce(p_texto, ''))) < 3 and coalesce(cardinality(p_arquivos), 0) = 0 then
    raise exception 'Escreva algo ou anexe um arquivo.';
  end if;
  update public.ocorrencias set
    contratante_texto = concat_ws(E'\n', contratante_texto, nullif(btrim(coalesce(p_texto, '')), '')),
    contratante_arquivos = contratante_arquivos || coalesce(p_arquivos, '{}')
  where id = o.id returning * into o;
  return to_jsonb(o);
end $$;

create or replace function public.assinar_plano() returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.contratantes; valor numeric; pg public.pagamentos;
begin
  c := public._exigir_contratante();
  if c.status = 'banida' then raise exception 'Conta banida.'; end if;
  select * into pg from public.pagamentos where contratante_id = c.id and tipo = 'plano' and status = 'pendente' limit 1;
  if pg.id is not null then
    return jsonb_build_object('pagamento_id', pg.id, 'valor', pg.valor);
  end if;
  valor := greatest(200 - coalesce(c.desconto_prox, 0), 0);
  update public.contratantes set desconto_prox = 0 where id = c.id;
  insert into public.pagamentos (contratante_id, tipo, valor) values (c.id, 'plano', valor) returning * into pg;
  return jsonb_build_object('pagamento_id', pg.id, 'valor', pg.valor);
end $$;

-- Cancela a renovação: o que já foi pago continua valendo até plano_ate (plano_ativo() deixa de valer sozinho).
create or replace function public.cancelar_plano() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.contratantes;
begin
  perform public._exigir_contratante();
  update public.contratantes set plano_renovar = false where id = auth.uid() returning * into r;
  return to_jsonb(r);
end $$;

create or replace function public.meus_pagamentos() returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_contratante();
  return query
  select to_jsonb(p) || jsonb_build_object('trabalhador_nome',
    (select t.nome from public.candidaturas ca join public.trabalhadores t on t.id = ca.trabalhador_id
      where ca.id = p.candidatura_id and ca.status not in ('enviada','dispensada')))
  from public.pagamentos p where p.contratante_id = auth.uid() order by p.created_at desc;
end $$;

-- ---------------------------------------------------------------------
-- RPC: avaliação (às cegas)
-- ---------------------------------------------------------------------
create or replace function public.avaliar(p_cand uuid, p_estrelas int, p_motivos text[], p_comentario text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas; v public.vagas; av public.avaliacoes; outra uuid;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  if p_estrelas is null or p_estrelas < 1 or p_estrelas > 5 then raise exception 'Escolha de 1 a 5 estrelas.'; end if;
  if p_estrelas < 5 and coalesce(cardinality(p_motivos), 0) = 0 then
    raise exception 'Abaixo de 5 estrelas, marque pelo menos um motivo.';
  end if;
  select * into ca from public.candidaturas where id = p_cand;
  if ca.id is null then raise exception 'Candidatura não encontrada.'; end if;
  select * into v from public.vagas where id = ca.vaga_id;
  if ca.status <> 'concluida' then raise exception 'Só dá para avaliar diária concluída.'; end if;
  if ca.trabalhador_id = auth.uid() then
    if ca.aval_trab then raise exception 'Você já avaliou esta diária.'; end if;
    insert into public.avaliacoes (candidatura_id, autor_id, alvo_id, alvo_tipo, estrelas, motivos, comentario)
      values (ca.id, auth.uid(), v.contratante_id, 'contratante', p_estrelas, coalesce(p_motivos, '{}'), p_comentario)
      returning * into av;
    update public.candidaturas set aval_trab = true where id = ca.id;
  elsif v.contratante_id = auth.uid() then
    if ca.aval_contr then raise exception 'Você já avaliou esta diária.'; end if;
    insert into public.avaliacoes (candidatura_id, autor_id, alvo_id, alvo_tipo, estrelas, motivos, comentario)
      values (ca.id, auth.uid(), ca.trabalhador_id, 'trabalhador', p_estrelas, coalesce(p_motivos, '{}'), p_comentario)
      returning * into av;
    update public.candidaturas set aval_contr = true where id = ca.id;
  else
    raise exception 'Candidatura não encontrada.';
  end if;
  -- às cegas: só aplica quando os dois avaliaram
  select id into outra from public.avaliacoes where candidatura_id = ca.id and id <> av.id;
  if outra is not null then
    perform public._aplicar_avaliacao(av.id);
    perform public._aplicar_avaliacao(outra);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- RPC: pagamento confirmado (webhook Asaas com service_role, ou admin)
-- ---------------------------------------------------------------------
create or replace function public.confirmar_pagamento(p_pag uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pg public.pagamentos; c public.contratantes; ca public.candidaturas;
begin
  if not public._pode_admin() then raise exception 'Acesso restrito à administração.'; end if;
  select * into pg from public.pagamentos where id = p_pag for update;
  if pg.id is null then raise exception 'Pagamento não encontrado.'; end if;
  if pg.status = 'pago' then raise exception 'Este pagamento já foi confirmado.'; end if;
  if pg.status = 'cancelado' then raise exception 'Este pagamento foi cancelado.'; end if;
  update public.pagamentos set status = 'pago', pago_em = now() where id = pg.id returning * into pg;
  select * into c from public.contratantes where id = pg.contratante_id;
  if pg.tipo = 'contato' then
    if pg.valor = 10 then
      insert into public.documentos_bonus (documento) values (c.documento) on conflict do nothing;
    end if;
    select * into ca from public.candidaturas where id = pg.candidatura_id;
    if ca.id is not null and ca.status = 'enviada' then
      perform public._liberar(ca.id, pg.valor);
    else
      update public.contratantes set credito = credito + pg.valor where id = c.id;
    end if;
  else
    update public.contratantes set plano = 'mensal', plano_renovar = true,
      plano_ate = greatest(public.hoje(), coalesce(plano_ate, public.hoje())) + 30
    where id = c.id;
  end if;
  return to_jsonb(pg);
end $$;

-- ---------------------------------------------------------------------
-- RPC: administração
-- ---------------------------------------------------------------------
drop function if exists public.admin_disputas();
drop function if exists public.resolver_disputa(uuid, boolean);

create or replace function public.admin_ocorrencias() returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  return query
  select to_jsonb(o) || jsonb_build_object(
    'prazo_resposta', o.created_at + interval '48 hours',
    'cand_status', ca.status, 'dias', ca.dias, 'inicio', public._inicio_cand(ca.id),
    'liberada_em', ca.liberada_em, 'confirmada_em', ca.confirmada_em, 'valor_pago', ca.valor_pago,
    'checkin_em', ca.checkin_em, 'checkin_dist_m', ca.checkin_dist_m, 'checkin_foto', ca.checkin_foto,
    'checkin_offline', ca.checkin_offline, 'checkin_recebido_em', ca.checkin_recebido_em, 'checkin_codigo_ok', ca.checkin_codigo_ok, 'checkin_relogio_dif_s', ca.checkin_relogio_dif_s, 'checkin_precisao_m', ca.checkin_precisao_m,
    'funcao', v.funcao, 'endereco', v.endereco, 'bairro', v.bairro,
    'trabalhador_nome', t.nome, 'trabalhador_whatsapp', t.whatsapp, 'trabalhador_presencas', t.presencas,
    'trabalhador_faltas', t.faltas, 'trabalhador_strikes', t.strikes, 'trabalhador_nota', t.nota,
    'contratante_nome', c.nome, 'contratante_whatsapp', c.whatsapp, 'contratante_nota', c.nota,
    'contratante_strikes', c.strikes, 'contratante_plano', public.plano_ativo(c))
  from public.ocorrencias o
  join public.candidaturas ca on ca.id = o.candidatura_id
  join public.vagas v on v.id = ca.vaga_id
  join public.trabalhadores t on t.id = ca.trabalhador_id
  join public.contratantes c on c.id = v.contratante_id
  order by (o.status = 'aberta') desc, (o.respondida_em is not null) desc, o.created_at desc;
end $$;

create or replace function public.resolver_ocorrencia(p_oc uuid, p_decisao text, p_obs text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.ocorrencias;
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  perform public._decidir_ocorrencia(p_oc, p_decisao, p_obs, false);
  select * into o from public.ocorrencias where id = p_oc;
  return to_jsonb(o);
end $$;

create or replace function public.admin_pagamentos_pendentes() returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  return query
  select to_jsonb(p) || jsonb_build_object(
    'contratante_nome', c.nome, 'contratante_documento', c.documento, 'contratante_whatsapp', c.whatsapp,
    'trabalhador_nome', (select t.nome from public.candidaturas ca join public.trabalhadores t on t.id = ca.trabalhador_id
                          where ca.id = p.candidatura_id))
  from public.pagamentos p join public.contratantes c on c.id = p.contratante_id
  where p.status = 'pendente'
  order by p.created_at;
end $$;

-- Retorna {trabalhadores:[...], contratantes:[...]} (sem CPF completo).
create or replace function public.admin_usuarios() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  return jsonb_build_object(
    'trabalhadores', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'nome', t.nome, 'whatsapp', t.whatsapp, 'bairro', t.bairro, 'nota', t.nota,
        'n_avaliacoes', t.n_avaliacoes, 'presencas', t.presencas, 'faltas', t.faltas, 'strikes', t.strikes,
        'suspenso_ate', t.suspenso_ate, 'banido', t.banido, 'created_at', t.created_at,
        'situacao', coalesce(public._trabalhador_bloqueio(t), 'Ativo')) order by t.created_at desc)
      from public.trabalhadores t), '[]'::jsonb),
    'contratantes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'nome', c.nome, 'tipo_doc', c.tipo_doc, 'documento', c.documento, 'whatsapp', c.whatsapp,
        'plano', c.plano, 'plano_ate', c.plano_ate, 'credito', c.credito, 'nota', c.nota,
        'n_avaliacoes', c.n_avaliacoes, 'strikes', c.strikes, 'status', c.status, 'created_at', c.created_at,
        'situacao', case c.status when 'banida' then 'Banida' when 'advertida' then 'Advertida' else 'Ativa' end)
        order by c.created_at desc)
      from public.contratantes c), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- Manutenção (pg_cron a cada hora; admin também pode chamar)
-- ---------------------------------------------------------------------
create or replace function public.processar_pendencias() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; n_faltas int := 0; n_exp int := 0; n_av int := 0; n_oc int := 0;
begin
  if not public._pode_admin() then raise exception 'Acesso restrito à administração.'; end if;
  -- 1) faltas não contestadas em 48 h viram ocorrência
  for r in select id, trabalhador_id from public.candidaturas
           where status = 'falta' and not falta_processada and falta_em < now() - interval '48 hours' loop
    update public.candidaturas set falta_processada = true where id = r.id;
    perform public._penalizar_trabalhador(r.trabalhador_id);
    n_faltas := n_faltas + 1;
  end loop;
  -- 2) contato liberado sem confirmação em 12 h: fica "sem resposta" (o contratante pode pedir crédito com provas)
  for r in select id from public.candidaturas
           where status = 'liberada' and liberada_em < now() - interval '12 hours' loop
    update public.candidaturas set status = 'sem_resposta' where id = r.id;
    n_exp := n_exp + 1;
  end loop;
  -- 2b) pedido de crédito sem resposta do trabalhador em 48 h: falta (crédito + penalidade)
  for r in select id from public.ocorrencias
           where status = 'aberta' and aberta_por = 'contratante' and respondida_em is null
             and created_at < now() - interval '48 hours' loop
    perform public._decidir_ocorrencia(r.id, 'falta', 'Sem resposta do trabalhador em 48 h.', true);
    n_oc := n_oc + 1;
  end loop;
  -- 3) avaliações às cegas vencidas (7 dias)
  for r in select id from public.avaliacoes where not aplicada and created_at < now() - interval '7 days' loop
    perform public._aplicar_avaliacao(r.id);
    n_av := n_av + 1;
  end loop;
  return jsonb_build_object('faltas', n_faltas, 'sem_resposta', n_exp, 'ocorrencias', n_oc, 'avaliacoes', n_av);
end $$;

-- ---------------------------------------------------------------------
-- Permissões das funções
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;
-- funções internas não ficam expostas a usuários logados
revoke execute on function public._penalizar_trabalhador(uuid), public._penalizar_contratante(uuid),
  public._liberar(uuid, numeric), public._devolver(uuid), public._aplicar_avaliacao(uuid),
  public._decidir_ocorrencia(uuid, text, text, boolean),
  public._codigo_presenca(text, bigint), public._codigo_confere(text, timestamptz, text)
  from authenticated;

-- ---------------------------------------------------------------------
-- Storage: fotos (público) e provas (privado)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('fotos', 'fotos', true) on conflict (id) do nothing;
insert into storage.buckets (id, name, public) values ('provas', 'provas', false) on conflict (id) do nothing;

drop policy if exists fotos_ler on storage.objects;
create policy fotos_ler on storage.objects for select using (bucket_id = 'fotos');
drop policy if exists fotos_enviar on storage.objects;
create policy fotos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists fotos_alterar on storage.objects;
create policy fotos_alterar on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists fotos_apagar on storage.objects;
create policy fotos_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists provas_enviar on storage.objects;
create policy provas_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'provas' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists provas_ler on storage.objects;
create policy provas_ler on storage.objects for select to authenticated
  using (bucket_id = 'provas' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- ---------------------------------------------------------------------
-- Agendamento (pg_cron). Se não estiver disponível, ative a extensão
-- pg_cron em Database > Extensions e rode este bloco de novo.
-- ---------------------------------------------------------------------
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron indisponível: %', sqlerrm;
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.schedule('freelasinop-pendencias', '0 * * * *', 'select public.processar_pendencias()');
    exception when others then
      raise notice 'Não foi possível agendar: %', sqlerrm;
    end;
  end if;
end $$;
