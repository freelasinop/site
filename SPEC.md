# freelaSinop – especificação do MVP (contrato comum entre os agentes)

Objetivo: lançar em 3 dias (beta aberto em Sinop-MT). Referência visual e de regras: `PROTOTIPO.html` (protótipo navegável já aprovado pela dona). Domínio: freelasinop.com.br.

## Restrições técnicas (obrigatórias)
- **Sem build e sem npm.** Não há acesso a npm aqui. Site estático (HTML + CSS + ES modules no navegador) hospedado no Vercel.
- Supabase (Postgres + Auth + Storage) via `supabase-js` carregado por CDN:
  `import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm'`
- Funções de servidor: Vercel Serverless Functions em `api/*.js`, **Node 18+, sem dependências** (só `fetch` nativo). Formato: `export default async function handler(req, res) {...}`.
- Idioma da interface: português do Brasil. Mobile-first.
- Identidade visual (brandbook): azul-petróleo `#003F4B`, laranja `#FF7900`, branco, cinza claro `#F1F5F4`. Fonte: `Aptos, 'Noto Sans', system-ui, sans-serif` (Noto Sans via Google Fonts). Logo: SVG do calendário com pessoas + check (copiar do PROTOTIPO.html) + "freela" azul e "Sinop" laranja (Nunito 900). Botão laranja com texto azul-petróleo. Cartão de vaga azul-petróleo com rótulo "Vaga freela" laranja.
- Segurança: toda regra de negócio sensível roda no banco (RLS + funções `security definer`). O front nunca recebe CPF nem endereço de trabalhador para contratante. Sempre escapar texto do usuário ao montar HTML (`esc()`).

## Estrutura de arquivos e dono de cada um
| Arquivo | Dono |
| --- | --- |
| `supabase/schema.sql`, `supabase/seed.sql`, `supabase/test.sh` | Agente BANCO |
| `api/pix.js`, `api/asaas-webhook.js`, `api/_lib.js`, `vercel.json`, `README-DEPLOY.md`, `index.html` (landing), `legal/termos.html`, `legal/privacidade.html` | Agente PAGAMENTOS |
| `app.html`, `css/style.css`, `js/config.js`, `js/sb.js`, `js/ui.js`, `js/app.js`, `js/auth.js`, `js/trabalhador.js` | Agente TRABALHADOR |
| `js/contratante.js`, `js/admin.js` | Agente CONTRATANTE |
Ninguém edita arquivo de outro dono. Se precisar de algo de outro arquivo, use só o que está neste contrato.

## Modelo de dados (Postgres, schema public)
- `profiles(id uuid pk references auth.users, tipo text check in ('trabalhador','contratante','admin'), created_at)`
- `trabalhadores(id uuid pk references profiles, nome, nascimento date, foto_path text, whatsapp text (11 dígitos), cpf text unique (11 dígitos), cep, rua, numero, complemento, bairro, cidade, apresentacao text (<=200 palavras), lgpd_aceite_em timestamptz, nota numeric default 5, n_avaliacoes int default 0, presencas int default 0, faltas int default 0, strikes int default 0, suspenso_ate timestamptz, banido bool default false, created_at)`
- `contratantes(id uuid pk references profiles, tipo_doc text check in ('pj','pf'), nome, documento text unique (só dígitos), responsavel, whatsapp, endereco, plano text default 'avulso' check in ('avulso','mensal'), plano_ate date, credito numeric default 0, desconto_prox numeric default 0, nota numeric default 5, n_avaliacoes int default 0, strikes int default 0, status text default 'ativa' check in ('ativa','advertida','banida'), lgpd_aceite_em, created_at)`
- `documentos_bonus(documento text pk, usado_em timestamptz)` – o 1º contato a R$ 10 vale uma vez por CPF/CNPJ, para sempre.
- `vagas(id uuid pk default gen_random_uuid(), contratante_id, funcao, dias date[], valor_diaria numeric, hora_inicio time, hora_fim time, endereco, bairro, lat double precision null, lng double precision null, qtd int, pagamento text, extras text[], info text, status text default 'aberta' check in ('aberta','encerrada'), created_at)`
- `candidaturas(id uuid pk, vaga_id, trabalhador_id, dias date[], status text check in ('enviada','liberada','confirmada','concluida','falta','contestada','recusada','dispensada','cancelada'), liberada_em timestamptz, valor_pago numeric default 0, confirmada_em, checkin_em timestamptz, checkin_lat, checkin_lng, checkin_dist_m int, checkin_foto text, falta_em timestamptz, aval_trab bool default false (trabalhador já avaliou o contratante), aval_contr bool default false (contratante já avaliou o trabalhador), created_at, unique(vaga_id, trabalhador_id))`
- `pagamentos(id uuid pk, contratante_id, tipo text check in ('contato','plano'), candidatura_id uuid null, valor numeric, status text default 'pendente' check in ('pendente','pago','cancelado'), metodo text default 'manual' check in ('manual','asaas'), asaas_id text, pix_copia_cola text, pix_qr_base64 text, created_at, pago_em)`
- `avaliacoes(id uuid pk, candidatura_id, autor_id, alvo_id, alvo_tipo text check in ('trabalhador','contratante'), estrelas int 1..5, motivos text[], comentario text, created_at, aplicada bool default false, unique(candidatura_id, autor_id))`
- `disputas(id uuid pk, candidatura_id unique, texto, arquivos text[], status text default 'aberta' check in ('aberta','falta_confirmada','presenca_comprovada'), created_at, resolvida_em)`
- Storage buckets: `fotos` (público: foto do trabalhador; caminho `<user_id>/<arquivo>`), `provas` (privado: anexos de disputa e foto de check-in; caminho `<user_id>/<arquivo>`; leitura pelo dono e admin).

## Regras de negócio (no banco)
- Trabalhador: maior de 18 anos (trigger); CPF válido (função `cpf_valido(text)`); apresentação 1 a 200 palavras.
- Contratante: `pj` exige CNPJ válido (`cnpj_valido(text)`), `pf` exige CPF válido.
- Preço do contato: plano mensal ativo (plano='mensal' e plano_ate >= hoje) → 0; documento ainda não em `documentos_bonus` → 10; senão → 20.
- Vagas ativas (status aberta e último dia >= hoje): máximo 5 no avulso, 20 no plano (trigger no insert).
- Plano Mensal: R$ 200 menos `desconto_prox` (zera ao gerar a cobrança); pago → plano='mensal', plano_ate = max(hoje, plano_ate) + 30 dias.
- Desistência/sem confirmação: avulso → `credito += valor_pago`; plano → `desconto_prox = 20` (no máximo 20, não acumula).
- Falta: contratante registra; trabalhador tem 48 h para contestar. Sem contestação após 48 h → strike. Strikes do trabalhador: 1 → suspenso 7 dias, 2 → 30 dias, 3 → banido. Disputa resolvida "presença comprovada" → contratante ganha strike: 1 → 'advertida', 2 → 'banida'; trabalhador volta a `concluida` e a falta é desfeita.
- Avaliação às cegas: abaixo de 5 estrelas exige ao menos 1 motivo. Nota agregada (`nota`, `n_avaliacoes`) só é aplicada quando os dois lados avaliaram a mesma candidatura ou após 7 dias.
- Trabalhador suspenso/banido não vê vagas nem se candidata. Contratante banido não publica nem aparece.

## API do banco (funções RPC – nomes e parâmetros EXATOS)
Todas `security definer`, validam `auth.uid()`, lançam exceção com mensagem em português (o front mostra `error.message`). Retornos em `jsonb` salvo indicação.
- `meu_perfil()` → `{tipo, dados}` (dados = linha própria de trabalhadores/contratantes, ou null se ainda não cadastrou); `tipo` null se não há profile.
- `definir_tipo(p_tipo text)` → cria `profiles` para o usuário logado ('trabalhador' ou 'contratante'; nunca 'admin').
- `salvar_trabalhador(p jsonb)` → upsert do próprio cadastro (campos do modelo; aceita `cpf` e `whatsapp` com máscara). Retorna a linha.
- `salvar_contratante(p jsonb)` → upsert do próprio cadastro. Retorna a linha.
- `vagas_disponiveis(p_dias date[])` → setof jsonb: vagas abertas que têm ao menos 1 dia em p_dias livre (sem candidatura liberada/confirmada do trabalhador nesse dia), de contratante não banido, sem candidatura do trabalhador. Campos: `id, funcao, dias, valor_diaria, hora_inicio, hora_fim, bairro, endereco, qtd, pagamento, extras, info, contratante_nome, contratante_nota, contratante_n, contratante_plano (bool), contratante_pf (bool), confirmados`.
- `dias_ocupados()` → date[] do trabalhador (candidaturas liberada/confirmada).
- `candidatar(p_vaga uuid, p_dias date[])` → candidatura criada.
- `minhas_candidaturas()` → setof jsonb (trabalhador): candidatura + `vaga` (funcao, valor_diaria, hora_inicio, hora_fim, endereco, bairro, dias) + `contratante_nome` + `contratante_whatsapp` (só se status em liberada/confirmada/concluida) + `disputa_status`.
- `cancelar_candidatura(p_cand)` (só 'enviada'), `confirmar_presenca(p_cand)` (liberada→confirmada), `desistir(p_cand)` (liberada→recusada, aplica crédito/desconto).
- `fazer_checkin(p_cand uuid, p_lat float8, p_lng float8, p_foto text)` → grava hora, posição e distância em metros até a vaga (se a vaga tem lat/lng; fórmula de haversine).
- `contestar_falta(p_cand uuid, p_texto text, p_arquivos text[])` → cria disputa (até 48 h após `falta_em`; sem check-in exige ao menos 1 arquivo).
- `minhas_vagas()` → setof jsonb (contratante): vaga + `n_candidatos`, `n_novos` (enviada), `n_confirmados`.
- `criar_vaga(p jsonb)` → vaga criada. `encerrar_vaga(p_vaga)`.
- `candidatos_da_vaga(p_vaga uuid)` → setof jsonb (dono da vaga): `cand_id, status, dias, nome` (completo se status ≠ enviada/dispensada; senão "Primeiro S."), `idade, bairro, foto_path, nota, n_avaliacoes, presencas, faltas, apresentacao, whatsapp` (só se liberada/confirmada/concluida/falta/contestada), `checkin_em, checkin_dist_m, aval_contr, dias_30` (diárias confirmadas/concluídas com este contratante em ±30 dias) e `max_semana` (máximo de dias em qualquer janela de 7 dias com este contratante).
- `preco_contato()` → numeric.
- `solicitar_liberacao(p_cand uuid, p_usar_credito boolean)` → `{status:'liberada'}` se plano ou crédito cobriu; senão cria pagamento pendente e retorna `{status:'pagamento', pagamento_id, valor}`.
- `dispensar(p_cand)`, `registrar_presenca(p_cand)` (→concluida, presencas += nº de dias), `registrar_falta(p_cand)` (→falta, faltas += 1, falta_em = now()).
- `assinar_plano()` → `{pagamento_id, valor}`. `cancelar_plano()` → plano volta a 'avulso' quando plano_ate vencer (MVP: marca para não renovar; pode simplesmente setar plano='avulso').
- `meus_pagamentos()` → setof pagamentos do contratante (extrato).
- `avaliar(p_cand uuid, p_estrelas int, p_motivos text[], p_comentario text)`.
- `confirmar_pagamento(p_pag uuid)` → SÓ admin ou service_role. Marca pago; contato → candidatura 'liberada', `liberada_em`, `valor_pago`; se valor 10 → grava documento em `documentos_bonus`; plano → ativa plano.
- Admin: `admin_disputas()`, `resolver_disputa(p_disputa uuid, p_falta_confirmada boolean)`, `admin_pagamentos_pendentes()`, `admin_usuarios()`.
- Manutenção (pg_cron a cada hora, e também chamável por admin): `processar_pendencias()` → aplica strikes de faltas não contestadas há 48 h; devolve crédito/desconto de liberadas não confirmadas há 12 h (status → recusada); aplica notas de avaliações (ambos avaliaram ou 7 dias).

## Fluxo de pagamento
1. Front chama `solicitar_liberacao` ou `assinar_plano` → recebe `pagamento_id`.
2. Front chama `POST /api/pix` com header `Authorization: Bearer <access_token do Supabase>` e corpo `{pagamento_id}`.
   - Se o servidor tem `MP_ACCESS_TOKEN`: cria um PIX no Mercado Pago (`external_reference` = `c:<pagamento>`), grava `gateway_id`, `pix_copia_cola`, `pix_qr_base64` em `pagamentos` (com service role) e responde `{modo:'mp', copia_cola, qr_base64, valor}`.
   - Senão: responde `{modo:'manual', chave: PIX_CHAVE_MANUAL, valor, pagamento_id}` (a dona confirma em Moderação → `confirmar_pagamento`).
3. `POST /api/mp-webhook` (assinatura `x-signature` conferida com `MP_WEBHOOK_SECRET`): busca o pagamento na API do Mercado Pago, confere status `approved` e valor, e chama `confirmar_pagamento` (`c:`), `confirmar_pagamento_prof` (`p:` PIX do anúncio; `a:` e `subscription_authorized_payment` para a assinatura no cartão).
4. O front fica consultando o status do pagamento (select em `pagamentos` – RLS: contratante lê os seus) a cada 4 s até 'pago'.
Variáveis de ambiente no Vercel: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `MP_ACCESS_TOKEN` (opcional), `MP_WEBHOOK_SECRET`, `PIX_CHAVE_MANUAL`.

## Contrato do front (SPA em app.html, roteamento por hash)
- `js/config.js`: `export const SUPABASE_URL = 'COLE_AQUI'; export const SUPABASE_ANON_KEY = 'COLE_AQUI';`
- `js/sb.js`: `export const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)`; `export function fotoUrl(path)` (URL pública do bucket fotos, ou null); `export async function upload(bucket, file)` → path `<uid>/<timestamp>-<nome>`; `export async function rpc(nome, params)` → retorna `data` ou lança Error com a mensagem do banco.
- `js/ui.js` exporta: `esc, brl, toast(msg), openModal(html) → elemento .box, closeModal(), stars(n), rateModal({alvo:'contratante'|'trabalhador', nome}) → Promise<{estrelas, motivos, comentario}|null>, lbl(isoDate) ('qua 2/12'), wd, dm, proximosDias(n) → ['YYYY-MM-DD',...], idade(nascimento), cpfOk, cnpjOk, fmtCpf, fmtWa, digits, words, avatar(nome, fotoUrl, tamanho), daysChips(dias, destacados:Set), spinner(), empty(msg)`.
- `js/app.js`: autentica, carrega `meu_perfil()`, monta cabeçalho (logo + nome + sair) e abas conforme o tipo, e chama o módulo do perfil. Rotas: `#entrar`, `#cadastro-tipo`, `#t/vagas`, `#t/minhas`, `#t/perfil`, `#c/vagas`, `#c/nova`, `#c/perfil`, `#a/disputas`, `#a/pagamentos`, `#a/usuarios`. Sem cadastro completo → manda para a aba perfil do tipo.
- Interface de cada módulo de perfil: `export async function render(rota, root, ctx)` onde `rota` é a parte após `#t/`, `#c/` ou `#a/`; `root` é o elemento onde desenhar; `ctx = { sb, rpc, user, perfil: {tipo, dados}, ui, go(hash), refresh() }`. `export const abas = [['vagas','Minhas vagas'], ...]` para o app.js montar as abas.
- CSS compartilhado (em `css/style.css`, pelo agente TRABALHADOR): classes do protótipo (`.btn`, `.btn.ghost`, `.btn.dark`, `.btn.full`, `.brow`, `.item`, `.ih`, `.tag`, `.note`, `.chips`, `.chip`, `.days`, `.day`, `.form`, `.row2`, `.err`, `.stats`, `.stat`, `.cand`, `.cb`, `.plans`, `.plan`, `.pbar`, `.kv`, `.price`, `.mut`, `.small`, `.warn`, `.empty`, tabelas com `.stack`). O agente CONTRATANTE usa só essas classes (pode adicionar estilo inline pontual).
