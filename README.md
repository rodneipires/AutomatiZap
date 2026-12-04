# AutomatiZap

**Agentes de IA que atendem, qualificam e vendem no WhatsApp, dentro de um CRM open source rodando no seu servidor. Sem mensalidade, sem funcionalidade travada, seus dados com você.**

O AutomatiZap é um CRM completo para a **API oficial do WhatsApp Business (Cloud API da Meta com Coexistência)**. Ele junta caixa de entrada da equipe, funil de vendas, campanhas, agendamentos, automações e agentes de IA numa única aplicação que você instala na sua própria infraestrutura.

![Caixa de entrada do AutomatiZap](docs/images/inbox.webp)

**🎥 [Vídeo de instalação](https://rodneipires.com.br/automatizap)** · [Funcionalidades](#funcionalidades) · [Stack](#stack) · [Instalação local](#instalação-local) · [Deploy em produção](#deploy-em-produção) · [Atualizando](#atualizando) · [Conectar o WhatsApp](#conectar-o-whatsapp) · [API pública](#api-pública) · [Licença](#licença)

---

## Por que o AutomatiZap

- **Seu servidor, seus dados.** As conversas, os contatos e a base de conhecimento ficam no seu banco Supabase, não no de um fornecedor.
- **Sem mensalidade por usuário.** Você paga só a VPS.
- **Nada travado.** Todas as funcionalidades estão no código. Não existe plano "Pro" escondendo recursos.
- **API oficial.** Usa a Cloud API da Meta, sem gambiarra de WhatsApp Web e sem risco de banimento por automação não oficial.

## Funcionalidades

### Agentes de IA
- Agente que responde sozinho na caixa de entrada usando a **sua base de conhecimento**.
- **Transferência para humano** quando o agente não sabe a resposta.
- **Agenda pela IA:** consulta horários livres, agenda, remarca e cancela os agendamentos do cliente no próprio WhatsApp. Se o horário pedido estiver ocupado, oferece os 3 mais próximos.
- Entende **áudio, imagem e PDF** enviados pelo cliente.
- **Rascunho com IA** para o atendente revisar antes de enviar.
- **Playground** para testar o agente como se você fosse o cliente, antes de ligar no atendimento real.
- Painel de **uso de tokens**.

### Atendimento
- Caixa de entrada compartilhada pela equipe, em tempo real.
- Mídia (imagem, vídeo, áudio, documento), gravação de áudio direto no navegador, reações, edição e exclusão de mensagens.
- Mensagens interativas (botões e listas) e respostas rápidas.
- Presença da equipe (quem está online) e notificações.
- **Agenda** da empresa em visão semanal, com horário de atendimento, duração fixa, bloqueio de horários sobrepostos e **lembrete automático pelo WhatsApp** antes do horário.
- **Tarefas:** quadro kanban pessoal com estágios, prazos, arquivamento e vínculo com contato ou negócio.

### Vendas e relacionamento
- **Contatos** com tags, deduplicação por telefone e preferência de marketing (opt-out).
- **Funis (pipelines)** em kanban com negócios arrastáveis.
- **Campanhas** em massa com templates aprovados pela Meta, com status de entrega por destinatário.
- Gestão de **templates** (criar, enviar para aprovação e sincronizar com a Meta).

### Automação
- **Automações** por gatilho (mensagem recebida, primeira mensagem, palavra-chave, novo contato, tag adicionada, conversa atribuída, resposta de botão) com passos de espera.
- Automações **por tempo** (ex.: X dias após uma data do contato).
- **Fluxos** visuais (editor de nós) para conversas guiadas.

### Equipe e integrações
- Múltiplos usuários por conta com papéis: **Proprietário, Admin, Agente e Visualizador**, e convite por link.
- **API pública REST** (`/api/v1`) com chaves por escopo e **webhooks de saída** para integrar com n8n, Make, Zapier ou o seu próprio sistema.
- Conexão do número pelo **Embedded Signup** da Meta ("Conectar com a Meta").
- Interface em **português e inglês**.

## Stack

| Camada | Tecnologia |
|---|---|
| Aplicação | [Next.js 16](https://nextjs.org) (App Router), React 19, TypeScript |
| Interface | Tailwind CSS 4, shadcn/ui, next-intl |
| Banco, autenticação, arquivos e tempo real | [Supabase](https://supabase.com) (Postgres + pgvector) |
| IA | Google Gemini |
| WhatsApp | Meta WhatsApp Cloud API |
| Deploy | Docker (imagem standalone), pronta para Coolify |

## Requisitos

- **Node.js 24+** (só para rodar local ou fazer o build fora do Docker)
- Um projeto no **[Supabase](https://supabase.com)** (o plano gratuito serve para começar)
- Uma chave da **[Google AI Studio](https://aistudio.google.com/apikey)** (Gemini) para os recursos de IA
- Para enviar e receber mensagens: um **app na Meta for Developers** com o produto WhatsApp e um número conectado (veja [Conectar o WhatsApp](#conectar-o-whatsapp))

## Instalação local

```bash
git clone https://github.com/rodneipires/AutomatiZap.git
cd AutomatiZap
npm install
cp .env.example .env.local   # preencha os valores, veja a seção abaixo
npm run dev
```

Abra `http://localhost:3000` e crie sua conta.

### 1. Banco de dados (Supabase)

Num projeto Supabase **novo**, escolha uma das opções:

- **Mais simples (SQL Editor):** abra o **SQL Editor** do Supabase, cole o conteúdo de [`supabase/install.sql`](supabase/install.sql) e clique em **Run**. Esse arquivo reúne todas as migrations em ordem e deve ser rodado uma única vez.
- **Migration por migration:** os arquivos estão em [`supabase/migrations/`](supabase/migrations) e precisam ser aplicados **em ordem numérica** (`001` → último). Pela linha de comando (com `psql` e a connection string em *Project Settings → Database*):

  ```bash
  for f in supabase/migrations/*.sql; do
    echo "→ $f"
    psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -1 -f "$f" || break
  done
  ```

As migrations criam as tabelas, as políticas de RLS, os buckets de storage, a publicação de realtime e a extensão `vector`. Nada disso precisa ser feito à mão.

Depois, em **Authentication → URL Configuration**, configure:
- **Site URL:** a URL onde o app vai rodar (ex.: `http://localhost:3000` ou `https://crm.seudominio.com`)
- **Redirect URLs:** a mesma URL com `/**` no final

### 2. Variáveis de ambiente

O arquivo [`.env.example`](.env.example) traz todas as variáveis comentadas. As principais:

| Variável | Obrigatória | Para que serve |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Sim | URL do projeto Supabase |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Sim | Chave pública (`sb_publishable_...`) |
| `SUPABASE_SECRET_KEY` | Sim | Chave secreta (`sb_secret_...`), usada só no servidor |
| `ENCRYPTION_KEY` | Sim | 64 caracteres hex para criptografar os tokens do WhatsApp. Gere com `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` e **não troque depois** |
| `GEMINI_API_KEY` | Para IA | Chave do Google AI Studio |
| `NEXT_PUBLIC_SITE_URL` | Recomendada | URL pública do app, sem barra no final |
| `NEXT_PUBLIC_APP_LOCALE` | Não | Idioma padrão: `pt` ou `en` (vazio = `en`) |
| `AUTOMATION_CRON_SECRET` | Para automações | Segredo das rotas de cron (`openssl rand -hex 32`) |
| `META_APP_SECRET` | Para WhatsApp | Valida a assinatura dos webhooks da Meta |
| `META_WEBHOOK_VERIFY_TOKEN` | Para WhatsApp | Token que você inventa e informa na Meta |
| `META_APP_ID` / `NEXT_PUBLIC_META_APP_ID` | Para WhatsApp | ID do app na Meta |
| `NEXT_PUBLIC_META_CONFIG_ID` | Para Embedded Signup | ID da configuração do Login do Facebook para Empresas |

> As variáveis `NEXT_PUBLIC_*` são embutidas no código **no momento do build**. Se mudar alguma em produção, refaça o build.

## Deploy em produção

> **🎥 Prefere ver o passo a passo?** O vídeo da instalação completa no Coolify, do servidor ao WhatsApp conectado, está em **[rodneipires.com.br/automatizap](https://rodneipires.com.br/automatizap)**.

O repositório já vem com um [`Dockerfile`](Dockerfile) que gera uma imagem enxuta (Next.js *standalone*, Node 24, usuário não-root e healthcheck).

### Coolify (recomendado)

1. **New Resource → repositório Git** (este repositório ou o seu fork), branch `main`.
2. **Build Pack:** `Dockerfile` · **Porta:** `3000`.
3. **Domínio:** `https://crm.seudominio.com`. Aponte um registro A do DNS para o IP da VPS. O SSL é emitido automaticamente.
4. **Variáveis de ambiente:**
   - Marque como **Build Variable** todas as `NEXT_PUBLIC_*`.
   - As demais (`SUPABASE_SECRET_KEY`, `ENCRYPTION_KEY`, `GEMINI_API_KEY`, `AUTOMATION_CRON_SECRET`, `META_*`) ficam como variáveis normais de runtime.
5. **Deploy.** Lembre de atualizar a *Site URL* e as *Redirect URLs* no Supabase para o domínio de produção.

### Docker puro

```bash
docker build \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=... \
  --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=... \
  --build-arg NEXT_PUBLIC_SITE_URL=https://crm.seudominio.com \
  --build-arg NEXT_PUBLIC_APP_LOCALE=pt \
  -t automatizap .

docker run -d --name automatizap -p 3000:3000 --env-file .env.production automatizap
```

Coloque um proxy reverso com HTTPS (Caddy, Nginx, Traefik) na frente. **A Meta só envia webhooks para HTTPS.**

### Tarefas agendadas (cron)

Automações com espera, automações por tempo, o encerramento de fluxos abandonados e os lembretes da agenda dependem de quatro rotas, que precisam ser chamadas **a cada 5 minutos** com o header `x-cron-secret`:

| Rota | Função |
|---|---|
| `GET /api/automations/cron` | Retoma automações que estavam em um passo de espera |
| `GET /api/automations/scheduled` | Dispara as automações por tempo |
| `GET /api/flows/cron` | Encerra fluxos abandonados pelo cliente |
| `GET /api/calendar/reminders` | Envia os lembretes de agendamento pelo WhatsApp |

No Coolify, crie quatro **Scheduled Tasks** (`*/5 * * * *`, *Run in a shell* marcado, *Container* em branco), uma por rota:

```bash
wget -q -O /dev/null --header "x-cron-secret: $AUTOMATION_CRON_SECRET" http://127.0.0.1:3000/api/automations/cron
wget -q -O /dev/null --header "x-cron-secret: $AUTOMATION_CRON_SECRET" http://127.0.0.1:3000/api/automations/scheduled
wget -q -O /dev/null --header "x-cron-secret: $AUTOMATION_CRON_SECRET" http://127.0.0.1:3000/api/flows/cron
wget -q -O /dev/null --header "x-cron-secret: $AUTOMATION_CRON_SECRET" http://127.0.0.1:3000/api/calendar/reminders
```

O comando roda dentro do container do app, que já tem a `AUTOMATION_CRON_SECRET`. Para ver a resposta da rota ao testar, troque `-O /dev/null` por `-O -`. Fora do Coolify, qualquer cron do sistema com `curl -H "x-cron-secret: ..."` resolve.

## Atualizando

A branch `main` recebe apenas versões estáveis, e cada versão ganha uma tag (`v1.0.0`, `v1.1.0`...) com nota em [Releases](https://github.com/rodneipires/AutomatiZap/releases) e no [CHANGELOG.md](CHANGELOG.md).

Para atualizar:

1. Leia a nota da versão nova.
2. Se ela listar **migrations novas**, rode cada uma no SQL Editor do Supabase, em ordem, **antes** do deploy. O `install.sql` é só para instalações novas, não rode de novo.
3. No Coolify, clique em **Redeploy**. Se você usa um fork com *Auto Deploy*, basta sincronizar o fork.

## Conectar o WhatsApp

1. Crie um app em [developers.facebook.com](https://developers.facebook.com) e adicione o produto **WhatsApp**.
2. Preencha `META_APP_ID`, `META_APP_SECRET` e `META_WEBHOOK_VERIFY_TOKEN` e faça um novo deploy.
3. Em **WhatsApp → Configuração → Webhook**, informe:
   - **URL de callback:** `https://crm.seudominio.com/api/whatsapp/webhook`
   - **Token de verificação:** o mesmo valor de `META_WEBHOOK_VERIFY_TOKEN`
   - Assine os campos da tabela abaixo (versão da API: a mais recente oferecida pela Meta).

| Campo | O que o sistema faz com ele |
|---|---|
| `messages` | Recebe as mensagens dos clientes (texto, mídia, localização, contatos, reações, botões e listas) e os status de envio (enviada, entregue, lida, falhou) |
| `smb_message_echoes` | **Coexistência:** registra na caixa de entrada as mensagens enviadas pelo app WhatsApp Business no celular |
| `message_template_status_update` | Atualiza o status dos templates (aprovado, rejeitado, pausado, desativado) |
| `message_template_quality_update` | Atualiza a nota de qualidade de cada template |
| `message_template_components_update` | Quando a Meta altera o conteúdo ou a categoria de um template, busca a versão nova e atualiza o sistema na hora, sem precisar sincronizar à mão |
| `phone_number_quality_update` | Atualiza a qualidade e o limite de envio do número em **Configurações → WhatsApp** |
| `user_preferences` | Registra quando o cliente sai ou volta a aceitar mensagens de marketing (opt-out e opt-in) |

Os outros campos (`security`, `smb_app_state_sync`, `standby`, `template_category_update` etc.) podem ficar desligados: o sistema não os usa.
4. No CRM, vá em **Configurações → WhatsApp** e conecte o número, pelo botão *Conectar com a Meta* (Embedded Signup).

## API pública

A API REST em `/api/v1` permite enviar mensagens, gerenciar contatos e conversas, disparar campanhas e receber eventos por webhook. As chaves são criadas em **Configurações → Chaves de API**, com escopos de leitura e escrita.

Documentação completa: [`docs/public-api.md`](docs/public-api.md).

## Desenvolvimento

```bash
npm run dev         # servidor de desenvolvimento
npm run build       # build de produção
npm run lint        # ESLint
npm run typecheck   # checagem de tipos
npm test            # testes (Vitest)
```

## Contribuindo

Issues e pull requests são bem-vindos. O desenvolvimento acontece na branch **`develop`**, então abra o PR contra ela, nunca contra a `main`. Antes de abrir um PR, rode `npm run lint`, `npm run typecheck` e `npm test`. Toda mudança de banco deve vir como uma **nova** migration numerada em `supabase/migrations/`. Nunca edite uma migration que já existe. Depois de criar a migration, rode `npm run db:bundle` para atualizar o `supabase/install.sql`.

## Licença

[MIT](LICENSE). Use, modifique e distribua livremente, inclusive para fins comerciais.
