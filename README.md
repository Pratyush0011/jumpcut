# Jumpcut · Forge Team · RTY Buildathon #2

roadtoycmu

**Live link:** _coming before 7:00 PM_ · **Demo video:** _coming before 7:00 PM_

**What it does:** drop in a raw talking-head recording and an editing agent cuts the dead air, transcribes it, plans hook variants for trial reels, adds documentary-style captions, titles and angle changes, checks every on-screen word against what you actually said, and exports a vertical MP4 per hook.

**Track:** 03 Video generation

**Team members:** Yash Goel, Pratyush Gupta

---

## The problem

Pratyush runs @pratyushontrack, a motorsport explainer page. One 50-second reel (the Pulga → Mexico City altitude reel) took a multi-hour Claude Code editing session and 26 rounds of his notes: "no gaps while I speak", "titles 2-3 s", "use the page name not my name", "the footage must be factually correct", "make three hook versions with the same body". Every creator re-explains the same rules to every editor, human or AI, every time. Generic AI editors also add on-screen text that the speaker never said, which on an explainer page is a credibility problem: one wrong number in the comments and the page loses trust.

That needs an agent, not a prompt: something has to measure the audio, listen to the words, plan cuts and hooks, check the plan against the creator's rules, fix what fails, remember the creator's notes for next time, and stop for a human before anything is exported.

## How the harness works

**The model proposes, the code decides.** Models return JSON only; Zod parses it and TypeScript validators decide whether it ships.

```
INTAKE (rights checkbox) → INGEST (code: decode audio, loudness-based speech/silence map)
  → TRANSCRIBE (AUDIO tier model, anchored on code-detected speech regions)
  → PLAN (PLAN tier model: title, hooks A/B/C, retakes to drop, highlights, angles)
  → VALIDATE (code, 10+ rules) ──fail──► PLAN with the rejected rules fed back (≤3 rounds)
        └── still failing → safe plan (no cuts, no text): it never ships a rule-breaking plan
  → REVIEW (human: preview every hook, send director notes → saved to memory → re-plan)
  → EXPORT (human confirm; real-time render in the browser, one MP4 per hook) → DONE
Stop button aborts any step; the best plan so far is kept.
```

| Harness part | What it is |
|---|---|
| **Tools** | Browser audio decoder + loudness speech detector (`lib/reel/ingest.ts`), timeline builder (`lib/reel/timeline.ts`), canvas renderer + MediaRecorder exporter (`lib/reel/draw.ts`), model task route `/api/task/[name]` (`transcribe`, `plan_edit`) |
| **Model router** | Tiered chains with circuit breaker, timeout, one schema-repair retry per model, then fallback (`lib/router.ts`, `lib/models.config.ts`). Gemini direct first, OpenRouter fallback, then a clearly labelled offline code fallback |
| **Memory** | Creator memory seeded from the real editing handoff (9 standing rules). Every note you give the agent is saved as a new rule in your browser and fed into every future plan |
| **Loop** | PLAN → VALIDATE → re-PLAN with the exact rejected rules, up to 3 rounds; code auto-fixes what it safely can (angle holds over 8 s, overlapping timestamps) and logs it |
| **Guardrails** | On-screen numbers and names must appear in the transcript; location must be spoken; no text about the speaker's looks or identity; ≤40% of lines may be dropped; hook must speak by 1.2 s; no surviving pause ≥0.45 s; ≤4-word captions; ≤90 s; rights checkbox; human approval before export; nothing is ever posted; daily budget + kill switch on paid models |

The rules come from Pratyush's real feedback on the Pulga reel (`no gaps while I speak`, `titles 2-3 s`, `hook from frame one`, `same body, different openings`, `facts must be correct`).

## How we checked it for bias

Jumpcut never ranks or scores people. The only text it writes about a video goes on screen, so that's where the checks are:

- **Identity guardrail (code):** title, hook text, location and notes are rejected if they use words about looks, age, gender, religion, caste, accent or disability that the speaker didn't say (`IDENTITY` in `lib/reel/timeline.ts`). Tested in `tests/reel.test.ts` with five such words.
- **Grounding guardrail (code):** every number and proper name on screen must appear in the transcript, so the agent can't invent a fact about anyone.
- **Prompt rule:** the planner is told never to comment on the speaker's appearance, voice, accent or identity; the code check above enforces it regardless.

## How to run

```bash
npm install
cp .env.example .env.local   # add GOOGLE_GENERATIVE_AI_API_KEY (needed for transcription); OPENROUTER_API_KEY optional
npm run dev                  # http://localhost:3000
npm test                     # 24 tests: router, validators, reel rules, bias guardrail
```

Without a key it still runs end to end on the offline fallback (cuts pauses, alternates angles, writes no text) and says so in the log. Use Chrome or Edge; export records in real time.

The earlier jewellery prototype (Virasat) is still at `/virasat`.

## Third-party work
Next.js (MIT), Vercel AI SDK (Apache-2.0), Zod (MIT), Dexie.js (Apache-2.0), Upstash ratelimit-js + redis (MIT), mediabunny (MPL-2.0, unmodified), Vitest (MIT). Models: Google Gemini API; OpenRouter (DeepSeek, Qwen, Anthropic Claude Haiku, NVIDIA Nemotron, Google Gemma). Heritage facts: Wikipedia (Kundan, Mīnākārī), cited per entry. Design references only (no code copied): heygen-com/hyperframes, OpenMontage (AGPL, deliberately not copied), Remotion. Built with Claude Code (Claude Opus 5.5).
