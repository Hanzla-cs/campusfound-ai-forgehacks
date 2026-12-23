// Loaded into the test server with NODE_OPTIONS. Answers api.cohere.com locally: no key, nothing billed, no AI.
// The app redraws photos in the browser, so the stand-in tells them apart by shape: a tall photo is "a different thing".
const real = globalThis.fetch;
const pad = (...v) => [...v, ...Array(512 - v.length).fill(0)];
function tall(uri) {
  const b = Buffer.from(uri.split(",")[1], "base64");
  for (let i = 2; i < b.length - 9;) {
    if (b[i] !== 0xff) return false;
    if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return b.readUInt16BE(i + 5) > b.readUInt16BE(i + 7);
    i += 2 + b.readUInt16BE(i + 2);
  }
  return false;
}
globalThis.fetch = async (input, init) => {
  if (!String(input?.url ?? input).startsWith("https://api.cohere.com/")) return real(input, init);
  const { texts, images } = JSON.parse(init.body);
  return Response.json({ embeddings: { float: texts ? texts.map(() => pad(1)) : images.map((uri) => (tall(uri) ? pad(0, 1) : pad(1))) } });
};
