# akademiq

Turns a Moodle course zip, or any PDFs and photos, into a private study course with room to write. Works in the browser and can be installed from there, offline first.

## How it fits together

| Part | Where |
|---|---|
| Import: unpack, sort, match solutions, split into problems | `src/lib/importer.ts`, `classify.ts`, `split.ts` (on the device, no AI) |
| AI course writing: topics, lessons, typeset problems | `src/lib/writer.ts`, `parse.ts`, prompts in `worker/prompts.ts` |
| Pen: ink, zoom, pressure eraser, palm rejection, undo | `src/pen/` |
| Screens | `src/ui/` |
| Main menu (Courses, Analytics, later parts) | `src/ui/Main.tsx` |
| Exam mode: clock, fresh paper, copy at the end of the time, points | `src/lib/exam.ts`, `src/ui/Exam.tsx` |
| Courses from a topic, book or papers | `src/ui/Create.tsx`, `src/lib/create.ts`, `book.ts`, `worker/sources.ts` |
| Explaining selected terms | `src/ui/Explain.tsx`, `src/lib/terms.ts` |
| AI on the device (experiment) | `src/lib/local.ts`, `local.worker.ts`, `bit.worker.ts` (models with 1 or 2 bits per weight), `store.ts` (their downloads) |
| Drawing test: which small AI can draw on this device | `src/lib/drawing.ts` (tasks and checks), `lab.ts`, `src/ui/Lab.tsx`; model descriptions in `public/models/` come from bitgpu (MIT), same version as the package |
| Courses written on the device: small steps, from Wikipedia | `src/lib/small.ts` |
| Tips, plots and diagrams in topics | `src/lib/visuals.ts`, `src/ui/Visual.tsx` |
| AI practice problems | `src/lib/practice.ts` |
| Study page and exam mode on phones | `src/ui/Phone.tsx` |
| Analytics and study time | `src/ui/Analytics.tsx`, `src/lib/stats.ts`, `clock.ts` |
| Local database and sync | `src/lib/db.ts`, `sync.ts`, `merge.ts` |
| Server: accounts, sync, files, AI | `worker/` (Cloudflare Worker, D1, R2) |

`src/lib/backend.ts` is the only file that talks to the server.

## Deploy

Cloudflare builds and deploys every push to `main` (build command `npm run build`, deploy command `npx wrangler deploy`).
The AI keys are Worker secrets named `GEMINI_API_KEY` and `OPENROUTER_API_KEY`. Never put them in this repo.
After adding a file to `migrations/`, run `npx wrangler d1 migrations apply akademiq --remote`.

The `Test` action runs the logic tests and a build.

## The former Android app

It ended in December 2026; its code is in the history before that. `/update/` still packs the web part, because apps that are already installed update from it and tell people to switch. Once nobody uses them, `bundle.ts`, `src/lib/update.ts` and the Capacitor packages can go.

## Develop

    npm install
    npx wrangler d1 migrations apply akademiq --local
    npm run build && npm run server   # http://localhost:8787

`npx vitest run test/logic.test.ts` tests import, pen and merging. `test/api.test.ts` needs the server running.
`npx tsx test/survey.ts <unpacked course> 1` prints how a real course is sorted and split.

Accounts need an invite link, which the owner creates in the settings.
