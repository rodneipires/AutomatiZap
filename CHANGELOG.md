# Changelog

Todas as mudanças relevantes do AutomatiZap. Cada versão lista as **migrations novas**, que precisam ser rodadas no SQL Editor do Supabase **antes** do Redeploy.

## [1.0.0] - 2026-12-04

Primeira versão pública.

### Novidades
- **Agentes de IA** que respondem pela base de conhecimento, entendem áudio, imagem e PDF, transferem para um humano e agendam, remarcam e cancelam horários pelo WhatsApp.
- **Caixa de entrada** da equipe em tempo real, com mídia, gravação de áudio, reações, mensagens interativas e respostas rápidas.
- **Agenda** semanal com horário de atendimento e lembrete automático pelo WhatsApp.
- **Tarefas** em kanban pessoal, **contatos** com tags e **funis de vendas** em kanban.
- **Campanhas** com templates aprovados pela Meta e status de entrega por destinatário.
- **Automações** por gatilho e por tempo, e **fluxos** visuais.
- Equipe com papéis, **API pública REST**, webhooks de saída e conexão do número pelo Embedded Signup da Meta.
- Interface em português e inglês.

**Migrations:** instalação nova, rode o `supabase/install.sql` (baseline `001` a `007`) no SQL Editor do Supabase.

<!--
Modelo para as próximas versões:

## [1.1.0] - AAAA-MM-DD

### Novidades
- ...

### Correções
- ...

**Migrations (rodar antes do Redeploy):**
- `008_nome_da_migration.sql`

Sem migrations: escreva "Nenhuma migration nesta versão".
-->
