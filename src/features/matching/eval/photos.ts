import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { Category, SafeDescription, uuid, type MatchInput } from "../../../types/contracts";
import { VectorCache } from "../cache";
import type { EligibleItem } from "../contract";
import { CampusFoundMatchingEngine } from "../engine";
import { CachedEmbeddingProvider, CohereEmbedV4Provider } from "../providers";
import type { MatchingEvalCase } from "./fixtures";
import { createLocalEvalImageResolver } from "./images";
import { evaluateEngine, formatSummaryMarkdown } from "./metrics";

// Live photo evaluation. Usage and the manifest format are in docs/LIVE_AI_VALIDATION.md.
const Item = z.object({
  id: uuid,
  category: Category,
  color: z.string().max(50).nullable(),
  foundDescription: SafeDescription,
  lostDescription: SafeDescription,
  foundPhoto: z.string().min(1),
  lostPhoto: z.string().min(1),
}).strict();
export const PhotoManifest = z.object({ preparedBy: z.string().min(1), items: z.array(Item).min(2) }).strict();
export type PhotoManifest = z.infer<typeof PhotoManifest>;

/**
 * Every item gives two cases: its own second photo must find it, and the same words with another
 * item's photo must find nothing. Color, place and time are identical, so they cannot help.
 */
export function photoCases(manifest: PhotoManifest): { inventory: EligibleItem[]; cases: MatchingEvalCase[] } {
  const features = (item: PhotoManifest["items"][number], description: string, imageRef: string): MatchInput => ({
    category: item.category, description, color: item.color, locationId: null, occurredAt: "2026-12-20T12:00:00Z", imageRef,
  });
  const inventory = manifest.items.map((item) => ({ id: item.id, features: features(item, item.foundDescription, item.foundPhoto) }));
  const cases = manifest.items.flatMap((item, i): MatchingEvalCase[] => {
    const other = manifest.items[(i + 1) % manifest.items.length];
    return [
      { id: `photo-${i + 1}-own`, split: "photos", kind: "photo_match", title: item.lostDescription, lost: features(item, item.lostDescription, item.lostPhoto), expectedItemId: item.id },
      { id: `photo-${i + 1}-unrelated`, split: "photos", kind: "photo_contradiction", title: item.lostDescription, lost: features(item, item.lostDescription, other.lostPhoto), expectedItemId: null },
    ];
  });
  return { inventory, cases };
}

async function main(): Promise<void> {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const file = arg("manifest");
  if (!file) throw new Error("--manifest=<path to photos.json> is required");
  const key = process.env.COHERE_API_KEY?.trim();
  if (!key) throw new Error("COHERE_API_KEY is not set. Run with: node --env-file=.env.local --import tsx ...");
  // A Cohere trial key allows 5 images per minute, a production key 400.
  const perMinute = Number(arg("images-per-minute") ?? 5);
  if (!(perMinute > 0)) throw new Error("--images-per-minute must be a positive number");

  const manifest = PhotoManifest.parse(JSON.parse(readFileSync(file, "utf8")));
  const { inventory, cases } = photoCases(manifest);
  const resolver = createLocalEvalImageResolver(path.dirname(path.resolve(file)));
  const provider = new CachedEmbeddingProvider(new CohereEmbedV4Provider({ apiKey: key }), new VectorCache(1_000));

  // Load every photo first, at the key's pace, so the timed cases below never hit the photo limit.
  const photos = [...new Set(manifest.items.flatMap((item) => [item.foundPhoto, item.lostPhoto]))];
  const photoLatencies: number[] = [];
  for (const [i, ref] of photos.entries()) {
    const image = await resolver(ref);
    if (!image) throw new Error(`Photo missing, too large or not JPEG/PNG/WebP: ${ref}`);
    if (i > 0) await new Promise((done) => setTimeout(done, 60_000 / perMinute));
    const start = performance.now();
    await provider.embedImages([image]);
    photoLatencies.push(Math.round(performance.now() - start));
    console.error(`photo ${i + 1}/${photos.length} ready`);
  }

  const engine = new CampusFoundMatchingEngine({ providers: [provider], imageResolver: resolver, allowRulesFallback: false });
  const textOnly = (input: MatchInput): MatchInput => ({ ...input, imageRef: null });
  const withoutPhotos = {
    inventory: inventory.map((item) => ({ ...item, features: textOnly(item.features) })),
    cases: cases.filter((c) => c.expectedItemId !== null).map((c) => ({ ...c, lost: textOnly(c.lost) })),
  };
  const summaries = [
    await evaluateEngine({ label: "Cohere, text and photos", split: "photos", engine, inventory, cases }),
    await evaluateEngine({ label: "Cohere, text only (own-photo cases)", split: "photos", engine, ...withoutPhotos }),
    await evaluateEngine({ label: "Rules baseline (own-photo cases)", split: "photos", engine: new CampusFoundMatchingEngine(), ...withoutPhotos }),
  ];
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ generatedAt: new Date().toISOString(), preparedBy: manifest.preparedBy, provider: provider.version, photoLatencies, summaries }, null, 2));
    return;
  }
  console.log(`Provider: ${provider.version}. Photos prepared by: ${manifest.preparedBy}. Items: ${manifest.items.length}.`);
  console.log(`Photo processing time per image (ms): ${photoLatencies.join(", ")}. The table's latency excludes it.`);
  console.log(formatSummaryMarkdown(summaries));
  for (const o of summaries[0].outcomes) console.log(`${o.expectedItemId === null ? (o.falseSuggestion === false ? "PASS" : "FAIL") : (o.top1Hit ? "PASS" : "FAIL")} ${o.caseId} ${o.state} ${o.method} score=${o.topScore ?? "-"}`);
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith("photos.ts")) {
  main().catch((err) => {
    console.error("Photo evaluation failed:", err instanceof Error ? err.message : "unknown error");
    process.exitCode = 1;
  });
}
