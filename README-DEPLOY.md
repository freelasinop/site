# Como colocar o freelaSinop no ar

Passo a passo para publicar o site em **freelasinop.com.br**. Siga na ordem. Cada etapa diz onde clicar e o que copiar.

> **Regra de ouro:** chaves e senhas (service role key, Access Token e assinatura secreta do Mercado Pago) **nunca** vão para o chat, e-mail ou WhatsApp. Elas são coladas só nos painéis indicados abaixo. A única chave que pode ficar no código é a **anon key** do Supabase, porque ela é pública por natureza.

---

## 1. Supabase (banco de dados, login e fotos)

1. Entre em **supabase.com** → **Start your project** → entre com a conta do GitHub.
2. **New project**:
   - Name: `freelasinop`
   - Database password: crie uma senha forte e guarde no seu gerenciador de senhas.
   - Region: **South America (São Paulo)**.
   - Clique em **Create new project** e espere uns 2 minutos.
3. Rodar o banco: menu lateral **SQL Editor** → **New query** → abra o arquivo `supabase/schema.sql` do projeto, copie **todo** o conteúdo, cole e clique em **Run**. Deve aparecer "Success".
4. Login por e-mail: menu **Authentication** → **Sign In / Providers** → **Email**: deixe ligado e com **Confirm email** ativado.
5. Endereço do site: **Authentication** → **URL Configuration**:
   - **Site URL:** `https://freelasinop.com.br`
   - **Redirect URLs** (clique em *Add URL* para cada uma):
     - `https://freelasinop.com.br/**`
     - `https://www.freelasinop.com.br/**`
     - `https://*.vercel.app/**` (para testar antes do domínio funcionar)
6. Copie os dados públicos: **Project Settings** (engrenagem) → **API** (ou **Data API** / **API Keys**):
   - **Project URL** (algo como `https://abcd1234.supabase.co`)
   - **anon public key** (começa com `eyJ...` ou `sb_publishable_...`)
   - Esses dois vão nas variáveis de ambiente do Vercel (`SUPABASE_URL` e `SUPABASE_ANON_KEY`), não no código.
7. Ainda nessa tela, localize a **service_role key** (secreta). **Não copie para o código.** Ela vai só no Vercel (passo 3).

### Virar administradora (moderação)

Depois que o site estiver no ar, crie sua conta normalmente pelo site com o seu e-mail. Em seguida, no **SQL Editor** do Supabase, rode (troque o e-mail):

```sql
insert into public.profiles (id, tipo)
select id, 'admin' from auth.users where email = 'SEU-EMAIL@exemplo.com'
on conflict (id) do update set tipo = 'admin';
```

Saia e entre de novo no site: aparecem as abas de Moderação (disputas, pagamentos e usuários).

---

## 2. GitHub (onde o código fica guardado)

1. Entre em **github.com** → **New repository** → nome `freelasinop` → **Private** → **Create repository**.
2. Envie todos os arquivos do projeto para esse repositório (o Claude pode fazer isso por você quando o repositório estiver conectado à conversa). Confira que aparecem: `index.html`, `app.html`, pastas `js`, `css`, `api`, `legal`, `supabase` e o arquivo `vercel.json`.

---

## 3. Vercel (hospedagem do site)

1. Entre em **vercel.com** → entre com a conta do GitHub.
2. Plano: para uso comercial é preciso o **Pro** (US$ 20/mês). Você pode testar no gratuito e mudar antes de abrir ao público.
3. **Add New… → Project** → escolha o repositório `freelasinop` → **Import**.
   - Framework Preset: **Other**.
   - Build Command: deixe vazio. Output Directory: deixe vazio (raiz).
4. Antes de clicar em Deploy, abra **Environment Variables** e cadastre:

| Nome | Onde encontrar | Obrigatória? |
| --- | --- | --- |
| `SUPABASE_URL` | Supabase → Project Settings → API → Project URL | Sim |
| `SUPABASE_ANON_KEY` | Supabase → Project Settings → API Keys → anon public | Sim |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API → service_role (secreta) | Sim |
| `PIX_CHAVE_MANUAL` | Sua chave PIX que vai receber os pagamentos enquanto o Mercado Pago não estiver ligado (CNPJ, e-mail ou chave aleatória) | Sim, até ativar o Mercado Pago |
| `PIX_NOME` | Nome que aparece no QR Code do PIX manual (até 25 letras, ex.: `FREELA SINOP`) | Não (padrão FREELASINOP) |
| `PIX_CIDADE` | Cidade do recebedor no QR Code (ex.: `SINOP`) | Não (padrão SINOP) |
| `MP_ACCESS_TOKEN` | Mercado Pago → Suas integrações → sua aplicação → Credenciais de produção → **Access Token** (passo 5) | Só quando ativar o Mercado Pago |
| `MP_PUBLIC_KEY` | Mesma tela → **Public Key** (começa com `APP_USR-`, é pública) | Para o cartão no site, sem conta no Mercado Pago |
| `MP_WEBHOOK_SECRET` | Mercado Pago → sua aplicação → Webhooks → **Assinatura secreta** (aparece depois de salvar o webhook) | Junto com o Access Token |

5. Clique em **Deploy**. Em 1 minuto o site fica no ar num endereço `freelasinop-xxxx.vercel.app`. Teste por ele primeiro.

> Toda vez que mudar uma variável de ambiente, vá em **Deployments** → no último → **⋯** → **Redeploy** para valer.

---

## 4. Domínio freelasinop.com.br

1. No Vercel: projeto → **Settings** → **Domains** → adicione `freelasinop.com.br` e depois `www.freelasinop.com.br`.
2. O Vercel mostra os registros de DNS que precisam ser criados. Normalmente:
   - para `freelasinop.com.br`: um registro **A** apontando para um IP;
   - para `www`: um registro **CNAME** apontando para um endereço do Vercel.
   **Copie exatamente os valores que o Vercel mostrar na sua tela** (eles podem ser diferentes de tutoriais antigos).
3. No **registro.br**: entre na sua conta → clique em `freelasinop.com.br` → **DNS** → **Configurar zona DNS** (ou **Modo avançado** / **Editar zona**). Se pedir para trocar os servidores DNS para os do Registro.br, aceite e aguarde a ativação.
4. Clique em **Nova entrada** e crie:
   - Tipo **A**, nome vazio (raiz), valor = IP que o Vercel mostrou.
   - Tipo **CNAME**, nome `www`, valor = endereço que o Vercel mostrou.
5. Salve. A propagação pode levar de alguns minutos a algumas horas. Quando o Vercel mostrar "Valid Configuration" nos dois domínios, o site já abre em https://freelasinop.com.br (o cadeado/HTTPS é automático).

---

## 5. Mercado Pago (cobrança automática)

Enquanto o Mercado Pago não estiver ligado, o site funciona no **modo PIX manual**: quem paga vê a sua chave PIX e o valor; quando o dinheiro cair, você entra em **Moderação → Pagamentos** (ou **Moderação → Profissionais**, para anúncios) e clica em **Confirmar**.

Com o Mercado Pago ligado:
- contatos e plano do contratante: PIX gerado pelo Mercado Pago (0,99%), liberado sozinho quando cai;
- anúncio do profissional: cartão com renovação automática (assinatura do Mercado Pago) ou PIX do período (1 mês ou 1 ano).

Para ativar:

1. Abra a **Conta Negócio** no Mercado Pago (com o CNPJ da plataforma, se tiver) e cadastre uma **chave PIX** na conta (sem ela o PIX não é gerado).
2. Em **mercadopago.com.br/developers** → **Suas integrações** → **Criar aplicação** (nome: freelaSinop; tipo: pagamentos online; produto: Checkout Transparente / API de pagamentos e Assinaturas).
3. Na aplicação → **Credenciais de produção** → copie o **Access Token** (começa com `APP_USR-`) e cole no Vercel em `MP_ACCESS_TOKEN`. Ele é secreto: não mande por chat.
   Na mesma tela, copie a **Public Key** e cole em `MP_PUBLIC_KEY`: ela abre os campos do cartão dentro do site (o cliente não precisa de conta no Mercado Pago). Sem ela, o cartão abre a página do Mercado Pago, que pede login.
4. Na aplicação → **Webhooks** → **Configurar notificações** → modo **Produção**:
   - URL: `https://www.freelasinop.com.br/api/mp-webhook`
   - Eventos: **Pagamentos** e **Planos e assinaturas** (assinaturas, pagamentos de assinaturas).
   - Salve, clique em **Revelar** a **assinatura secreta** e cole no Vercel em `MP_WEBHOOK_SECRET`.
5. Faça **Redeploy** no Vercel. Teste com uma liberação de contato de valor real pequeno e confira que o contato libera sozinho.

---

## 6. Checklist antes de abrir ao público

- [ ] Variáveis `SUPABASE_URL` e `SUPABASE_ANON_KEY` preenchidas no Vercel.
- [ ] Criar uma conta de **trabalhador** de teste: cadastro com foto, CPF válido, apresentação; marcar dias e ver vagas.
- [ ] Criar uma conta de **contratante** de teste (outro e-mail): cadastro com CNPJ ou CPF; publicar uma vaga.
- [ ] Trabalhador se candidata → contratante vê o candidato sem CPF e sem endereço.
- [ ] Contratante libera contato: aparece R$ 10 no primeiro; pagamento manual aparece em Moderação → Pagamentos; ao confirmar, o WhatsApp aparece para o contratante.
- [ ] Trabalhador confirma presença e faz check-in pelo celular (aceitar o pedido de localização).
- [ ] Contratante marca presença → os dois avaliam.
- [ ] Contratante marca falta numa diária de teste → trabalhador contesta → disputa aparece em Moderação → resolver.
- [ ] Assinar o Plano Mensal (R$ 200) e confirmar o pagamento: próximos contatos aparecem como "incluso no plano".
- [ ] Abrir pelo celular (Android e iPhone): site, login, cadastro, foto e check-in.
- [ ] Links de Termos e Privacidade funcionando no rodapé.
- [ ] Trocar os links de Instagram e WhatsApp da página inicial (`index.html`, procure por `link-insta` e `link-whats`) pelos endereços reais.
- [ ] No Supabase → **Database** → **Backups**: conferir que os backups diários estão ativos (plano Pro).
- [ ] Apagar as contas e vagas de teste antes de divulgar.
