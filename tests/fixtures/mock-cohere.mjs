// Loaded into the test server with NODE_OPTIONS. Answers api.cohere.com locally, so no key is used and nothing is billed.
const real = globalThis.fetch;
const pad = (...v) => [...v, ...Array(512 - v.length).fill(0)];
globalThis.fetch = async (input, init) => {
  if (!String(input?.url ?? input).startsWith("https://api.cohere.com/")) return real(input, init);
  const { texts, images } = JSON.parse(init.body);
  if (images?.some((uri) => Buffer.from(uri.split(",")[1], "base64").includes("PROVIDER_DOWN"))) return new Response("{}", { status: 429 });
  const float = texts ? texts.map(() => pad(1)) : images.map((uri) => (Buffer.from(uri.split(",")[1], "base64").includes("BOTTLE") ? pad(0, 1) : pad(1)));
  return Response.json({ embeddings: { float } });
};
