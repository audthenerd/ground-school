# Changelog

All notable changes to Ground School are recorded here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow the rules in [CONTRIBUTING.md](CONTRIBUTING.md#app-releases).

Ground School is a fork of OpenMAIC. Changes made there before the fork are in [CHANGELOG-openmaic.md](CHANGELOG-openmaic.md).

## [Unreleased]

## [1.0.0] - 2027-01-01

The first release of Ground School, based on OpenMAIC 1.3.0-rc.1 plus the upstream changes merged up to 2026-10-27. Version numbers start again at 1.0.0; earlier builds carried OpenMAIC's number.

### Learners

- Narrated RSAF lessons for levels L1, L2 and L3, with briefing slides, an interactive activity, flashcards and a quiz drawn from the question bank.
- Wingman, an AI peer who answers questions during a lesson. Questions and answers are recorded.
- Quizzes are marked on the server, and the answer key stays out of learners' copies of a lesson. Results can be emailed.
- Google sign-in, and a profile page with sign-out.

### Admins

- Generate, resume, repair, preview and approve the lesson for each level. The home page shows learners only the approved lesson.
- Track learners' progress and quiz results, set the pass mark, and send reminders.
- Browse the question bank, and edit the brief given to the AI.
- Edit the instructor and Wingman, and choose their voices. Kokoro, Amazon Polly, Azure Speech, ElevenLabs and MERaLiON are supported.
- Manage AI services, keys, default models and the backup model in the app.
- First-time setup guidance for new admins.

### Deployment

- Docker and Railway deployment, described in [DEPLOY.md](DEPLOY.md).
- `/api/health` reports the release that is running. In Docker it previously always reported `0.1.0`.

### Bug Fixes

- PowerPoint import by the agent and image placement in extracted documents now work in the Docker image. Both run in worker threads whose dependencies were missing from the standalone output, so they failed with `Cannot find package 'linkedom'` and `Cannot find module .../document-image-plan.mjs`. `pnpm build` and `pnpm build:docker` now write each worker there as one self-contained file, and fail if either cannot process a real input on its own.
- On deployments protected by `ACCESS_CODE`, the classroom and library now wait until the access cookie exists before they mount. Previously the page mounted while the access-code modal was still up, document requests were answered 401, and the classroom failed to load until a reload.
- Interactive generation now rejects a widget whose inline handler calls a function the page never defines at classic-script top level, such as `onclick="nextStep()"` beside a script that declared `advanceStep`. Those pages previously passed the syntax check, then failed at runtime with `nextStep is not defined`. The diagram prompt also asks for matching handler names, SVG `fill` on nodes, and an `#experiment` root. `@openmaic/generation` 0.3.29.

[Unreleased]: https://github.com/audthenerd/ground-school/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/audthenerd/ground-school/releases/tag/v1.0.0
