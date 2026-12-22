// Fails a deployment build when its environment variables are missing or unsafe.
// Prints variable names only, never values. `next build` alone succeeds with nothing configured.
// Local use: node --env-file=.env.local scripts/check-env.mjs
const env = process.env, errors = [], warnings = [];
const get = (name) => (env[name] ?? "").trim();

/** Which kind of Supabase key this is, without revealing it. */
function keyKind(value) {
  if (value.startsWith("sb_publishable_")) return "public";
  if (value.startsWith("sb_secret_")) return "secret";
  try {
    const role = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString()).role;
    return role === "anon" ? "public" : role === "service_role" ? "secret" : "unknown";
  } catch {
    return "unknown";
  }
}

const url = get("NEXT_PUBLIC_SUPABASE_URL"), anon = get("NEXT_PUBLIC_SUPABASE_ANON_KEY");
if (!url) errors.push("NEXT_PUBLIC_SUPABASE_URL is missing");
else if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url)) errors.push("NEXT_PUBLIC_SUPABASE_URL is not a hosted Supabase project URL");
if (!anon) errors.push("NEXT_PUBLIC_SUPABASE_ANON_KEY is missing");
else if (keyKind(anon) !== "public") errors.push("NEXT_PUBLIC_SUPABASE_ANON_KEY is not a publishable or anon key");

if (get("NEXT_PUBLIC_CF_DEMO")) errors.push("NEXT_PUBLIC_CF_DEMO must not be set: demo mode shows sample data and skips sign-in");
for (const name of Object.keys(env)) {
  if (name.startsWith("NEXT_PUBLIC_") && name !== "NEXT_PUBLIC_SUPABASE_ANON_KEY" &&
    (/SERVICE_ROLE|SECRET|COHERE|OPENAI/.test(name) || keyKind(get(name)) === "secret")) {
    errors.push(`${name} would expose a server secret to browsers`);
  }
}

const service = get("SUPABASE_SERVICE_ROLE_KEY"), provider = get("COHERE_API_KEY") || get("OPENAI_API_KEY");
if (service && keyKind(service) !== "secret") errors.push("SUPABASE_SERVICE_ROLE_KEY is not a secret or service_role key");
const ai = get("CF_AI_MATCHING");
if (ai && ai !== "on") errors.push("CF_AI_MATCHING must be exactly \"on\", or empty to keep AI matching off");
if (ai && (!provider || !service)) warnings.push("CF_AI_MATCHING is on, but a provider key or SUPABASE_SERVICE_ROLE_KEY is missing, so matching stays on rules");
if (!ai && provider && service) warnings.push("AI keys are set, but CF_AI_MATCHING is not on, so matching stays on rules");
if (provider && !service) warnings.push("An AI provider key is set without SUPABASE_SERVICE_ROLE_KEY, so matching stays on rules");
if (service && !provider) warnings.push("SUPABASE_SERVICE_ROLE_KEY is set without an AI provider key. Remove it until AI matching is connected");

for (const message of warnings) console.warn(`warning: ${message}`);
for (const message of errors) console.error(`error: ${message}`);
if (errors.length) process.exit(1);
console.log("Environment check passed.");
