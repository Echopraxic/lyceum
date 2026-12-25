# Lyceum

A single-learner learning platform that runs on one computer, with an offline phone PWA that syncs.
`BUILD_GUIDE.md` is the source of truth. Ambiguities resolved during the build are recorded in `DECISIONS.md`.

## Commands

```sh
npm install                 # install all workspaces (Node >= 22.18)
npm test                    # run all Vitest suites; use this, not `npx vitest` (Windows drive-letter issue, see DECISIONS.md)
npm run typecheck           # tsc --noEmit for core, server and web
npm run fixtures:docx       # regenerate fixtures/sample-course-docx from the .txt sample
node scripts/make-review-fixtures.ts   # regenerate fixtures/messy-tests, then strip their metadata
node scripts/strip-docx-metadata.ts <folder>   # blank author names in .docx before committing
node scripts/make-icons.ts   # regenerate the app icons in packages/web/public
npm start                   # build if needed, start http://localhost:8420, open the browser
node scripts/build-apk.mjs  # build the Android app: android/dist/lyceum.apk (tools and signing key: see DECISIONS.md; --debug for a debuggable one)
npm run build               # build the web app (Vite) and bundle the server (esbuild)
npm run test:e2e            # Playwright: builds, then tests e2e/ against temporary folders; screenshots in test-results/screens
```

Workspaces: `packages/core` (pure logic), `packages/server` (Node, Fastify, SQLite), `packages/web` (React, Vite, PWA).

## Three rules

1. **`packages/core` stays pure.** No file, network, DOM or clock access. The current date is always passed in.
2. **Progress is append-only events.** Never store "current progress" as editable rows. State = reduce(events sorted by `at`, then `id`).
3. **Original course files are never modified or deleted.** Reviewed tests are written as `<name>.reviewed.txt`; replaced pasted files move to `courses/<id>/.replaced/`.

## Not in the MVP

Do not add these or lay groundwork for them: accounts, sharing, hosting, AI API calls, a course editor, video, streaks or points, spaced repetition, notifications, app-store apps, scanned-document OCR, tests made from PDFs (PDFs are readings only).

## Layout

- `packages/core/src`: `text` (normalizing, typography folding, hashing), `number`, `tokenize` (labels, markdown stripping, CODE blocks), `plan`, `assessment`, `reading`, `serialize`, `course` (file resolution, building a course), `events` (zod schemas), `reducer`.
- `packages/core/src` also: `progress` (done, next unfinished, course progress), `math` ($ and $$ splitting), `rich` (CODE blocks in question text), `grading` (scoring, corrections), `grades` (item and course grades, letters), `written` (grading prompt and reply parser), `pace` (schedule, status, suggestions, today's plan), `import` (planning a paste), `sources` (DOIs, title matching), `review` (guessing questions, review cards, LLM prompt), `progress-file` (progress export and import).
- `packages/server/src`: `files` (.docx/.txt/.md to text, loading a course folder), `store` (SQLite event store), `library` (course folder watcher), `app` (HTTP API and static files), `importer` (the only code that writes into courses/), `review`, `crossref`, `backup`, `devices` (device labels), `wifi` (the HTTPS listener for paired phones, off by default), `certificate` (its self-signed certificate), `typed-code` (the short pairing code), `main`.
- `packages/web/src`: `db` (Dexie), `sync` (SyncClient), `drafts` (test answers in progress), `dates` and `use-today` (local calendar), `app-state`, `router`, `use-position`, `pwa` (install, update), `native` (the bridge to the Android app), `sw` (service worker), `downloads` and `files-cache` (courses on this device), `theme`, `screens/`, `components/`, `styles.css`.
- `android/`: the sideloaded Android app, a WebView around the built web app (`MainActivity`) and the paired computer (`Computer`).
- `.github/workflows/ci.yml`: types, unit tests (Linux and Windows), browser tests and an Android build on every push. `README.md` is for visitors on GitHub; its pictures are in `docs/images`.
- `e2e/`: Playwright tests, including the M2 and M3 "done when" checks, the pacing flows (fixed clock) and the offline phone check (two browser contexts).
- `fixtures/sample-course/intro-bayes`: the sample course in .txt; `fixtures/sample-course-docx`: generated Word-damaged copies; `fixtures/sample-course-word` and `-gdocs`: copies saved by the real apps (tested when present). `fixtures/messy-tests`: three messy Word tests for the review screen; `fixtures/chat-replies`: a hand-made chat reply for paste import.
- A test in `packages/server/src/core-purity.test.ts` fails if core gains file, network, DOM, clock or random access.

## Working rules

- Work milestone by milestone (BUILD_GUIDE section 11). Plan briefly, then stop for approval after each.
- Write tests first for parsing, grading, pacing and sync.
- The course file format is `LABEL: value` lines. Do not switch it to YAML, JSON or Markdown.
- Check each screen with Playwright at 1280 px and 390 px before calling it done.
- Git commits never carry Claude/Anthropic attribution.
