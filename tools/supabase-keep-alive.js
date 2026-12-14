// Appelle public.keep_alive() pour éviter la mise en pause du projet Supabase
// (plan Free). Lancé par .github/workflows/supabase-keep-alive.yml.
// Usage manuel : node tools/supabase-keep-alive.js
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

// Réutilise la configuration publique du site : une seule source pour l'URL et la clé.
const configPath = path.join(__dirname, "..", "js", "supabase-config.js");
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(configPath, "utf8"), sandbox);
const { url, publishableKey } = sandbox.window.FINASURE_SUPABASE_CONFIG || {};

if (!url || !publishableKey) {
  console.error("Configuration Supabase introuvable dans js/supabase-config.js.");
  process.exit(1);
}

(async () => {
  const response = await fetch(`${url}/rest/v1/rpc/keep_alive`, {
    method: "POST",
    headers: { apikey: publishableKey, "Content-Type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(30000),
  });
  const body = await response.text();
  if (!response.ok) {
    console.error(`Échec de l'appel Supabase (${response.status}) : ${body}`);
    process.exit(1);
  }
  console.log(`Supabase actif. Dernière activité enregistrée : ${body}`);
})().catch((error) => {
  console.error(`Supabase injoignable : ${error.message}`);
  process.exit(1);
});
