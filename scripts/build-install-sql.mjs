// Regenerates supabase/install.sql: every file in supabase/migrations/,
// concatenated in name order, so a fresh Supabase project can be set up
// with a single paste into the SQL Editor.
//
// Run after adding a migration:  npm run db:bundle
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = "supabase/migrations";
const out = "supabase/install.sql";
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

let sql = `-- ============================================================
-- AutomatiZap: instalação completa do banco (${files.length} migrations)
--
-- Uso: num projeto Supabase NOVO, abra o SQL Editor, cole este
-- arquivo inteiro e clique em Run. Rode uma única vez.
--
-- Arquivo gerado: é a concatenação, em ordem, de
-- supabase/migrations/*.sql (${files[0]} até ${files[files.length - 1]}).
-- Não edite aqui. Para mudar o banco, crie uma nova migration e
-- rode: npm run db:bundle
-- ============================================================
`;

for (const f of files) {
  let body = readFileSync(join(dir, f), "utf8")
    .replace(/^﻿/, "")
    .replace(/\r\n/g, "\n");
  if (!body.endsWith("\n")) body += "\n";
  sql += `\n\n-- ============================================================\n-- ${f}\n-- ============================================================\n\n${body}`;
}

writeFileSync(out, sql);
console.log(`${out}: ${files.length} migrations`);
