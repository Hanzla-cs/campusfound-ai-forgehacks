import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { MatchingEngine, MatchingRequest, MatchingResult } from "../src/features/matching/contract";
import { runAiMatch, type MatchRpc } from "../src/lib/matching/run";

// Stub engine and stub database: these check the wiring, not the accuracy of any AI provider.
const scope = { institutionId: "11111111-1111-4111-8111-111111111111", reportId: "22222222-2222-4222-8222-222222222222", studentId: "33333333-3333-4333-8333-333333333333" };
const wallet = "44444444-4444-4444-8444-444444444444";
const row = { category: "wallets", description: "Black leather wallet with a brass snap", color: "black", location_id: null, occurred_at: "2026-12-20T16:00:00+00:00" };
const candidate = { id: wallet, rank: 1, score: 0.99, description: row.description, category: "wallets" as const, color: "black", locationLabel: null, reasons: ["Similar photo"], method: "multimodal" as const, version: "stub-1" };
const matched: MatchingResult = { state: "matched", method: "multimodal", version: "stub-1", candidates: [candidate] };

function setup(answer: MatchingResult | Error, options: { items?: unknown[]; storeError?: string; contextError?: string } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const seen: MatchingRequest[] = [];
  const engine: MatchingEngine = { rank: async (request) => { seen.push(request); if (answer instanceof Error) throw answer; return answer; } };
  const rpc: MatchRpc = async (name, args) => {
    calls.push({ name, args });
    if (name === "cf_store_ai_matches") return { data: 1, error: options.storeError ? { code: options.storeError } : null };
    return { data: { report: { ...row, owner_id: "leak" }, items: options.items ?? [{ ...row, id: wallet, status: "available", private_evidence: "leak" }] },
      error: options.contextError ? { code: options.contextError } : null };
  };
  return { calls, seen, run: () => runAiMatch(engine, rpc, scope) };
}

test("AI candidates are stored through the server RPC and labeled", async () => {
  const { calls, seen, run } = setup(matched);
  assert.deepEqual(await run(), { state: "matched", method: "multimodal", version: "stub-1" });
  assert.deepEqual(calls.map(({ name }) => name), ["cf_ai_match_context", "cf_store_ai_matches"]);
  assert.deepEqual(calls[1].args.p_candidates, [{ found_item_id: wallet, score: 0.99, reasons: ["Similar photo"] }]);
  assert.ok(!JSON.stringify(seen).includes("leak"), "only public features reach the engine");
  assert.ok(!JSON.stringify(seen).includes(scope.studentId));
});

test("contradictory photo and description stores no suggestion and nothing else happens", async () => {
  const fixture = JSON.parse(await readFile("tests/fixtures/multimodal-contradiction.json", "utf8"));
  const { calls, run } = setup({ state: fixture.expected.state, candidates: [], method: "multimodal", version: "stub-1" });
  assert.equal((await run())?.state, "no_match");
  assert.deepEqual(calls[1].args.p_candidates, fixture.expected.candidates);
  assert.equal(calls.length, 2);
});

test("every unusable AI outcome falls back to the rules matcher", async () => {
  const cases = [
    setup(new Error("provider down")),
    setup({ state: "unavailable", candidates: [], message: "down" }),
    setup({ state: "no_match", candidates: [], method: "rules_only", version: "rules-v1" }),
    setup(matched, { storeError: "22023" }),
    setup(matched, { contextError: "42501" }),
  ];
  for (const { run } of cases) assert.equal(await run(), null);
});

test("no eligible items means the provider is never called", async () => {
  const { seen, run } = setup(matched, { items: [] });
  assert.equal(await run(), null);
  assert.equal(seen.length, 0);
});
