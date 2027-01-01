<p align="center">
  <img src="public/icon.svg" width="112" alt="akademiq logo">
</p>

<h1 align="center">akademiq</h1>

<p align="center">Turns your course files, a book, papers or just a topic into a private study course with room to write.<br><a href="https://akademiq.app">akademiq.app</a></p>

## What it does

- **Courses from anything:** a Moodle zip, PDFs and photos, a book, YouTube videos, research papers, or only a topic.
- **Written by AI:** topics with explanations, examples, tips, exact plots and diagrams, and all problems as clean text.
- **Room to write:** a pen area next to every problem, with zoom, palm rejection and a pressure eraser.
- **Feedback:** hints, checked handwriting with points, solutions where no official one exists, and AI practice problems.
- **aka, the helper of every course:** a chat that knows the course, the progress and what is on the screen. It answers directly, guides in small steps or only asks questions, and remembers what helps with learning.
- **Looks:** light, dark, sepia and grayscale, also for PDF pages and paper.
- **Archive:** finished courses move out of the way and can come back at any time.
- **Languages:** any course can be translated into 15 languages, with a language menu for each course.
- **Exam mode:** past exams against the clock, with points at the end.
- **Exam forensics:** what the past exams of a course have in common: topics by points, style, habits, traps and what is likely to come, and a boss exam written in that style.
- **Mock exams about your topics:** choose the topics and the number of questions, then reuse questions from past exams and practice sets, or let AI write new ones, if you like in the style of the past exams.
- **Explain and draw:** select any term to have it explained, or drawn as a plot or diagram.
- **Add topics:** put your own topics into any course, or let AI suggest what is missing and choose from it.
- **Map of a course:** see which topic builds on which and how well you know each one, and change the links yourself.
- **Manage topics:** rename, reorder, merge and delete the topics of a course. Merging keeps the texts, questions and problems of both.
- **Break the formula:** open any formula that can be calculated, move its numbers on sliders, and see where the curve blows up, vanishes or has no value.
- **Fix a passage:** select a part of a written text, such as a broken formula, and have only that part repaired or rewritten.
- **AI on the device (experiment):** small models explain, draw, give hints and write courses without using cloud requests.
- **Everywhere:** a web app that installs from the browser, works offline and syncs between devices.

## How it fits together

| Part | Where |
|---|---|
| Import: unpack, sort, match solutions, split into problems | `src/lib/importer.ts`, `classify.ts`, `split.ts` (on the device, no AI) |
| Chrome extension: sends chosen files of a Moodle course, no zip, and saves YouTube videos, arXiv papers and websites in the inbox | `extension/`, packed by `scripts/pack-extension.mjs`; in the app `src/lib/receive.ts`, `src/ui/Receive.tsx` (`#/receive`) |
| AI course writing: topics, lessons, typeset problems | `src/lib/writer.ts`, `parse.ts`, prompts in `worker/prompts.ts` |
| Choosing what AI writes: single topics, sheets, practice or tips | `src/ui/Generate.tsx`, scopes in `writer.ts` |
| Pen: ink, zoom, pressure eraser, palm rejection, undo | `src/pen/` |
| Screens | `src/ui/` |
| Shared parts of the interface: buttons, dialogs, tooltips, tabs, layout | `src/ui/kit/`, on Base UI where focus and layers matter |
| Looks: colours, type and spacing as tokens, then one file per area | `src/styles/` (`tokens.css` first) |
| Page for new visitors, also at `#/welcome` | `src/ui/Landing.tsx`, `src/landing.css` |
| Main menu (Courses, Inbox, Daily, Analytics, later parts) | `src/ui/Main.tsx` |
| Exam mode: clock, fresh paper, copy at the end of the time, points | `src/lib/exam.ts`, `src/ui/Exam.tsx` |
| Courses from links: YouTube videos and arXiv papers | `src/lib/links.ts`, `video.ts` (the AI watches a video in pieces of 15 minutes and writes notes with times, which are read like lecture pages; the video is never stored), mode `watch` in `worker/` |
| Inbox: links saved for later, from which courses are made | `src/lib/inbox.ts`, `src/ui/Inbox.tsx` (`#/inbox`, record kind `inbox`) |
| Courses from a topic, book or papers | `src/ui/Create.tsx`, `src/lib/create.ts`, `book.ts`, `worker/sources.ts` |
| Adding topics to a course, typed in or suggested by AI | `src/ui/AddTopics.tsx`, `src/lib/topics.ts`, mode `outline` with base `more` in `worker/prompts.ts` |
| Map of the topics: links, how well each is known, layout | `src/lib/knowledge.ts`, `src/ui/KnowledgeMap.tsx` (`#/c/<course>/map`) |
| Renaming, reordering, merging and deleting topics, also with changes from other devices | `src/ui/ManageTopics.tsx`, `src/lib/topics.ts`, `joinPlans` in `src/lib/assign.ts` |
| Explaining selected terms | `src/ui/Explain.tsx`, `src/lib/terms.ts` |
| Rewriting a selected passage | `src/ui/Rework.tsx`, `src/lib/rework.ts`, `src/lib/passage.ts` |
| AI on the device (experiment) | `src/lib/local.ts`, `local.worker.ts`, `loop.ts` (stops answers that repeat themselves), `fit.ts` (cuts questions to the window), `bit.worker.ts` (models with 1 or 2 bits per weight), `store.ts` (their downloads) |
| Drawing test: which small AI can draw on this device | `src/lib/drawing.ts` (tasks and checks), `lab.ts`, `src/ui/Lab.tsx`; model descriptions in `public/models/` come from bitgpu (MIT), same version as the package |
| Courses written on the device: small steps, from Wikipedia | `src/lib/small.ts` |
| Courses in other languages | `src/lib/translate.ts`, `languages.ts`, `src/ui/Languages.tsx`. Kept beside the originals, which never change |
| Scratchpad for side calculations, one per course, its bubble under aka | `src/lib/scratch.ts`, `src/ui/Scratch.tsx` (ink with the key `s:<course>:0`) |
| aka, the chat of a course | `src/lib/tutor.ts` (what it knows), `chat.ts`, `src/ui/Chat.tsx`, mode `chat` in `worker/prompts.ts` |
| Repairing LaTeX in answers of the AI before they are saved: checked by KaTeX, at most 3 more requests | `src/lib/heal.ts`, mode `repair` in `worker/prompts.ts` |
| “Slide 7” in a text shows that page | `src/lib/pageref.ts` (finds the reference and its file), `src/ui/PageRefs.tsx` |
| How long topics get, written part by part | `src/lib/depth.ts`, `writeLong` in `writer.ts`, `src/ui/Length.tsx` |
| Websites and open textbooks as sources | `src/lib/web.ts`, `worker/sources.ts` |
| Web search and the reader inside the app, without AI | `src/ui/WebSearch.tsx`, `src/lib/web.ts`, `websearch` in `worker/sources.ts` |
| Own API keys (Gemini, OpenRouter, OpenAI, Claude) | `src/lib/own.ts`, `withOwnKey` in `worker/ai.ts`, `src/ui/OwnAi.tsx` |
| Ollama, asked straight from the browser | `src/lib/ollama.ts` |
| Blocks for proofs, examples, tricks and deep dives | `src/lib/boxes.ts`, `src/ui/Reader.tsx` |
| Tips, plots and diagrams in topics | `src/lib/visuals.ts`, `src/ui/Visual.tsx` |
| AI practice problems | `src/lib/practice.ts` |
| Exam forensics: counted on the device, read by AI (mode `fingerprint`, kept in the course record), and the boss exam (mode `practice` with base `exam`) | `src/lib/forensics.ts`, `src/ui/Forensics.tsx` |
| Mock exams about chosen topics, from existing problems or written by AI | `src/lib/topicExam.ts`, `mock.ts`, `src/ui/MockExam.tsx` |
| Notebooks: Python in the page | `src/lib/notebook.ts`, `notebook.worker.ts`, `kernel.py`, `src/ui/Notebook.tsx` |
| Notebooks written by AI for one topic, several or a whole course, and which Python packages run here | `src/lib/notebookai.ts`, `libraries.ts`, `src/ui/MakeNotebook.tsx`, mode `notebook` in `worker/` |
| Opening a notebook in Google Colab | `src/lib/colab.ts`, `public/colab.html`, `public/colab.js`. Needs `VITE_GOOGLE_CLIENT_ID` as a variable of the build: an OAuth client of the type “Web application” in the Google Cloud console, with `https://akademiq.app/colab` as redirect URI and the Drive API turned on. The id is public. Without it, the file is saved and Colab opens empty |
| Study page and exam mode on phones | `src/ui/Phone.tsx` |
| Analytics and study time | `src/ui/Analytics.tsx`, `src/lib/stats.ts`, `clock.ts` |
| Keeping the screen on while AI works | `src/lib/awake.ts` |
| Local database and sync | `src/lib/db.ts`, `sync.ts`, `merge.ts` |
| Server: accounts, sync, files, AI | `worker/` (Cloudflare Worker, D1, R2) |

`src/lib/backend.ts` is the only file that talks to the server.

## Deploy

Cloudflare builds and deploys every push to `main` (build command `npm run build`, deploy command `npx wrangler deploy`).
The AI keys are Worker secrets named `GEMINI_API_KEY` and `OPENROUTER_API_KEY`. Never put them in this repo.
The web search needs no key. With the secret `BRAVE_API_KEY` it asks Brave first instead of DuckDuckGo.
After adding a file to `migrations/`, run `npx wrangler d1 migrations apply akademiq --remote`.

`npm run build` also runs the logic tests, so a failing test stops a release.

## Develop

    npm install
    npx wrangler d1 migrations apply akademiq --local
    npm run build && npm run server   # http://localhost:8787

`npx vitest run test/logic.test.ts` tests import, pen and merging. `test/api.test.ts` needs the server running. `npm run test:browser` runs the app in a real browser with the sample files in `test/samples/`.
`npx tsx test/survey.ts <unpacked course> 1` prints how a real course is sorted and split.

Accounts need an invite link, which the owner creates in the settings.

## Future work

Ideas, not promises. The order inside each group is roughly by value for studying.

**Next**
- [x] Simpler wording: rewrite a paragraph in easier words, in the cloud or on the device
- [x] Measure the small models with the second drawing test, and suggest the best one for each device
- [x] Practice problems from the AI on the device, with their results checked by calculation

**Studying**
- [x] Spaced repetition: questions and explained terms come back shortly before they are forgotten
- [x] Study plan: enter the exam date and get a plan for each day, adjusted to what is done
- [x] Weak spots: find the topics where checks and mock exams lost points, and practise exactly those
- [x] aka reads all lecture pages, not only the topics written from them, and names the page
- [x] Talk to aka by voice
- [x] Mock exams put together from past exams and practice problems, in the style of the course
- [x] Formula sheet: collect all formulas of a course on pages that can be printed
- [x] Search through a course: topics, problems, terms and files

**Writing**
- [x] Select handwriting with a lasso to move, resize or copy it
- [x] Straight lines, axes and simple shapes that snap into place
- [x] Export solutions with handwriting as a PDF, for example to hand them in

**Courses**
- [x] Languages written from right to left, such as Arabic
- [x] Both languages next to each other, paragraph by paragraph
- [x] Export questions to Anki
- [x] Download everything as one backup file, and restore it
- [x] More visuals: function plots with sliders, small data charts, geometric sketches

**Technical**
- [x] Browser tests with their own sample files in the `Test` action
- [x] Remove the last leftovers of the former Android app: `/update/`, `bundle.ts`, `src/lib/update.ts` and the Capacitor packages. Installed old apps still use them to tell people to switch
- [x] Larger plans with more courses, storage and AI requests
