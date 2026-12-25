# Decisions

Choices made where BUILD_GUIDE.md was silent or ambiguous. Newest at the bottom of each section.

## Setup and workflow (learner's answers, 2026-12-07)

- **COURSE_PROMPT.md**: the learner supplies their own copy. The parser follows BUILD_GUIDE section 3; any conflict with the prompt is raised, not silently resolved.
- **LLM chat**: mainly ChatGPT. Paste-back parsing (imports, grades) is tested against ChatGPT-style replies: markdown, code fences, chatter before and after.
- **Word apps**: Microsoft Word and Google Docs. Fixtures include .docx files saved by both.
- **Phone**: Android (Chrome PWA). iOS-specific workarounds are not a priority, but nothing relies on background sync anyway (guide section 4).
- **courses/** lives inside the Lyceum folder, git-ignored. It is not in a cloud-synced folder.
- **Version control**: git, pushed to a public GitHub repo `Echopraxic/lyceum`. `courses/` and `data/` are git-ignored, so no study material or progress is published. One commit per approved milestone.
- **Sample course**: Introduction to Bayesian Statistics, matching the guide's examples.
- **.docx fixtures**: generated in code for automated tests, plus copies the learner makes by pasting into Word and Google Docs.
- **First real courses** may be math/statistics, programming, science or humanities, so LaTeX, code, numbers and essays all get realistic test cases.

## File format

- **Markdown decoration is stripped from label lines.** Before a line is checked for a label, leading `#`, `>`, `-`, `*`, `+`, list numbers (`1.`, `1)`) and surrounding `**`/`__` are removed, so `**COURSE:** Intro`, `## MODULE 1: Basics` and `- OPTION A: x` are all read as labels. The format itself is unchanged.
- **Course ID is the folder name**, as in the guide. Renaming a folder starts afresh; old events stay in the database and reattach if the name comes back.
- **An item removed from course-plan is hidden**: it leaves the course page, grades and schedule. Its events are kept and it reappears with its progress if the ID returns.
- **Questions are identified by their written number** (`QUESTION 4` is question 4 in answers, grading prompts and corrections). Duplicate numbers are an error (review screen). Gaps are allowed.
- **A missing question TYPE is inferred when it is unambiguous**: options and one letter → `choice`; several letters → `multiple`; `true`/`false` → `truefalse`; a numeric answer → `number`; `ACCEPT` → `short`; `MODEL ANSWER` → `written`. Otherwise an error names the question.
- **Question text, options, explanations and model answers support LaTeX (`$`, `$$`) and `CODE:` … `END CODE` blocks**, the same as readings.
- **Markdown stripping is tentative.** Decoration is removed only if a recognized label remains afterwards; otherwise the line is kept as written, so bullets in question text and readings survive. Trailing `**` after a value is also removed (`**COURSE: Intro**`). Nothing inside `CODE:` … `END CODE` is stripped or scanned for labels.
- **Typography is folded across all of course-plan and test files** (not only label lines, extending guide section 3): curly quotes → straight, en/em dashes → `-`/`--`, `…` → `...`, Unicode minus → `-`, non-breaking spaces → spaces. The same folding applies to .txt and .docx, so a Word copy parses exactly like the original. Readings keep their typography for display; when tests compare reading output, they compare with folding applied.
- **The plan's TYPE decides whether an item is a reading or a test.** If the file's first line disagrees (e.g. a `reading` item whose file starts `TEST:`), the item goes to the review screen. A test file is never shown as a reading.
- **Context rule for written questions:** after `MODEL ANSWER` or `RUBRIC` within a question, the labels `ANSWER`, `ACCEPT`, `OPTION` and `TOLERANCE` count as text until the next `QUESTION`.
- **The serializer always writes an explicit TYPE** (including inferred ones) and canonical uppercase labels, so parse → serialize → parse is stable.

## Numbers

- **Commas are thousands separators only.** `1,234` = 1234. A comma not followed by a group of three digits (`0,15`) is rejected with "use a dot for decimals". `0,154` reads as 154 under that rule, so it is also rejected whenever it starts with `0,`.
- **The number parser is in core from M1** (type inference needs it) and accepts: Unicode minus, vulgar fractions (½), plain fractions (`3/4`), `1.5e-3`, `1.5×10^-3`, `1.5 x 10^-3`, `1.5*10^-3`.

## Data

- **Correction hash**: `question_corrected` stores a hash of the question text after typography folding and whitespace collapsing, so re-saving a file in Word does not orphan corrections. The hash is a pure-JS function in core (no Web Crypto dependency), so it runs the same in Node and the browser.
- **Forward compatibility**: every event type has a zod schema. The server stores any event with a valid envelope (id, deviceId, courseId, at, type), even an unknown type. The reducer skips unknown types and invalid payloads instead of throwing, so a phone and computer on different app versions can still sync.

## Milestone 1 (2026-12-07)

### Learner's answers

- **Blank lines are dropped everywhere, including inside `CODE` blocks.** Word and Google Docs add blank paragraphs on paste and the app can't tell them from intended ones. Code keeps its indentation (from .txt; Word often loses it anyway).

### Course plan

- **Item IDs are lowercased** (`M1-Reading` → `m1-reading`). Allowed characters: lowercase letters, digits, `.`, `-`, `_`.
- **`FILE` defaults to the item ID** when the line is missing (COURSE_PROMPT.md always writes them equal).
- **`MINUTES`** takes the number in the value; a range (`45-60`) uses the upper bound; `hours` multiplies by 60. Unreadable → 45 with a warning.
- **`WEIGHTS`** reads `homework N`, `tests N`, `final N` in any order, with optional colons and `%`. A category not listed gets weight 0.
- **Item `TYPE` synonyms**: `quiz`, `exam` → test; `final exam` → final; `assignment`, `exercises`, `problem set` → homework; `lesson` → reading. A missing or unknown TYPE is an error. An untyped item whose file is a test goes to review; it is never shown as a reading.
- **COURSE_PROMPT.md fit**: the final exam sits in its own last module, as the prompt asks; nothing special is needed. The "Get course prompt" button (M5) will copy only the text below the `---` line, which is the part the prompt says to paste.

- **Saved files are unwrapped.** COURSE_PROMPT.md has the learner save each chat code block as a file, so a saved file may still contain `FILE START:` … `FILE END` and chat text around it. If a file has a `FILE START:` line, only the lines up to `FILE END` are read (markdown around either line is ignored). No `FILE END` gives a warning that the chat may have been cut off; several blocks or a name that doesn't match the file name also give warnings. This extends guide section 7's paste rule to saved files; core's `findWrappedFiles` will also serve the M5 paste importer.

### Tests and homework

- **The first line (`TEST:`/`HOMEWORK:`/`FINAL:`) is optional.** Missing → a warning only. If it disagrees with the plan's type (e.g. `TEST:` on a homework item), the plan wins with a warning; both are assessments, so nothing leaks.
- **Question `TYPE` synonyms**: `multiple choice`/`mcq`/`single` → choice; `select all`/`checkboxes`/`multiple select` → multiple; `true/false`/`tf` → truefalse; `numeric`/`calculation` → number; `short answer`/`fill in the blank` → short; `essay`/`long answer`/`proof`/`open-ended` → written.
- **Answer leniency**: letters as `A, C`, `A and C`, `(B)`; truefalse as `true/false/t/f/yes/no`; a number answer followed by words (`0.154 (rounded)`) uses the number with a warning; `TOLERANCE` may start with `±`, but a percentage is an error (tolerance is absolute). A `short` question with `ANSWER` but no `ACCEPT` uses `ANSWER` with a warning.
- **A question with an error is left out of the parsed test** and the file goes to the review screen; the rest of the course still works.
- **A PDF named as a test, homework or final** goes to review (PDFs are readings only).
- **A file with `HEADING` or `SOURCE` labels is a reading**, even if it has worked examples written as `QUESTION`/`ANSWER`. Only a `TEST:`/`HOMEWORK:`/`FINAL:` first line makes such a file a test.
- **A file over 50 MB** stays listed and goes to review with a "too large" message, rather than looking as if it were missing.

### Files and storage

- **.docx → lines** via mammoth's HTML, not its raw-text mode: one line per paragraph, heading, list item or table cell, plus a line break for every soft break (Shift+Enter). Google Docs stores pasted lines as soft breaks, and raw-text mode dropped them, gluing `QUESTION 1: ...` and `TYPE: choice` into one line. Found on the learner's own Google Docs file. The generated fixtures include soft-break files.
- **Weekdays are numbered 0 = Sunday … 6 = Saturday** in events.
- **`attempt_submitted` also stores `itemType`** (homework, test or final), which the guide's table doesn't list. It fixes whether the attempt counts as best-attempt or first-attempt even if the plan's TYPE changes later.
- **Pace start date**: if a `pace_changed` event exists without a `course_started`, the start date is left empty rather than derived from a UTC timestamp.
- **Event store**: SQLite table `events` numbered by `seq` (arrival order); `PRAGMA user_version` tracks the schema. Payloads are stored as JSON text. Unknown event types with a valid envelope are stored and synced.
- **Reducer ties**: events sort by `at`, then `id`, then full content. A repeated event ID keeps the first after sorting; a repeated attempt ID keeps the first attempt.

### Tooling

- **Run tests with `npm test`, not `npx vitest`.** On Windows, a working directory spelled with a lowercase drive letter (`c:\...`, as VS Code terminals open it) makes Vitest load two copies of itself, and every suite fails with "failed to find the current suite" or "Cannot read properties of undefined (reading 'config')". `scripts/vitest.mjs` starts Vitest from the uppercase spelling. Vitest's on-disk module cache (`fsModuleCache`) is also off; the suite takes about 2 seconds without it.
- `npm run fixtures:docx` regenerates the Word-damaged .docx copies of the sample. `node scripts/strip-docx-metadata.ts <folder>` blanks author names in hand-made .docx files before they are committed.

## Milestone 2 (2026-12-08)

### Learner's answers

- **Look: "classic library".** Source Serif 4 for reading text and headings, Inter for the interface, a deep green accent (#2F5D50) on a warm off-white page (#FBF9F4). Dark mode follows the system setting.
- **Reading position is synced** between devices, through a new event (below).
- **Completion is a "Mark complete" button only**; scrolling to the end does not complete a reading. "Mark as not done" records `item_reopened`.
- **Next up** shows, for each course, the first unfinished item in course order. Pacing replaces this in M4.
- **Navigation**: a collapsible course outline beside the reading (an overlay under 900 px), plus previous/next links.
- **Homework and tests are hidden until M3.** Course pages, progress and Next up count readings only.

### Reading

- **New event `reading_position`** `{ itemId, fraction 0–1, anchor?, page? }`; the latest by (at, id) wins. It is recorded when scrolling has stopped for 10 seconds and moved at least 3%, when the page is hidden, and when the learner leaves the reading. A position at the very top is not recorded. PDFs record the page (after 4 seconds on a page). The guide's event table doesn't list it; it follows the same append-only rule.
- **Restoring**: by fraction of the page. The `anchor` is the heading above the position; if the fraction now lands under a different heading (the file was edited) and that heading still exists, the reader goes to the heading instead. Readings already marked done open at the top. A note offers "Back to the top".
- **Math**: `$$…$$` is display math, `$…$` inline. To keep "$5 and $10" as text, Pandoc's rule applies: an opening `$` must be followed by a non-space; a closing `$` must follow a non-space and not be followed by a digit. `\$` is a literal dollar sign. (`splitMath` in core.)
- **Word readings without Lyceum labels** are shown in Word's layout: the server converts the .docx to HTML with mammoth (`GET /api/files/:course/:file?format=html`), and the browser sanitises it with DOMPurify. Styles, classes, ids, forms, frames and SVG are removed; images are kept only when embedded (`data:image/…`); links open in a new tab. If that fails, the parsed text is shown with a notice. Templated .docx readings use the same renderer as .txt.
- **PDFs** show one page at a time on a canvas (pdf.js), with previous/next page, a page box, zoom steps and "Fit width" (the default).
- **Sources** are shown with "Listed by the course author. Lyceum has not checked them." Only `http(s)` links become links.
- **Text size** (90–140%) and whether the outline is open are kept per device in the browser, not as events: they are display preferences, not progress.

### Server and sync

- **Course changes reach open pages by polling.** Each sync reply includes every course's version (a hash of the parser version and each file's name, size and modified time). The app syncs every 3 seconds while visible, on focus, when the network returns and after each event, and refetches a course whose version changed. This is how a dropped-in folder appears without a restart. No WebSocket.
- **The server is bundled with esbuild** to `packages/server/dist/main.js` (core imports have no file extensions, so Node can't run the TypeScript sources directly). Fastify, chokidar, better-sqlite3, mammoth and zod stay external. `npm start` rebuilds the server or web app when any source file is newer than the build.
- **Backups**: once per local day, `data/backups/progress-YYYY-MM-DD.db` via SQLite's online backup; the newest 14 are kept.
- **Security**: the server listens on 127.0.0.1 only and refuses requests whose Host or Origin isn't this server (`LYCEUM_HOSTS` and `LYCEUM_ORIGINS`, once planned for the phone, were removed on 2026-12-24). Files are served only if they are in the course's file list and resolve inside the course folder.
- **Environment overrides** (used by the e2e tests): `LYCEUM_PORT`, `LYCEUM_COURSES`, `LYCEUM_DATA`, `LYCEUM_WEB`.

## Milestone 3 (2026-12-08)

### Learner's answers

- **No timer** on tests. Nothing about time is shown while taking one.
- **Practice retakes allowed.** Any test or the final can be retaken as often as the learner likes; only the first attempt counts and later ones are labelled "Practice". Homework counts the best attempt.
- **Homework shows answers after submitting**, like tests. No per-question checking.
- **Grades show percent and letter**, e.g. "87% · B". A 90, B 80, C 70, D 60, below 60 F. No plus or minus.

### Scoring and grades

- **Number answers**: default tolerance is 1% of the absolute value of the answer, or 0.01 for 0; the tolerance is inclusive, with a tiny allowance for floating point (0.156 against 0.154 ± 0.002 counts). An answer that can't be read as a number is wrong, and the results page says why.
- **Short answers** match after folding typography (curly quotes), collapsing spaces, ignoring case and removing final `.!?,;:`. Punctuation inside is kept.
- **Multiple** with no picks is blank (0). Letters that aren't options count as wrong picks.
- **A blank written answer scores 0 automatically**, so it never holds an attempt in "Waiting for grading". Written scores above the maximum are clamped.
- **Letters use the rounded percent**, so "90%" is never shown with a B.
- **Tests and the final**: the first attempt by time counts. If it waits for written grading, the item waits; a graded practice retake never stands in for it. The rule (first or best) comes from the item type stored with the first attempt.
- **All questions removed** leaves an attempt ungraded rather than 0/0, and it doesn't count.
- **Course grade**: only items in the current plan count. If every graded category has weight 0, graded points are pooled instead of giving no grade.

### Corrections

- A correction applies to every attempt whose question (same item and number) has the same text hash, past and future. The new answer is typed in file syntax (`B`, `A, C`, `true`, `0.154`, `a | b`) and parsed by the same parsers as the course files. A number correction keeps the old tolerance unless a new one is given.
- A correction that doesn't fit the question (e.g. made on a newer version, or a letter that isn't an option) is ignored, never a crash. Written questions can only be removed from the grade.
- "Undo" is another correction: "Go back to the file's answer" records the file's own key; a removed question can be put back the same way (not written questions, which have no key).

### Taking tests

- **Answers in progress** are a per-device draft in IndexedDB (`drafts` table, database version 2), saved 0.3 s after each change and when the page is hidden or left. They do not sync (guide section 4). The draft stores each question's text hash; if the file changes, answers to changed questions are cleared with a notice.
- **The attempt ID is made when the draft starts**, so a double submit or a retry after an error can only create one attempt (a repeated attempt ID keeps the first).
- A test file with errors (status review) can't be taken; it shows the problems. The review screen is M5.
- Test files never open as readings: items route by type.

### Written-answer round trip

- **Attempt code**: 6 characters from a hash of the attempt ID, using letters and digits without I, L, O, 0 and 1.
- **The prompt** includes each answered, not-removed written question with its text, MAX, RUBRIC, MODEL ANSWER and the answer between ANSWER START and ANSWER END, then the reply format from the guide.
- **Reading the reply**: only the last ATTEMPT block counts (so pasting the prompt along with the reply works); code fences, bold labels and chatter are ignored; `SCORE: 7/10` reads 7; FEEDBACK may run over several lines. A missing or wrong attempt code rejects the reply. Out-of-range scores and questions that aren't written questions in the attempt are listed as errors, and the rest can still be saved after the learner confirms them. A question graded twice uses the last.
- The prompt is also shown in a selectable box, because copying needs a secure context (the phone over plain http in M6 may block it).

## Milestone 4 (2026-12-08)

### Learner's answers

- **Setting a pace is optional**: a "Set a pace" button on the course page. Without a pace everything works as before and no dates are shown.
- **Next up shows today's plan** for a paced course: overdue items and what the schedule puts on today. On a day with nothing planned it shows the next item with its date.
- **Show the combined load**: the pace form and Next up say how many minutes are planned across courses. Nothing changes automatically.
- **Items already done are skipped** when the schedule and baseline are made.

### Pacing rules

- **Dates** are local `YYYY-MM-DD` strings; core turns them into whole day numbers, so daylight saving and time zones can't shift them. The web app derives "today" from local date parts, never from UTC, and rechecks it every minute and on focus.
- **Work finished today comes out of today's minutes**, so completing the day's items shows "Done for today" instead of refilling the day. This needs the completion time, now kept in reduced state as `completedAt` (no new event). A retake doesn't move it.
- **Progress inside an item isn't tracked.** The schedule is rebuilt from unfinished items (guide section 5), so partway through an item that spans several days the projected finish counts all of it again, and can read a few days late until the item is marked done.
- **Today's plan**: "planned for <date>" items are unfinished ones whose baseline date has passed (up to 3 shown, then a count), followed by what the current schedule puts on today. With nothing listed, the next item and its due date.
- **Status** compares calendar days between projected and baseline finish: within 2 either way is on track.
- **Suggestions** when behind: the smallest minutes (steps of 5, at most double) and/or one added weekday (the one finishing earliest) that reach the baseline date, plus "keep my pace and move the finish date" (`pace_changed` with `rebaseline`).
- **Change pace** keeps the baseline unless "make the new finish date my target" is ticked. The start date can only be changed before it arrives, which records a new `course_started`.
- **Items added to a plan after the baseline** have no target date; they push the projected finish later and so can show as behind. Items with a missing file are still scheduled.
- There is no "stop pacing"; the guide doesn't ask for it.

### A fix to milestone 2

- The page no longer uses `scroll-padding-top`. It made focusing a link in the sticky header scroll the page, which lost the reader's place and saved the wrong position. Content uses `scroll-margin-top` instead.

## Milestone 5 (2026-12-08)

### Learner's answers

- **Pasting is in two places**: an Add course page for new courses, and a paste action on each course page that already knows the course.
- **A new course's folder name** is filled in from its title and can be changed in the preview, before anything is saved.
- **A pasted test that an existing Word or Markdown file would hide** is saved as `<name>.reviewed.txt`, only if it has no errors. The existing file is not touched.
- **Sources are checked at import time**: DOIs are looked up on Crossref during the paste preview. Files dropped into a folder are checked when the reading is opened.
- **Real-course check**: the learner supplies ChatGPT replies in `courses/` (git-ignored). They are never committed.
- **Bold or highlighted options on the review screen** are labelled "suggested" but not selected; the learner picks every answer.
- **Outside material in readings** (learner's choice, 2026-12-08): COURSE_PROMPT.md now asks each reading to assign the best free lectures, chapters or papers, as a `HEADING: Outside material` section, in addition to the self-contained text, with their time counted in MINUTES. Existing courses are not changed.
- **Answer patterns** (2026-12-08): in the courses written so far, the correct choice was the longest option in 84 to 89% of questions, and most "select all" questions had three correct answers out of four. COURSE_PROMPT.md now asks for options of similar length and a varied number of correct answers. A local check enforces this for the Quant Trading Academy; the two earlier courses still show the pattern and are unchanged.

### Paste import

- **Names are hostile.** A FILE START name or folder name with a slash, `..`, a drive letter, a leading dot, `~$`, a Windows reserved name or character, a trailing dot or space, or more than 120 characters is not saved. A name may carry `.txt` or `.md`; `.docx` and `.pdf` blocks are refused.
- **What gets saved.** Cut-off blocks (no FILE END) are listed and never saved. A name repeated in one paste uses the last copy. An identical file is left alone. A name matching an existing file in another case takes the existing spelling. A file the plan doesn't list is saved with a warning. Code-fence lines at the edges of a block are removed.
- **Hidden files.** If a Word or Markdown file of the same name would be used instead of the pasted `.txt`: a test with no errors is saved as `<name>.reviewed.txt`; a test with errors, or a reading, is not saved, and the preview says which file is in the way.
- **Replacing** moves the old `.txt` (and any reviewed copy made from it) to `.replaced/` with a UTC timestamp, after a tick box. The new text is written to a temporary dotfile first, so a failed write leaves the old file in place.
- **Saving re-plans on the server** from the pasted text; file paths from the browser are never used. If the folder changed since the preview, the save is refused.

### Source check

- The server sends Crossref only the DOI, with a generic User-Agent and no email address. Results are cached while the server runs; a failed lookup is retried next time.
- **Not checked** covers every link without a DOI and every network or server failure. Only a real match shows **Found**.
- Titles match loosely: case, punctuation, accents and small words are ignored, and a missing subtitle is allowed.
- `LYCEUM_CROSSREF` overrides the Crossref address (used by tests).

### Review screen

- Available for any test, homework or final from its item page: when the file needs fixing, when a reviewed copy exists, or at `/course/<id>/<item>/review`.
- Word files are read a second way for this screen only (list levels, bold, highlight), so ordinary parsing is unchanged.
- A saved review is reopened exactly. Only if it was hand-edited into having errors is it guessed again.
- Saving needs a type for every question, an answer for each non-written one, and a model answer or rubric for each written one. The server parses the text again and refuses it if there is any error.
- The reviewed copy is always `.reviewed.txt`, whatever the original's extension; an older one moves to `.replaced/`.
- A PDF named as a test shows a message and empty cards.
- Pasting and reviewing need the server; they don't work offline.

## Milestone 6 (2026-12-09)

### Learner's answers

- **The phone is Android (Chrome).** Installing uses Chrome's install prompt; iPhone steps are not built.
- *(Superseded 2026-12-24, see Android app.)* **The Tailscale address is detected.** At start (and again from Settings), the server asks the Tailscale CLI for this computer's `.ts.net` name and allows it in the Host and Origin checks. `LYCEUM_HOSTS` still works as an override.
- **Downloaded courses update on sync.** When a downloaded course changes on the computer, the next sync fetches only the changed files. Downloading a course in the first place is still a button press.
- **All of Settings is built now**: phone setup, devices and last sync, export and import of progress, and the theme.

### Offline app

- The service worker precaches the whole built app, fonts and the PDF worker included. An e2e test fails if any built file is left out.
- Only `/api/files/` has an offline copy, in its own cache (`lyceum-files-v1`) that only the download code fills. Every other request goes to the network, so stale course lists or grades are never shown as current.
- Downloads fetch with an `x-lyceum-download` header, which the service worker always sends to the network. Word files are stored twice: the file and its HTML layout.
- PDFs open with range requests and streaming turned off, so the stored whole file works offline.
- Downloading asks the browser to keep stored data (`storage.persist()`). Settings shows whether it agreed.
- A new version shows an "Update ready" bar. It never appears on a reading, a test in progress or the review screen, so a reload can't interrupt work.
- When the computer can't be reached, the sync label reads "Computer not reachable". Add course, Paste files and Review say they need the computer.

### Tailscale and devices

The Tailscale parts below were removed on 2026-12-24 (see Android app). The devices table stays.

- Detection runs `tailscale status --json` (with `C:\Program Files\Tailscale\tailscale.exe` as a fallback) and reads `Self.DNSName`, with a 3-second limit. A request for an unknown `*.ts.net` host runs it again, at most every 30 seconds. `LYCEUM_TAILSCALE=off` turns it off (used by tests).
- The last refused request (host or origin) is shown in Settings, to help with setup.
- Settings says to use `tailscale serve`, never `funnel`, and that the computer's name appears in public certificate logs. Lyceum never runs either command.
- Each device sends a random ID with its syncs. The server keeps a `devices` table (label from the browser's user agent, first seen, last sync) for the Devices list. It is not progress, so it is an ordinary table, not events.

### Progress file and theme

- Export writes every event on the device as JSON (`format: "lyceum-progress"`, `version: 1`). Import checks the whole file first and refuses it if anything is wrong; events already present are skipped, so importing twice changes nothing. Imported events sync like any others.
- The theme (System, Light or Dark) is per device, kept in `localStorage`, never synced. A script in `index.html` sets it before the first paint.
- Screens are checked at 360 px as well as 390 and 1280.

## Projects category (2026-12-21)

The learner asked for coding projects to carry their own weight in a new course, separate from homework.

- A plan item can have `TYPE: project` (also read: "project check-in"). Its file starts with `PROJECT:`, though `HOMEWORK:` also works, with the usual mismatch warning.
- Projects count the best fully graded attempt, like homework. A project's attempts store `itemType: "project"`.
- `WEIGHTS` reads an optional `projects N`. When it is there, the gradebook shows a Projects row and project items are pooled there.
- When `WEIGHTS` gives no projects weight, project items count as homework, and the plan gets a warning suggesting a weight. Courses without project items grade exactly as before, and their gradebook has no Projects row.
- Older devices that have not updated would refuse a `project` attempt from sync, so update the phone app after the computer.

## Android app instead of Tailscale (2026-12-24)

### Learner's answers

- **Tailscale is replaced.** The learner wanted no account, no company in the middle, no extra program running and few setup steps.
- **Sync over home Wi-Fi only.** Away from home, the phone works from its own copy and syncs on return.
- **A sideloaded APK is fine.** It is not an app-store app, so the "Not in the MVP" list still holds.

### The app

- `android/` is one Java activity around Android's WebView, with no libraries and no Gradle. The web app is copied into the APK, so the phone runs the same code as the desktop.
- The page lives at `https://lyceum.internal`, an address answered entirely inside the app. Being HTTPS, it keeps the service worker, Cache Storage and IndexedDB working as before. Everything else is blocked; tapped links open in the phone's browser.
- GET `/api/` requests are passed on natively. POSTs go through a small bridge (`packages/web/src/native.ts`), because WebView does not show request bodies.
- Android 8 (API 26) or later. pdf.js is its legacy build, because the standard one failed on a phone whose WebView was a few versions old.
- Export and import of progress still work as the way to move progress by hand.

### Wi-Fi access on the computer

- The web server still listens on 127.0.0.1 only. Phones get a second listener, HTTPS on the port after it (8421, or `LYCEUM_WIFI_PORT`), **off until turned on** in Settings.
- The certificate is self-signed and made on the computer (`data/wifi-certificate.json`). The pairing code carries its fingerprint, and the app accepts only that certificate.
- A pairing code works once, for ten minutes. Each phone gets its own key; the computer stores only a hash of it (`data/wifi.json`). Removing a phone in Settings ends its access at once.
- Paired phones can't change Wi-Fi settings, make pairing codes or remove phones. The web app itself is not served over Wi-Fi.
- **A code can also be typed** (`typed-code.ts`, `Pairing.java`): ten characters, eight random and two for the end of the computer's address. The phone fetches the certificate first, then each side proves it knows the code over that certificate; the code is never sent. Five wrong tries end it. The address part assumes a home network whose addresses differ only in the last number; otherwise scan.
- The phone's own camera app can open a scanned code in Lyceum. Any app or web page could send such a link, so the app asks before pairing.
- Pairing tries for up to three rounds of five seconds. On the learner's network the first contact from the phone failed and a later one worked. The app now says what went wrong (different network, no answer, refused).
- After pairing, the phone sends all its events and asks for all of the computer's. Events already present are skipped, so pairing again is harmless.
- The phone syncs every 30 seconds while open instead of every 3, to save battery.

### Building it

- `node scripts/build-apk.mjs` calls the Android command-line tools directly. It looks for them through `JAVA_HOME` and `ANDROID_HOME`, then in `%LOCALAPPDATA%\Lyceum\jdk` and `%LOCALAPPDATA%\Lyceum\android-sdk`. It needs a JDK (17 or later), `platforms;android-35` and `build-tools;35.0.1`.
- The signing key is made on first use in `data/android/`, which is never committed. **Back it up:** Android installs an update only if it is signed with the same key. Without it, the app has to be uninstalled first, which deletes the progress on the phone that has not synced.

## GitHub (2026-12-24)

- **Checks on every push** (`.github/workflows/ci.yml`): types and unit tests on Linux and Windows, browser tests, and an Android build signed with a throwaway key. The real signing key never leaves `data/android/`.
- **`.npmrc` turns off dependency install scripts.** better-sqlite3 ships ready-made binaries, but npm tries to compile it when installing from the lockfile, which fails on Windows without C++ tools. No dependency needs its install script.
- The server creates the `courses` folder when it is missing, as on a fresh copy.
- **MIT license**, and the Android app is published as a GitHub release (learner's choice). Releases are built and signed on the learner's computer. The learner's own courses are never published: `courses/` and `data/` are git-ignored, and only the sample course is in the repository.
