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
-- Versão do app que a pessoa usou por último (para a moderação saber quem está desatualizado)
alter table public.profiles add column if not exists versao_app text;
alter table public.profiles add column if not exists versao_em timestamptz;
-- Classificação feita pela moderação: em quais perfis a conta aparece ('trabalhador','profissional','contratante').
-- Nulo = automático (os cadastros que a pessoa tem). Nunca apaga dados: um perfil fora da lista só fica escondido.
alter table public.profiles add column if not exists perfis text[];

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
-- Moderação de conteúdo: palavras de alerta no mini currículo e motivo de banimento manual
alter table public.trabalhadores add column if not exists alertas text[] not null default '{}';
alter table public.trabalhadores add column if not exists alertas_revisado boolean not null default true;
alter table public.trabalhadores add column if not exists banido_motivo text;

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
-- Campanha de lançamento: os 50 primeiros que publicam vaga liberam contatos grátis por 30 dias
alter table public.contratantes add column if not exists gratis_ate date;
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
-- Recado do trabalhador ao se candidatar ("por que me contratar"), sem telefone/rede social
alter table public.candidaturas add column if not exists mensagem text;
alter table public.candidaturas add column if not exists alteracao_em timestamptz;
alter table public.vagas add column if not exists alterada_em timestamptz;
-- Valor a combinar (ex.: "arrumar meu carro"): passa pela moderação antes de aparecer
alter table public.vagas add column if not exists valor_combinar boolean not null default false;
alter table public.vagas alter column valor_diaria drop not null;
alter table public.vagas drop constraint if exists vagas_valor_diaria_check;
alter table public.vagas drop constraint if exists vagas_valor_check;
alter table public.vagas add constraint vagas_valor_check check (valor_combinar or valor_diaria > 0);
-- Moderação: ok = no ar | analise = oculta automaticamente (palavra grave) até a moderação ver | oculta = escondida pela moderação
alter table public.vagas add column if not exists moderacao text not null default 'ok';
alter table public.vagas drop constraint if exists vagas_moderacao_check;
alter table public.vagas add constraint vagas_moderacao_check check (moderacao in ('ok','analise','oculta'));
alter table public.vagas add column if not exists moderacao_motivo text;
alter table public.vagas add column if not exists alertas text[] not null default '{}';
alter table public.vagas add column if not exists alertas_revisado boolean not null default true;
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
alter table public.pagamentos add column if not exists gateway_id text;
alter table public.pagamentos drop constraint if exists pagamentos_metodo_check;
alter table public.pagamentos add constraint pagamentos_metodo_check check (metodo in ('manual','asaas','mp'));
-- cupom de desconto (valor_original = preço antes do cupom)
alter table public.pagamentos add column if not exists cupom_id uuid;
alter table public.pagamentos add column if not exists valor_original numeric;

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
-- Mini currículo sem contato: telefone/WhatsApp, e-mail, rede social ou link só passam depois que o contratante paga.
create or replace function public._tem_contato(t text) returns boolean
language sql immutable as $$
  select coalesce(t, '') ~ '(\d[\s.()/-]*){8,}\d'
      or coalesce(t, '') ~* '\m(whatsapp|whatsap|watsapp|watsap|whats|wats|wpp|zap|zapzap|insta|instagram|facebook|telegram|tiktok)\M'
      or coalesce(t, '') ~ '@' or coalesce(t, '') ~* '(https?://|www\.|\.com)'
$$;
-- Para quem já tinha número na apresentação antes da regra: esconde na hora de mostrar.
create or replace function public._esconder_contato(t text) returns text
language sql immutable as $$
  select regexp_replace(regexp_replace(regexp_replace(coalesce(t, ''),
    '(\d[\s.()/-]*){8,}\d', '[contato oculto]', 'g'),
    '\S+@\S+', '[contato oculto]', 'g'),
    '(https?://|www\.)\S+', '[contato oculto]', 'gi')
$$;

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
  if new.nascimento < (public.hoje() - interval '100 years')::date then
    raise exception 'Confira a data de nascimento.';
  end if;
  if length(btrim(coalesce(new.nome, ''))) < 3 or position(' ' in btrim(new.nome)) = 0 then
    raise exception 'Informe nome e sobrenome.';
  end if;
  n := public.contar_palavras(new.apresentacao);
  if n < 3 or n > 200 then raise exception 'A apresentação deve ter entre 3 e 200 palavras (agora: %).', n; end if;
  if (tg_op = 'INSERT' or new.apresentacao is distinct from old.apresentacao) and public._tem_contato(new.apresentacao) then
    raise exception 'Tire da apresentação telefone, WhatsApp, e-mail, redes sociais e links. Quem contrata recebe seu WhatsApp quando liberar o contato.';
  end if;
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

-- O perfil está ligado para essa conta? (sem classificação da moderação: sim)
create or replace function public._perfil_on(p_id uuid, p_tipo text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p_tipo = any(perfis) from public.profiles where id = p_id and perfis is not null), true)
$$;
-- Perfis em que a conta aparece: a classificação da moderação ou, sem ela, os cadastros que existem (+ o modo atual)
create or replace function public._perfis_conta(p_id uuid) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare pr public.profiles; r text[] := '{}';
begin
  select * into pr from public.profiles where id = p_id;
  if pr.id is null then return '{}'; end if;
  if pr.perfis is not null then return pr.perfis; end if;
  if pr.tipo = 'trabalhador' or exists (select 1 from public.trabalhadores where id = p_id) then r := r || 'trabalhador'::text; end if;
  if pr.tipo = 'profissional' or (to_regclass('public.profissionais') is not null
     and exists (select 1 from public.profissionais where id = p_id)) then r := r || 'profissional'::text; end if;
  if pr.tipo = 'contratante' or exists (select 1 from public.contratantes where id = p_id) then r := r || 'contratante'::text; end if;
  return r;
end $$;

create or replace function public._exigir_trabalhador() returns public.trabalhadores
language plpgsql stable security definer set search_path = public as $$
declare t public.trabalhadores;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  select * into t from public.trabalhadores where id = auth.uid();
  if t.id is null then raise exception 'Complete seu cadastro de trabalhador primeiro.'; end if;
  if not public._perfil_on(t.id, 'trabalhador') then raise exception 'Esta conta não está como trabalhador de diária.'; end if;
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
    when t.banido then coalesce('Sua conta foi bloqueada pela moderação: ' || t.banido_motivo, 'Sua conta foi banida por faltas repetidas.')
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

-- Avaliações das diárias, como na vitrine: primeiro nome de quem avaliou (empresa: nome da empresa), estrelas,
-- motivos e comentário. Só aparecem depois de valer (os dois avaliaram ou passaram 7 dias).
-- p_de: 'candidatura' (contratante vê o candidato da sua vaga), 'vaga' (trabalhador vê o contratante), 'eu' (as minhas).
create or replace function public.avaliacoes_recebidas(p_ref uuid, p_de text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare alvo uuid; tp text;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  if p_de = 'candidatura' then
    select ca.trabalhador_id into alvo from public.candidaturas ca join public.vagas v on v.id = ca.vaga_id
      where ca.id = p_ref and (v.contratante_id = auth.uid() or public.is_admin());
    tp := 'trabalhador';
  elsif p_de = 'vaga' then
    select v.contratante_id into alvo from public.vagas v where v.id = p_ref;
    tp := 'contratante';
  elsif p_de = 'eu' then
    alvo := auth.uid();
  else raise exception 'Consulta inválida.';
  end if;
  if alvo is null then raise exception 'Não encontrado.'; end if;
  return jsonb_build_object('itens', coalesce((select jsonb_agg(x order by x->>'quando' desc) from (
    select jsonb_build_object(
      'nome', coalesce(
        (select split_part(btrim(t.nome), ' ', 1) from public.trabalhadores t where t.id = a.autor_id and a.alvo_tipo = 'contratante'),
        (select case when c.tipo_doc = 'pj' then c.nome else split_part(btrim(c.nome), ' ', 1) end
           from public.contratantes c where c.id = a.autor_id and a.alvo_tipo = 'trabalhador'),
        'Usuário'),
      'tipo', a.alvo_tipo, 'estrelas', a.estrelas, 'motivos', a.motivos,
      'comentario', nullif(public._esconder_contato(btrim(coalesce(a.comentario, ''))), ''),
      'funcao', v.funcao, 'data', to_char(a.created_at, 'DD/MM/YYYY'), 'quando', a.created_at) x
    from public.avaliacoes a
    join public.candidaturas ca on ca.id = a.candidatura_id join public.vagas v on v.id = ca.vaga_id
    where a.alvo_id = alvo and a.aplicada and (tp is null or a.alvo_tipo = tp)
    order by a.created_at desc limit 50) y), '[]'::jsonb));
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
  elsif tp = 'profissional' then select to_jsonb(p) - 'documento' into d from public.profissionais p where id = auth.uid();
  end if;
  return jsonb_build_object('tipo', tp, 'dados', d,
    'moderador', coalesce((select moderador or tipo = 'admin' from public.profiles where id = auth.uid()), false),
    -- tem_*: o perfil aparece nesta conta (abas e selos); cadastro_*: os dados já existem
    'perfis', to_jsonb(public._perfis_conta(auth.uid())),
    'tem_trabalhador', 'trabalhador' = any(public._perfis_conta(auth.uid())),
    'tem_contratante', 'contratante' = any(public._perfis_conta(auth.uid())),
    'tem_profissional', 'profissional' = any(public._perfis_conta(auth.uid())));
end $$;

-- Escolhe ou troca o modo da conta (trabalhar / contratar). Os dois cadastros ficam guardados.
create or replace function public.definir_tipo(p_tipo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare atual text;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  if p_tipo not in ('trabalhador','contratante','profissional') then raise exception 'Tipo de cadastro inválido.'; end if;
  select tipo into atual from public.profiles where id = auth.uid();
  if atual = 'admin' then raise exception 'A conta de moderação não troca de perfil.'; end if;
  insert into public.profiles (id, tipo) values (auth.uid(), p_tipo)
    on conflict (id) do update set tipo = excluded.tipo,
      -- a própria pessoa ativou outro perfil ("Quero também…"): entra na classificação
      perfis = case when public.profiles.perfis is null or excluded.tipo = any(public.profiles.perfis) then public.profiles.perfis
                    else public.profiles.perfis || excluded.tipo end;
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
-- Vagas que o trabalhador marcou "Não tenho interesse": somem da lista dele (pode desfazer).
create table if not exists public.vagas_dispensadas (
  trabalhador_id uuid not null references public.trabalhadores(id) on delete cascade,
  vaga_id uuid not null references public.vagas(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (trabalhador_id, vaga_id)
);
alter table public.vagas_dispensadas enable row level security;

create or replace function public.dispensar_vaga(p_vaga uuid, p_desfazer boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.trabalhadores;
begin
  t := public._exigir_trabalhador();
  if p_desfazer then
    delete from public.vagas_dispensadas where trabalhador_id = t.id and vaga_id = p_vaga;
  else
    if not exists (select 1 from public.vagas where id = p_vaga) then raise exception 'Vaga não encontrada.'; end if;
    insert into public.vagas_dispensadas (trabalhador_id, vaga_id) values (t.id, p_vaga) on conflict do nothing;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- volta a mostrar todas as vagas dispensadas
create or replace function public.recuperar_vagas_dispensadas() returns int
language plpgsql security definer set search_path = public as $$
declare t public.trabalhadores; n int;
begin
  t := public._exigir_trabalhador();
  delete from public.vagas_dispensadas where trabalhador_id = t.id;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.vagas_dispensadas_qtd() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.vagas_dispensadas d join public.vagas v on v.id = d.vaga_id
  where d.trabalhador_id = auth.uid() and v.status = 'aberta';
$$;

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
    -- a própria vaga também aparece (marcada como "Sua vaga"), para a pessoa ver que foi publicada;
    -- se estiver em análise da moderação, só o dono vê. Candidatar-se a ela continua bloqueado.
    where v.status = 'aberta' and c.status <> 'banida' and public._perfil_on(c.id, 'contratante')
      and (v.moderacao = 'ok' or (v.contratante_id = t.id and v.moderacao = 'analise'))
      and not exists (select 1 from public.candidaturas x where x.vaga_id = v.id and x.trabalhador_id = t.id)
      and not exists (select 1 from public.vagas_dispensadas x where x.vaga_id = v.id and x.trabalhador_id = t.id)
      and exists (select 1 from unnest(v.dias) d
                  where (d > public.hoje() or (d = public.hoje() and v.hora_inicio > public.agora_local()::time))
                    and d = any(coalesce(p_dias, '{}')) and not d = any(ocup))
      and (select count(*) from public.candidaturas x where x.vaga_id = v.id
             and x.status in ('liberada','confirmada','concluida')) < v.qtd
  )
  select jsonb_build_object(
    'id', b.id, 'funcao', b.funcao, 'dias', b.dias, 'valor_diaria', b.valor_diaria, 'valor_combinar', b.valor_combinar,
    'hora_inicio', to_char(b.hora_inicio, 'HH24:MI'), 'hora_fim', to_char(b.hora_fim, 'HH24:MI'),
    'bairro', b.bairro, 'qtd', b.qtd, 'pagamento', b.pagamento,
    'extras', b.extras, 'info', b.info, 'dist_km', b.dist_km,
    'proximo_inicio', b.prox, 'sos', coalesce(b.prox < now() + interval '12 hours', false),
    'contratante_nome', b.c_nome, 'contratante_nota', b.c_nota, 'contratante_n', b.c_n,
    'contratante_logo', b.c_logo, 'contratante_plano', b.c_plano, 'contratante_pf', b.c_tipo = 'pf',
    'minha', b.contratante_id = t.id, 'em_analise', b.moderacao = 'analise',
    'confirmados', (select count(*) from public.candidaturas x where x.vaga_id = b.id
                      and x.status in ('liberada','confirmada','concluida')))
  from base b
  where p_raio_km is null or b.dist_km is null or b.dist_km <= p_raio_km
  order by b.dist_km nulls last, b.valor_diaria desc nulls last, b.created_at desc;
end $$;

drop function if exists public.candidatar(uuid, date[]);
create or replace function public.candidatar(p_vaga uuid, p_dias date[], p_mensagem text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.trabalhadores; v public.vagas; c public.contratantes; bloq text; ocup date[]; ds date[]; r public.candidaturas;
  msg text := nullif(regexp_replace(btrim(coalesce(p_mensagem, '')), '\s+', ' ', 'g'), '');
begin
  if length(msg) > 300 then raise exception 'O recado pode ter até 300 caracteres.'; end if;
  if public._tem_contato(msg) then
    raise exception 'Tire do recado telefone, WhatsApp, e-mail, redes sociais e links. O contratante recebe seu WhatsApp quando liberar o contato.';
  end if;
  if public._tem_grave(public._alertas(msg)) then raise exception 'O recado tem palavras que não são permitidas na plataforma.'; end if;
  t := public._exigir_trabalhador();
  bloq := public._trabalhador_bloqueio(t);
  if bloq is not null then raise exception '%', bloq; end if;
  select * into v from public.vagas where id = p_vaga;
  if v.id is null or v.status <> 'aberta' or v.moderacao <> 'ok' then raise exception 'Vaga não disponível.'; end if;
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
  insert into public.candidaturas (vaga_id, trabalhador_id, dias, mensagem) values (v.id, t.id, ds, msg) returning * into r;
  return to_jsonb(r);
end $$;

create or replace function public.minhas_candidaturas() returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_trabalhador();
  return query
  select to_jsonb(ca) || jsonb_build_object(
    'vaga', jsonb_build_object('funcao', v.funcao, 'valor_diaria', v.valor_diaria, 'valor_combinar', v.valor_combinar,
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
-- Campanha de lançamento (contratantes): os 50 primeiros que publicam vaga liberam contatos grátis por 30 dias.
create or replace function public._campanha_vagas() returns int language sql immutable as $$ select 50 $$;
create or replace function public._campanha_dias() returns int language sql immutable as $$ select 30 $$;
create or replace function public._campanha_contratante(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if (select gratis_ate from public.contratantes where id = p_id) is not null then return; end if;
  -- enquanto todos têm contato grátis (lançamento), não gasta as vagas da campanha dos 50
  if public.hoje() <= public._contatos_gratis_ate() then return; end if;
  perform pg_advisory_xact_lock(hashtext('campanha_contratantes'));
  if (select count(*) from public.contratantes where gratis_ate is not null) < public._campanha_vagas() then
    update public.contratantes set gratis_ate = public.hoje() + public._campanha_dias() where id = p_id and gratis_ate is null;
  end if;
end $$;
-- Lançamento: contatos grátis para TODAS as contratantes até esta data (inclusive)
create or replace function public._contatos_gratis_ate() returns date
language sql immutable as $$ select date '2027-01-10' $$;

create or replace function public.campanhas() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  return jsonb_build_object(
    'contratantes_restantes', greatest(public._campanha_vagas() - (select count(*) from public.contratantes where gratis_ate is not null), 0),
    'contratantes_dias', public._campanha_dias(),
    'prof_promo_ate', public._prof_promo_ate(), 'prof_meses_gratis', public._prof_meses_promo(),
    'prof_preco', public._prof_preco('mensal'),
    'contatos_gratis_ate', case when public.hoje() <= public._contatos_gratis_ate() then public._contatos_gratis_ate() end);
end $$;

create or replace function public.preco_contato() returns numeric
language plpgsql stable security definer set search_path = public as $$
declare c public.contratantes;
begin
  c := public._exigir_contratante();
  if public.plano_ativo(c) then return 0; end if;
  if c.gratis_ate is not null and c.gratis_ate >= public.hoje() then return 0; end if;
  if public.hoje() <= public._contatos_gratis_ate() then return 0; end if;  -- grátis para todos no lançamento
  -- (o desconto de R$ 10 no 1º contato acabou: a campanha das 50 primeiras contratantes substituiu)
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
  if not coalesce((p->>'valor_combinar')::boolean, false) and coalesce((p->>'valor_diaria')::numeric, 0) <= 0 then
    raise exception 'Informe o valor da diária (ou marque "Valor a combinar").';
  end if;
  if nullif(btrim(p->>'endereco'), '') is null or nullif(btrim(p->>'bairro'), '') is null then
    raise exception 'Informe endereço e bairro.';
  end if;
  if nullif(p->>'lat', '') is null or nullif(p->>'lng', '') is null then
    raise exception 'Marque no mapa o local do serviço.';
  end if;
  insert into public.vagas (contratante_id, funcao, dias, valor_diaria, valor_combinar, hora_inicio, hora_fim, endereco, bairro,
    lat, lng, qtd, pagamento, extras, info)
  values (c.id, btrim(p->>'funcao'), ds,
    case when coalesce((p->>'valor_combinar')::boolean, false) then null else (p->>'valor_diaria')::numeric end,
    coalesce((p->>'valor_combinar')::boolean, false),
    coalesce(nullif(p->>'hora_inicio', ''), '07:00')::time, coalesce(nullif(p->>'hora_fim', ''), '17:00')::time,
    btrim(p->>'endereco'), btrim(p->>'bairro'),
    nullif(p->>'lat', '')::float8, nullif(p->>'lng', '')::float8,
    greatest(coalesce((p->>'qtd')::int, 1), 1), p->>'pagamento',
    public._jsonb_text_array(p->'extras'), p->>'info')
  returning * into r;
  perform public._campanha_contratante(c.id);
  return to_jsonb(r) || jsonb_build_object('gratis_ate', (select gratis_ate from public.contratantes where id = c.id));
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
  if not coalesce((p->>'valor_combinar')::boolean, false) and coalesce((p->>'valor_diaria')::numeric, 0) <= 0 then
    raise exception 'Informe o valor da diária (ou marque "Valor a combinar").';
  end if;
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
  if coalesce((p->>'valor_combinar')::boolean, false) is distinct from v.valor_combinar
     or (not coalesce((p->>'valor_combinar')::boolean, false) and (p->>'valor_diaria')::numeric is distinct from v.valor_diaria) then
    mud := mud || case when coalesce((p->>'valor_combinar')::boolean, false) then 'valor: a combinar'
      else 'valor: R$ ' || replace(to_char((p->>'valor_diaria')::numeric, 'FM999G990D00'), '.', ',') end; end if;
  if hi <> v.hora_inicio or hf <> v.hora_fim then
    mud := mud || ('horário: ' || to_char(hi, 'HH24:MI') || '–' || to_char(hf, 'HH24:MI')); end if;
  if btrim(p->>'endereco') <> v.endereco or btrim(p->>'bairro') <> v.bairro
     or public._dist_m((p->>'lat')::float8, (p->>'lng')::float8, coalesce(v.lat, 0), coalesce(v.lng, 0)) > 50 then
    mud := mud || ('local: ' || btrim(p->>'endereco') || ' – ' || btrim(p->>'bairro')); end if;
  if coalesce(p->>'pagamento', '') <> coalesce(v.pagamento, '') then mud := mud || ('pagamento: ' || coalesce(p->>'pagamento', '')); end if;
  if public._jsonb_text_array(p->'extras') <> v.extras then mud := mud || 'o que é oferecido'::text; end if;
  if coalesce(p->>'info', '') <> coalesce(v.info, '') then mud := mud || 'informações complementares'::text; end if;

  update public.vagas set funcao = btrim(p->>'funcao'), dias = ds,
    valor_combinar = coalesce((p->>'valor_combinar')::boolean, false),
    valor_diaria = case when coalesce((p->>'valor_combinar')::boolean, false) then null else (p->>'valor_diaria')::numeric end,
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
      and (ca.status <> 'enviada' or public._perfil_on(t.id, 'trabalhador'))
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
    'presencas', b.presencas, 'faltas', b.t_faltas, 'apresentacao', public._esconder_contato(b.apresentacao),
    'mensagem', nullif(public._esconder_contato(b.mensagem), ''),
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
-- Efetiva um pagamento do contratante (interna: webhook, moderação ou cupom de 100%).
create or replace function public._efetivar_pagamento(p_pag uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pg public.pagamentos; c public.contratantes; ca public.candidaturas;
begin
  select * into pg from public.pagamentos where id = p_pag for update;
  if pg.id is null then raise exception 'Pagamento não encontrado.'; end if;
  if pg.status = 'pago' then raise exception 'Este pagamento já foi confirmado.'; end if;
  if pg.status = 'cancelado' then raise exception 'Este pagamento foi cancelado.'; end if;
  update public.pagamentos set status = 'pago', pago_em = now() where id = pg.id returning * into pg;
  select * into c from public.contratantes where id = pg.contratante_id;
  if pg.tipo = 'contato' then
    -- primeiro contato (R$ 10): vale uma vez por documento, mesmo se pago com cupom
    if coalesce(pg.valor_original, pg.valor) = 10 then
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

create or replace function public.confirmar_pagamento(p_pag uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public._pode_admin() then raise exception 'Acesso restrito à administração.'; end if;
  return public._efetivar_pagamento(p_pag);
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
create or replace function public.registrar_versao(p_versao text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or coalesce(p_versao, '') !~ '^\d{1,3}\.\d{1,3}\.\d{1,3}$' then return; end if;
  update public.profiles set versao_app = p_versao, versao_em = now()
  where id = auth.uid() and (versao_app is distinct from p_versao or versao_em < now() - interval '1 hour');
end $$;

create or replace function public.admin_usuarios() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  return jsonb_build_object(
    'trabalhadores', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'nome', t.nome, 'whatsapp', t.whatsapp, 'bairro', t.bairro, 'nota', t.nota,
        'n_avaliacoes', t.n_avaliacoes, 'presencas', t.presencas, 'faltas', t.faltas, 'strikes', t.strikes,
        'suspenso_ate', t.suspenso_ate, 'banido', t.banido, 'created_at', t.created_at,
        'situacao', coalesce(public._trabalhador_bloqueio(t), 'Ativo'),
        'versao', (select versao_app from public.profiles where id = t.id), 'versao_em', (select versao_em from public.profiles where id = t.id))
        order by t.created_at desc)
      from public.trabalhadores t), '[]'::jsonb),
    'contratantes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'nome', c.nome, 'tipo_doc', c.tipo_doc, 'documento', c.documento, 'whatsapp', c.whatsapp,
        'plano', c.plano, 'plano_ate', c.plano_ate, 'credito', c.credito, 'nota', c.nota,
        'n_avaliacoes', c.n_avaliacoes, 'strikes', c.strikes, 'status', c.status, 'created_at', c.created_at,
        'situacao', case c.status when 'banida' then 'Banida' when 'advertida' then 'Advertida' else 'Ativa' end,
        'versao', (select versao_app from public.profiles where id = c.id), 'versao_em', (select versao_em from public.profiles where id = c.id))
        order by c.created_at desc)
      from public.contratantes c), '[]'::jsonb),
    'versoes', coalesce((select jsonb_agg(jsonb_build_object('versao', v, 'n', n) order by v desc nulls last) from (
        select versao_app v, count(*) n from public.profiles where tipo <> 'admin' or moderador group by versao_app) x), '[]'::jsonb));
end $$;

-- Moderação: todas as contas, para classificar onde cada uma aparece (corrigir quem se cadastrou no lugar errado)
create or replace function public.admin_contas() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', pr.id, 'email', u.email, 'criado_em', coalesce((to_jsonb(u)->>'created_at')::timestamptz, pr.created_at), 'tipo', pr.tipo,
      'nome', coalesce(t.nome, p.nome, c.nome, to_jsonb(u)->'raw_user_meta_data'->>'nome'),
      'classificado', pr.perfis is not null, 'perfis', to_jsonb(public._perfis_conta(pr.id)),
      'cad_trabalhador', t.id is not null, 'cad_profissional', p.id is not null, 'cad_contratante', c.id is not null,
      'fundador', coalesce(p.fundador, false), 'pago_ate', p.pago_ate)
      order by coalesce((to_jsonb(u)->>'created_at')::timestamptz, pr.created_at) desc)
    from public.profiles pr
    left join auth.users u on u.id = pr.id
    left join public.trabalhadores t on t.id = pr.id
    left join public.profissionais p on p.id = pr.id
    left join public.contratantes c on c.id = pr.id
    where pr.tipo <> 'admin'), '[]'::jsonb);
end $$;

-- Salva a classificação: a conta passa a ver só as abas desses perfis e aparece (ou sai) da vitrine e das diárias.
-- Não apaga nada, não mexe em e-mail, senha, data do cadastro, meses grátis nem selo Fundador.
create or replace function public.admin_classificar_conta(p_user uuid, p_perfis text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lista text[]; atual text;
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  select array_agg(x order by array_position(array['trabalhador','profissional','contratante'], x)) into lista
    from (select distinct unnest(coalesce(p_perfis, '{}')) x) y;
  if lista is null or cardinality(lista) = 0 then raise exception 'Marque pelo menos um perfil.'; end if;
  if exists (select 1 from unnest(lista) x where x not in ('trabalhador','profissional','contratante')) then
    raise exception 'Perfil inválido.';
  end if;
  select tipo into atual from public.profiles where id = p_user;
  if atual is null then raise exception 'Conta não encontrada.'; end if;
  if atual = 'admin' then raise exception 'A conta de moderação não é classificada.'; end if;
  update public.profiles set perfis = lista, tipo = case when atual = any(lista) then atual else lista[1] end
    where id = p_user;
  return jsonb_build_object('id', p_user, 'perfis', to_jsonb(lista),
    'tipo', (select tipo from public.profiles where id = p_user));
end $$;
revoke execute on function public.admin_contas() from public, anon;
grant execute on function public.admin_contas() to authenticated;
revoke execute on function public.admin_classificar_conta(uuid, text[]) from public, anon;
grant execute on function public.admin_classificar_conta(uuid, text[]) to authenticated;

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
  -- 4) avisa profissional com anúncio vencendo (3 dias antes e no dia)
  perform public._notificar_vencimentos();
  return jsonb_build_object('faltas', n_faltas, 'sem_resposta', n_exp, 'ocorrencias', n_oc, 'avaliacoes', n_av);
end $$;

-- =====================================================================
-- PROFISSIONAIS: vitrine de serviços (R$ 5/mês) com reputação verificada
-- =====================================================================
alter table public.profiles drop constraint if exists profiles_tipo_check;
alter table public.profiles add constraint profiles_tipo_check check (tipo in ('trabalhador','contratante','admin','profissional'));

-- Lista fechada de serviços (o profissional não digita o serviço: evita anúncio de atividade ilegal).
-- exige_doc: só aparece na vitrine depois que a moderação confere o documento descrito em doc_desc.
create table if not exists public.servicos (
  id text primary key,
  nome text not null,
  grupo text not null,
  exige_doc boolean not null default false,
  doc_desc text,
  ativo boolean not null default true,
  ordem int not null default 0
);
insert into public.servicos (id, nome, grupo, exige_doc, doc_desc, ordem) values
  ('pedreiro','Pedreiro','Obra e reforma',false,null,10),
  ('eletricista','Eletricista','Obra e reforma',false,null,11),
  ('encanador','Encanador','Obra e reforma',false,null,12),
  ('pintor','Pintor','Obra e reforma',false,null,13),
  ('gesseiro','Gesseiro / drywall','Obra e reforma',false,null,14),
  ('azulejista','Azulejista / assentador de piso','Obra e reforma',false,null,15),
  ('serralheiro','Serralheiro','Obra e reforma',false,null,16),
  ('marceneiro','Marceneiro / carpinteiro','Obra e reforma',false,null,17),
  ('vidraceiro','Vidraceiro','Obra e reforma',false,null,18),
  ('calhas-telhado','Calhas e telhado','Obra e reforma',false,null,19),
  ('montador-moveis','Montador de móveis','Obra e reforma',false,null,20),
  ('marido-aluguel','Marido de aluguel / pequenos reparos','Obra e reforma',false,null,21),
  ('diarista','Diarista','Casa',false,null,30),
  ('passadeira','Passadeira','Casa',false,null,31),
  ('jardinagem','Jardinagem / roçada','Casa',false,null,32),
  ('limpeza-terreno','Limpeza de terreno','Casa',false,null,33),
  ('piscina','Limpeza de piscina','Casa',false,null,34),
  ('caixa-dagua','Limpeza de caixa d''água','Casa',false,null,35),
  ('desentupidora','Desentupidora','Casa',false,null,36),
  ('chaveiro','Chaveiro','Casa',false,null,37),
  ('estofados','Lavagem de estofados','Casa',false,null,38),
  ('carreto','Carreto / mudança','Casa',false,null,39),
  ('dedetizacao','Dedetização / controle de pragas','Casa',true,'Licença sanitária da empresa e responsável técnico',40),
  ('ar-condicionado','Ar-condicionado (instalação e limpeza)','Climatização e técnica',false,null,50),
  ('refrigeracao','Refrigeração (geladeira, freezer)','Climatização e técnica',false,null,51),
  ('informatica','Técnico de informática','Climatização e técnica',false,null,52),
  ('cameras-antenas','Câmeras, alarmes e antenas','Climatização e técnica',false,null,53),
  ('celular','Conserto de celular','Climatização e técnica',false,null,54),
  ('gas','Instalação de gás','Climatização e técnica',true,'Certificado de curso ou credencial para instalação de gás',55),
  ('mecanico','Mecânico','Veículos',false,null,60),
  ('lavagem-auto','Lavagem automotiva','Veículos',false,null,61),
  ('borracheiro','Borracheiro','Veículos',false,null,62),
  ('garcom','Garçom / garçonete','Eventos',false,null,70),
  ('churrasqueiro','Churrasqueiro','Eventos',false,null,71),
  ('cozinheira','Cozinheira(o) para eventos','Eventos',false,null,72),
  ('fotografo','Fotógrafo / filmagem','Eventos',false,null,73),
  ('dj','DJ / som','Eventos',false,null,74),
  ('decoracao','Decoração de festas','Eventos',false,null,75),
  ('manicure','Manicure e pedicure','Pessoal e pets',false,null,80),
  ('cabeleireiro','Cabeleireiro(a) a domicílio','Pessoal e pets',false,null,81),
  ('maquiagem','Maquiagem','Pessoal e pets',false,null,82),
  ('reforco','Aulas de reforço escolar','Pessoal e pets',false,null,83),
  ('musica','Aulas de música','Pessoal e pets',false,null,84),
  ('personal','Personal trainer','Pessoal e pets',true,'Registro no CREF (Lei 9.696/1998)',85),
  ('passeador','Passeador de cães','Pessoal e pets',false,null,86),
  ('banho-tosa','Banho e tosa','Pessoal e pets',false,null,87),
  ('outros','Outro serviço (digite qual)','Outros',false,null,999)
on conflict (id) do update set nome = excluded.nome, grupo = excluded.grupo, exige_doc = excluded.exige_doc,
  doc_desc = excluded.doc_desc, ordem = excluded.ordem;

create table if not exists public.profissionais (
  id uuid primary key references auth.users(id) on delete cascade,
  slug text unique not null,
  nome text not null,
  foto_path text not null,
  whatsapp text not null,
  documento text not null unique,          -- CPF ou CNPJ, nunca aparece no perfil público
  descricao text not null default '',
  servicos text[] not null,                -- 1 a 3 ids de public.servicos
  toda_sinop boolean not null default true,
  bairros text[] not null default '{}',
  lat double precision, lng double precision, -- ponto de referência (opcional) para ordenar por distância
  preco_a_partir numeric,
  fotos text[] not null default '{}',       -- até 6 fotos de trabalhos
  fim_de_semana boolean not null default false,
  urgencia boolean not null default false,
  status text not null default 'ativo' check (status in ('ativo','pausado','suspenso','banido')),
  verificado boolean not null default false,
  fundador boolean not null default false,
  plano text check (plano in ('fundador','gratis','mensal','anual')),
  forma text check (forma in ('cartao','pix','pix_manual')),
  pago_ate date,
  renovar boolean not null default false,
  asaas_assinatura text,
  asaas_cliente text,
  visitas int not null default 0,
  cliques int not null default 0,
  lgpd_aceite_em timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists prof_servicos_idx on public.profissionais using gin (servicos);
-- "Outro serviço": a pessoa digita o que faz; só aparece no anúncio depois que a moderação libera.
alter table public.profissionais add column if not exists servico_outro text;
alter table public.profissionais add column if not exists servico_outro_ok boolean not null default false;
alter table public.profissionais add column if not exists moderacao text not null default 'ok';
alter table public.profissionais drop constraint if exists profissionais_moderacao_check;
alter table public.profissionais add constraint profissionais_moderacao_check check (moderacao in ('ok','analise','oculta'));
alter table public.profissionais add column if not exists moderacao_motivo text;
alter table public.profissionais add column if not exists alertas text[] not null default '{}';
alter table public.profissionais add column if not exists alertas_revisado boolean not null default true;

-- Documentos: identidade (servico null) ou documento exigido por um serviço da lista.
create table if not exists public.prof_documentos (
  id uuid primary key default gen_random_uuid(),
  profissional_id uuid not null references public.profissionais(id) on delete cascade,
  servico text references public.servicos(id),
  arquivos text[] not null,
  status text not null default 'pendente' check (status in ('pendente','aprovado','recusado')),
  obs text,
  created_at timestamptz not null default now(),
  decidido_em timestamptz
);

-- Clique em "Chamar no WhatsApp" de quem está logado: é o que libera a avaliação verificada.
create table if not exists public.prof_contatos (
  id uuid primary key default gen_random_uuid(),
  profissional_id uuid not null references public.profissionais(id) on delete cascade,
  cliente_id uuid not null references auth.users(id) on delete cascade,
  servico text,
  created_at timestamptz not null default now()
);
create index if not exists prof_contatos_cli_idx on public.prof_contatos(cliente_id, profissional_id);

-- Link "peça sua avaliação" que o profissional manda para clientes de fora do app (pesa metade).
create table if not exists public.prof_convites (
  token text primary key default replace(gen_random_uuid()::text, '-', ''),
  profissional_id uuid not null references public.profissionais(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.prof_avaliacoes (
  id uuid primary key default gen_random_uuid(),
  profissional_id uuid not null references public.profissionais(id) on delete cascade,
  cliente_id uuid not null references auth.users(id) on delete cascade,
  origem text not null check (origem in ('verificado','indicado')),
  servico text,
  pontualidade text not null check (pontualidade in ('no_horario','pouco','muito','faltou')),
  qualidade int check (qualidade between 1 and 5),
  preco text check (preco in ('sim','parcial','nao')),
  limpeza int check (limpeza between 1 and 5),
  atendimento int check (atendimento between 1 and 5),
  contrataria boolean,
  nota numeric not null,
  comentario text,
  nome_cliente text not null,
  resposta text, resposta_em timestamptz,
  status text not null default 'publicada' check (status in ('publicada','oculta')),
  created_at timestamptz not null default now()
);
create index if not exists prof_av_prof_idx on public.prof_avaliacoes(profissional_id);

create table if not exists public.prof_denuncias (
  id uuid primary key default gen_random_uuid(),
  alvo text not null check (alvo in ('profissional','avaliacao')),
  profissional_id uuid not null references public.profissionais(id) on delete cascade,
  avaliacao_id uuid references public.prof_avaliacoes(id) on delete cascade,
  autor_id uuid references auth.users(id) on delete set null,
  motivo text not null,
  texto text,
  status text not null default 'aberta' check (status in ('aberta','procedente','improcedente')),
  obs text,
  created_at timestamptz not null default now()
);

create table if not exists public.prof_pedidos_servico (
  id uuid primary key default gen_random_uuid(),
  profissional_id uuid not null references public.profissionais(id) on delete cascade,
  texto text not null,
  status text not null default 'aberto' check (status in ('aberto','incluido','recusado')),
  created_at timestamptz not null default now()
);
alter table public.prof_pedidos_servico add column if not exists outro boolean not null default false;

create table if not exists public.prof_pagamentos (
  id uuid primary key default gen_random_uuid(),
  profissional_id uuid not null references public.profissionais(id) on delete cascade,
  plano text not null check (plano in ('mensal','anual')),
  valor numeric not null,
  metodo text not null check (metodo in ('asaas','manual')),
  asaas_payment text unique,
  status text not null default 'pendente' check (status in ('pendente','pago','cancelado')),
  created_at timestamptz not null default now(),
  pago_em timestamptz
);

-- Mercado Pago (substitui o Asaas): id do pagamento no intermediador e PIX gerado
alter table public.prof_pagamentos add column if not exists gateway_id text;
alter table public.prof_pagamentos add column if not exists pix_copia_cola text;
alter table public.prof_pagamentos add column if not exists pix_qr_base64 text;
alter table public.prof_pagamentos drop constraint if exists prof_pagamentos_metodo_check;
alter table public.prof_pagamentos add constraint prof_pagamentos_metodo_check check (metodo in ('asaas','manual','mp'));
alter table public.prof_pagamentos add column if not exists cupom_id uuid;
alter table public.prof_pagamentos add column if not exists valor_original numeric;

alter table public.servicos enable row level security;
alter table public.profissionais enable row level security;
alter table public.prof_documentos enable row level security;
alter table public.prof_contatos enable row level security;
alter table public.prof_convites enable row level security;
alter table public.prof_avaliacoes enable row level security;
alter table public.prof_denuncias enable row level security;
alter table public.prof_pedidos_servico enable row level security;
alter table public.prof_pagamentos enable row level security;
revoke all on public.servicos, public.profissionais, public.prof_documentos, public.prof_contatos, public.prof_convites,
  public.prof_avaliacoes, public.prof_denuncias, public.prof_pedidos_servico, public.prof_pagamentos from anon, authenticated;
grant all on public.servicos, public.profissionais, public.prof_documentos, public.prof_contatos, public.prof_convites,
  public.prof_avaliacoes, public.prof_denuncias, public.prof_pedidos_servico, public.prof_pagamentos to service_role;
drop policy if exists prof_pag_proprio on public.prof_pagamentos;
create policy prof_pag_proprio on public.prof_pagamentos for select to authenticated using (profissional_id = auth.uid());
grant select on public.prof_pagamentos to authenticated;

-- Preços e lançamento
-- R$ 5/mês (o plano anual saiu; 'anual' fica só para o histórico). Lançamento: quem cria o anúncio até 10/01/2027
-- ganha 3 meses grátis e o selo "Fundador".
create or replace function public._prof_preco(p_plano text) returns numeric
language sql immutable as $$ select case p_plano when 'anual' then 60 else 5 end::numeric $$;
-- foto é recomendada, não obrigatória (sem foto aparecem as iniciais)
alter table public.profissionais alter column foto_path drop not null;
alter table public.profissionais drop constraint if exists profissionais_plano_check;
alter table public.profissionais add constraint profissionais_plano_check check (plano in ('fundador','gratis','mensal','anual'));
create or replace function public._prof_promo_ate() returns date language sql immutable as $$ select date '2027-01-10' $$;
create or replace function public._prof_meses_promo() returns int language sql immutable as $$ select 3 $$;
-- quem já anunciou até a data da promoção também fica com os 3 meses (contados do cadastro)
update public.profissionais set fundador = true, plano = coalesce(nullif(plano, 'fundador'), 'fundador'),
  pago_ate = greatest(coalesce(pago_ate, date '2000-01-01'), ((created_at at time zone 'America/Cuiaba')::date + interval '3 months')::date)
where (created_at at time zone 'America/Cuiaba')::date <= date '2027-01-10'
  and (pago_ate is null or pago_ate < ((created_at at time zone 'America/Cuiaba')::date + interval '3 months')::date);

-- Aparece na vitrine: ativo e pago (3 dias de tolerância se a cobrança atrasar).
create or replace function public._prof_visivel(p public.profissionais) returns boolean
language sql stable as $$
  select p.status = 'ativo' and p.moderacao = 'ok' and p.pago_ate is not null and p.pago_ate >= public.hoje() - 3
    and public._perfil_on(p.id, 'profissional')
$$;

-- Nota de uma avaliação: média das notas dadas (pontualidade e preço convertidos para 1–5).
-- "Não apareceu" vale 1 direto.
create or replace function public._prof_nota(p_pont text, p_qual int, p_preco text, p_limp int, p_atend int) returns numeric
language sql immutable as $$
  select case when p_pont = 'faltou' then 1::numeric else round((
    (case p_pont when 'no_horario' then 5 when 'pouco' then 4 else 2 end)
    + coalesce(p_qual, 0) + coalesce(case p_preco when 'sim' then 5 when 'parcial' then 3 when 'nao' then 1 end, 0)
    + coalesce(p_limp, 0) + coalesce(p_atend, 0))::numeric
    / (1 + (p_qual is not null)::int + (p_preco is not null)::int + (p_limp is not null)::int + (p_atend is not null)::int), 2) end
$$;

-- Reputação: nota = média simples das avaliações publicadas; empate na vitrine vai para quem tem mais avaliações.
-- Selos calculados aqui.
create or replace function public._prof_reputacao(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r record; t record; p public.profissionais; ajust numeric; selos text[] := '{}';
begin
  select * into p from public.profissionais where id = p_id;
  select count(*) as n,
    coalesce(sum(w * nota), 0) as sw, coalesce(sum(w), 0) as w,
    round(avg(nota), 1) as media,
    count(*) filter (where pontualidade = 'no_horario') as pont_ok,
    count(*) filter (where pontualidade = 'faltou' and created_at > now() - interval '180 days') as faltou180,
    count(*) filter (where contrataria) as recontrata, count(contrataria) as n_rec,
    count(*) filter (where origem = 'verificado') as n_verif,
    round(avg(qualidade), 1) as q, round(avg(limpeza), 1) as l, round(avg(atendimento), 1) as a,
    round(100.0 * count(*) filter (where preco = 'sim') / nullif(count(preco), 0)) as preco_pct
  into r
  from (select a.*, (case when origem = 'verificado' then 1.0 else 0.5 end)
                    * (case when created_at > now() - interval '365 days' then 1.0 else 0.5 end) as w
        from public.prof_avaliacoes a where a.profissional_id = p_id and a.status = 'publicada') x;
  -- nota = média simples das avaliações publicadas (a tela mostra junto quantas avaliações a pessoa tem)
  ajust := coalesce(round(r.media, 2), 0);
  select presencas, faltas into t from public.trabalhadores where id = p_id;
  if r.n >= 5 and r.pont_ok * 100 >= 90 * r.n then selos := selos || 'pontual'::text; end if;
  if ajust >= 4.7 and r.n >= 10 and r.faltou180 = 0 then selos := selos || 'destaque'::text; end if;
  if p.verificado then selos := selos || 'verificado'::text; end if;
  if p.fundador then selos := selos || 'fundador'::text; end if;
  if p.created_at > now() - interval '30 days' then selos := selos || 'novo'::text; end if;
  return jsonb_build_object('n', r.n, 'n_verificadas', r.n_verif, 'media', r.media, 'ajustada', ajust,
    'pontual_pct', case when r.n > 0 then round(100.0 * r.pont_ok / r.n) end,
    'recontrata_pct', case when r.n_rec > 0 then round(100.0 * r.recontrata / r.n_rec) end,
    'preco_pct', r.preco_pct, 'qualidade', r.q, 'limpeza', r.l, 'atendimento', r.a,
    'selos', to_jsonb(selos),
    'diarias', case when t.presencas is not null and (t.presencas + t.faltas) > 0
      then jsonb_build_object('presencas', t.presencas, 'faltas', t.faltas) end);
end $$;

-- Serviços que aparecem na vitrine: os que não exigem documento + os com documento aprovado.
create or replace function public._prof_servicos_ok(p public.profissionais) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(s order by o), '{}') from unnest(p.servicos) with ordinality t(s, o)
  where (s <> 'outros' or p.servico_outro_ok) and (not (select exige_doc from public.servicos where id = s)
     or exists (select 1 from public.prof_documentos d where d.profissional_id = p.id and d.servico = s and d.status = 'aprovado'))
$$;

create or replace function public._prof_card(p public.profissionais, p_lat float8 default null, p_lng float8 default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  return jsonb_build_object('id', p.id, 'slug', p.slug, 'nome', p.nome, 'foto_path', p.foto_path,
    'whatsapp', p.whatsapp, 'descricao', p.descricao, 'servicos', public._prof_servicos_ok(p),
    'servico_outro', case when p.servico_outro_ok then p.servico_outro end,
    'toda_sinop', p.toda_sinop, 'bairros', p.bairros, 'preco_a_partir', p.preco_a_partir,
    'fim_de_semana', p.fim_de_semana, 'urgencia', p.urgencia, 'fotos', p.fotos,
    'dist_km', case when p_lat is not null and p.lat is not null then round(public._dist_m(p_lat, p_lng, p.lat, p.lng) / 1000.0, 1) end,
    'reputacao', public._prof_reputacao(p.id),
    'horarios', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'servico', h.servico, 'inicio', h.inicio, 'fim', h.fim,
        'valor_hora', h.valor_hora, 'obs', h.obs) order by h.inicio)
      from public.prof_horarios h where h.profissional_id = p.id and h.status = 'aberto' and h.fim > now()
        and h.servico = any(public._prof_servicos_ok(p))), '[]'::jsonb));
end $$;

create or replace function public._prof_slug(p_nome text, p_servico text, p_id uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare base text; s text; i int := 1;
begin
  base := lower(translate(btrim(split_part(btrim(p_nome), ' ', 1)) || '-' || coalesce(p_servico, 'profissional'),
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ', 'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn'));
  base := trim(both '-' from regexp_replace(base, '[^a-z0-9]+', '-', 'g'));
  if base = '' then base := 'profissional'; end if;
  s := base;
  while exists (select 1 from public.profissionais where slug = s and id <> p_id) loop
    i := i + 1; s := base || '-' || i;
  end loop;
  return s;
end $$;

-- ---------------- público (sem login) ----------------
create or replace function public.servicos_lista() returns setof jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', s.id, 'nome', s.nome, 'grupo', s.grupo, 'exige_doc', s.exige_doc, 'doc_desc', s.doc_desc,
    'n', (select count(*) from public.profissionais p where public._prof_visivel(p) and s.id = any(public._prof_servicos_ok(p))))
  from public.servicos s where s.ativo order by s.ordem
$$;

-- Vitrine. Ordem: nota ajustada (novato ganha um empurrão justo nos primeiros 30 dias), depois distância.
-- Empates giram a cada dia para todo mundo ter chance de aparecer no topo.
create or replace function public.listar_profissionais(p_servico text default null, p_bairro text default null,
  p_lat float8 default null, p_lng float8 default null, p_filtros text[] default '{}') returns setof jsonb
language sql stable security definer set search_path = public as $$
  select c from (
    select public._prof_card(p, p_lat, p_lng) as c, p.id, p.created_at from public.profissionais p
    where public._prof_visivel(p)
      and (p_servico is null or p_servico = any(public._prof_servicos_ok(p)))
      and cardinality(public._prof_servicos_ok(p)) > 0
      and (p_bairro is null or p.toda_sinop or exists (select 1 from unnest(p.bairros) b where lower(b) = lower(p_bairro)))
      and (not 'fim_de_semana' = any(p_filtros) or p.fim_de_semana)
      and (not 'urgencia' = any(p_filtros) or p.urgencia)
      and (not 'verificado' = any(p_filtros) or p.verificado)
  ) x
  where (not 'horario_livre' = any(p_filtros) or jsonb_array_length(c->'horarios') > 0)
    and (not 'pontual' = any(p_filtros) or (c->'reputacao'->'selos') ? 'pontual')
    and (not 'destaque' = any(p_filtros) or (c->'reputacao'->'selos') ? 'destaque')
  order by
    case when x.created_at > now() - interval '30 days'
      then greatest((c->'reputacao'->>'ajustada')::numeric, 4.5) else (c->'reputacao'->>'ajustada')::numeric end desc,
    (c->'reputacao'->>'n')::int desc,
    (c->>'dist_km')::numeric nulls last,
    md5(x.id::text || public.hoje()::text)
  limit 200
$$;

create or replace function public.perfil_profissional(p_slug text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais; meu boolean;
begin
  select * into p from public.profissionais where slug = p_slug;
  meu := p.id is not null and p.id = auth.uid();
  if p.id is null or (not public._prof_visivel(p) and not meu and not public.is_admin()) then
    raise exception 'Profissional não encontrado ou com anúncio pausado.';
  end if;
  if not meu then update public.profissionais set visitas = visitas + 1 where id = p.id; end if;
  return public._prof_card(p) || jsonb_build_object('visivel', public._prof_visivel(p), 'meu', meu,
    'membro_desde', to_char(p.created_at, 'MM/YYYY'),
    'avaliacoes', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'nome', a.nome_cliente, 'origem', a.origem,
        'servico', a.servico, 'nota', a.nota, 'pontualidade', a.pontualidade, 'contrataria', a.contrataria,
        'comentario', a.comentario, 'resposta', a.resposta, 'data', to_char(a.created_at, 'DD/MM/YYYY'))
        order by a.created_at desc)
      from public.prof_avaliacoes a where a.profissional_id = p.id and a.status = 'publicada'), '[]'::jsonb),
    'pode_avaliar', public._prof_pode_avaliar(p.id, null) is null);
end $$;

-- ---------------- cliente (logado) ----------------
-- Registra o contato (clique no WhatsApp). Um registro por cliente/profissional por dia.
create or replace function public.registrar_contato_prof(p_prof uuid, p_servico text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais;
begin
  select * into p from public.profissionais where id = p_prof;
  if p.id is null then raise exception 'Profissional não encontrado.'; end if;
  update public.profissionais set cliques = cliques + 1 where id = p.id and id is distinct from auth.uid();
  if auth.uid() is null or auth.uid() = p.id then return jsonb_build_object('ok', true, 'registrado', false); end if;
  if not exists (select 1 from public.prof_contatos where profissional_id = p.id and cliente_id = auth.uid()
                 and created_at > now() - interval '1 day') then
    insert into public.prof_contatos (profissional_id, cliente_id, servico) values (p.id, auth.uid(), p_servico);
  end if;
  return jsonb_build_object('ok', true, 'registrado', true);
end $$;

-- Motivo de não poder avaliar (null = pode). Regras anti-fraude:
--  - precisa estar logado e não ser o próprio profissional (nem a mesma pessoa por CPF/WhatsApp)
--  - verificado: chamou pelo app há mais de 24 h e menos de 30 dias; indicado: veio pelo link do profissional
--  - 1 avaliação por cliente para o mesmo profissional a cada 30 dias
create or replace function public._prof_pode_avaliar(p_prof uuid, p_convite text) returns text
language plpgsql stable security definer set search_path = public as $$
declare p public.profissionais;
begin
  if auth.uid() is null then return 'Entre na sua conta para avaliar.'; end if;
  select * into p from public.profissionais where id = p_prof;
  if p.id is null then return 'Profissional não encontrado.'; end if;
  if p.id = auth.uid()
     or exists (select 1 from public.trabalhadores t where t.id = auth.uid() and (t.cpf = p.documento or public._digitos(t.whatsapp) = public._digitos(p.whatsapp)))
     or exists (select 1 from public.contratantes c where c.id = auth.uid() and (c.documento = p.documento or public._digitos(c.whatsapp) = public._digitos(p.whatsapp))) then
    return 'Você não pode avaliar o seu próprio anúncio.';
  end if;
  if exists (select 1 from public.prof_avaliacoes where profissional_id = p.id and cliente_id = auth.uid()
             and created_at > now() - interval '30 days') then
    return 'Você já avaliou este profissional nos últimos 30 dias.';
  end if;
  if p_convite is not null then
    if not exists (select 1 from public.prof_convites where token = p_convite and profissional_id = p.id) then
      return 'Link de avaliação inválido.';
    end if;
    return null;
  end if;
  if not exists (select 1 from public.prof_contatos where profissional_id = p.id and cliente_id = auth.uid()
                 and created_at < now() - interval '24 hours' and created_at > now() - interval '30 days') then
    return 'A avaliação libera 24 h depois que você chama o profissional pelo botão de WhatsApp do app (vale por 30 dias).';
  end if;
  return null;
end $$;

create or replace function public._digitos(t text) returns text language sql immutable as $$ select regexp_replace(coalesce(t, ''), '\D', '', 'g') $$;

create or replace function public.avaliar_profissional(p_prof uuid, p jsonb, p_convite text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare motivo text; pont text; q int; pr text; li int; at int; v_nome text; r public.prof_avaliacoes; ct text;
begin
  motivo := public._prof_pode_avaliar(p_prof, nullif(p_convite, ''));
  if motivo is not null then raise exception '%', motivo; end if;
  pont := p->>'pontualidade';
  if pont is null or pont not in ('no_horario','pouco','muito','faltou') then raise exception 'Responda se o profissional chegou no horário.'; end if;
  if pont <> 'faltou' then
    q := (p->>'qualidade')::int; pr := p->>'preco'; li := nullif(p->>'limpeza', '')::int; at := (p->>'atendimento')::int;
    if q is null or at is null or pr is null then raise exception 'Responda qualidade, preço e atendimento.'; end if;
    if q not between 1 and 5 or at not between 1 and 5 or (li is not null and li not between 1 and 5) then raise exception 'Notas de 1 a 5.'; end if;
    if pr not in ('sim','parcial','nao') then raise exception 'Resposta de preço inválida.'; end if;
  end if;
  ct := nullif(btrim(coalesce(p->>'comentario', '')), '');
  if ct is not null and length(ct) > 600 then raise exception 'Comentário muito longo (máximo 600 caracteres).'; end if;
  v_nome := coalesce((select split_part(btrim(t.nome), ' ', 1) from public.trabalhadores t where t.id = auth.uid()),
                   (select split_part(btrim(c.nome), ' ', 1) from public.contratantes c where c.id = auth.uid()),
                   nullif(split_part(btrim(coalesce(p->>'nome', '')), ' ', 1), ''), 'Cliente');
  insert into public.prof_avaliacoes (profissional_id, cliente_id, origem, servico, pontualidade, qualidade, preco,
    limpeza, atendimento, contrataria, nota, comentario, nome_cliente)
  values (p_prof, auth.uid(), case when nullif(p_convite, '') is null then 'verificado' else 'indicado' end,
    nullif(p->>'servico', ''), pont, q, pr, li, at,
    case when pont = 'faltou' then false else (p->>'contrataria')::boolean end,
    public._prof_nota(pont, q, pr, li, at), ct, left(v_nome, 30))
  returning * into r;
  return to_jsonb(r);
end $$;

-- Profissionais que o cliente chamou e ainda pode avaliar (para a lista "Avalie quem você chamou").
create or replace function public.meus_contatos_prof() returns setof jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('profissional_id', p.id, 'slug', p.slug, 'nome', p.nome, 'foto_path', p.foto_path,
    'servico', c.servico, 'quando', max(c.created_at),
    'pode', public._prof_pode_avaliar(p.id, null) is null, 'motivo', public._prof_pode_avaliar(p.id, null))
  from public.prof_contatos c join public.profissionais p on p.id = c.profissional_id
  where c.cliente_id = auth.uid() and c.created_at > now() - interval '30 days'
  group by p.id, c.servico
  order by max(c.created_at) desc
$$;

create or replace function public.convite_prof(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('profissional_id', p.id, 'slug', p.slug, 'nome', p.nome, 'foto_path', p.foto_path,
    'servicos', p.servicos, 'motivo', public._prof_pode_avaliar(p.id, p_token))
  from public.prof_convites v join public.profissionais p on p.id = v.profissional_id where v.token = p_token
$$;

create or replace function public.denunciar_prof(p_prof uuid, p_avaliacao uuid, p_motivo text, p_texto text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.prof_denuncias;
begin
  if auth.uid() is null then raise exception 'Entre na sua conta para denunciar.'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then raise exception 'Escolha o motivo da denúncia.'; end if;
  if exists (select 1 from public.prof_denuncias where autor_id = auth.uid() and profissional_id = p_prof
             and avaliacao_id is not distinct from p_avaliacao and status = 'aberta') then
    raise exception 'Você já denunciou e a moderação está analisando.';
  end if;
  insert into public.prof_denuncias (alvo, profissional_id, avaliacao_id, autor_id, motivo, texto)
  values (case when p_avaliacao is null then 'profissional' else 'avaliacao' end, p_prof, p_avaliacao, auth.uid(),
    btrim(p_motivo), left(nullif(btrim(coalesce(p_texto, '')), ''), 1000))
  returning * into d;
  return to_jsonb(d);
end $$;

-- ---------------- profissional ----------------
create or replace function public._exigir_prof() returns public.profissionais
language plpgsql stable security definer set search_path = public as $$
declare p public.profissionais;
begin
  select * into p from public.profissionais where id = auth.uid();
  if p.id is null then raise exception 'Complete o cadastro do seu anúncio.'; end if;
  return p;
end $$;

-- Cria ou atualiza o anúncio. Quem cria até 10/01/2027 ganha 3 meses grátis (selo "Fundador").
create or replace function public.salvar_profissional(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tp text; r public.profissionais; existe boolean; sv text[]; doc text; fotos text[]; bairros text[]; n_fund int; zap text;
  v_outro text; v_outro_antes text;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  select tipo into tp from public.profiles where id = auth.uid();
  if tp is distinct from 'profissional' then raise exception 'Esta conta não está no modo "Anunciar".'; end if;
  select exists (select 1 from public.profissionais where id = auth.uid()) into existe;
  if not existe and not coalesce((p->>'lgpd')::boolean, false) then
    raise exception 'É preciso aceitar os termos de uso e a política de privacidade.';
  end if;
  if length(btrim(coalesce(p->>'nome', ''))) < 3 then raise exception 'Informe seu nome.'; end if;
  zap := public._digitos(p->>'whatsapp');
  if zap !~ '^[1-9][0-9]9[0-9]{8}$' then raise exception 'WhatsApp inválido: use DDD + 9 dígitos.'; end if;
  if existe and p->>'documento' = '__manter__' then
    select documento into doc from public.profissionais where id = auth.uid();
  else
    doc := public._digitos(p->>'documento');
  end if;
  if not (public.cpf_valido(doc) or public.cnpj_valido(doc)) then raise exception 'CPF ou CNPJ inválido.'; end if;
  if exists (select 1 from public.profissionais where documento = doc and id <> auth.uid()) then
    raise exception 'Já existe um anúncio com este CPF/CNPJ. Cada pessoa ou empresa tem um anúncio só.';
  end if;
  -- mantém a ordem escolhida (o 1º serviço forma o link do anúncio), sem repetidos
  select array_agg(x order by o) into sv from (select x, min(o) as o
    from jsonb_array_elements_text(coalesce(p->'servicos', '[]'::jsonb)) with ordinality t(x, o) group by x) y;
  if sv is null or cardinality(sv) < 1 or cardinality(sv) > 3 then raise exception 'Escolha de 1 a 3 serviços da lista.'; end if;
  if exists (select 1 from unnest(sv) s where not exists (select 1 from public.servicos where id = s and ativo)) then
    raise exception 'Serviço fora da lista. Se o seu não está lá, use "Outro serviço (digite qual)".';
  end if;
  v_outro := case when 'outros' = any(sv) then nullif(regexp_replace(btrim(coalesce(p->>'servico_outro', '')), '\s+', ' ', 'g'), '') end;
  if 'outros' = any(sv) and (v_outro is null or length(v_outro) < 3 or length(v_outro) > 60) then
    raise exception 'Digite qual é o outro serviço (de 3 a 60 letras).';
  end if;
  select servico_outro into v_outro_antes from public.profissionais where id = auth.uid();
  select coalesce(array_agg(x), '{}') into fotos from (select x from jsonb_array_elements_text(coalesce(p->'fotos', '[]'::jsonb)) x limit 7) y;
  if cardinality(fotos) > 6 then raise exception 'Envie no máximo 6 fotos de trabalhos.'; end if;
  select coalesce(array_agg(distinct btrim(x)), '{}') into bairros from jsonb_array_elements_text(coalesce(p->'bairros', '[]'::jsonb)) x where btrim(x) <> '';
  if not coalesce((p->>'toda_sinop')::boolean, true) and cardinality(bairros) = 0 then
    raise exception 'Diga os bairros que você atende ou marque "Toda Sinop".';
  end if;
  if length(coalesce(p->>'descricao', '')) > 300 then raise exception 'Descrição com no máximo 300 caracteres.'; end if;
  if nullif(p->>'preco_a_partir', '') is not null and (p->>'preco_a_partir')::numeric <= 0 then raise exception 'Preço inválido.'; end if;

  insert into public.profissionais as t (id, slug, nome, foto_path, whatsapp, documento, descricao, servicos, toda_sinop,
    bairros, lat, lng, preco_a_partir, fotos, fim_de_semana, urgencia, lgpd_aceite_em)
  values (auth.uid(), public._prof_slug(p->>'nome', sv[1], auth.uid()), btrim(p->>'nome'), p->>'foto_path', zap, doc,
    btrim(coalesce(p->>'descricao', '')), sv, coalesce((p->>'toda_sinop')::boolean, true), bairros,
    nullif(p->>'lat', '')::float8, nullif(p->>'lng', '')::float8, nullif(p->>'preco_a_partir', '')::numeric, fotos,
    coalesce((p->>'fim_de_semana')::boolean, false), coalesce((p->>'urgencia')::boolean, false), now())
  on conflict (id) do update set nome = excluded.nome, foto_path = excluded.foto_path, whatsapp = excluded.whatsapp,
    documento = case when t.verificado then t.documento else excluded.documento end,
    descricao = excluded.descricao, servicos = excluded.servicos,
    toda_sinop = excluded.toda_sinop, bairros = excluded.bairros, lat = excluded.lat, lng = excluded.lng,
    preco_a_partir = excluded.preco_a_partir, fotos = excluded.fotos, fim_de_semana = excluded.fim_de_semana,
    urgencia = excluded.urgencia
  returning * into r;

  -- outro serviço novo ou mudado: volta para a moderação
  if v_outro is distinct from v_outro_antes then
    update public.profissionais set servico_outro = v_outro, servico_outro_ok = false where id = r.id returning * into r;
    update public.prof_pedidos_servico set status = 'recusado' where profissional_id = r.id and outro and status = 'aberto';
    if v_outro is not null then
      insert into public.prof_pedidos_servico (profissional_id, texto, outro) values (r.id, v_outro, true);
    end if;
  end if;

  -- lançamento: quem cria o anúncio até 10/01/2027 ganha 3 meses grátis (selo Fundador); depois, R$ 5/mês desde o início
  if not existe and public.hoje() <= public._prof_promo_ate() then
    update public.profissionais set fundador = true, plano = 'fundador',
      pago_ate = (public.hoje() + make_interval(months => public._prof_meses_promo()))::date where id = r.id returning * into r;
  end if;
  return to_jsonb(r) || jsonb_build_object('promo_ate', public._prof_promo_ate());
end $$;

create or replace function public.pausar_anuncio(p_pausar boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais;
begin
  p := public._exigir_prof();
  if p.status in ('suspenso','banido') then raise exception 'Anúncio suspenso pela moderação.'; end if;
  update public.profissionais set status = case when p_pausar then 'pausado' else 'ativo' end where id = p.id returning * into p;
  return to_jsonb(p);
end $$;

-- Cadastro "Trabalhar" novo: traz o que a pessoa já informou como profissional ou contratante (pessoa física).
create or replace function public.sugestao_trabalhador() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null or exists (select 1 from public.trabalhadores where id = auth.uid()) then null else
    nullif(jsonb_strip_nulls(jsonb_build_object(
      'nome', coalesce((select p.nome from public.profissionais p where p.id = auth.uid() and length(p.documento) = 11),
                       (select c.nome from public.contratantes c where c.id = auth.uid() and c.tipo_doc = 'pf'),
                       (select c.responsavel from public.contratantes c where c.id = auth.uid())),
      'whatsapp', coalesce((select p.whatsapp from public.profissionais p where p.id = auth.uid()),
                           (select c.whatsapp from public.contratantes c where c.id = auth.uid())),
      'cpf', coalesce((select p.documento from public.profissionais p where p.id = auth.uid() and length(p.documento) = 11),
                      (select c.documento from public.contratantes c where c.id = auth.uid() and c.tipo_doc = 'pf')),
      'foto_path', (select p.foto_path from public.profissionais p where p.id = auth.uid() and length(p.documento) = 11))), '{}'::jsonb)
  end
$$;
-- "Aceito diária" + "Tenho meu próprio negócio": um cadastro só cria os dois perfis, tudo ou nada.
-- A conta termina no modo Diárias; a vitrine segue a regra normal (até 10/01/2027: 3 meses grátis; depois R$ 5/mês)
-- e, se não for paga, só o anúncio sai do ar: o perfil de diária continua.
create or replace function public.salvar_ambos(p_trab jsonb, p_prof jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  perform public.definir_tipo('trabalhador');
  perform public.salvar_trabalhador(p_trab);
  perform public.definir_tipo('profissional');
  r := public.salvar_profissional(p_prof);
  perform public.definir_tipo('trabalhador');
  return r;
end $$;
revoke execute on function public.salvar_ambos(jsonb, jsonb) from public, anon;
grant execute on function public.salvar_ambos(jsonb, jsonb) to authenticated;

revoke execute on function public.sugestao_trabalhador() from public, anon;
grant execute on function public.sugestao_trabalhador() to authenticated;

-- Painel do profissional: anúncio, reputação, avaliações, documentos e pagamentos.
create or replace function public.meu_anuncio() returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais;
begin
  select * into p from public.profissionais where id = auth.uid();
  if p.id is null then return jsonb_build_object('existe', false,
    'promo_ate', case when public.hoje() <= public._prof_promo_ate() then public._prof_promo_ate() end,
    -- dados que a pessoa já cadastrou como trabalhador ou contratante, para não digitar de novo
    'sugestao', coalesce(
      (select jsonb_build_object('nome', t.nome, 'whatsapp', t.whatsapp, 'foto_path', t.foto_path, 'documento', t.cpf) from public.trabalhadores t where t.id = auth.uid()),
      (select jsonb_build_object('nome', c.nome, 'whatsapp', c.whatsapp, 'foto_path', c.logo_path, 'documento', c.documento) from public.contratantes c where c.id = auth.uid())));
  end if;
  return to_jsonb(p) - 'documento' || jsonb_build_object('existe', true,
    'documento_final', right(p.documento, 4),
    'visivel', public._prof_visivel(p), 'servicos_ok', public._prof_servicos_ok(p),
    'reputacao', public._prof_reputacao(p.id),
    'contatos_30d', (select count(*) from public.prof_contatos where profissional_id = p.id and created_at > now() - interval '30 days'),
    'avaliacoes', coalesce((select jsonb_agg(to_jsonb(a) - 'cliente_id' order by a.created_at desc)
       from public.prof_avaliacoes a where a.profissional_id = p.id), '[]'::jsonb),
    'documentos', coalesce((select jsonb_agg(to_jsonb(d) order by d.created_at desc) from public.prof_documentos d where d.profissional_id = p.id), '[]'::jsonb),
    'pagamentos', coalesce((select jsonb_agg(to_jsonb(g) order by g.created_at desc) from public.prof_pagamentos g where g.profissional_id = p.id), '[]'::jsonb),
    'convite', (select token from public.prof_convites where profissional_id = p.id order by created_at desc limit 1),
    'precos', jsonb_build_object('mensal', public._prof_preco('mensal')));
end $$;

create or replace function public.gerar_convite_prof() returns text
language plpgsql security definer set search_path = public as $$
declare p public.profissionais; t text;
begin
  p := public._exigir_prof();
  select token into t from public.prof_convites where profissional_id = p.id order by created_at desc limit 1;
  if t is null then insert into public.prof_convites (profissional_id) values (p.id) returning token into t; end if;
  return t;
end $$;

-- Resposta pública do profissional (uma vez por avaliação).
create or replace function public.responder_avaliacao_prof(p_av uuid, p_texto text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais; a public.prof_avaliacoes;
begin
  p := public._exigir_prof();
  select * into a from public.prof_avaliacoes where id = p_av and profissional_id = p.id;
  if a.id is null then raise exception 'Avaliação não encontrada.'; end if;
  if a.resposta is not null then raise exception 'Você já respondeu esta avaliação.'; end if;
  if length(btrim(coalesce(p_texto, ''))) < 5 or length(p_texto) > 600 then raise exception 'Resposta de 5 a 600 caracteres.'; end if;
  update public.prof_avaliacoes set resposta = btrim(p_texto), resposta_em = now() where id = a.id returning * into a;
  return to_jsonb(a) - 'cliente_id';
end $$;

create or replace function public.enviar_documento_prof(p_servico text, p_arquivos text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais; d public.prof_documentos;
begin
  p := public._exigir_prof();
  if coalesce(cardinality(p_arquivos), 0) = 0 or cardinality(p_arquivos) > 5 then raise exception 'Envie de 1 a 5 arquivos.'; end if;
  if p_servico is not null and not exists (select 1 from public.servicos where id = p_servico and exige_doc) then
    raise exception 'Este serviço não precisa de documento.';
  end if;
  if exists (select 1 from public.prof_documentos where profissional_id = p.id and servico is not distinct from p_servico and status = 'pendente') then
    raise exception 'Já há um documento em análise. Aguarde a moderação (até 72 h).';
  end if;
  insert into public.prof_documentos (profissional_id, servico, arquivos) values (p.id, p_servico, p_arquivos) returning * into d;
  return to_jsonb(d);
end $$;

create or replace function public.pedir_servico_novo(p_texto text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais; r public.prof_pedidos_servico;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  select * into p from public.profissionais where id = auth.uid();
  if p.id is null then raise exception 'Salve o anúncio com um serviço da lista primeiro; depois peça a inclusão do seu.'; end if;
  if length(btrim(coalesce(p_texto, ''))) < 3 or length(p_texto) > 200 then raise exception 'Descreva o serviço em até 200 caracteres.'; end if;
  insert into public.prof_pedidos_servico (profissional_id, texto) values (p.id, btrim(p_texto)) returning * into r;
  return to_jsonb(r);
end $$;

-- PIX manual (enquanto o Asaas não está ligado): cria a cobrança pendente; a moderação confirma.
create or replace function public.criar_pagamento_prof(p_plano text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais; g public.prof_pagamentos;
begin
  p := public._exigir_prof();
  if p_plano is distinct from 'mensal' then raise exception 'Agora o anúncio tem só o plano mensal.'; end if;
  update public.prof_pagamentos set status = 'cancelado' where profissional_id = p.id and status = 'pendente';
  insert into public.prof_pagamentos (profissional_id, plano, valor, metodo) values (p.id, p_plano, public._prof_preco(p_plano), 'manual')
  returning * into g;
  return to_jsonb(g);
end $$;

-- Pagamento recebido: soma 1 mês ou 1 ano a partir do que já estava pago (ou de hoje).
-- Chamado pela moderação (PIX manual) ou pelo webhook do Asaas (service_role). Idempotente pelo id do Asaas.
create or replace function public.confirmar_pagamento_prof(p_pag uuid default null, p_asaas_assinatura text default null,
  p_asaas_payment text default null, p_valor numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.prof_pagamentos; p public.profissionais; pl text;
begin
  if not public._pode_admin() then raise exception 'Acesso restrito à administração.'; end if;
  if p_pag is not null then
    return public._efetivar_pagamento_prof(p_pag);   -- PIX (moderação ou webhook)
  end if;
  -- cobrança da assinatura no cartão
  begin
    if exists (select 1 from public.prof_pagamentos where asaas_payment = p_asaas_payment) then
      return jsonb_build_object('ok', true, 'repetido', true);
    end if;
    select * into p from public.profissionais where asaas_assinatura = p_asaas_assinatura for update;
    if p.id is null then raise exception 'Assinatura % sem anúncio.', p_asaas_assinatura; end if;
    pl := case when coalesce(p_valor, 0) >= public._prof_preco('anual') then 'anual' else 'mensal' end;
    insert into public.prof_pagamentos (profissional_id, plano, valor, metodo, asaas_payment, status, pago_em)
    values (p.id, pl, coalesce(p_valor, public._prof_preco(pl)), 'mp', p_asaas_payment, 'pago', now()) returning * into g;
  end;
  update public.profissionais set plano = pl,
    pago_ate = (greatest(public.hoje(), coalesce(pago_ate, public.hoje())) + case when pl = 'anual' then interval '1 year' else interval '1 month' end)::date
  where id = p.id returning * into p;
  return jsonb_build_object('ok', true, 'pago_ate', p.pago_ate, 'pagamento', to_jsonb(g));
end $$;

-- Assinatura criada/cancelada no Asaas (chamada pela API do servidor com service_role).
-- Assinatura no cartão (Mercado Pago) criada, autorizada ou cancelada – chamada só pelo servidor (service_role).
-- asaas_assinatura guarda o id da assinatura no intermediador (hoje, o preapproval do Mercado Pago).
-- O plano só muda quando a cobrança é paga (confirmar_pagamento_prof).
drop function if exists public.registrar_assinatura_prof(uuid, text, text, text, text);
create or replace function public.registrar_assinatura_prof(p_prof uuid, p_assinatura text, p_cliente text, p_forma text,
  p_plano text, p_ativa boolean default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais;
begin
  if auth.uid() is not null then raise exception 'Acesso restrito.'; end if;
  update public.profissionais set asaas_assinatura = p_assinatura, asaas_cliente = coalesce(p_cliente, asaas_cliente),
    forma = coalesce(p_forma, forma), renovar = coalesce(p_ativa, p_assinatura is not null)
  where id = p_prof returning * into p;
  return to_jsonb(p) - 'documento';
end $$;

-- ---------------- moderação ----------------
create or replace function public.admin_profissionais() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  return jsonb_build_object(
    'documentos', coalesce((select jsonb_agg(to_jsonb(d) || jsonb_build_object('nome', p.nome, 'slug', p.slug,
        'servico_nome', s.nome, 'doc_desc', s.doc_desc, 'documento', p.documento) order by d.created_at)
      from public.prof_documentos d join public.profissionais p on p.id = d.profissional_id
      left join public.servicos s on s.id = d.servico where d.status = 'pendente'), '[]'::jsonb),
    'denuncias', coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('nome', p.nome, 'slug', p.slug,
        'avaliacao', (select to_jsonb(a) - 'cliente_id' from public.prof_avaliacoes a where a.id = x.avaliacao_id)) order by x.created_at)
      from public.prof_denuncias x join public.profissionais p on p.id = x.profissional_id where x.status = 'aberta'), '[]'::jsonb),
    'pedidos', coalesce((select jsonb_agg(to_jsonb(r) || jsonb_build_object('nome', p.nome) order by r.created_at)
      from public.prof_pedidos_servico r join public.profissionais p on p.id = r.profissional_id where r.status = 'aberto'), '[]'::jsonb),
    'pagamentos', coalesce((select jsonb_agg(to_jsonb(g) || jsonb_build_object('nome', p.nome, 'whatsapp', p.whatsapp) order by g.created_at)
      from public.prof_pagamentos g join public.profissionais p on p.id = g.profissional_id where g.status = 'pendente' and g.metodo = 'manual'), '[]'::jsonb),
    'resumo', jsonb_build_object('total', (select count(*) from public.profissionais),
      'visiveis', (select count(*) from public.profissionais p where public._prof_visivel(p)),
      'fundadores', (select count(*) from public.profissionais where fundador)));
end $$;

create or replace function public.admin_decidir_documento(p_doc uuid, p_aprovar boolean, p_obs text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.prof_documentos;
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  update public.prof_documentos set status = case when p_aprovar then 'aprovado' else 'recusado' end,
    obs = nullif(btrim(coalesce(p_obs, '')), ''), decidido_em = now()
  where id = p_doc and status = 'pendente' returning * into d;
  if d.id is null then raise exception 'Documento não encontrado ou já decidido.'; end if;
  if p_aprovar and d.servico is null then update public.profissionais set verificado = true where id = d.profissional_id; end if;
  return to_jsonb(d);
end $$;

-- Denúncia procedente: avaliação fica oculta; denúncia de perfil procedente suspende o anúncio.
create or replace function public.admin_decidir_denuncia(p_den uuid, p_procedente boolean, p_obs text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.prof_denuncias;
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  update public.prof_denuncias set status = case when p_procedente then 'procedente' else 'improcedente' end,
    obs = nullif(btrim(coalesce(p_obs, '')), '') where id = p_den and status = 'aberta' returning * into d;
  if d.id is null then raise exception 'Denúncia não encontrada ou já decidida.'; end if;
  if p_procedente and d.avaliacao_id is not null then update public.prof_avaliacoes set status = 'oculta' where id = d.avaliacao_id; end if;
  if p_procedente and d.avaliacao_id is null then update public.profissionais set status = 'suspenso' where id = d.profissional_id; end if;
  return to_jsonb(d);
end $$;

create or replace function public.admin_status_prof(p_prof uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais;
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  if p_status not in ('ativo','suspenso','banido') then raise exception 'Situação inválida.'; end if;
  update public.profissionais set status = p_status where id = p_prof returning * into p;
  return to_jsonb(p) - 'documento';
end $$;

create or replace function public.admin_pedido_servico(p_ped uuid, p_incluido boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.prof_pedidos_servico;
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  update public.prof_pedidos_servico set status = case when p_incluido then 'incluido' else 'recusado' end
  where id = p_ped returning * into r;
  if r.outro and p_incluido then
    update public.profissionais set servico_outro_ok = true where id = r.profissional_id and servico_outro = r.texto;
  end if;
  return to_jsonb(r);
end $$;

-- Horários livres: o profissional divulga uma janela que vagou (cliente desmarcou, terminou antes etc.).
create table if not exists public.prof_horarios (
  id uuid primary key default gen_random_uuid(),
  profissional_id uuid not null references public.profissionais(id) on delete cascade,
  servico text not null references public.servicos(id),
  inicio timestamptz not null,
  fim timestamptz not null,
  valor_hora numeric check (valor_hora is null or valor_hora > 0),
  obs text,
  status text not null default 'aberto' check (status in ('aberto','preenchido','cancelado')),
  created_at timestamptz not null default now(),
  check (fim > inicio)
);
create index if not exists prof_hor_idx on public.prof_horarios(status, fim);
alter table public.prof_horarios enable row level security;
revoke all on public.prof_horarios from anon, authenticated;
grant all on public.prof_horarios to service_role;

-- p_data (dia em Sinop) + horas locais. Até 10 horários abertos, até 14 dias à frente.
create or replace function public.publicar_horario(p_servico text, p_data date, p_ini time, p_fim time,
  p_valor_hora numeric default null, p_obs text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais; ini timestamptz; fi timestamptz; h public.prof_horarios;
begin
  p := public._exigir_prof();
  if not public._prof_visivel(p) then raise exception 'Seu anúncio precisa estar ativo e em dia para divulgar horários.'; end if;
  if not p_servico = any(public._prof_servicos_ok(p)) then raise exception 'Escolha um dos serviços do seu anúncio.'; end if;
  ini := (p_data + p_ini) at time zone 'America/Cuiaba';
  fi := (p_data + p_fim) at time zone 'America/Cuiaba';
  if fi <= ini then raise exception 'O fim precisa ser depois do início.'; end if;
  if fi <= now() then raise exception 'Esse horário já passou.'; end if;
  if p_data > public.hoje() + 14 then raise exception 'Divulgue horários de até 14 dias à frente.'; end if;
  if (select count(*) from public.prof_horarios where profissional_id = p.id and status = 'aberto' and fim > now()) >= 10 then
    raise exception 'Você já tem 10 horários livres divulgados. Marque algum como preenchido ou cancele.';
  end if;
  if exists (select 1 from public.prof_horarios where profissional_id = p.id and status = 'aberto' and tstzrange(inicio, fim) && tstzrange(ini, fi)) then
    raise exception 'Já existe um horário livre seu nesse período.';
  end if;
  if length(coalesce(p_obs, '')) > 200 then raise exception 'Observação com no máximo 200 caracteres.'; end if;
  insert into public.prof_horarios (profissional_id, servico, inicio, fim, valor_hora, obs)
  values (p.id, p_servico, ini, fi, p_valor_hora, nullif(btrim(coalesce(p_obs, '')), '')) returning * into h;
  return to_jsonb(h);
end $$;

create or replace function public.fechar_horario(p_hor uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais; h public.prof_horarios;
begin
  p := public._exigir_prof();
  if p_status not in ('preenchido','cancelado') then raise exception 'Situação inválida.'; end if;
  update public.prof_horarios set status = p_status where id = p_hor and profissional_id = p.id and status = 'aberto' returning * into h;
  if h.id is null then raise exception 'Horário não encontrado.'; end if;
  return to_jsonb(h);
end $$;

create or replace function public.meus_horarios() returns setof jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(h) || jsonb_build_object('servico_nome', s.nome)
  from public.prof_horarios h join public.servicos s on s.id = h.servico
  where h.profissional_id = auth.uid() and h.fim > now() - interval '1 day'
  order by h.inicio
$$;

-- Vitrine "Horários livres": abertos e ainda não terminados, dos anúncios visíveis.
create or replace function public.horarios_livres(p_servico text default null) returns setof jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', h.id, 'servico', h.servico, 'servico_nome', s.nome, 'inicio', h.inicio, 'fim', h.fim,
    'valor_hora', h.valor_hora, 'obs', h.obs, 'hoje', (h.inicio at time zone 'America/Cuiaba')::date = public.hoje(),
    'profissional', jsonb_build_object('id', p.id, 'slug', p.slug, 'nome', p.nome, 'foto_path', p.foto_path,
      'whatsapp', p.whatsapp, 'reputacao', public._prof_reputacao(p.id)))
  from public.prof_horarios h join public.profissionais p on p.id = h.profissional_id join public.servicos s on s.id = h.servico
  where h.status = 'aberto' and h.fim > now() and public._prof_visivel(p)
    and h.servico = any(public._prof_servicos_ok(p))
    and (p_servico is null or h.servico = p_servico)
  order by h.inicio
  limit 100
$$;

-- ---------------------------------------------------------------------
-- Cupons de desconto (criados pela moderação; valem no PIX)
-- ---------------------------------------------------------------------
create table if not exists public.cupons (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique check (codigo ~ '^[A-Z0-9_-]{3,20}$'),
  descricao text,
  tipo text not null check (tipo in ('percentual','valor')),
  valor numeric not null check (valor > 0),
  aplica text[] not null default '{contato,plano,vitrine}' check (aplica <@ array['contato','plano','vitrine'] and cardinality(aplica) > 0),
  valido_ate date,
  max_usos int check (max_usos is null or max_usos > 0),
  um_por_pessoa boolean not null default true,
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  check (tipo <> 'percentual' or valor <= 100)
);
alter table public.cupons enable row level security;
revoke all on public.cupons from anon, authenticated;
grant all on public.cupons to service_role;

-- Usos = pagamentos já pagos com o cupom (contratantes + profissionais).
create or replace function public._cupom_usos(p_cupom uuid, p_usuario uuid default null) returns int
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.pagamentos where cupom_id = p_cupom and status = 'pago'
            and (p_usuario is null or contratante_id = p_usuario))::int
       + (select count(*) from public.prof_pagamentos where cupom_id = p_cupom and status = 'pago'
            and (p_usuario is null or profissional_id = p_usuario))::int
$$;

create or replace function public._validar_cupom(p_codigo text, p_alvo text, p_usuario uuid) returns public.cupons
language plpgsql stable security definer set search_path = public as $$
declare k public.cupons;
begin
  select * into k from public.cupons where codigo = upper(btrim(coalesce(p_codigo, '')));
  if k.id is null or not k.ativo then raise exception 'Cupom inválido.'; end if;
  if k.valido_ate is not null and public.hoje() > k.valido_ate then raise exception 'Este cupom expirou.'; end if;
  if not p_alvo = any(k.aplica) then
    raise exception 'Este cupom não vale para %.', case p_alvo when 'contato' then 'liberação de contato'
      when 'plano' then 'o Plano Mensal' else 'anúncio de profissional' end;
  end if;
  if k.max_usos is not null and public._cupom_usos(k.id) >= k.max_usos then raise exception 'Este cupom já esgotou.'; end if;
  if k.um_por_pessoa and public._cupom_usos(k.id, p_usuario) > 0 then raise exception 'Você já usou este cupom.'; end if;
  return k;
end $$;

create or replace function public._valor_com_cupom(p_base numeric, k public.cupons) returns numeric
language sql immutable as $$
  select greatest(0, round(case when k.tipo = 'percentual' then p_base * (1 - k.valor / 100) else p_base - k.valor end, 2))
$$;

-- Contratante: aplica no pagamento pendente (contato ou plano). Se zerar, já libera.
create or replace function public.aplicar_cupom(p_pag uuid, p_codigo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.contratantes; pg public.pagamentos; k public.cupons; base numeric; novo numeric;
begin
  c := public._exigir_contratante();
  select * into pg from public.pagamentos where id = p_pag and contratante_id = c.id for update;
  if pg.id is null then raise exception 'Pagamento não encontrado.'; end if;
  if pg.status <> 'pendente' then raise exception 'Este pagamento não está mais pendente.'; end if;
  k := public._validar_cupom(p_codigo, pg.tipo, c.id);
  base := coalesce(pg.valor_original, pg.valor);
  novo := public._valor_com_cupom(base, k);
  -- o PIX antigo (valor cheio) é descartado; /api/pix gera outro com o valor novo
  update public.pagamentos set valor = novo, valor_original = base, cupom_id = k.id,
    gateway_id = null, pix_copia_cola = null, pix_qr_base64 = null
  where id = pg.id returning * into pg;
  if novo = 0 then
    perform public._efetivar_pagamento(pg.id);
    return jsonb_build_object('valor', 0, 'valor_original', base, 'cupom', k.codigo, 'liberado', true);
  end if;
  return jsonb_build_object('valor', novo, 'valor_original', base, 'cupom', k.codigo, 'liberado', false);
end $$;

-- Profissional: efetiva o PIX do anúncio (interna: webhook, moderação ou cupom de 100%).
create or replace function public._efetivar_pagamento_prof(p_pag uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.prof_pagamentos; p public.profissionais;
begin
  select * into g from public.prof_pagamentos where id = p_pag for update;
  if g.id is null then raise exception 'Pagamento não encontrado.'; end if;
  if g.status = 'pago' then raise exception 'Este pagamento já foi confirmado.'; end if;
  if g.status = 'cancelado' then raise exception 'Este pagamento foi cancelado.'; end if;
  update public.prof_pagamentos set status = 'pago', pago_em = now() where id = g.id returning * into g;
  update public.profissionais set plano = g.plano,
    pago_ate = (greatest(public.hoje(), coalesce(pago_ate, public.hoje())) + case when g.plano = 'anual' then interval '1 year' else interval '1 month' end)::date
  where id = g.profissional_id returning * into p;
  return jsonb_build_object('ok', true, 'pago_ate', p.pago_ate, 'pagamento', to_jsonb(g));
end $$;

create or replace function public.aplicar_cupom_prof(p_pag uuid, p_codigo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profissionais; g public.prof_pagamentos; k public.cupons; base numeric; novo numeric;
begin
  p := public._exigir_prof();
  select * into g from public.prof_pagamentos where id = p_pag and profissional_id = p.id for update;
  if g.id is null then raise exception 'Pagamento não encontrado.'; end if;
  if g.status <> 'pendente' then raise exception 'Este pagamento não está mais pendente.'; end if;
  k := public._validar_cupom(p_codigo, 'vitrine', p.id);
  base := coalesce(g.valor_original, g.valor);
  novo := public._valor_com_cupom(base, k);
  update public.prof_pagamentos set valor = novo, valor_original = base, cupom_id = k.id,
    gateway_id = null, pix_copia_cola = null, pix_qr_base64 = null
  where id = g.id returning * into g;
  if novo = 0 then
    perform public._efetivar_pagamento_prof(g.id);
    return jsonb_build_object('valor', 0, 'valor_original', base, 'cupom', k.codigo, 'liberado', true);
  end if;
  return jsonb_build_object('valor', novo, 'valor_original', base, 'cupom', k.codigo, 'liberado', false);
end $$;

-- Moderação
create or replace function public.admin_cupons() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._pode_admin() then raise exception 'Acesso restrito à administração.'; end if;
  return coalesce((select jsonb_agg(to_jsonb(k) || jsonb_build_object('usos', public._cupom_usos(k.id),
      'vencido', k.valido_ate is not null and public.hoje() > k.valido_ate) order by k.ativo desc, k.created_at desc)
    from public.cupons k), '[]'::jsonb);
end $$;

create or replace function public.admin_salvar_cupom(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.cupons; cod text; tp text; v numeric; ap text[];
begin
  if not public._pode_admin() then raise exception 'Acesso restrito à administração.'; end if;
  cod := upper(btrim(coalesce(p->>'codigo', '')));
  if cod !~ '^[A-Z0-9_-]{3,20}$' then raise exception 'Código com 3 a 20 letras, números, - ou _ (sem espaço nem acento).'; end if;
  tp := p->>'tipo';
  if tp not in ('percentual','valor') then raise exception 'Escolha desconto em %% ou em R$.'; end if;
  v := nullif(p->>'valor', '')::numeric;
  if v is null or v <= 0 then raise exception 'Informe o valor do desconto.'; end if;
  if tp = 'percentual' and v > 100 then raise exception 'O desconto em %% vai até 100.'; end if;
  select coalesce(array_agg(x), '{}') into ap from jsonb_array_elements_text(coalesce(p->'aplica', '[]'::jsonb)) x
    where x in ('contato','plano','vitrine');
  if cardinality(ap) = 0 then raise exception 'Marque em que o cupom vale.'; end if;
  if nullif(p->>'id', '') is null then
    if exists (select 1 from public.cupons where codigo = cod) then raise exception 'Já existe um cupom com esse código.'; end if;
    insert into public.cupons (codigo, descricao, tipo, valor, aplica, valido_ate, max_usos, um_por_pessoa)
    values (cod, nullif(btrim(coalesce(p->>'descricao', '')), ''), tp, v, ap, nullif(p->>'valido_ate', '')::date,
      nullif(p->>'max_usos', '')::int, coalesce((p->>'um_por_pessoa')::boolean, true))
    returning * into k;
  else
    update public.cupons set descricao = nullif(btrim(coalesce(p->>'descricao', '')), ''), tipo = tp, valor = v, aplica = ap,
      valido_ate = nullif(p->>'valido_ate', '')::date, max_usos = nullif(p->>'max_usos', '')::int,
      um_por_pessoa = coalesce((p->>'um_por_pessoa')::boolean, true)
    where id = (p->>'id')::uuid returning * into k;
    if k.id is null then raise exception 'Cupom não encontrado.'; end if;
  end if;
  return to_jsonb(k);
end $$;

create or replace function public.admin_cupom_ativo(p_cupom uuid, p_ativo boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.cupons;
begin
  if not public._pode_admin() then raise exception 'Acesso restrito à administração.'; end if;
  update public.cupons set ativo = p_ativo where id = p_cupom returning * into k;
  if k.id is null then raise exception 'Cupom não encontrado.'; end if;
  return to_jsonb(k);
end $$;

-- ---------------------------------------------------------------------
-- Fale conosco: sugestão, reclamação ou dúvida enviada pelo site (com ou sem login).
-- Identificação obrigatória (nome completo e telefone); e-mail opcional. Aparece na moderação.
-- ---------------------------------------------------------------------
create table if not exists public.fale_conosco (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid references auth.users(id) on delete set null,
  tipo text not null check (tipo in ('sugestao','reclamacao','duvida','outro')),
  nome text not null,
  telefone text not null,
  email text,
  mensagem text not null,
  pagina text,
  status text not null default 'aberto' check (status in ('aberto','resolvido')),
  obs text,
  created_at timestamptz not null default now(),
  resolvido_em timestamptz
);
create index if not exists fale_conosco_status_idx on public.fale_conosco(status, created_at desc);
alter table public.fale_conosco enable row level security;
revoke all on public.fale_conosco from anon, authenticated;
grant all on public.fale_conosco to service_role;

create or replace function public.enviar_fale_conosco(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare nome text; tel text; mail text; msg text; tp text; r public.fale_conosco;
begin
  tp := coalesce(p->>'tipo', '');
  if tp not in ('sugestao','reclamacao','duvida','outro') then raise exception 'Escolha o assunto.'; end if;
  nome := regexp_replace(btrim(coalesce(p->>'nome', '')), '\s+', ' ', 'g');
  if length(nome) < 5 or length(nome) > 80 or position(' ' in nome) = 0 then raise exception 'Informe seu nome completo (nome e sobrenome).'; end if;
  tel := public._digitos(p->>'telefone');
  if tel !~ '^[1-9][0-9]{9,10}$' then raise exception 'Telefone inválido: use DDD + número.'; end if;
  mail := nullif(lower(btrim(coalesce(p->>'email', ''))), '');
  if mail is not null and (length(mail) > 120 or mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then raise exception 'E-mail inválido (ou deixe em branco).'; end if;
  msg := btrim(coalesce(p->>'mensagem', ''));
  if length(msg) < 10 then raise exception 'Escreva sua mensagem (pelo menos 10 letras).'; end if;
  if length(msg) > 2000 then raise exception 'Mensagem muito longa: no máximo 2.000 caracteres.'; end if;
  -- trava contra envio em massa
  if (select count(*) from public.fale_conosco where telefone = tel and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Você já enviou várias mensagens hoje. Aguarde nossa resposta.';
  end if;
  if (select count(*) from public.fale_conosco where created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Muitas mensagens agora. Tente de novo em alguns minutos ou mande um e-mail.';
  end if;
  insert into public.fale_conosco (usuario_id, tipo, nome, telefone, email, mensagem, pagina)
  values (auth.uid(), tp, nome, tel, mail, msg, left(nullif(btrim(coalesce(p->>'pagina', '')), ''), 120))
  returning * into r;
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

create or replace function public.admin_fale_conosco() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  return coalesce((select jsonb_agg(to_jsonb(f) order by (f.status = 'aberto') desc, f.created_at desc)
    from (select * from public.fale_conosco where status = 'aberto' or created_at > now() - interval '60 days'
          order by created_at desc limit 300) f), '[]'::jsonb);
end $$;

create or replace function public.admin_fale_resolver(p_id uuid, p_obs text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.fale_conosco;
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  update public.fale_conosco set status = 'resolvido', resolvido_em = now(), obs = left(nullif(btrim(coalesce(p_obs, '')), ''), 500)
  where id = p_id returning * into r;
  if r.id is null then raise exception 'Mensagem não encontrada.'; end if;
  return to_jsonb(r);
end $$;

-- ---------------------------------------------------------------------
-- Moderação de conteúdo: palavras monitoradas em vagas, anúncios e mini currículos.
-- grave   = a vaga/anúncio fica oculto na hora, até a moderação liberar
-- atencao = continua no ar, mas aparece na lista da moderação para conferir
-- ---------------------------------------------------------------------
create table if not exists public.moderacao_termos (
  termo text primary key check (termo ~ '^[a-z0-9]+( [a-z0-9]+)*$' and length(termo) between 2 and 40),
  gravidade text not null check (gravidade in ('grave','atencao')),
  categoria text not null default 'outros',
  padrao boolean not null default false,
  created_at timestamptz not null default now()
);
-- termo da lista padrão que a moderação tirou: fica desligado (não volta ao rodar o schema de novo)
alter table public.moderacao_termos add column if not exists ativo boolean not null default true;
alter table public.moderacao_termos enable row level security;
revoke all on public.moderacao_termos from anon, authenticated;
grant all on public.moderacao_termos to service_role;

insert into public.moderacao_termos (termo, gravidade, categoria, padrao)
select x.termo, x.g, x.c, true from (values
  -- conteúdo sexual / exploração
  ('acompanhante de luxo','grave','sexual'), ('garota de programa','grave','sexual'), ('garoto de programa','grave','sexual'),
  ('fazer programa','grave','sexual'), ('programa sexual','grave','sexual'), ('massagem tantrica','grave','sexual'),
  ('massagem erotica','grave','sexual'), ('massagem sensual','grave','sexual'), ('sexo','atencao','sexual'), ('sexual','atencao','sexual'),
  ('nudes','grave','sexual'), ('nude','atencao','sexual'), ('conteudo adulto','grave','sexual'), ('striptease','grave','sexual'),
  ('stripper','grave','sexual'), ('onlyfans','grave','sexual'), ('webcam','atencao','sexual'), ('casa de massagem','grave','sexual'),
  ('boate','atencao','sexual'), ('sugar daddy','grave','sexual'), ('sem roupa','grave','sexual'), ('lingerie','atencao','sexual'),
  ('acompanhante','atencao','sexual'), ('discreta','atencao','sexual'), ('discricao','atencao','sexual'),
  -- menores de idade
  ('menor de idade','grave','menores'), ('menores de idade','grave','menores'), ('aceita menor','grave','menores'),
  ('aceitamos menor','grave','menores'), ('aceitamos menores','grave','menores'), ('crianca','atencao','menores'),
  ('criancas','atencao','menores'), ('adolescente','atencao','menores'), ('adolescentes','atencao','menores'),
  ('14 anos','atencao','menores'), ('15 anos','atencao','menores'), ('16 anos','atencao','menores'), ('17 anos','atencao','menores'),
  -- drogas
  ('droga','grave','drogas'), ('drogas','grave','drogas'), ('maconha','grave','drogas'), ('cocaina','grave','drogas'),
  ('crack','grave','drogas'), ('entorpecente','grave','drogas'), ('trafico','grave','drogas'), ('aviaozinho','grave','drogas'),
  ('biqueira','grave','drogas'), ('boca de fumo','grave','drogas'), ('lanca perfume','grave','drogas'), ('ecstasy','grave','drogas'),
  ('skunk','grave','drogas'), ('haxixe','grave','drogas'),
  -- armas, violência e crime
  ('arma de fogo','grave','crime'), ('pistola','atencao','crime'), ('revolver','atencao','crime'), ('municao','grave','crime'),
  ('matar','atencao','crime'), ('pistoleiro','grave','crime'), ('capanga','grave','crime'),
  ('jagunco','grave','crime'), ('cobrar divida','atencao','crime'), ('cobranca de divida','atencao','crime'),
  ('agiota','grave','crime'), ('agiotagem','grave','crime'), ('jogo do bicho','grave','crime'), ('cassino','grave','crime'),
  ('apostas','atencao','crime'), ('bet','atencao','crime'), ('contrabando','grave','crime'), ('descaminho','grave','crime'),
  ('clonar','grave','crime'), ('clonagem','grave','crime'), ('lavagem de dinheiro','grave','crime'), ('emprestar conta','grave','crime'),
  ('emprestar cpf','grave','crime'), ('alugar conta','grave','crime'), ('conta laranja','grave','crime'), ('receber pix','atencao','crime'),
  ('carro roubado','grave','crime'), ('desmanche','atencao','crime'), ('documento falso','grave','crime'), ('atestado falso','grave','crime'),
  ('sem nota','atencao','crime'),
  -- golpe de vaga falsa / cobrança do trabalhador
  ('taxa de inscricao','grave','golpe'), ('taxa de cadastro','grave','golpe'), ('pagar taxa','grave','golpe'), ('pague a taxa','grave','golpe'),
  ('deposito antecipado','grave','golpe'), ('pagar para trabalhar','grave','golpe'), ('pagamento antecipado','atencao','golpe'),
  ('kit de trabalho','atencao','golpe'), ('comprar o kit','grave','golpe'), ('investimento inicial','atencao','golpe'),
  ('dinheiro facil','grave','golpe'), ('renda garantida','atencao','golpe'), ('piramide','grave','golpe'),
  ('marketing multinivel','atencao','golpe'), ('curtir videos','grave','golpe'), ('avaliar produtos','atencao','golpe'),
  ('tarefas pelo celular','atencao','golpe'), ('trabalho em casa','atencao','golpe'), ('criptomoeda','atencao','golpe'),
  ('cripto','atencao','golpe'), ('forex','atencao','golpe'), ('day trade','atencao','golpe'),
  -- trabalho degradante / ilegal
  ('trabalho escravo','grave','trabalho'), ('sem pagamento','grave','trabalho'), ('sem receber','grave','trabalho'),
  ('reter documento','grave','trabalho'), ('reter documentos','grave','trabalho'), ('ficar com seus documentos','grave','trabalho'),
  ('ficar com o documento','grave','trabalho'), ('pagar com comida','grave','trabalho'), ('so pela comida','grave','trabalho'),
  ('troca de comida','grave','trabalho'), ('pagamento em produto','atencao','trabalho'), ('sem folga','atencao','trabalho'),
  ('dormir no local','atencao','trabalho'), ('alojamento','atencao','trabalho'), ('divida','atencao','trabalho'),
  ('agrotoxico','atencao','trabalho'), ('veneno','atencao','trabalho'), ('sem epi','atencao','trabalho'), ('altura','atencao','trabalho'),
  ('sem registro','atencao','trabalho'), ('clandestino','grave','trabalho'),
  -- serviços que a plataforma não aceita
  ('remedio','atencao','proibido'), ('injecao','atencao','proibido'), ('aplicar injecao','atencao','proibido'),
  ('enfermagem','atencao','proibido'), ('aborto','grave','proibido'), ('seguranca armada','grave','proibido'),
  ('vigilante armado','grave','proibido'), ('transporte de passageiros','atencao','proibido'), ('motorista de aplicativo','atencao','proibido'),
  ('emprestimo','atencao','proibido'), ('cartao de credito','atencao','proibido'),
  -- discriminação
  ('boa aparencia','atencao','discriminacao'), ('somente brancos','grave','discriminacao'), ('so brancos','grave','discriminacao'),
  ('nao aceitamos negros','grave','discriminacao'), ('sem negros','grave','discriminacao'), ('apenas homens','atencao','discriminacao'),
  ('apenas mulheres','atencao','discriminacao'), ('somente homens','atencao','discriminacao'), ('somente mulheres','atencao','discriminacao'),
  ('so homens','atencao','discriminacao'), ('so mulheres','atencao','discriminacao'), ('sem filhos','atencao','discriminacao'),
  ('gravida','atencao','discriminacao'), ('gravidas','atencao','discriminacao'), ('idade maxima','atencao','discriminacao'),
  ('ate 25 anos','atencao','discriminacao'), ('ate 30 anos','atencao','discriminacao'), ('solteira','atencao','discriminacao'),
  ('evangelico','atencao','discriminacao'), ('catolico','atencao','discriminacao'), ('gay','atencao','discriminacao'),
  ('travesti','atencao','discriminacao'), ('deficiente','atencao','discriminacao'), ('gordo','atencao','discriminacao'),
  ('gorda','atencao','discriminacao'), ('macaco','atencao','discriminacao'), ('nordestino','atencao','discriminacao'),
  ('paraguaio','atencao','discriminacao'), ('haitiano','atencao','discriminacao'), ('venezuelano','atencao','discriminacao'),
  -- ofensas
  ('porra','atencao','ofensa'), ('caralho','atencao','ofensa'), ('merda','atencao','ofensa'), ('puta','atencao','ofensa'),
  ('viado','atencao','ofensa'), ('vagabundo','atencao','ofensa'), ('vagabunda','atencao','ofensa'), ('vadia','atencao','ofensa'),
  ('idiota','atencao','ofensa'),
  -- contato fora do app (driblar o pagamento do contato)
  ('whatsapp','atencao','contato'), ('zap','atencao','contato'), ('wpp','atencao','contato'), ('me chama','atencao','contato'),
  ('ligue','atencao','contato'), ('instagram','atencao','contato'), ('insta','atencao','contato'), ('facebook','atencao','contato'),
  ('telegram','atencao','contato')
) x(termo, g, c)
on conflict (termo) do update set gravidade = excluded.gravidade, categoria = excluded.categoria
  where public.moderacao_termos.padrao and public.moderacao_termos.ativo;

-- texto em minúsculas e sem acento, para comparar com os termos
create or replace function public._norm(t text) returns text
language sql immutable as $$
  select lower(translate(coalesce(t, ''),
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn'))
$$;

-- termos encontrados no texto (palavra inteira); "telefone no texto" entra como alerta de atenção
create or replace function public._alertas(t text) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(x order by x), '{}') from (
    select m.termo as x from public.moderacao_termos m
      where m.ativo and public._norm(t) ~ ('(^|[^a-z0-9])' || m.termo || '($|[^a-z0-9])')
    union
    select 'telefone no texto' where coalesce(t, '') ~ '(\d[\s.()/-]*){8,}\d' or coalesce(t, '') ~ '\S+@\S+\.\S+'
  ) y
$$;

create or replace function public._tem_grave(a text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.moderacao_termos m where m.ativo and m.termo = any(coalesce(a, '{}')) and m.gravidade = 'grave')
$$;

create or replace function public._texto_vaga(v public.vagas) returns text
language sql immutable as $$
  select concat_ws(' · ', nullif(v.funcao, ''), nullif(v.info, ''), nullif(v.pagamento, ''), nullif(array_to_string(v.extras, ', '), ''))
$$;
create or replace function public._texto_prof(p public.profissionais) returns text
language sql immutable as $$
  select concat_ws(' · ', nullif(p.nome, ''), nullif(p.descricao, ''), nullif(p.servico_outro, ''))
$$;

-- vaga nova ou com texto mudado: confere as palavras; termo grave oculta até a moderação liberar
create or replace function public.trg_vaga_moderacao() returns trigger
language plpgsql security definer set search_path = public as $$
declare combinar_novo boolean := new.valor_combinar and (tg_op = 'INSERT' or not old.valor_combinar);
begin
  if tg_op = 'INSERT' or public._texto_vaga(new) is distinct from public._texto_vaga(old) then
    new.alertas := public._alertas(public._texto_vaga(new));
    new.alertas_revisado := cardinality(new.alertas) = 0;
    if public._tem_grave(new.alertas) and new.moderacao = 'ok' then new.moderacao := 'analise';
    elsif not public._tem_grave(new.alertas) and new.moderacao = 'analise' and not new.valor_combinar then
      new.moderacao := 'ok';  -- tirou a palavra grave
    end if;
  end if;
  -- valor a combinar: a moderação confere antes de aparecer
  if combinar_novo and new.moderacao = 'ok' then new.moderacao := 'analise'; end if;
  -- voltou a ter valor fixo e não tem palavra grave: sai da análise
  if tg_op = 'UPDATE' and old.valor_combinar and not new.valor_combinar and new.moderacao = 'analise'
     and not public._tem_grave(new.alertas) then new.moderacao := 'ok'; end if;
  return new;
end $$;
drop trigger if exists vaga_moderacao on public.vagas;
create trigger vaga_moderacao before insert or update of funcao, info, pagamento, extras, valor_combinar
  on public.vagas for each row execute function public.trg_vaga_moderacao();

create or replace function public.trg_prof_moderacao() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or public._texto_prof(new) is distinct from public._texto_prof(old) then
    new.alertas := public._alertas(public._texto_prof(new));
    new.alertas_revisado := cardinality(new.alertas) = 0;
    if public._tem_grave(new.alertas) and new.moderacao = 'ok' then new.moderacao := 'analise';
    elsif not public._tem_grave(new.alertas) and new.moderacao = 'analise' then new.moderacao := 'ok';  -- tirou a palavra grave
    end if;
  end if;
  return new;
end $$;
drop trigger if exists prof_moderacao on public.profissionais;
create trigger prof_moderacao before insert or update of nome, descricao, servico_outro
  on public.profissionais for each row execute function public.trg_prof_moderacao();

create or replace function public.trg_trab_moderacao() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.apresentacao is distinct from old.apresentacao then
    new.alertas := public._alertas(new.apresentacao);
    new.alertas_revisado := cardinality(new.alertas) = 0;
  end if;
  return new;
end $$;
drop trigger if exists trab_moderacao on public.trabalhadores;
create trigger trab_moderacao before insert or update of apresentacao
  on public.trabalhadores for each row execute function public.trg_trab_moderacao();

-- Reconfere tudo (depois de mudar a lista de palavras). Não oculta nada já publicado: só marca para conferir.
create or replace function public._reanalisar_conteudo() returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.vagas v set alertas = x.a, alertas_revisado = alertas_revisado and x.a <@ v.alertas
    from (select id, public._alertas(public._texto_vaga(v2)) a from public.vagas v2 where v2.status = 'aberta') x
    where v.id = x.id and v.alertas is distinct from x.a;
  update public.profissionais p set alertas = x.a, alertas_revisado = alertas_revisado and x.a <@ p.alertas
    from (select id, public._alertas(public._texto_prof(p2)) a from public.profissionais p2) x
    where p.id = x.id and p.alertas is distinct from x.a;
  update public.trabalhadores t set alertas = x.a, alertas_revisado = alertas_revisado and x.a <@ t.alertas
    from (select id, public._alertas(t2.apresentacao) a from public.trabalhadores t2 where not t2.banido) x
    where t.id = x.id and t.alertas is distinct from x.a;
end $$;
select public._reanalisar_conteudo();

-- Itens para a tela de moderação
-- quando a moderação aprovou (para poder desfazer)
alter table public.vagas add column if not exists moderado_em timestamptz;
alter table public.profissionais add column if not exists moderado_em timestamptz;
alter table public.trabalhadores add column if not exists moderado_em timestamptz;

create or replace function public._mod_item_vaga(v public.vagas) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('tipo', 'vaga', 'id', v.id, 'titulo', v.funcao, 'texto', public._texto_vaga(v),
    'alertas', v.alertas, 'graves', (select coalesce(array_agg(termo), '{}') from public.moderacao_termos where termo = any(v.alertas) and gravidade = 'grave'),
    'moderacao', v.moderacao, 'motivo', v.moderacao_motivo, 'revisado', v.alertas_revisado, 'situacao', v.status,
    'valor_combinar', v.valor_combinar,
    'detalhe', v.bairro || ' · ' || case when v.valor_combinar then 'valor a combinar' else 'R$ ' || replace(to_char(v.valor_diaria, 'FM999G990D00'), '.', ',') end || ' · '
      || (select string_agg(to_char(d, 'DD/MM'), ', ' order by d) from unnest(v.dias) d),
    'created_at', v.created_at, 'dono_tipo', 'contratante', 'dono_id', c.id, 'dono_nome', c.nome,
    'dono_whatsapp', c.whatsapp, 'dono_bloqueado', c.status = 'banida', 'moderado_em', v.moderado_em)
  from public.contratantes c where c.id = v.contratante_id
$$;
create or replace function public._mod_item_prof(p public.profissionais) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('tipo', 'anuncio', 'id', p.id, 'titulo', p.nome, 'texto', public._texto_prof(p),
    'alertas', p.alertas, 'graves', (select coalesce(array_agg(termo), '{}') from public.moderacao_termos where termo = any(p.alertas) and gravidade = 'grave'),
    'moderacao', p.moderacao, 'motivo', p.moderacao_motivo, 'revisado', p.alertas_revisado, 'situacao', p.status,
    'detalhe', '/p/' || p.slug, 'slug', p.slug, 'created_at', p.created_at, 'dono_tipo', 'profissional', 'dono_id', p.id,
    'dono_nome', p.nome, 'dono_whatsapp', p.whatsapp, 'dono_bloqueado', p.status = 'banido', 'moderado_em', p.moderado_em)
$$;
create or replace function public._mod_item_trab(t public.trabalhadores) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('tipo', 'curriculo', 'id', t.id, 'titulo', t.nome, 'texto', t.apresentacao,
    'alertas', t.alertas, 'graves', (select coalesce(array_agg(termo), '{}') from public.moderacao_termos where termo = any(t.alertas) and gravidade = 'grave'),
    'moderacao', 'ok', 'revisado', t.alertas_revisado, 'detalhe', coalesce(t.bairro, ''), 'created_at', t.created_at,
    'dono_tipo', 'trabalhador', 'dono_id', t.id, 'dono_nome', t.nome, 'dono_whatsapp', t.whatsapp, 'dono_bloqueado', t.banido, 'moderado_em', t.moderado_em)
$$;

create or replace function public.admin_moderacao() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  return jsonb_build_object(
    'analise', coalesce((select jsonb_agg(x order by x->>'created_at') from (
        select public._mod_item_vaga(v) x from public.vagas v where v.moderacao = 'analise' and v.status = 'aberta'
        union all select public._mod_item_prof(p) from public.profissionais p where p.moderacao = 'analise') y), '[]'::jsonb),
    'atencao', coalesce((select jsonb_agg(x order by x->>'created_at' desc) from (
        select public._mod_item_vaga(v) x from public.vagas v where v.moderacao = 'ok' and v.status = 'aberta' and not v.alertas_revisado
        union all select public._mod_item_prof(p) from public.profissionais p where p.moderacao = 'ok' and not p.alertas_revisado
        union all select public._mod_item_trab(t) from public.trabalhadores t where not t.banido and not t.alertas_revisado) y), '[]'::jsonb),
    -- aprovados pela moderação nos últimos 30 dias (dá para desfazer)
    'aprovados', coalesce((select jsonb_agg(x order by x->>'moderado_em' desc) from (
        (select public._mod_item_vaga(v) x from public.vagas v where v.moderacao = 'ok' and v.status = 'aberta'
          and v.moderado_em > now() - interval '30 days' order by v.moderado_em desc limit 50)
        union all (select public._mod_item_prof(p) from public.profissionais p where p.moderacao = 'ok'
          and p.moderado_em > now() - interval '30 days' order by p.moderado_em desc limit 50)
        union all (select public._mod_item_trab(t) from public.trabalhadores t where not t.banido
          and t.moderado_em > now() - interval '30 days' order by t.moderado_em desc limit 50)) y), '[]'::jsonb),
    'ocultas', coalesce((select jsonb_agg(x order by x->>'created_at' desc) from (
        select public._mod_item_vaga(v) x from public.vagas v where v.moderacao = 'oculta' and v.status = 'aberta'
        union all select public._mod_item_prof(p) from public.profissionais p where p.moderacao = 'oculta') y), '[]'::jsonb),
    'bloqueados', coalesce((select jsonb_agg(x) from (
        select jsonb_build_object('dono_tipo', 'contratante', 'dono_id', c.id, 'dono_nome', c.nome, 'dono_whatsapp', c.whatsapp) x
          from public.contratantes c where c.status = 'banida'
        union all select jsonb_build_object('dono_tipo', 'trabalhador', 'dono_id', t.id, 'dono_nome', t.nome, 'dono_whatsapp', t.whatsapp, 'motivo', t.banido_motivo)
          from public.trabalhadores t where t.banido
        union all select jsonb_build_object('dono_tipo', 'profissional', 'dono_id', p.id, 'dono_nome', p.nome, 'dono_whatsapp', p.whatsapp)
          from public.profissionais p where p.status = 'banido') y), '[]'::jsonb),
    'termos', coalesce((select jsonb_agg(to_jsonb(m) order by m.gravidade desc, m.categoria, m.termo) from public.moderacao_termos m where m.ativo), '[]'::jsonb));
end $$;

-- Busca livre em vagas abertas, anúncios e mini currículos (para achar conteúdo que a lista de palavras não pegou)
create or replace function public.admin_buscar_conteudo(p_q text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q text := public._norm(btrim(coalesce(p_q, '')));
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  if length(q) < 2 then raise exception 'Digite pelo menos 2 letras.'; end if;
  return coalesce((select jsonb_agg(x) from (
    (select public._mod_item_vaga(v) x from public.vagas v
      join public.contratantes c on c.id = v.contratante_id
      where v.status = 'aberta' and (strpos(public._norm(public._texto_vaga(v)), q) > 0 or strpos(public._norm(c.nome), q) > 0)
      order by v.created_at desc limit 40)
    union all
    (select public._mod_item_prof(p) from public.profissionais p
      where strpos(public._norm(public._texto_prof(p)), q) > 0 order by p.created_at desc limit 40)
    union all
    (select public._mod_item_trab(t) from public.trabalhadores t
      where strpos(public._norm(t.apresentacao || ' ' || t.nome), q) > 0 order by t.created_at desc limit 40)) y), '[]'::jsonb);
end $$;

-- liberar | ocultar | revisado (ok, conferido)
create or replace function public.admin_moderar(p_tipo text, p_id uuid, p_acao text, p_motivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare mot text := left(nullif(btrim(coalesce(p_motivo, '')), ''), 300);
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  if p_acao not in ('liberar','ocultar','revisado','desfazer') then raise exception 'Ação inválida.'; end if;
  if p_acao = 'ocultar' and mot is null then raise exception 'Escreva o motivo (o dono do anúncio vê).'; end if;
  -- desfazer a aprovação: volta para a análise (vaga/anúncio saem do site até nova decisão)
  if p_acao = 'desfazer' then
    if p_tipo = 'vaga' then
      update public.vagas set moderacao = 'analise', alertas_revisado = false, moderado_em = null where id = p_id and moderacao = 'ok';
    elsif p_tipo = 'anuncio' then
      update public.profissionais set moderacao = 'analise', alertas_revisado = false, moderado_em = null where id = p_id and moderacao = 'ok';
    elsif p_tipo = 'curriculo' then
      update public.trabalhadores set alertas_revisado = false, moderado_em = null where id = p_id;
    else raise exception 'Tipo inválido.';
    end if;
    if not found then raise exception 'Este item não está aprovado.'; end if;
    return jsonb_build_object('ok', true);
  end if;
  if p_tipo = 'vaga' then
    update public.vagas set alertas_revisado = true,
      moderado_em = case when p_acao in ('liberar','revisado') then now() else moderado_em end,
      moderacao = case p_acao when 'ocultar' then 'oculta' when 'liberar' then 'ok' else moderacao end,
      moderacao_motivo = case p_acao when 'ocultar' then mot when 'liberar' then null else moderacao_motivo end
    where id = p_id;
  elsif p_tipo = 'anuncio' then
    update public.profissionais set alertas_revisado = true,
      moderado_em = case when p_acao in ('liberar','revisado') then now() else moderado_em end,
      moderacao = case p_acao when 'ocultar' then 'oculta' when 'liberar' then 'ok' else moderacao end,
      moderacao_motivo = case p_acao when 'ocultar' then mot when 'liberar' then null else moderacao_motivo end
    where id = p_id;
  elsif p_tipo = 'curriculo' and p_acao = 'revisado' then
    update public.trabalhadores set alertas_revisado = true, moderado_em = now() where id = p_id;
  else raise exception 'Ação inválida para este item.';
  end if;
  if not found then raise exception 'Item não encontrado.'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- Bloqueia (ou desbloqueia) a conta inteira: some tudo que a pessoa publicou e ela não publica mais.
create or replace function public.admin_bloquear(p_tipo text, p_id uuid, p_bloquear boolean, p_motivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare mot text := left(nullif(btrim(coalesce(p_motivo, '')), ''), 300);
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  if p_bloquear and mot is null then raise exception 'Escreva o motivo do bloqueio.'; end if;
  if p_tipo = 'contratante' then
    update public.contratantes set status = case when p_bloquear then 'banida' else 'ativa' end where id = p_id;
    if not found then raise exception 'Conta não encontrada.'; end if;
    if p_bloquear then
      update public.vagas set moderacao = 'oculta', moderacao_motivo = 'Conta bloqueada: ' || mot, alertas_revisado = true
      where contratante_id = p_id and status = 'aberta' and moderacao <> 'oculta';
    else
      update public.vagas set moderacao = case when public._tem_grave(alertas) then 'analise' else 'ok' end, moderacao_motivo = null
      where contratante_id = p_id and moderacao = 'oculta' and moderacao_motivo like 'Conta bloqueada: %';
    end if;
  elsif p_tipo = 'trabalhador' then
    update public.trabalhadores set banido = p_bloquear, banido_motivo = case when p_bloquear then mot end,
      alertas_revisado = true where id = p_id;
    if not found then raise exception 'Conta não encontrada.'; end if;
  elsif p_tipo = 'profissional' then
    update public.profissionais set status = case when p_bloquear then 'banido' else 'ativo' end,
      moderacao_motivo = case when p_bloquear then mot else moderacao_motivo end, alertas_revisado = true where id = p_id;
    if not found then raise exception 'Conta não encontrada.'; end if;
  else raise exception 'Tipo inválido.';
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_termo(p_termo text, p_gravidade text default null, p_categoria text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t text := regexp_replace(public._norm(btrim(coalesce(p_termo, ''))), '\s+', ' ', 'g');
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  if p_gravidade is null then
    update public.moderacao_termos set ativo = false, padrao = false where termo = t;
  else
    if t !~ '^[a-z0-9]+( [a-z0-9]+)*$' or length(t) not between 2 and 40 then
      raise exception 'Use só letras, números e espaços (de 2 a 40 caracteres).';
    end if;
    if p_gravidade not in ('grave','atencao') then raise exception 'Gravidade inválida.'; end if;
    insert into public.moderacao_termos (termo, gravidade, categoria) values (t, p_gravidade, coalesce(nullif(btrim(p_categoria), ''), 'outros'))
    on conflict (termo) do update set gravidade = excluded.gravidade, ativo = true, padrao = false;
  end if;
  perform public._reanalisar_conteudo();
  return jsonb_build_object('ok', true, 'termo', t);
end $$;

-- ---------------------------------------------------------------------
-- Notificações: sininho no app + push no celular (Web Push).
-- Cada aviso vira uma linha em notificacoes; o servidor (/api/push) manda o push para os aparelhos inscritos.
-- ---------------------------------------------------------------------
create table if not exists public.notificacoes (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references auth.users(id) on delete cascade,
  tipo text not null,
  titulo text not null,
  texto text,
  link text,
  chave text,              -- evita aviso repetido (ex.: "vence:2026-12-20")
  lida boolean not null default false,
  push_enviado boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists notif_usuario_idx on public.notificacoes(usuario_id, created_at desc);
create unique index if not exists notif_chave_idx on public.notificacoes(usuario_id, chave) where chave is not null;
alter table public.notificacoes enable row level security;
revoke all on public.notificacoes from anon, authenticated;
grant all on public.notificacoes to service_role;

create table if not exists public.push_inscricoes (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  aparelho text,
  created_at timestamptz not null default now()
);
create index if not exists push_usuario_idx on public.push_inscricoes(usuario_id);
alter table public.push_inscricoes enable row level security;
revoke all on public.push_inscricoes from anon, authenticated;
grant all on public.push_inscricoes to service_role;

-- Chaves do servidor (ex.: par VAPID do push), criadas pelo próprio servidor. Só a service_role lê.
create table if not exists public.app_segredos (
  chave text primary key,
  valor jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.app_segredos enable row level security;
revoke all on public.app_segredos from anon, authenticated;
grant all on public.app_segredos to service_role;

-- Onde o trabalhador procura vaga (para avisar de vaga nova perto, nos dias livres)
alter table public.trabalhadores add column if not exists alerta_lat float8;
alter table public.trabalhadores add column if not exists alerta_lng float8;
alter table public.trabalhadores add column if not exists alerta_raio_km numeric;
alter table public.trabalhadores add column if not exists alerta_dias date[];

-- pg_net: o banco chama /api/push sozinho quando nasce um aviso (no Supabase: Database > Extensions > pg_net)
do $$ begin
  begin create extension if not exists pg_net; exception when others then raise notice 'pg_net indisponível: %', sqlerrm; end;
end $$;

create or replace function public._notificar(p_usuario uuid, p_tipo text, p_titulo text, p_texto text,
  p_link text default null, p_chave text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_usuario is null then return; end if;
  insert into public.notificacoes (usuario_id, tipo, titulo, texto, link, chave)
  values (p_usuario, p_tipo, left(p_titulo, 120), left(p_texto, 300), p_link, p_chave)
  on conflict (usuario_id, chave) where chave is not null do nothing;
end $$;

create or replace function public.trg_notif_push() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_net')
     and exists (select 1 from public.push_inscricoes where usuario_id = new.usuario_id) then
    begin
      execute 'select net.http_post(url := $1, body := $2, headers := $3)'
        using 'https://www.freelasinop.com.br/api/push', jsonb_build_object('id', new.id),
              '{"Content-Type": "application/json"}'::jsonb;
    exception when others then raise notice 'push não disparado: %', sqlerrm;
    end;
  end if;
  return new;
end $$;
drop trigger if exists notif_push on public.notificacoes;
create trigger notif_push after insert on public.notificacoes for each row execute function public.trg_notif_push();

-- Candidaturas: novo candidato, contato liberado, confirmou, desistiu, vaga mudou
create or replace function public.trg_cand_notif() returns trigger
language plpgsql security definer set search_path = public as $$
declare v public.vagas; v_nome text; quem uuid := auth.uid();
begin
  select * into v from public.vagas where id = new.vaga_id;
  select split_part(btrim(t.nome), ' ', 1) into v_nome from public.trabalhadores t where t.id = new.trabalhador_id;
  if tg_op = 'INSERT' then
    perform public._notificar(v.contratante_id, 'candidato', 'Novo candidato: ' || v.funcao,
      coalesce(v_nome, 'Alguém') || ' quer a vaga. Veja o perfil e libere o contato.', '#c/vagas');
    return new;
  end if;
  if new.status is distinct from old.status then
    if new.status = 'liberada' then
      perform public._notificar(new.trabalhador_id, 'liberado', 'Contato liberado: ' || v.funcao,
        'Quem contrata liberou seu contato. Confirme em até 12 horas na aba Minhas diárias.', '#t/minhas');
    elsif new.status = 'confirmada' and old.status = 'liberada' then
      perform public._notificar(v.contratante_id, 'confirmou', coalesce(v_nome, 'O trabalhador') || ' confirmou',
        'Confirmou a diária de ' || v.funcao || '. Combine os detalhes pelo WhatsApp.', '#c/vagas');
    elsif quem = new.trabalhador_id and new.status in ('cancelada','ocorrencia') then
      perform public._notificar(v.contratante_id, 'desistiu', coalesce(v_nome, 'O trabalhador') || ' desistiu',
        case when old.status = 'enviada' then 'Retirou a candidatura para ' || v.funcao || '.'
             else 'Avisou que não vai na diária de ' || v.funcao || '. Veja as opções na vaga.' end, '#c/vagas');
    end if;
  end if;
  if new.alteracao_pendente and new.alteracao_txt is distinct from old.alteracao_txt and new.alteracao_txt is not null then
    perform public._notificar(new.trabalhador_id, 'vaga_mudou', 'A vaga de ' || v.funcao || ' mudou',
      'Mudou: ' || new.alteracao_txt || '. Você pode continuar ou desistir sem penalidade.', '#t/minhas');
  end if;
  return new;
end $$;
drop trigger if exists cand_notif on public.candidaturas;
create trigger cand_notif after insert or update on public.candidaturas for each row execute function public.trg_cand_notif();

-- Vaga nova (ou liberada pela moderação): avisa trabalhadores perto, livres nesses dias (até 5 avisos por dia cada)
create or replace function public.trg_vaga_notif() returns trigger
language plpgsql security definer set search_path = public as $$
declare t record; sos boolean;
begin
  if new.status <> 'aberta' or new.moderacao <> 'ok' then return new; end if;
  if tg_op = 'UPDATE' and old.moderacao = 'ok' and old.status = 'aberta' then return new; end if;
  if new.lat is null then return new; end if;
  sos := coalesce(public._proximo_inicio(new) < now() + interval '12 hours', false);
  for t in
    select tr.id from public.trabalhadores tr
    where not tr.banido and tr.alerta_lat is not null and tr.id <> new.contratante_id and public._perfil_on(tr.id, 'trabalhador')
      and coalesce(tr.alerta_dias, '{}') && new.dias
      and public._dist_m(tr.alerta_lat, tr.alerta_lng, new.lat, new.lng) <= coalesce(tr.alerta_raio_km, 20) * 1000
      and (select count(*) from public.notificacoes n where n.usuario_id = tr.id and n.tipo = 'vaga_nova'
           and n.created_at > now() - interval '1 day') < 5
  loop
    perform public._notificar(t.id, 'vaga_nova', (case when sos then '🚨 SOS: ' else 'Vaga nova: ' end) || new.funcao,
      case when new.valor_combinar then 'Valor a combinar' else 'R$ ' || replace(to_char(new.valor_diaria, 'FM999G990D00'), '.', ',') || '/dia' end
        || ' · ' || new.bairro || ' · ' || (select string_agg(to_char(d, 'DD/MM'), ', ' order by d) from unnest(new.dias) d),
      '#t/vagas', 'vaga:' || new.id);
  end loop;
  return new;
end $$;
drop trigger if exists vaga_notif on public.vagas;
create trigger vaga_notif after insert or update of moderacao, status on public.vagas
  for each row execute function public.trg_vaga_notif();

-- Profissional: nova avaliação
create or replace function public.trg_prof_aval_notif() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._notificar(new.profissional_id, 'avaliacao', 'Nova avaliação: ' || replace(to_char(new.nota, 'FM0D0'), '.', ',') || ' ★',
    coalesce(new.nome_cliente, 'Um cliente') || ' avaliou seu atendimento. Você pode responder publicamente.', '#p/avaliacoes');
  return new;
end $$;
drop trigger if exists prof_aval_notif on public.prof_avaliacoes;
create trigger prof_aval_notif after insert on public.prof_avaliacoes for each row execute function public.trg_prof_aval_notif();

-- Profissional: anúncio vencendo (chamado de hora em hora por processar_pendencias)
create or replace function public._notificar_vencimentos() returns int
language plpgsql security definer set search_path = public as $$
declare p record; n int := 0;
begin
  for p in select id, pago_ate from public.profissionais
           where status = 'ativo' and pago_ate in (public.hoje() + 3, public.hoje())
             and not (renovar and forma = 'cartao') loop
    perform public._notificar(p.id, 'vence',
      case when p.pago_ate = public.hoje() then 'Seu anúncio vence hoje' else 'Seu anúncio vence em 3 dias' end,
      'Pague R$ 5 pelo PIX ou cadastre o cartão para continuar aparecendo na vitrine.', '#p/assinatura',
      'vence:' || p.pago_ate || ':' || (p.pago_ate - public.hoje()));
    n := n + 1;
  end loop;
  return n;
end $$;

-- RPCs do app
create or replace function public.minhas_notificacoes() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'tipo', n.tipo, 'titulo', n.titulo, 'texto', n.texto,
    'link', n.link, 'lida', n.lida, 'created_at', n.created_at) order by n.created_at desc), '[]'::jsonb)
  from (select * from public.notificacoes where usuario_id = auth.uid() order by created_at desc limit 50) n
$$;
create or replace function public.notificacoes_nao_lidas() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.notificacoes where usuario_id = auth.uid() and not lida
$$;
create or replace function public.marcar_notificacoes_lidas() returns void
language sql security definer set search_path = public as $$
  update public.notificacoes set lida = true where usuario_id = auth.uid() and not lida
$$;
create or replace function public.salvar_push(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ep text := btrim(coalesce(p->>'endpoint', ''));
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  if ep !~ '^https://' or length(ep) > 1000 or coalesce(p->>'p256dh', '') !~ '^[A-Za-z0-9_-]{40,120}$'
     or coalesce(p->>'auth', '') !~ '^[A-Za-z0-9_-]{10,40}$' then raise exception 'Inscrição inválida.'; end if;
  insert into public.push_inscricoes (usuario_id, endpoint, p256dh, auth, aparelho)
  values (auth.uid(), ep, p->>'p256dh', p->>'auth', left(p->>'aparelho', 120))
  on conflict (endpoint) do update set usuario_id = excluded.usuario_id, p256dh = excluded.p256dh, auth = excluded.auth,
    aparelho = excluded.aparelho;
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.remover_push(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from public.push_inscricoes where usuario_id = auth.uid() and endpoint = p_endpoint
$$;
-- Onde o trabalhador está procurando: guardado quando ele lista as vagas
create or replace function public.salvar_alerta_vagas(p_dias date[], p_lat float8, p_lng float8, p_raio_km numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then return; end if;
  update public.trabalhadores set alerta_lat = round(p_lat::numeric, 3), alerta_lng = round(p_lng::numeric, 3),
    alerta_raio_km = least(greatest(coalesce(p_raio_km, 20), 1), 60),
    alerta_dias = (select array_agg(d) from unnest(coalesce(p_dias, '{}')) d where d >= public.hoje())
  where id = auth.uid();
end $$;

-- ---------------------------------------------------------------------
-- Excluir a própria conta (LGPD). Pagamentos ficam arquivados (sem uso pessoal) para a contabilidade.
-- ---------------------------------------------------------------------
create table if not exists public.pagamentos_arquivo (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid,
  origem text not null,
  dados jsonb not null,
  arquivado_em timestamptz not null default now()
);
alter table public.pagamentos_arquivo enable row level security;
revoke all on public.pagamentos_arquivo from anon, authenticated;
grant all on public.pagamentos_arquivo to service_role;

create or replace function public.excluir_minha_conta(p_confirmacao text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare eu uuid := auth.uid();
begin
  if eu is null then raise exception 'Faça login para continuar.'; end if;
  if upper(btrim(coalesce(p_confirmacao, ''))) <> 'EXCLUIR' then raise exception 'Digite EXCLUIR para confirmar.'; end if;
  if public.is_admin() then raise exception 'A conta da moderação não pode ser excluída por aqui.'; end if;
  -- diárias em andamento: precisa terminar ou desistir antes (o outro lado conta com isso)
  if exists (select 1 from public.candidaturas ca join public.vagas v on v.id = ca.vaga_id
             where (ca.trabalhador_id = eu or v.contratante_id = eu)
               and ca.status in ('liberada','confirmada','falta','contestada','ocorrencia')
               and (select max(d) from unnest(ca.dias) d) >= public.hoje() - 2) then
    raise exception 'Você tem diária em andamento (contato liberado, confirmada ou em análise). Conclua ou desista dela antes de excluir a conta.';
  end if;
  insert into public.pagamentos_arquivo (usuario_id, origem, dados)
    select eu, 'contratante', to_jsonb(p) from public.pagamentos p where p.contratante_id = eu and p.status = 'pago';
  insert into public.pagamentos_arquivo (usuario_id, origem, dados)
    select eu, 'profissional', to_jsonb(p) from public.prof_pagamentos p where p.profissional_id = eu and p.status = 'pago';
  delete from auth.users where id = eu;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- Permissões das funções
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;
-- Vitrine de profissionais: leitura pública (sem login)
grant execute on function public.servicos_lista(), public.listar_profissionais(text, text, float8, float8, text[]),
  public.perfil_profissional(text), public.registrar_contato_prof(uuid, text), public.convite_prof(text),
  public.horarios_livres(text), public.enviar_fale_conosco(jsonb), public.campanhas() to anon;
-- funções internas não ficam expostas a usuários logados
revoke execute on function public._penalizar_trabalhador(uuid), public._penalizar_contratante(uuid),
  public._liberar(uuid, numeric), public._devolver(uuid), public._aplicar_avaliacao(uuid),
  public._decidir_ocorrencia(uuid, text, text, boolean),
  public._codigo_presenca(text, bigint), public._codigo_confere(text, timestamptz, text),
  public._efetivar_pagamento(uuid), public._efetivar_pagamento_prof(uuid), public._validar_cupom(text, text, uuid),
  public._cupom_usos(uuid, uuid), public._reanalisar_conteudo(), public._campanha_contratante(uuid), public._mod_item_vaga(public.vagas),
  public._mod_item_prof(public.profissionais), public._mod_item_trab(public.trabalhadores),
  public._notificar(uuid, text, text, text, text, text), public._notificar_vencimentos(),
  public._perfil_on(uuid, text), public._perfis_conta(uuid)
  from authenticated;

-- ---------------------------------------------------------------------
-- Storage: fotos (público) e provas (privado)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('fotos', 'fotos', true) on conflict (id) do nothing;
insert into storage.buckets (id, name, public) values ('provas', 'provas', false) on conflict (id) do nothing;
-- limites no servidor: só imagem (e PDF nas provas), até 8 MB, mesmo que alguém burle a tela
update storage.buckets set file_size_limit = 8388608,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif']
  where id = 'fotos';
update storage.buckets set file_size_limit = 8388608,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','application/pdf']
  where id = 'provas';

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

-- =====================================================================
-- Moderação: lista de TODAS as vagas/anúncios e exclusão pela moderação (dez/2026)
-- =====================================================================
create or replace function public.admin_listar_conteudo(p_tipo text, p_pagina int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pg int := greatest(coalesce(p_pagina, 0), 0); itens jsonb; total int;
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  if p_tipo = 'vaga' then
    select count(*) into total from public.vagas;
    select coalesce(jsonb_agg(x), '[]'::jsonb) into itens from (
      select public._mod_item_vaga(v) x from public.vagas v order by v.created_at desc limit 30 offset pg * 30) y;
  elsif p_tipo = 'anuncio' then
    select count(*) into total from public.profissionais;
    select coalesce(jsonb_agg(x), '[]'::jsonb) into itens from (
      select public._mod_item_prof(p) x from public.profissionais p order by p.created_at desc limit 30 offset pg * 30) y;
  else raise exception 'Tipo inválido.';
  end if;
  return jsonb_build_object('itens', itens, 'total', total, 'mais', total > (pg + 1) * 30);
end $$;

create or replace function public.admin_excluir_conteudo(p_tipo text, p_id uuid, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare mot text := left(nullif(btrim(coalesce(p_motivo, '')), ''), 300); v public.vagas; p public.profissionais;
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  if mot is null then raise exception 'Escreva o motivo da exclusão (o dono recebe o aviso).'; end if;
  if p_tipo = 'vaga' then
    select * into v from public.vagas where id = p_id for update;
    if v.id is null then raise exception 'Vaga não encontrada.'; end if;
    -- avisa o dono e quem estava no meio de uma candidatura
    perform public._notificar(v.contratante_id, 'moderacao', 'Vaga removida pela moderação',
      'A vaga "' || v.funcao || '" foi excluída. Motivo: ' || mot, '#c/vagas', 'vaga-excluida-' || v.id);
    perform public._notificar(c.trabalhador_id, 'moderacao', 'Vaga removida',
      'A vaga "' || v.funcao || '" foi excluída pela moderação.', '#t/minhas', 'vaga-excluida-' || v.id)
      from public.candidaturas c where c.vaga_id = v.id and c.status in ('enviada','liberada','confirmada');
    create temp table if not exists _alvos_exc (alvo_id uuid, alvo_tipo text) on commit drop;
    insert into _alvos_exc select distinct a.alvo_id, a.alvo_tipo from public.avaliacoes a
      join public.candidaturas c on c.id = a.candidatura_id where c.vaga_id = v.id;
    delete from public.vagas where id = v.id;
    -- notas de quem tinha avaliação ligada a essa vaga
    update public.trabalhadores t set
      nota = coalesce((select round(avg(a.estrelas), 2) from public.avaliacoes a where a.alvo_id = t.id and a.aplicada), 5),
      n_avaliacoes = (select count(*) from public.avaliacoes a where a.alvo_id = t.id and a.aplicada)
      where t.id in (select alvo_id from _alvos_exc where alvo_tipo = 'trabalhador');
    update public.contratantes c set
      nota = coalesce((select round(avg(a.estrelas), 2) from public.avaliacoes a where a.alvo_id = c.id and a.aplicada), 5),
      n_avaliacoes = (select count(*) from public.avaliacoes a where a.alvo_id = c.id and a.aplicada)
      where c.id in (select alvo_id from _alvos_exc where alvo_tipo = 'contratante');
    delete from _alvos_exc;
  elsif p_tipo = 'anuncio' then
    select * into p from public.profissionais where id = p_id for update;
    if p.id is null then raise exception 'Anúncio não encontrado.'; end if;
    if p.asaas_assinatura is not null then
      raise exception 'Este anúncio tem renovação automática no cartão ativa. Peça ao profissional para cancelar em Assinatura, ou oculte o anúncio.';
    end if;
    insert into public.pagamentos_arquivo (usuario_id, origem, dados)
      select p.id, 'profissional', to_jsonb(pp) from public.prof_pagamentos pp where pp.profissional_id = p.id and pp.status = 'pago';
    perform public._notificar(p.id, 'moderacao', 'Anúncio removido pela moderação',
      'Seu anúncio na vitrine foi excluído. Motivo: ' || mot, '#p/perfil', 'anuncio-excluido-' || p.id || '-' || extract(epoch from now())::bigint);
    delete from public.profissionais where id = p.id;
  else raise exception 'Tipo inválido.';
  end if;
  return jsonb_build_object('ok', true);
end $$;
