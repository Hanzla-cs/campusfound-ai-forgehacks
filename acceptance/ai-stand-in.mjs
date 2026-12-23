// Loaded into the app under test in place of Cohere, so no key is used and no photo leaves this computer.
// It is written for this suite. Texts are compared by shared words, photos by their main color.
// Every call is written to CF_AI_CALLS, so a scenario can prove that none was made.
import { appendFileSync } from "node:fs";
import sharp from "sharp";
const real = globalThis.fetch, SIZE = 512;
const text = (value) => { const v = Array(SIZE).fill(0); for (const w of value.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) { let h = 7; for (const c of w) h = (h * 31 + c.charCodeAt(0)) % SIZE; v[h] += 1; } return v; };
const photo = async (uri) => { const { channels: [r, g, b] } = await sharp(Buffer.from(uri.split(",")[1], "base64")).stats(), v = Array(SIZE).fill(0), top = Math.max(r.mean, g.mean, b.mean); [r, g, b].forEach((c, i) => { v[i] = c.mean === top ? 1 : 0; }); return v; };
globalThis.fetch = async (input, init) => {
  if (!String(input?.url ?? input).startsWith("https://api.cohere.com/")) return real(input, init);
  const { texts, images } = JSON.parse(init.body);
  appendFileSync(process.env.CF_AI_CALLS, `${texts ? "texts " + texts.length : "images " + images.length}\n`);
  // A pure green photo stands for the provider being over its limit.
  if (images) { const all = await Promise.all(images.map(photo)); return all[0][1] === 1 ? new Response("{}", { status: 429 }) : Response.json({ embeddings: { float: all } }); }
  return Response.json({ embeddings: { float: texts.map(text) } });
};
