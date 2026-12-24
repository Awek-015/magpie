// Runs magpie's OpenCode plugin (argv[2]) as OpenCode would, mode argv[3]:
// v1-up, v1-down (OpenCode 1's config hook), v2-up, v2-down (OpenCode 2's
// model transform), with the gateway answering MAGPIE_SERVED or down: a
// format's list, or format@api's for a plugin on a protocol, format#client's
// first for a plugin that says which app started its OpenCode.
// Prints magpie's provider's models.
import { pathToFileURL } from "node:url"

const [, , plugin, mode] = process.argv
const served = JSON.parse(process.env.MAGPIE_SERVED || "{}")
globalThis.fetch = async (url, opts) => {
  if (mode.endsWith("-down")) throw new Error("connection refused")
  const q = new URL(url).searchParams
  // a list for a protocol is served under format@api
  const format = q.get("format") + (q.has("api") ? "@" + q.get("api") : "")
  if (!opts?.headers?.authorization?.startsWith("Bearer ")) return { ok: false, status: 401 }
  const own = q.has("client") ? served[format + "#" + q.get("client")] : undefined
  return { ok: true, json: async () => own ?? served[format] }
}
const mod = (await import(pathToFileURL(plugin).href)).default

if (mode.startsWith("v1")) {
  const hooks = await mod.server({}, {})
  const cfg = {
    provider: {
      magpie: {
        npm: "@ai-sdk/openai-compatible",
        options: {},
        models: {
          "live/one": { limit: { output: 4321 }, variants: { mine: { temperature: 0.5 } } },
          "local/own": { name: "own" },
        },
      },
    },
  }
  await hooks.config(cfg)
  console.log(JSON.stringify(cfg.provider.magpie.models))
} else {
  const models = {}
  const editor = {
    provider: { get: (id) => (id === "magpie" ? { provider: { id }, models: [] } : undefined) },
    update: (p, m, fn) => {
      if (p !== "magpie") return
      const cur = models[m] ?? {
        id: m, name: m, variants: [], cost: [],
        capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
        limit: { context: 200000, output: 32000 },
      }
      fn(cur)
      models[m] = cur
    },
  }
  // OpenCode 2.6 reads provider definitions before external model transforms.
  // Use a distinct cap to catch a plugin that copies a release's constant.
  // At cold start the config has yet to register magpie.
  const provider = { get: async () => undefined }
  const seed = {}
  if (!mode.includes("legacy")) {
    provider.transform = async (cb) => {
      cb({ models: editor, get: () => undefined, update: (_, fn) => fn(seed) })
      if (Object.keys(models).length && seed.activation !== "disabled") throw new Error("plugin activated an absent provider")
      for (const m of Object.values(models)) {
        if (m.family?.startsWith("claude")) m.limit.context = Math.min(410000, m.limit.context)
      }
    }
  }
  await mod.setup({
    model: { transform: async (cb) => { cb(editor); return { dispose() {} } } },
    provider,
  })
  console.log(JSON.stringify(models))
}
