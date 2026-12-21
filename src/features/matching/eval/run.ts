import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { VectorCache } from "../cache";
import { CampusFoundMatchingEngine } from "../engine";
import {
  CachedEmbeddingProvider,
  CohereEmbedV4Provider,
  OpenAIEmbeddingProvider,
  ProviderError,
  type EmbeddingProvider,
} from "../providers";
import {
  DEV_CASES,
  DEV_INVENTORY,
  EVAL_LOCATION_LABELS,
  HELD_OUT_CASES,
  HELD_OUT_INVENTORY,
} from "./fixtures";
import {
  evaluateEngine,
  formatKindBreakdownMarkdown,
  formatSummaryMarkdown,
  type EvaluationSummary,
} from "./metrics";

function loadDotEnvLocal(): void {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  const content = readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key] && val) {
      process.env[key] = val;
    }
  }
}

async function smokeCheckProvider(provider: EmbeddingProvider): Promise<boolean> {
  const start = performance.now();
  try {
    const vecs = await provider.embedTexts(
      ["Silver over-ear wireless headphones in a soft case"],
      "search_query",
    );
    const ms = Math.round((performance.now() - start) * 100) / 100;
    const ok = vecs.length === 1 && vecs[0].length === provider.dimension;
    console.log(
      `[provider-check] ${provider.name} (${provider.model}, ${provider.dimension}d): ${ok ? "PASS" : "FAIL"} (${ms} ms)`,
    );
    return ok;
  } catch (err) {
    const ms = Math.round((performance.now() - start) * 100) / 100;
    const code = err instanceof ProviderError ? err.code : "UNKNOWN";
    console.log(
      `[provider-check] ${provider.name} (${provider.model}): FAIL [${code}] (${ms} ms)`,
    );
    return false;
  }
}

async function runSplit(
  split: "dev" | "held_out",
  liveProviders: ReadonlyArray<{ label: string; provider: EmbeddingProvider }>,
): Promise<EvaluationSummary[]> {
  const inventory = split === "dev" ? DEV_INVENTORY : HELD_OUT_INVENTORY;
  const cases = split === "dev" ? DEV_CASES : HELD_OUT_CASES;
  const summaries: EvaluationSummary[] = [];

  const rulesEngine = new CampusFoundMatchingEngine({
    providers: [],
    allowRulesFallback: true,
    locationLabels: EVAL_LOCATION_LABELS,
  });
  summaries.push(
    await evaluateEngine({
      label: "Rules baseline",
      split,
      engine: rulesEngine,
      inventory,
      cases,
    }),
  );

  for (const { label, provider } of liveProviders) {
    const engine = new CampusFoundMatchingEngine({
      providers: [provider],
      allowRulesFallback: false,
      locationLabels: EVAL_LOCATION_LABELS,
    });
    summaries.push(
      await evaluateEngine({
        label,
        split,
        engine,
        inventory,
        cases,
      }),
    );
  }

  return summaries;
}

async function main(): Promise<void> {
  loadDotEnvLocal();
  const args = new Set(process.argv.slice(2));
  const splitArg =
    process.argv.find((a) => a.startsWith("--split="))?.split("=")[1] ?? "held_out";
  const outputJson = args.has("--json");
  const splits: Array<"dev" | "held_out"> =
    splitArg === "all" ? ["dev", "held_out"] : splitArg === "dev" ? ["dev"] : ["held_out"];

  const liveProviders: Array<{ label: string; provider: EmbeddingProvider }> = [];

  const cohereKey = (process.env.COHERE_API_KEY ?? "").trim();
  if (cohereKey) {
    const cohere = new CachedEmbeddingProvider(
      new CohereEmbedV4Provider({ apiKey: cohereKey }),
      new VectorCache(500),
    );
    if (await smokeCheckProvider(cohere)) {
      liveProviders.push({ label: "Cohere Embed v4.0", provider: cohere });
    }
  } else if (!outputJson) {
    console.log("[provider-check] COHERE_API_KEY not set — skipping live Cohere evaluation.");
  }

  const openaiKey = (process.env.OPENAI_API_KEY ?? "").trim();
  if (openaiKey) {
    const openai = new CachedEmbeddingProvider(
      new OpenAIEmbeddingProvider({ apiKey: openaiKey }),
      new VectorCache(500),
    );
    if (await smokeCheckProvider(openai)) {
      liveProviders.push({ label: "OpenAI text-embedding-3-small", provider: openai });
    }
  } else if (!outputJson) {
    console.log("[provider-check] OPENAI_API_KEY not set — skipping live OpenAI evaluation.");
  }

  const allSummaries: EvaluationSummary[] = [];
  for (const split of splits) {
    allSummaries.push(...(await runSplit(split, liveProviders)));
  }

  if (outputJson) {
    console.log(JSON.stringify({ generatedAt: new Date().toISOString(), summaries: allSummaries }, null, 2));
    return;
  }

  console.log("\n=== Synthetic Matching Evaluation ===");
  console.log(formatSummaryMarkdown(allSummaries));
  for (const summary of allSummaries) {
    console.log(`\n${formatKindBreakdownMarkdown(summary)}`);
  }
  console.log(
    "\nLimitations: Synthetic text fixtures only; similarity scores are not ownership probabilities. Visual multimodal evaluation requires independent paired photos.",
  );
}

main().catch((err) => {
  console.error("Evaluation failed:", err instanceof Error ? err.message : "unknown error");
  process.exitCode = 1;
});
