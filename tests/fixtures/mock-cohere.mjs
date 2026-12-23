// Loaded into the test server with NODE_OPTIONS. Answers api.cohere.com locally, so no key is used and nothing is billed.
// The server draws every photo again, so only the picture itself says which one it is: the color in its middle.
import sharp from "sharp";
const real = globalThis.fetch;
const pad = (...v) => [...v, ...Array(512 - v.length).fill(0)];
async function middle(uri) {
  const image = sharp(Buffer.from(uri.split(",")[1], "base64")), { width, height } = await image.metadata();
  const [r, g, b] = await image.extract({ left: width >> 1, top: height >> 1, width: 1, height: 1 }).raw().toBuffer();
  return r > 200 && g < 60 && b > 200 ? "provider_down" : b > r + 60 ? "bottle" : "wallet";
}
globalThis.fetch = async (input, init) => {
  if (!String(input?.url ?? input).startsWith("https://api.cohere.com/")) return real(input, init);
  const { texts, images } = JSON.parse(init.body);
  if (texts) return Response.json({ embeddings: { float: texts.map(() => pad(1)) } });
  const seen = await Promise.all(images.map(middle));
  if (seen.includes("provider_down")) return new Response("{}", { status: 429 });
  return Response.json({ embeddings: { float: seen.map((what) => (what === "bottle" ? pad(0, 1) : pad(1))) } });
};
