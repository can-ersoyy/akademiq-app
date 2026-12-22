# akademiq

Turns a Moodle course zip, or any PDFs and photos, into a private study course with room to write. Works in the browser and as an Android app, offline first.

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
| AI on the device (experiment) | `src/lib/local.ts`, `src/lib/local.worker.ts` |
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

The `Build` action builds the Android app and publishes `akademiq.apk` under Releases and on the website (`/download/akademiq.apk`). It proves its identity to the Worker with a GitHub token, so there is no upload password.

## Updates of the Android app

The site build also packs the web part into `/update/`. The installed app downloads it, checks its hash and switches over on the next start.
If a new version does not start properly, the app goes back to the last working one by itself.
Raise `versionName` in `android/app/build.gradle` only when plugins, permissions or other native parts change. The app then offers the new APK instead.

## Develop

    npm install
    npx wrangler d1 migrations apply akademiq --local
    npm run build && npm run server   # http://localhost:8787

`npx vitest run test/logic.test.ts` tests import, pen and merging. `test/api.test.ts` needs the server running.
`npx tsx test/survey.ts <unpacked course> 1` prints how a real course is sorted and split.

Accounts need an invite link, which the owner creates in the settings.
