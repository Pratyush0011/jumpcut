# Prompt: design the Virasat product UI

Paste everything below the line into the coding agent (Claude Code / Codex) working in this repo.

---

You are designing and building the front end of **Virasat**, an agentic launch-film studio for Indian jewellery brands. The brand uploads product photos and a story. The agent directs, checks and edits a 30-second heritage launch film. This is RTY Buildathon #2, Track 03 (roadtoycmu). The deadline is 7:00 PM IST, so ship a working UI over a perfect one.

## Read first, don't break anything
1. Read `RTY-BRIEF.md`, `docs/superpowers/specs/2026-12-02-virasat-design.md` and `docs/ORCHESTRATION-PLAN.md` (sections 2, 3, 7b and 9).
2. Read the existing code in `lib/orchestrator.ts`, `lib/router.ts`, `lib/schemas.ts`, `app/page.tsx` and `app/api/task/[name]/route.ts`. The harness already exists. **Your job is the interface around it.** Don't change orchestrator, router or validator logic. Consume their state and events. If the UI needs data they don't expose, add a small, typed selector or event, and nothing more.
3. Run `git status` first. If there are uncommitted changes from another session, don't overwrite them; work with them.

## What the category looks like right now (match this level, not a generic dashboard)
Modern agentic video SaaS products share these patterns. Copy the patterns, not the branding:
- **Cardboard (cardboard.ai):** a single prompt box as the starting point, with **recipe chips** under it (Launch Video, Product Ad, Explainer...). A three-step promise: *Describe it → Direct it → Share it*. Chat requests ("make the intro faster") edit a **real timeline**, and the agent replies with what it changed ("Intro trimmed, 4s → 2s"). **The agent's work is visible while it happens** ("Searching… · Watching clips for the best fit… · Best match · Added at 0:14"). Export MP4 is always one click away.
- **Studio (trystudio.ai):** **compare versions side by side**, with small monospace system labels (`world 0047 // choice: price $9.49`) that make the machine's reasoning feel inspectable and serious.
- Common to both: dark canvas-first editors, the preview as the hero, generous negative space, one accent colour, and status shown as live, terse log lines rather than spinners.

## Product structure

### Screen 1: Start (the landing *is* the app)
- Wordmark "Virasat" in a high-contrast serif, plus one line: *"Your collection's launch film, directed by an agent that never changes your jewellery."*
- **Drop zone + prompt box** in one card: 1–5 photos, a story textarea, and a rights checkbox ("I own the rights to these photos").
- **Recipe chips** for tone: Bridal · Festive · Minimal · Luxury · Heritage story. Platform chips: Reels 9:16 (default) · 1:1 · 16:9.
- A small "How it works" strip with three steps: *Lock the product → Direct the film → Approve & export*.
- Footer: "AI-assisted · No paid generation · Your data stays in this browser · Delete everything".

### Screen 2: Studio (the editor, a three-pane layout, desktop Chrome first)
```
┌───────────────┬───────────────────────────────────┬──────────────────┐
│ AGENT         │            PREVIEW 9:16           │ INSPECTOR        │
│ chat + live   │     (canvas player, play/scrub)   │ tabs:            │
│ run log       │                                   │ Product sheet    │
│               │                                   │ Shot             │
│ [ask/direct]  │                                   │ Sources          │
├───────────────┴───────────────────────────────────┤ Run trace        │
│ TIMELINE: Origin | Material | Craft | Meaning | Reveal  (5 beat clips) │
│           narration lane · caption lane                │              │
└────────────────────────────────────────────────────────┴──────────────┘
```
- **Agent pane (left):**
  - Chat input for directing ("make the craft shot slower", "warmer light on the reveal").
  - Above it, a **live run log** in monospace, one line per orchestrator event:
    - `read_product · gemini-3.5-flash-lite · 1.3s · ok`
    - `validate · rejected: "emerald" contradicts sheet (red stone) → repairing`
    - `critique r2 · shot 3 · score 7/10 → 9/10 · kept`
    - `router · 503 on hop 1 → deepseek-v4.1-flash`
  - Each line can be expanded. This log is the harness made visible; judges score harness depth, so it must be clear.
- **Preview (centre):** a large canvas in a 9:16 frame on a dark stage, with play/pause, a scrubber and a timecode. A small badge on the frame shows the current beat and "AI-assisted". On the concept path, a permanent label is burned into the frame.
- **Timeline (bottom):**
  - Five beat clips with thumbnail, duration and camera preset name. Narration and caption lanes run under the clips.
  - Clicking a clip selects it. Its menu has **Regenerate this shot only**, **Change camera**, **Edit line**.
  - A clip that's being revised shows a subtle shimmer. **Other clips visibly stay put**, which shows the locality guarantee.
- **Inspector (right), as tabs:**
  - **Product sheet:** each fact as a row with `value` and a **"says who" chip** (`photo` / `brand` / `unsure`). The brand can edit any row, then press **Lock sheet**. After locking, rows show a lock icon.
  - **Shot:** beat, seconds, photo, camera, grade, line, source. The source shows as a citation chip that opens the heritage entry (link and date read). Lines tagged `designer's story` or `description` show that tag instead.
  - **Takes:** every take for this shot, with the **kept** take on top. Rejected takes are dimmed with the critique reason ("tight crop cuts off setting"). An **A/B compare** view shows two takes side by side with rubric scores, in Studio style.
  - **Run trace:** a table of calls with model, hop, ms, estimated cost and outcome, and a total cost for the film.

### Screen 3: Approve & export (human gates)
- Gate moments are **full-attention modals**, not toasts:
  1. **Lock product sheet.**
  2. **Approve story + narration:** the script is shown with source chips, and lines can be edited.
  3. **Export:** format checkboxes, a progress bar while the MP4 is being encoded, then Download.
- The agent can't proceed past a gate without a click; mirror the orchestrator state.
- A **Stop** button is always visible in the top bar while the agent runs. It's red-outlined, not alarming. After stopping, the UI shows "Stopped · best take kept".

## Visual direction: "atelier at night"
- **Palette:**
  - Near-black warm charcoal background `#0E0C0A`.
  - Panels `#17140F`, hairline borders `#2A251D`.
  - Text ivory `#F3ECDF`, muted `#9C927F`.
  - **One accent: antique gold `#C9A24B`.** Use it only for primary actions, the playhead and kept states.
  - Error: muted vermilion `#C4553A`. Success: deep emerald `#3F8F6B`.
  - No purple gradients and no glassmorphism.
- **Type:**
  - Display serif (Fraunces or Cormorant Garamond) for the wordmark, film titles and modal headings.
  - Geist or Inter for UI.
  - **Geist Mono / JetBrains Mono for the run log, labels and timecodes.**
  - Small-caps tracking on section labels.
- **Feel:** the preview is the hero, and everything else recedes. Use generous padding, 8px radius and 1px borders instead of shadows. Use one subtle grain/light-sweep shader on the landing hero only (`@paper-design/shaders`), never on product photos.
- **Motion** (`motion` library), 150–250 ms ease-out:
  - New log lines slide in.
  - Kept or rejected takes cross-fade.
  - The timeline clip shimmers during a revision.
  - Respect `prefers-reduced-motion`.
- **Components:** shadcn/ui (Button, Tabs, Dialog, Sheet, Tooltip, Badge, Progress, Slider, Toast for minor events only) and lucide icons.
- Optional: first run the `taste-skill` or `oil-ui` design skill to pressure-test this direction with 2 quick variants, then commit to one within 5 minutes.

## Honesty rules the UI must enforce
- Never show fake progress, fake data, fake testimonials or "trusted by" logos. Empty states say what to do next.
- Every narration line shows its source type. A line without a valid source can't be approved; the button is disabled with a reason.
- Unsure facts stay visibly **unsure** until the brand edits them.
- Costs shown are labelled "estimated".
- Refusals are explained in plain words. Examples: "This photo appears to include a person, so it can't be used." "'Certified 22K' needs the brand to vouch for it in the product sheet."

## States to design (every one, not just the happy path)
Empty · uploading · reading photos · sheet review · locked · planning · validating (with a rejection shown) · rendering test frames · critiquing (round n of 3) · revising one shot · awaiting approval · voicing · exporting (with %) · done · stopped · error (model down → "switching to backup model" log line, never a dead end) · budget reached (free-only mode banner).

## Acceptance (check before you say done)
1. `npm run build` passes, and the existing tests (`tests/*.test.ts`) still pass.
2. The full flow works in a fresh logged-out Chrome window on the deployed URL.
3. Screenshot each screen at 1440×900 and 1280×800 and look at them yourself. Fix overflow, clipped text, low contrast (WCAG AA) and anything that looks like a template.
4. The run log shows at least: one validator rejection, one critique keep-or-revert, and model and latency per call.
5. Regenerating one shot visibly leaves the other four untouched.
6. Commit with a clear message and push. Don't touch `RTY-BRIEF.md` or rewrite history.
