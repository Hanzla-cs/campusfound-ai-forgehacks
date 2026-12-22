import type { EligibleItem, MatchingEngine } from "../contract";
import type { EvalCaseKind, EvalSplit, MatchingEvalCase } from "./fixtures";

export interface CaseEvaluationOutcome {
  caseId: string;
  kind: EvalCaseKind;
  expectedItemId: string | null;
  state: "matched" | "no_match" | "unavailable";
  method: string;
  version: string;
  returnedIds: string[];
  topScore: number | null;
  top1Hit: boolean | null;
  top3Hit: boolean | null;
  falseSuggestion: boolean | null;
  latencyMs: number;
}

export interface KindBreakdown {
  total: number;
  passed: number;
}

export interface EvaluationSummary {
  label: string;
  split: EvalSplit;
  totalCases: number;
  positiveCases: number;
  negativeCases: number;
  /** Negative cases that got an answer. An outage is not a correct rejection. */
  answeredNegativeCases: number;
  /** Cases a provider actually scored. The rest were settled by gates or rules. */
  aiScoredCases: number;
  antiFishingCases: number;
  top1Hits: number;
  top3Hits: number;
  top1Recall: number;
  top3Recall: number;
  falseSuggestions: number;
  falseSuggestionRate: number;
  antiFishingBlocked: number;
  antiFishingBlockRate: number;
  unavailableCount: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  methodsObserved: string[];
  versionsObserved: string[];
  byKind: Partial<Record<EvalCaseKind, KindBreakdown>>;
  outcomes: CaseEvaluationOutcome[];
}

export async function evaluateEngine(params: {
  label: string;
  split: EvalSplit;
  engine: MatchingEngine;
  inventory: readonly EligibleItem[];
  cases: readonly MatchingEvalCase[];
  /** Wait between cases, outside the timed part, to stay under a provider's rate limit. */
  pauseMs?: number;
}): Promise<EvaluationSummary> {
  const outcomes: CaseEvaluationOutcome[] = [];
  const methods = new Set<string>();
  const versions = new Set<string>();
  const latencies: number[] = [];
  const byKind: Partial<Record<EvalCaseKind, KindBreakdown>> = {};

  let positiveCases = 0;
  let negativeCases = 0;
  let antiFishingCases = 0;
  let top1Hits = 0;
  let top3Hits = 0;
  let falseSuggestions = 0;
  let antiFishingBlocked = 0;
  let unavailableCount = 0;
  let answeredNegativeCases = 0;
  let aiScoredCases = 0;

  for (const testCase of params.cases) {
    if (params.pauseMs) await new Promise((done) => setTimeout(done, params.pauseMs));
    const start = performance.now();
    const res = await params.engine.rank({
      lost: testCase.lost,
      candidates: params.inventory,
    });
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    latencies.push(latencyMs);

    const returnedIds = res.candidates.map((c) => c.id);
    const method = res.state === "unavailable" ? "unavailable" : res.method;
    const version = res.state === "unavailable" ? "unavailable" : res.version;
    methods.add(method);
    versions.add(version);

    if (res.state === "unavailable") {
      unavailableCount += 1;
    } else if (res.method !== "rules_only") {
      aiScoredCases += 1;
    }

    let top1Hit: boolean | null = null;
    let top3Hit: boolean | null = null;
    let falseSuggestion: boolean | null = null;
    let passed = false;

    if (testCase.expectedItemId !== null) {
      positiveCases += 1;
      top1Hit = returnedIds[0] === testCase.expectedItemId;
      top3Hit = returnedIds.includes(testCase.expectedItemId);
      if (top1Hit) top1Hits += 1;
      if (top3Hit) top3Hits += 1;
      passed = top1Hit;
    } else {
      negativeCases += 1;
      if (res.state !== "unavailable") {
        answeredNegativeCases += 1;
        falseSuggestion = returnedIds.length > 0;
      }
      if (falseSuggestion) falseSuggestions += 1;
      if (testCase.kind === "anti_fishing") {
        antiFishingCases += 1;
        if (falseSuggestion === false) antiFishingBlocked += 1;
      }
      passed = falseSuggestion === false;
    }

    const bucket = byKind[testCase.kind] ?? { total: 0, passed: 0 };
    bucket.total += 1;
    if (passed) bucket.passed += 1;
    byKind[testCase.kind] = bucket;

    outcomes.push({
      caseId: testCase.id,
      kind: testCase.kind,
      expectedItemId: testCase.expectedItemId,
      state: res.state,
      method,
      version,
      returnedIds,
      topScore: res.candidates[0]?.score ?? null,
      top1Hit,
      top3Hit,
      falseSuggestion,
      latencyMs,
    });
  }

  const sortedLatencies = [...latencies].sort((a, b) => a - b);
  const avgLatencyMs =
    latencies.length === 0
      ? 0
      : Math.round((latencies.reduce((a, b) => a + b, 0) / latencies.length) * 100) / 100;
  const p95Index = Math.min(
    sortedLatencies.length - 1,
    Math.max(0, Math.ceil(sortedLatencies.length * 0.95) - 1),
  );
  const p95LatencyMs = sortedLatencies[p95Index] ?? 0;

  return {
    label: params.label,
    split: params.split,
    totalCases: params.cases.length,
    positiveCases,
    negativeCases,
    answeredNegativeCases,
    aiScoredCases,
    antiFishingCases,
    top1Hits,
    top3Hits,
    top1Recall: positiveCases === 0 ? 0 : roundRatio(top1Hits / positiveCases),
    top3Recall: positiveCases === 0 ? 0 : roundRatio(top3Hits / positiveCases),
    falseSuggestions,
    falseSuggestionRate:
      answeredNegativeCases === 0 ? 0 : roundRatio(falseSuggestions / answeredNegativeCases),
    antiFishingBlocked,
    antiFishingBlockRate:
      antiFishingCases === 0 ? 1 : roundRatio(antiFishingBlocked / antiFishingCases),
    unavailableCount,
    avgLatencyMs,
    p95LatencyMs,
    methodsObserved: [...methods],
    versionsObserved: [...versions],
    byKind,
    outcomes,
  };
}

function roundRatio(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function formatSummaryMarkdown(summaries: readonly EvaluationSummary[]): string {
  const lines: string[] = [
    "| Engine | Split | Method(s) | Top-1 Recall | Top-3 Recall | False Sugg. Rate | Anti-Fishing Blocked | AI-Scored | Unavailable | Avg Latency | P95 Latency |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const s of summaries) {
    lines.push(
      `| ${s.label} | ${s.split} (${s.totalCases}) | ${s.methodsObserved.join(", ")} | ${s.top1Hits}/${s.positiveCases} (${pct(s.top1Recall)}) | ${s.top3Hits}/${s.positiveCases} (${pct(s.top3Recall)}) | ${s.falseSuggestions}/${s.answeredNegativeCases} (${pct(s.falseSuggestionRate)}) | ${s.antiFishingBlocked}/${s.antiFishingCases} (${pct(s.antiFishingBlockRate)}) | ${s.aiScoredCases}/${s.totalCases} | ${s.unavailableCount} | ${s.avgLatencyMs} ms | ${s.p95LatencyMs} ms |`,
    );
  }
  return lines.join("\n");
}

export function formatKindBreakdownMarkdown(summary: EvaluationSummary): string {
  const lines: string[] = [
    `### Per-Case-Type Breakdown — ${summary.label} (${summary.split})`,
    "| Case Kind | Passed / Total | Rate |",
    "| --- | --- | --- |",
  ];
  for (const [kind, stats] of Object.entries(summary.byKind)) {
    if (!stats) continue;
    lines.push(`| ${kind} | ${stats.passed}/${stats.total} | ${pct(stats.passed / stats.total)} |`);
  }
  return lines.join("\n");
}

function pct(ratio: number): string {
  return `${Math.round(ratio * 1000) / 10}%`;
}
