# Se precisar usar python você aciona com o comando python e não python3

# Sobre o App
Esse app é real e está em produção com clientes (pessoas) reais, então temos que fazer tudo de forma certa e profissional de acordo com o mundo real em todas as funcionalidades do sistema.

# Regras
1. Git só quando o usuário pedir explicitamente (commit, push, merge, tag). Nunca por iniciativa própria.
   - Fluxo de branches: `develop` = desenvolvimento do dia a dia; `main` = só versões estáveis. Cada versão ganha uma tag `vX.Y.Z`, uma entrada no `CHANGELOG.md` (com as migrations novas) e uma GitHub Release.
   - Ao lançar uma versão: atualizar o CHANGELOG, rodar `npm run db:bundle` se houver migration nova, fazer merge `develop → main`, criar e enviar a tag, e voltar para `develop`.
2. Supabase: Claude pode aplicar migrations no banco usando a `SUPABASE_DB_URL` do `.env.local`.
   - Até a `v1.0.0` ser publicada: mudanças de banco entram direto no baseline (`001`–`007`, no arquivo do assunto certo), que representa o banco "criado do zero". Aplique no banco só o trecho novo e rode `npm run db:bundle`.
   - Depois da `v1.0.0`: toda mudança vira uma nova migration numerada (`008_...`). Nunca edite uma que já existe nem rode SQL solto fora de uma migration. Aplique só a migration nova e rode `npm run db:bundle`.
   - Funções `SECURITY DEFINER` chamadas só pelo servidor ficam restritas ao `service_role` (REVOKE de `PUBLIC, anon, authenticated`).
   - Aplique a migration antes de subir o código que depende dela.
   - Qualquer coisa que apague ou altere dados existentes (DROP, DELETE, TRUNCATE, UPDATE em massa) precisa de confirmação do usuário antes.


Regra Geral: Ainda não existe ninguém usando o sistema, então não se preocupe com isso. Estamos em desenvolvimento puro.