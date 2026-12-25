<div align="center">

<img src="docs/images/icon.png" width="80" alt="">

# Lyceum

**Turn any LLM chat into a real course, then study it on your own computer and phone.**

Readings, homework, tests, grades and a study schedule. No account, no subscription, no cloud.

[![CI](https://github.com/Echopraxic/lyceum/actions/workflows/ci.yml/badge.svg)](https://github.com/Echopraxic/lyceum/actions/workflows/ci.yml)
![Node 22.18 or later](https://img.shields.io/badge/node-%E2%89%A5%2022.18-2f5d50)
![TypeScript](https://img.shields.io/badge/TypeScript-2f5d50)
![Android 8 or later](https://img.shields.io/badge/Android-8%2B-2f5d50)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/reading-dark.png">
  <img src="docs/images/reading.png" width="860" alt="A reading in Lyceum, with the course outline on the left and typeset math in the text">
</picture>

</div>

## How it works

1. **Ask for a course.** Fill in five lines of the [course prompt](COURSE_PROMPT.md) and paste it into any LLM chat, free ones included.
2. **Paste the replies into Lyceum.** It checks each file and shows you what it found before saving anything.
3. **Study.** Read, do the homework, take the tests, and see your grade and what to do next.

Lyceum never calls an AI service itself. For written answers, it makes a grading prompt that you paste into a chat, then reads the scores from the reply. You can also score them yourself.

## What you get

- **Readings** from text, Word and PDF files, with typeset math, code blocks, an outline and your place saved.
- **Homework, projects, tests and exams** with multiple choice, select-all, number, short and written questions. Answers save as you type.
- **Grades** with weights and a full attempt history. If an answer key is wrong, correct it and past grades update.
- **A schedule** built from your study days and minutes. It adjusts when you miss a week or get ahead.
- **Nothing locked.** Open any lesson or test in any order.
- **Works offline**, on the computer and the phone, and syncs when they can reach each other.
- **Your files stay yours.** Courses are plain files in a folder, and Lyceum never edits or deletes the originals.

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/course-dark.png">
  <img src="docs/images/course.png" width="860" alt="A course page showing the grade, the planned finish date and finished lessons">
</picture>
</div>

## Get started

You need [Node.js](https://nodejs.org) 22.18 or later.

```sh
git clone https://github.com/Echopraxic/lyceum.git
cd lyceum
npm install
npm start
```

Lyceum opens at `http://localhost:8420`. Choose **Add course** to get the course prompt and paste in the replies.

To look around first, copy the sample course, `fixtures/sample-course/intro-bayes`, into the `courses` folder. It appears without a restart.

Your progress is stored in the `data` folder, with a daily backup. You can also export and import it from Settings.

## On your phone

<div align="center">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-home-dark.png"><img src="docs/images/phone-home.png" width="250" alt="Your courses on a phone"></picture>
&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-reading-dark.png"><img src="docs/images/phone-reading.png" width="250" alt="A reading on a phone"></picture>
&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-test-dark.png"><img src="docs/images/phone-test.png" width="250" alt="A test on a phone"></picture>
</div>

A small Android app (1.6 MB, Android 8 or later) keeps downloaded courses on the phone and syncs with your computer over home Wi-Fi. There is no iPhone app.

1. On the phone, download `lyceum.apk` from the [latest release](https://github.com/Echopraxic/lyceum/releases/latest) and open it. It isn't on an app store, so Android asks you to allow the install.
2. On the computer, open **Settings > Phone setup**, turn on Wi-Fi access and choose **Pair a phone**.
3. In the app, scan the code, or type the ten characters shown under it.

<details>
<summary>Build the app yourself</summary>

You need a Java JDK (17 or later) with `JAVA_HOME` set, and the [Android SDK](https://developer.android.com/studio#command-line-tools-only) with `platforms;android-35` and `build-tools;35.0.1` and `ANDROID_HOME` set. Then run:

```sh
node scripts/build-apk.mjs
```

The app is written to `android/dist/lyceum.apk`, signed with a key made on first use in `data/android`. Back that folder up: Android only accepts updates signed with the same key. For the same reason, your build can't update an app installed from a release, or the other way round.

</details>

## Privacy

- Lyceum runs on your computer and answers only that computer until you turn on Wi-Fi access.
- Phones connect over an encrypted link. Each one is paired with a code that works once and expires after ten minutes, and you can remove it at any time.
- No analytics or tracking. The one outside service Lyceum contacts is [Crossref](https://www.crossref.org), to check the papers a course cites.

## For developers

```sh
npm test                          # unit tests
npm run typecheck
npx playwright install chromium   # once, before the browser tests
npm run test:e2e -- --workers=3   # browser tests
```

| Folder | What it holds |
|---|---|
| `packages/core` | Parsing, grading, scheduling and progress, as pure functions |
| `packages/server` | The local server: Fastify and SQLite |
| `packages/web` | The app: React, Vite, IndexedDB and a service worker |
| `android` | The Android app: a WebView around the same web app, with no libraries |
| `e2e` | Playwright tests, including the offline phone check |

Progress is an append-only list of events. The computer and phone swap the events they are missing, and both work out the same grades from them.

[BUILD_GUIDE.md](BUILD_GUIDE.md) is the design, including the course file format. [DECISIONS.md](DECISIONS.md) records why things are the way they are.

## License

[MIT](LICENSE)
