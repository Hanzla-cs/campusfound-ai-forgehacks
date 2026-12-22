import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { VectorCache } from "../cache";
import { DEFAULT_THRESHOLDS, type MatchingThresholds } from "../config";
import { CampusFoundMatchingEngine } from "../engine";
import {
  CachedEmbeddingProvider,
  CohereEmbedV4Provider,
  OpenAIEmbeddingProvider,
  type EmbeddingProvider,
} from "../providers";
import {
  DEV_CASES,
  DEV_INVENTORY,
  EVAL_LOCATION_LABELS,
  HELD_OUT_CASES,
  HELD_OUT_INVENTORY,
} from "./fixtures";
import { evaluateEngine, formatSummaryMarkdown, type EvaluationSummary } from "./metrics";

export interface CalibrationCandidate {
  minSemanticSimilarity: number;
  aiMinScore: number;
  devSummary: EvaluationSummary;
}

export interface CalibrationReport {
  provider: string;
  model: string;
  bestThresholds: MatchingThresholds;
  devSummary: EvaluationSummary;
  heldOutSummary: EvaluationSummary;
  gridEvaluated: number;
}

/**
 * Calibrates semantic/AI thresholds strictly on the `dev` split (zero leakage from `held_out`),
 * preferring zero false suggestions first, then highest Top-1 recall, then highest Top-3 recall.
 * Once the best pair is selected, evaluates once on `held_out`.
 */
export async function calibrateProviderThresholds(params: {
  provider: EmbeddingProvider;
  semanticGrid?: readonly number[];
  scoreGrid?: readonly number[];
}): Promise<CalibrationReport> {
  const semanticGrid = params.semanticGrid ?? [0.32, 0.36, 0.38, 0.42, 0.46];
  const scoreGrid = params.scoreGrid ?? [0.44, 0.48, 0.52, 0.56];

  let best: CalibrationCandidate | null = null;
  let gridEvaluated = 0;

  for (const minSemanticSimilarity of semanticGrid) {
    for (const aiMinScore of scoreGrid) {
      gridEvaluated += 1;
      const engine = new CampusFoundMatchingEngine({
        providers: [params.provider],
        allowRulesFallback: false,
        locationLabels: EVAL_LOCATION_LABELS,
        thresholds: {
          ...DEFAULT_THRESHOLDS,
          minSemanticSimilarity,
          aiMinScore,
        },
      });
      const devSummary = await evaluateEngine({
        label: `${params.provider.name} (sem>=${minSemanticSimilarity}, score>=${aiMinScore})`,
        split: "dev",
        engine,
        inventory: DEV_INVENTORY,
        cases: DEV_CASES,
      });

      if (!best || isBetterCandidate(devSummary, best.devSummary)) {
        best = { minSemanticSimilarity, aiMinScore, devSummary };
      }
    }
  }

  const chosen = best!;
  const bestThresholds: MatchingThresholds = {
    ...DEFAULT_THRESHOLDS,
    minSemanticSimilarity: chosen.minSemanticSimilarity,
    aiMinScore: chosen.aiMinScore,
  };

  const finalEngine = new CampusFoundMatchingEngine({
    providers: [params.provider],
    allowRulesFallback: false,
    locationLabels: EVAL_LOCATION_LABELS,
    thresholds: bestThresholds,
  });

  const heldOutSummary = await evaluateEngine({
    label: `${params.provider.name} calibrated`,
    split: "held_out",
    engine: finalEngine,
    inventory: HELD_OUT_INVENTORY,
    cases: HELD_OUT_CASES,
  });

  return {
    provider: params.provider.name,
    model: params.provider.model,
    bestThresholds,
    devSummary: chosen.devSummary,
    heldOutSummary,
    gridEvaluated,
  };
}

function isBetterCandidate(a: EvaluationSummary, b: EvaluationSummary): boolean {
  // 1. Lowest false suggestion rate wins (protect against false claims/fishing)
  if (a.falseSuggestionRate !== b.falseSuggestionRate) {
    return a.falseSuggestionRate < b.falseSuggestionRate;
  }
  // 2. Highest Top-1 recall wins
  if (a.top1Recall !== b.top1Recall) {
    return a.top1Recall > b.top1Recall;
  }
  // 3. Highest Top-3 recall wins
  return a.top3Recall > b.top3Recall;
}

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

async function main(): Promise<void> {
  loadDotEnvLocal();
  const cohereKey = (process.env.COHERE_API_KEY ?? "").trim();
  const openaiKey = (process.env.OPENAI_API_KEY ?? "").trim();

  const provider: EmbeddingProvider | null = cohereKey
    ? new CachedEmbeddingProvider(
        new CohereEmbedV4Provider({ apiKey: cohereKey }),
        new VectorCache(1_000),
      )
    : openaiKey
      ? new CachedEmbeddingProvider(
          new OpenAIEmbeddingProvider({ apiKey: openaiKey }),
          new VectorCache(1_000),
        )
      : null;

  if (!provider) {
    console.error(
      "Calibration requires COHERE_API_KEY or OPENAI_API_KEY in .env.local or environment.",
    );
    process.exitCode = 1;
    return;
  }

  const report = await calibrateProviderThresholds({ provider });
  console.log(
    `\nCalibrated ${report.provider} (${report.model}) over ${report.gridEvaluated} dev threshold pairs:`,
  );
  console.log(JSON.stringify(report.bestThresholds, null, 2));
  console.log("\n" + formatSummaryMarkdown([report.devSummary, report.heldOutSummary]));
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith("calibrate.ts")) {
  main().catch((err) => {
    console.error("Calibration failed:", err instanceof Error ? err.message : "unknown error");
    process.exitCode = 1;
  });
}
