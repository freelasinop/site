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

create table if not exists public.candidaturas (
  id uuid primary key default gen_random_uuid(),
  vaga_id uuid not null references public.vagas(id) on delete cascade,
  trabalhador_id uuid not null references public.trabalhadores(id) on delete cascade,
  dias date[] not null,
  status text not null default 'enviada' check (status in
    ('enviada','liberada','confirmada','concluida','falta','contestada','recusada','dispensada','cancelada')),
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
  if new.nascimento is null or new.nascimento > (current_date - interval '18 years')::date then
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
language sql stable as $$ select c.plano = 'mensal' and c.plano_ate is not null and c.plano_ate >= current_date $$;

create or replace function public.trg_vaga_valida() returns trigger
language plpgsql as $$
declare c public.contratantes; ativas int; lim int;
begin
  select * into c from public.contratantes where id = new.contratante_id;
  if c.status = 'banida' then raise exception 'Conta banida: não é possível publicar vagas.'; end if;
  if new.dias is null or cardinality(new.dias) = 0 then raise exception 'Escolha pelo menos um dia.'; end if;
  if exists (select 1 from unnest(new.dias) d where d < current_date) then
    raise exception 'Não é possível publicar vaga para dias que já passaram.';
  end if;
  select array_agg(distinct d order by d) into new.dias from unnest(new.dias) d;
  select count(*) into ativas from public.vagas v
    where v.contratante_id = new.contratante_id and v.status = 'aberta'
      and (select max(d) from unnest(v.dias) d) >= current_date;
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

revoke all on all tables in schema public from anon;
grant select on public.profiles, public.trabalhadores, public.contratantes, public.vagas,
  public.candidaturas, public.pagamentos, public.avaliacoes, public.disputas to authenticated;
revoke insert, update, delete on all tables in schema public from authenticated;
grant all on all tables in schema public to service_role;

-- ---------------------------------------------------------------------
-- Funções internas
-- ---------------------------------------------------------------------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and tipo = 'admin')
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
  return jsonb_build_object('tipo', tp, 'dados', d);
end $$;

create or replace function public.definir_tipo(p_tipo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare atual text;
begin
  if auth.uid() is null then raise exception 'Faça login para continuar.'; end if;
  if p_tipo not in ('trabalhador','contratante') then raise exception 'Tipo de cadastro inválido.'; end if;
  select tipo into atual from public.profiles where id = auth.uid();
  if atual is not null and atual <> p_tipo then
    raise exception 'Esta conta já está cadastrada como %.', atual;
  end if;
  insert into public.profiles (id, tipo) values (auth.uid(), p_tipo) on conflict (id) do nothing;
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
    insert into public.contratantes as c (id, tipo_doc, nome, documento, responsavel, whatsapp, endereco, lgpd_aceite_em)
    values (auth.uid(), coalesce(p->>'tipo_doc', 'pj'), btrim(p->>'nome'), p->>'documento', p->>'responsavel',
      p->>'whatsapp', p->>'endereco', now())
    on conflict (id) do update set
      tipo_doc = excluded.tipo_doc, nome = excluded.nome, documento = excluded.documento,
      responsavel = excluded.responsavel, whatsapp = excluded.whatsapp, endereco = excluded.endereco,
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

create or replace function public.vagas_disponiveis(p_dias date[]) returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
declare t public.trabalhadores; ocup date[]; bloq text;
begin
  t := public._exigir_trabalhador();
  bloq := public._trabalhador_bloqueio(t);
  if bloq is not null then raise exception '%', bloq; end if;
  ocup := public.dias_ocupados();
  return query
  select jsonb_build_object(
    'id', v.id, 'funcao', v.funcao, 'dias', v.dias, 'valor_diaria', v.valor_diaria,
    'hora_inicio', to_char(v.hora_inicio, 'HH24:MI'), 'hora_fim', to_char(v.hora_fim, 'HH24:MI'),
    'bairro', v.bairro, 'endereco', v.endereco, 'qtd', v.qtd, 'pagamento', v.pagamento,
    'extras', v.extras, 'info', v.info,
    'contratante_nome', c.nome, 'contratante_nota', c.nota, 'contratante_n', c.n_avaliacoes,
    'contratante_plano', public.plano_ativo(c), 'contratante_pf', c.tipo_doc = 'pf',
    'confirmados', (select count(*) from public.candidaturas x where x.vaga_id = v.id
                      and x.status in ('liberada','confirmada','concluida')))
  from public.vagas v join public.contratantes c on c.id = v.contratante_id
  where v.status = 'aberta' and c.status <> 'banida'
    and not exists (select 1 from public.candidaturas x where x.vaga_id = v.id and x.trabalhador_id = t.id)
    and exists (select 1 from unnest(v.dias) d
                where d >= current_date and d = any(coalesce(p_dias, '{}')) and not d = any(ocup))
    and (select count(*) from public.candidaturas x where x.vaga_id = v.id
           and x.status in ('liberada','confirmada','concluida')) < v.qtd
  order by (select count(*) from unnest(v.dias) d where d = any(coalesce(p_dias, '{}'))) desc, v.created_at desc;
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
  ocup := public.dias_ocupados();
  select array_agg(distinct d order by d) into ds from unnest(p_dias) d
    where d = any(v.dias) and d >= current_date and not d = any(ocup);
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
    'contratante_nome', c.nome,
    'contratante_whatsapp', case when ca.status in ('liberada','confirmada','concluida') then c.whatsapp end,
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
  return to_jsonb(ca);
end $$;

create or replace function public.confirmar_presenca(p_cand uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas;
begin
  ca := public._cand_do_trabalhador(p_cand);
  if ca.status <> 'liberada' then raise exception 'Esta diária não está aguardando confirmação.'; end if;
  update public.candidaturas set status = 'confirmada', confirmada_em = now() where id = ca.id returning * into ca;
  return to_jsonb(ca);
end $$;

create or replace function public.desistir(p_cand uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas;
begin
  ca := public._cand_do_trabalhador(p_cand);
  if ca.status <> 'liberada' then raise exception 'Só dá para desistir antes de confirmar a presença.'; end if;
  perform public._devolver(ca.id);
  update public.candidaturas set status = 'recusada' where id = ca.id returning * into ca;
  return to_jsonb(ca);
end $$;

create or replace function public.fazer_checkin(p_cand uuid, p_lat float8, p_lng float8, p_foto text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas; v public.vagas; dist int;
begin
  ca := public._cand_do_trabalhador(p_cand);
  if ca.status <> 'confirmada' then raise exception 'Check-in só para diária confirmada.'; end if;
  if ca.checkin_em is not null then raise exception 'Check-in já registrado.'; end if;
  select * into v from public.vagas where id = ca.vaga_id;
  if v.lat is not null and v.lng is not null and p_lat is not null and p_lng is not null then
    dist := public._dist_m(p_lat, p_lng, v.lat, v.lng);
  end if;
  update public.candidaturas set checkin_em = now(), checkin_lat = p_lat, checkin_lng = p_lng,
    checkin_dist_m = dist, checkin_foto = nullif(p_foto, '')
  where id = ca.id returning * into ca;
  return to_jsonb(ca);
end $$;

create or replace function public.contestar_falta(p_cand uuid, p_texto text, p_arquivos text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas; d public.disputas;
begin
  ca := public._cand_do_trabalhador(p_cand);
  if ca.status <> 'falta' then raise exception 'Não há falta registrada nesta diária.'; end if;
  if ca.falta_processada or ca.falta_em < now() - interval '48 hours' then
    raise exception 'O prazo de 48 horas para contestar terminou.';
  end if;
  if length(btrim(coalesce(p_texto, ''))) < 10 then raise exception 'Conte o que aconteceu (mínimo 10 caracteres).'; end if;
  if ca.checkin_em is null and coalesce(cardinality(p_arquivos), 0) = 0 then
    raise exception 'Sem check-in, anexe pelo menos uma prova.';
  end if;
  insert into public.disputas (candidatura_id, texto, arquivos)
    values (ca.id, btrim(p_texto), coalesce(p_arquivos, '{}')) returning * into d;
  update public.candidaturas set status = 'contestada' where id = ca.id;
  return to_jsonb(d);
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
    'n_confirmados', (select count(*) from public.candidaturas x where x.vaga_id = v.id and x.status in ('confirmada','concluida')))
  from public.vagas v
  where v.contratante_id = auth.uid()
  order by ((select max(d) from unnest(v.dias) d) < current_date), (select min(d) from unnest(v.dias) d);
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
    where d between current_date - 30 and current_date + 30
  )
  select jsonb_build_object(
    'cand_id', b.id, 'status', b.status, 'dias', b.dias,
    'nome', case when b.status in ('enviada','dispensada') then
        split_part(btrim(b.t_nome), ' ', 1) ||
        case when position(' ' in btrim(b.t_nome)) > 0
          then ' ' || left(regexp_replace(btrim(b.t_nome), '^.*\s', ''), 1) || '.' else '' end
      else b.t_nome end,
    'idade', date_part('year', age(current_date, b.nascimento))::int,
    'bairro', b.t_bairro, 'foto_path', b.foto_path, 'nota', b.t_nota, 'n_avaliacoes', b.t_n,
    'presencas', b.presencas, 'faltas', b.t_faltas, 'apresentacao', b.apresentacao,
    'whatsapp', case when b.status in ('liberada','confirmada','concluida','falta','contestada') then b.t_wa end,
    'checkin_em', b.checkin_em, 'checkin_dist_m', b.checkin_dist_m, 'aval_contr', b.aval_contr,
    'valor_pago', b.valor_pago,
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
  if ca.status <> 'confirmada' then raise exception 'Só dá para registrar presença de diária confirmada.'; end if;
  update public.candidaturas set status = 'concluida' where id = ca.id returning * into ca;
  update public.trabalhadores set presencas = presencas + coalesce(cardinality(ca.dias), 1) where id = ca.trabalhador_id;
  return to_jsonb(ca);
end $$;

create or replace function public.registrar_falta(p_cand uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ca public.candidaturas;
begin
  ca := public._cand_do_contratante(p_cand);
  if ca.status <> 'confirmada' then raise exception 'Só dá para registrar falta de diária confirmada.'; end if;
  update public.candidaturas set status = 'falta', falta_em = now() where id = ca.id returning * into ca;
  update public.trabalhadores set faltas = faltas + 1 where id = ca.trabalhador_id;
  return to_jsonb(ca);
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

create or replace function public.cancelar_plano() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.contratantes;
begin
  perform public._exigir_contratante();
  update public.contratantes set plano = 'avulso' where id = auth.uid() returning * into r;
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
    update public.contratantes set plano = 'mensal',
      plano_ate = greatest(current_date, coalesce(plano_ate, current_date)) + 30
    where id = c.id;
  end if;
  return to_jsonb(pg);
end $$;

-- ---------------------------------------------------------------------
-- RPC: administração
-- ---------------------------------------------------------------------
create or replace function public.admin_disputas() returns setof jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  return query
  select to_jsonb(d) || jsonb_build_object(
    'candidatura', jsonb_build_object('id', ca.id, 'dias', ca.dias, 'status', ca.status,
       'checkin_em', ca.checkin_em, 'checkin_dist_m', ca.checkin_dist_m, 'checkin_foto', ca.checkin_foto,
       'falta_em', ca.falta_em),
    'vaga', jsonb_build_object('id', v.id, 'funcao', v.funcao, 'endereco', v.endereco, 'bairro', v.bairro),
    'trabalhador', jsonb_build_object('id', t.id, 'nome', t.nome, 'whatsapp', t.whatsapp, 'presencas', t.presencas,
       'faltas', t.faltas, 'strikes', t.strikes, 'nota', t.nota),
    'contratante', jsonb_build_object('id', c.id, 'nome', c.nome, 'whatsapp', c.whatsapp, 'nota', c.nota,
       'strikes', c.strikes, 'status', c.status))
    || jsonb_build_object('contratante_nome', c.nome, 'trabalhador_nome', t.nome, 'funcao', v.funcao,
       'dias', ca.dias, 'falta_em', ca.falta_em, 'checkin_em', ca.checkin_em, 'checkin_dist_m', ca.checkin_dist_m,
       'checkin_foto', ca.checkin_foto, 'trabalhador_presencas', t.presencas, 'trabalhador_faltas', t.faltas,
       'trabalhador_strikes', t.strikes, 'contratante_strikes', c.strikes, 'contratante_nota', c.nota)
  from public.disputas d
  join public.candidaturas ca on ca.id = d.candidatura_id
  join public.vagas v on v.id = ca.vaga_id
  join public.trabalhadores t on t.id = ca.trabalhador_id
  join public.contratantes c on c.id = v.contratante_id
  order by (d.status = 'aberta') desc, d.created_at desc;
end $$;

create or replace function public.resolver_disputa(p_disputa uuid, p_falta_confirmada boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.disputas; ca public.candidaturas; v public.vagas;
begin
  if not public.is_admin() then raise exception 'Acesso restrito à administração.'; end if;
  select * into d from public.disputas where id = p_disputa for update;
  if d.id is null then raise exception 'Disputa não encontrada.'; end if;
  if d.status <> 'aberta' then raise exception 'Esta disputa já foi resolvida.'; end if;
  select * into ca from public.candidaturas where id = d.candidatura_id;
  select * into v from public.vagas where id = ca.vaga_id;
  if p_falta_confirmada then
    update public.disputas set status = 'falta_confirmada', resolvida_em = now() where id = d.id returning * into d;
    update public.candidaturas set status = 'falta', falta_processada = true where id = ca.id;
    perform public._penalizar_trabalhador(ca.trabalhador_id);
  else
    update public.disputas set status = 'presenca_comprovada', resolvida_em = now() where id = d.id returning * into d;
    update public.candidaturas set status = 'concluida', falta_processada = true where id = ca.id;
    update public.trabalhadores set faltas = greatest(faltas - 1, 0),
      presencas = presencas + coalesce(cardinality(ca.dias), 1) where id = ca.trabalhador_id;
    perform public._penalizar_contratante(v.contratante_id);
  end if;
  return to_jsonb(d);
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
declare r record; n_faltas int := 0; n_exp int := 0; n_av int := 0;
begin
  if not public._pode_admin() then raise exception 'Acesso restrito à administração.'; end if;
  -- 1) faltas não contestadas em 48 h viram ocorrência
  for r in select id, trabalhador_id from public.candidaturas
           where status = 'falta' and not falta_processada and falta_em < now() - interval '48 hours' loop
    update public.candidaturas set falta_processada = true where id = r.id;
    perform public._penalizar_trabalhador(r.trabalhador_id);
    n_faltas := n_faltas + 1;
  end loop;
  -- 2) contato liberado sem confirmação em 12 h: devolve e encerra
  for r in select id from public.candidaturas
           where status = 'liberada' and liberada_em < now() - interval '12 hours' loop
    perform public._devolver(r.id);
    update public.candidaturas set status = 'recusada' where id = r.id;
    n_exp := n_exp + 1;
  end loop;
  -- 3) avaliações às cegas vencidas (7 dias)
  for r in select id from public.avaliacoes where not aplicada and created_at < now() - interval '7 days' loop
    perform public._aplicar_avaliacao(r.id);
    n_av := n_av + 1;
  end loop;
  return jsonb_build_object('faltas', n_faltas, 'expiradas', n_exp, 'avaliacoes', n_av);
end $$;

-- ---------------------------------------------------------------------
-- Permissões das funções
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;
-- funções internas não ficam expostas a usuários logados
revoke execute on function public._penalizar_trabalhador(uuid), public._penalizar_contratante(uuid),
  public._liberar(uuid, numeric), public._devolver(uuid), public._aplicar_avaliacao(uuid)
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
