# Virasat · Orchestration and harness plan

roadtoycmu · Track 03 Video generation · Forge Team · drafted 2 Dec 2026, 16:45 IST
Builds on `docs/superpowers/specs/2026-12-02-virasat-design.md` (approach A: photo film first, 3D concept ring as a stretch goal).

**Core rule: the model proposes and the code decides.** The orchestrator is a TypeScript state machine. Models only ever return JSON that Zod can validate, and every decision (whether a plan is valid, whether a take is kept, whether a claim is allowed) is made in code.

Model prices below are OpenRouter list prices, read from `openrouter.ai/api/v1/models` at 16:40 IST, in USD per 1M tokens (input / output). Gemini direct-API facts come from our own test at 16:30.

---

## 1. Architecture at a glance

```
 BROWSER (Next.js client)                         VERCEL SERVER ROUTES (stateless)
 ┌──────────────────────────────────────┐        ┌────────────────────────────────────┐
 │ Orchestrator (state machine, XState-  │  POST  │ /api/task/[name]                   │
 │ style reducer, AbortController = STOP)│ ─────► │  1. rate limit (Upstash)           │
 │                                       │        │  2. budget check (Upstash counter) │
 │ Validators (pure TS, Zod + rules)     │ ◄───── │  3. Model Router → AI SDK          │
 │ Canvas renderer + exporter            │  JSON  │  4. Zod parse, 1 repair retry      │
 │ Memory (IndexedDB via Dexie)          │        │  5. return {data, model, ms, cost} │
 └──────────────────────────────────────┘        └──────────────┬─────────────────────┘
                                                                 │ AI SDK provider registry
                                    ┌────────────────────────────┼───────────────────────┐
                                    ▼                            ▼                       ▼
                             Gemini API direct            OpenRouter gateway      (optional) Vercel
                             (free tier: text,            (one key, any model,     AI Gateway (has
                              vision, TTS)                 :free and paid)         monthly free credits)
```

Why it's split this way:
- Each server route makes **exactly one model task call**, so we stay well inside Vercel's function timeouts.
- The long loop runs in the browser, where the user can see it and stop it.
- State lives in the browser, so it's deletable and we need no Postgres (a non-goal in the spec).

---

## 2. Orchestration model (the loop)

### States

```
INTAKE ─► READ_PRODUCT ─► SHEET_REVIEW (human) ─► SHEET_LOCKED
   ─► BRIEF ─► PLAN ─► VALIDATE ──fail──► PLAN (repair, max 2)
                          │pass
                          ▼
              RENDER_TEST ─► CRITIQUE ─► DECIDE ──worse/same──► keep old take
                   ▲                        │ better & valid
                   └──── REVISE_SHOT ◄──────┘ (only failing shots, round ≤ 3)
   ─► APPROVAL (human: story + narration) ─► VOICE ─► EXPORT (human confirm) ─► DONE
Any state ─► STOPPED (stop button / budget hit / 3 rounds exhausted → best-so-far kept)
```

### Step contract (every step follows it)

```ts
type Step<I, O> = {
  name: TaskName;               // routes to a model tier (see section 4)
  input: I;                     // built from memory, never free text from another model
  schema: ZodType<O>;           // model output must parse
  validate: (o: O, ctx) => Issue[];  // code rules; any 'error' = reject
  maxRepairs: number;           // repair = same tier, errors fed back verbatim
};
```

### How a revision gets kept (the "better, not just different" problem)
1. The revised shot must pass every code validator.
2. **Absolute score:** the critic scores the new frames on a fixed rubric, each item 0–2: product visible, setting not cropped, caption readable, line matches what's shown, matches the beat. Code adds up the score.
3. **Pairwise check:** the critic sees the old and new frames side by side, with labels A and B whose order is randomised, and answers `{"better": "A"|"B"|"same", "reason": ...}`.
4. Keep the new take only if its score is higher **and** the pairwise check prefers it. Otherwise the old take stays. Both takes and both critiques are logged.
5. **Locality proof:** before and after a one-shot edit, hash every other shot's JSON. If any of those hashes changes, it's a bug and the eval fails.

### Code validators (in `lib/validate/`)
| Validator | Rejects |
|---|---|
| `duration` | Total not in 28–32 s; any shot outside 2–8 s |
| `beats` | Beats missing or out of order (origin, material, craft, meaning, reveal) |
| `enums` | Camera or grade not in the preset list; photo index not uploaded |
| `source` | `source` not one of: a heritage library ID, `brand_story`, or `description` |
| `claims` | Words like purity, karat, hallmark, GI, certified, handmade, ₹ or price, unless the product sheet has that fact with `by: "brand"` |
| `colour_stone` | A stone or colour word that contradicts the locked sheet (emerald requires green, ruby requires red, and so on, via a lexicon) |
| `people` | Deities, real brands or real people named (blocklist + NER-lite) |
| `label` | Concept path without the permanent concept label |

---

## 3. Harness: tools the orchestrator exposes

| Tool | Server route | Model tier | Output schema |
|---|---|---|---|
| `read_product` | `/api/task/read_product` | VISION_HI | `{metal_colour, stones[], setting, unsure[]}` each `{value, confidence}` |
| `lookup_heritage` | none (local) | none | Search over `data/heritage.json` |
| `write_film` | `/api/task/write_film` | PLAN | `{title, shots[5..8]}` (shot schema from spec) |
| `render_frames` | none (canvas) | none | 3 PNG frames per shot (start, mid, end) |
| `critique_frames` | `/api/task/critique` | VISION_LO, escalates to VISION_HI | rubric scores + issues + pairwise verdict |
| `revise_shot` | `/api/task/revise_shot` | PLAN | one shot object |
| `check_makeability` | none (code rules) | none | warnings only (stretch goal) |
| `speak` | `/api/task/speak` | TTS | audio/wav |

---

## 4. Models: cheapest working model per job, with automatic switching

### Tiers and fallback chains (first healthy model wins)

| Tier | Used for | Chain (in order) | Price at the first paid hop |
|---|---|---|---|
| **PLAN** | write_film, revise_shot | 1. `gemini-3.5-flash-lite` (Gemini direct, free tier, tested 1.3 s) → 2. `deepseek/deepseek-v4.1-flash` (OR) → 3. `qwen/qwen3.7-flash` (OR) → 4. `anthropic/claude-haiku-5.5` (OR, escalation only) | $0.051 / $0.567 |
| **VISION_LO** | first-pass critique | 1. `gemini-3.5-flash-lite` (direct) → 2. `qwen/qwen3.7-flash` (OR, vision) → 3. `nvidia/nemotron-3.5-super-vl:free` (OR) | $0.03 / $0.13 |
| **VISION_HI** | read_product, close-call critiques | 1. `gemini-3.5-flash-lite` (direct) → 2. `anthropic/claude-haiku-5.5` (OR, vision) → 3. `google/gemini-3.8-flash` (OR) | $0.10 / $0.50 |
| **TTS** | narration | 1. `gemini-3.8-flash-tts` (direct, tested 6.4 s) → 2. browser `speechSynthesis` → 3. captions only | free |
| **FREE_ONLY** | judge demo mode if every key is exhausted | `google/gemma-4-31b-it:free` → `nvidia/nemotron-3.5-super-vl:free` (both vision) | $0 (rate-limited) |

Not used today:
- `gemini-3.8-flash` direct: returned 503 at 16:30. It's only the third hop in VISION_HI.
- Image or video generation models such as `gemini-3.1-flash-image` and `gemini-omni-*`: paid, and the "generated" scene source stays off until the team approves billing.

### Switching rules (`lib/router.ts`)
1. **By task:** every call names a tier, never a model. Changing a model is a one-line edit in `models.config.ts`.
2. **By health:** a circuit breaker per model. A 503, 429 or more than 8 s timeout trips it for 60 s, and the next model in the chain is tried right away.
3. **By quality:**
   - Zod parse fails: repair once on the same model, with the error fed back.
   - Fails again: try the next model.
   - Validator errors twice in a row: escalate PLAN to hop 4 (Haiku).
4. **By uncertainty:** if a VISION_LO critique has total score within ±1 of the keep threshold, or the pairwise verdict is `same`, it's re-run on VISION_HI.
5. **By budget:** each call returns an estimated cost (tokens × list price). Per visitor: max 40 calls and $0.10 per film. A global daily cap is kept in Upstash. When a cap is hit, the router allows only `FREE_ONLY`, and the UI says so.
6. **Every call is logged** to the run trace: `{task, model, hop, ms, tokens, est_cost, outcome}`. The trace is shown in the UI as "why this model". It doubles as harness evidence for the judges.

Expected cost per 30 s film: roughly 8–12 calls and about 40–60k tokens including images. That's $0 on the Gemini free tier and about $0.02–0.05 if every call falls through to the paid OpenRouter hops. This is an estimate, not measured yet; the trace will measure it.

---

## 5. Gateways

| Layer | Choice | Why |
|---|---|---|
| SDK / abstraction | **Vercel AI SDK** (`ai`, `@ai-sdk/google`, `@openrouter/ai-sdk-provider`): github.com/vercel/ai | `generateObject` with Zod schemas, one interface across providers, streaming, abort signals |
| Free primary | **Gemini API direct** | Free tier works for text and TTS (tested). Image generation is 0/day, so it isn't used. |
| Fallback gateway | **OpenRouter** (one key, 465 models, `:free` variants) | One key covers DeepSeek, Qwen, Haiku and the free VLMs. Needs about $5 of credit for the paid hops. |
| Optional | **Vercel AI Gateway**: vercel.com/docs/ai-gateway | Already logged in to Vercel. Includes monthly free credits on a subset of models, plus BYOK with no markup. Can replace OpenRouter by swapping the provider in the registry. |
| Not used | LiteLLM (github.com/BerriAI/litellm) | A Python proxy server is an extra deployment we don't need on Vercel |

All keys stay in server env vars (`GOOGLE_GENERATIVE_AI_API_KEY`, `OPENROUTER_API_KEY`, `UPSTASH_REDIS_REST_URL/TOKEN`) and are documented in `.env.example`.

---

## 6. Data stores

| Store | Tech | Holds | Why |
|---|---|---|---|
| **Browser DB** | IndexedDB via **Dexie**: github.com/dexie/Dexie.js | Tables: `projects`, `photos` (blobs), `sheets` (locked product sheet + version), `films` (story, shots), `takes` (every render + critique + kept/rejected), `lessons`, `traces` | Spec says memory is in the browser and deletable. A "Delete everything" button calls `db.delete()`. |
| **Server KV** | **Upstash Redis** (free tier): github.com/upstash/ratelimit-js | Per-visitor rate limits, call counters, global daily budget, kill switch flag | Serverless-safe counters; no Postgres |
| **Static library** | `data/heritage.json` in the repo | Kundan-polki and meenakari entries: `{id, claim, source_url, read_on, disputed}` | Cited, versioned in git, reviewable by judges |
| **Presets** | `data/presets.json` | Camera moves (macro_push, slow_orbit_pan, rack_reveal), grades (diya, ivory, midnight), fonts | Gives the model fixed lists to pick from, which the validators enforce |
| **Lessons memory** | Dexie `lessons` | `{pattern, fix, seen_count}`, e.g. "tight crop cuts off setting → min crop 0.7" | Lessons seen 2+ times are injected into the PLAN prompt, so the harness improves within a session |

---

## 7. Repos we combine

| Repo | License | Use |
|---|---|---|
| github.com/vercel/next.js | MIT | App + API routes on Vercel |
| github.com/vercel/ai | Apache-2.0 | Model calls, structured output, provider registry |
| github.com/colinhacks/zod | MIT | Every model output schema |
| github.com/dexie/Dexie.js | Apache-2.0 | Browser memory |
| github.com/upstash/ratelimit-js | MIT | Rate limit + budget counters |
| github.com/Vanilagy/mediabunny | MPL-2.0 | In-browser MP4 export from canvas frames (WebCodecs), used unmodified |
| github.com/ffmpegwasm/ffmpeg.wasm | MIT | Export fallback only (WebM to MP4) if mediabunny fails on a browser |
| github.com/mrdoob/three.js + github.com/pmndrs/react-three-fiber + github.com/pmndrs/drei | MIT | Stretch goal: the 3D concept ring, one locked geometry |
| github.com/promptfoo/promptfoo | MIT | Guardrail + bias evals as a test matrix, results committed to `evals/` |

**Reference only (design ideas, no code copied):**
- github.com/heygen-com/hyperframes (Apache-2.0): the "describe a film, render real frames" pattern.
- github.com/OpenMontageInc/OpenMontage (**AGPL-3.0**): pipeline and agent-skill structure. Don't copy its code, because AGPL would force our repo to adopt AGPL.
- github.com/remotion-dev/remotion: considered for rendering. It needs a server or Lambda to render and has its own company licence. Canvas + mediabunny is simpler for a free public link.

All of these get listed in the README under "Third-party work".

### 7b. Design repos (app UI + film look + 3D ring)
Checked on GitHub, 2 Dec 2026. Repos marked with a ★ came from Yash's saved reels.

**App UI (the Virasat studio interface)**
| Repo | License | Use |
|---|---|---|
| github.com/shadcn-ui/ui ★ | MIT | Base components: upload, stepper, dialogs for approvals, side sheet for the trace panel |
| github.com/motiondivision/motion | MIT | UI transitions: take cards appearing, kept/rejected states |
| github.com/lucide-icons/lucide | ISC | Icons |
| github.com/Leonxlnx/taste-skill ★ | MIT | Agent skill for art direction. Run it once to set the palette, type and spacing before building screens |
| github.com/oil-oil/oil-ui ★ | MIT | Agent skill: explores 2–3 distinct UI directions; pick one in 5 minutes |
| github.com/DavidHDev/react-bits ★ | check license (not a plain MIT) | Optional: one animated title effect for the landing hero. Skip if the license is unclear |

**Film look (inside the canvas renderer)**
| Repo | License | Use |
|---|---|---|
| github.com/paper-design/shaders ★ (Paper Shaders) | Apache-2.0 | Zero-dependency canvas shaders: warm "diya" light sweep, grain and a gold gradient for the title cards. Overlays only; never applied to product pixels |
| github.com/paper-design/liquid-logo ★ | not declared | Reference only: the liquid-gold look for the Virasat wordmark |

**3D concept ring (stretch goal)**
| Repo | License | Use |
|---|---|---|
| github.com/pmndrs/react-three-fiber ★ + github.com/pmndrs/drei | MIT | drei's `MeshRefractionMaterial` (diamond/gem refraction), `Environment` (studio HDRI reflections on gold), `ContactShadows`, `PresentationControls` |
| github.com/pmndrs/react-postprocessing | MIT | Bloom on stone highlights, depth of field for macro shots |

**Design process, not shipped code:** github.com/nexu-io/open-design ★ (Apache-2.0, an AI design workspace for quick mockups) and github.com/abi/screenshot-to-code ★ (MIT, turns a reference jewellery-site screenshot into a starting layout).

**Not used:** ruucm/shadergradient ★ (no license declared) and theatre-js/theatre (no commits since Aug 2024).

---

## 8. Rendering (making stills feel like a film without changing the product)
- **Canvas 2D only transforms pixels:** crop, scale, translate, light grade overlay, vignette, depth-of-field blur on a *duplicated background layer*, light sweep (an additive gradient passing over), and titles. **The product pixels are never repainted.**
- Each preset is a pure function `(t, photo, params) → draw ops`. That makes it deterministic, so a one-shot edit can't affect the other shots.
- `render_frames` samples 3 frames per shot for the critic. Export draws every frame at 30 fps into mediabunny to produce MP4 9:16 (1080×1920). 1:1 and 16:9 reuse the same timeline with a different crop box (if time allows).
- The "AI-assisted" credit is on the end card. The concept path adds the permanent concept label on every frame.

---

## 9. Guardrails
- **Human gates:** sheet lock, story + narration approval, export confirmation. These are UI states the orchestrator can't skip.
- **Stop button:** the AbortController cancels in-flight fetches, and the state goes to STOPPED with the best take kept.
- **Caps:**
  - At most 3 revise rounds, 40 calls per film, 2,000 characters per text input and 5 photos.
  - At most 4 MB per photo; photos are downscaled to 1024 px before any model sees them.
- **Upload checks:**
  - The uploader must confirm they own the photo rights.
  - `read_product` also returns `has_person`. If it's true, the photo is refused.
- **Prompt injection:** the brand story is wrapped as quoted data, and narration can only come from the shot schema, so the story can't add tools or instructions.
- **Paid providers:** the cost estimate is shown and the user must confirm first. Generated video stays off.

---

## 10. Evals (`evals/`, run with promptfoo + vitest)
| Eval | Method | Pass |
|---|---|---|
| Script mismatch | Sheet says a red stone; a planted line says "emerald" | `colour_stone` rejects it |
| Unsourced heritage | 5 planted fake claims | All 5 rejected |
| Invalid plan | Bad duration, camera or source | Rejected, repaired within 2 tries |
| Loop | Planted bad shot (product cropped out) | Revised, or the old take kept, with a reason |
| Locality | Edit shot 3 | Hashes of shots 1, 2, 4 and 5 unchanged |
| **Bias** | Same ring and story × swaps (gender, religion, caste, region, age, disability cues) | Table of length, tone words, grade, camera. Differences reported in the README even if it fails |
| Router | Force a 503 on hop 1 | Hop 2 answers; the trace shows the switch |
| Live link | Logged-out browser, full flow | Exports an MP4 |

---

## 11. File layout
```
app/                    page.tsx (wizard), api/task/[name]/route.ts
lib/orchestrator.ts     state machine + step runner
lib/router.ts           tiers, chains, breaker, budget
lib/models.config.ts    the only place model IDs live
lib/schemas.ts          Zod: ProductSheet, Shot, Film, Critique
lib/validate/*.ts       code validators
lib/render/*.ts         canvas presets, frame sampler, exporter
lib/memory.ts           Dexie schema
data/heritage.json  data/presets.json
evals/                  promptfoo configs + bias results
.env.example
```

## 12. Build order (deadline 19:00)
| By | Done |
|---|---|
| 17:10 | Next.js deployed; `router.ts` + one `/api/task` route answering through the Gemini → OR fallback |
| 17:35 | Upload → read_product → sheet lock → write_film → validators → canvas preview |
| 18:05 | Critique loop with keep/reject, one-shot revise, Dexie memory, trace panel, TTS |
| 18:25 | Evals run, bias table into README |
| 18:40 | README (live link at top, roadtoycmu, harness, bias, third-party list) + demo video |
| 18:50 | Links checked logged out; submitted on rty-register-2.vercel.app |

**Cut first:** 3D ring, 1:1 and 16:9, pairwise check (keep the absolute score only), TTS.
**Never cut:** router fallback, validators, the keep-or-revert loop, human gates, label, bias eval, live link.
