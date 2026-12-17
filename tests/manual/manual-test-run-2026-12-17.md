# Manual test run — 2026-12-17

Run against `main` at `e399aaf`, using the test cases in [`admin-vs-learner-test-cases.md`](./admin-vs-learner-test-cases.md). I drove a real Chromium browser (Playwright) through the running app as an admin and as two learners, and called the APIs directly where a browser can't reach.

Screenshots are in [`screenshots-2026-12-17/`](./screenshots-2026-12-17/).

## Setup, and what it means for the results

| | |
|---|---|
| App | `pnpm dev` (Next.js dev server), local |
| Database | PostgreSQL 16, local, empty at start |
| Sign-in | Google OAuth env set to placeholder values, so the sign-in gate is on. Real Google consent can't be reached from the test machine, so I signed session cookies with the test `AUTH_SESSION_SECRET` (the same HMAC scheme the app uses). |
| Accounts | `admin@groundschool.test` (in `ADMIN_EMAILS`), `ADMIN@GroundSchool.test` (case test), `learner1@…` (Lee), `learner2@…` (Kim) |
| Classrooms | No AI provider keys, so nothing could be generated. I seeded 3 classrooms through the app's own persistence API as the admin (L1 A: 2 slides + 3-question quiz; L1 B: 1 slide + quiz; L2 A: 1 slide + probe pack) and registered them as **ready** candidates directly in `curriculum_candidates`. |
| Not configured | AI models, TTS, SMTP, access code. Anything that needs these was tested only for "fails clearly". |

Seeded classroom IDs are guessable (`gs-l1-a`, …). Real generated IDs are random, which matters for finding F4.

---

## Findings (most severe first)

### F1 — HIGH: The quiz answer key is sent to the learner before they answer
- **Where:** `GET /api/persistence/documents/{stageId}` (loaded when the classroom opens).
- **What:** The response includes every question's `answer` array and `analysis` text. Learner 1 received `qa: ["A"]`, `qb: ["A","B"]` plus explanations before pressing Start Quiz. Anyone can read them in DevTools.
- **Also:** Learners get a **Downloads** menu (PowerPoint, Classroom ZIP, offline HTML, script) that exports the whole classroom, answers included (`learner-downloads.png`).
- **Also:** The Quiz Report shows the correct answers and analysis straight after submitting (`learner-quiz-result.png`). The product requirements say per-question detail is gated until results are released.
- **Test cases:** LRN-QZ-14 **FAIL**, LRN-QZ-06 (works, but against requirements).

### F2 — HIGH: A learner can record any quiz score for themselves
- **Where:** `POST /api/classroom/analytics/quiz-score`.
- **What:** The server stores whatever `earned` / `total` / `results` the browser sends. As learner 2 (Kim), who never opened a slide, I recorded `5/5`, `999/5`, and `5/5` against a classroom that doesn't exist (`no-such-stage`). All returned 200 and were stored.
- **Admin impact:** The Learners page shows Kim as `Quiz: 5/5 ×3`, `Quizzes done: 1/1` with `Scenes: 0/3, Visits: 0` (`admin-learners.png`). With SMTP set up, these would also send result emails.
- **Works correctly:** The score is always stored under the caller's own account. A `ownerId` field in the body is ignored, so a learner can't write scores for someone else.
- **Test cases:** LRN-QZ-13 **FAIL** (self-forgery), PASS (cross-learner).

### F3 — HIGH: Probe-pack rubrics reach learners in the data, only hidden in the UI
- **What:** On screen, learners get the reduced probe view: no rubric, no learner-ID field, no Save (`learner-probe-pack.png`). But the scene data the browser downloads still contains `goodLooksLike` and `notesForAssessor`. I confirmed the marker text `RUBRIC-SECRET` in learner 1's response.
- **Test cases:** LRN-AC-10 **PARTIAL** (UI pass, data fail).

### F4 — MEDIUM: Any signed-in user can read any course by ID
- **What:** Course reads are "capability-by-id" by design (inherited from upstream; see `lib/persistence/owner-bound-document-store.ts`). Learner 1 could read:
  - learner 2's **private** course (`l2-private`, `is_public = false`);
  - the **unapproved** L2 candidate (before it was approved);
  - the **superseded** L1 classroom after a newer one replaced it.
- **Note:** The `is_public` / published flag doesn't restrict reads. Superseded releases stay `is_public = true`.
- **Risk:** Lower with real random IDs, but any ID that leaks (a shared link, an old release a learner already opened, a candidate preview link) stays readable for good.
- **Test cases:** LRN-AC-13 **FAIL** (by design, needs a decision).

### F5 — MEDIUM: Learner history disappears from the admin view when the release changes
- **What:** The admin Learners page reports only on the current live L1 classroom.
- **Seen:** After I deleted the live L1 classroom, the page showed **no learners**, even though 6 quiz-score rows for that classroom are still in the database.
- **Same for replacement:** Activity on a superseded release isn't shown either.
- **Why it matters:** The product requirements want each attempt reconstructable months later.
- **Test cases:** X-01 / X-02 (reporting) **FAIL**.

### F6 — MEDIUM: Short answers get a "base score" when grading is unavailable
- **What:** With no grading model, the short-answer question was given 1 of 2 points with the comment "Grading service unavailable. Base score given."
- **Impact:** That point counts in the stored score, the admin roster, and the result email, while the same question is counted as "incorrect" in the report.
- **Test cases:** LRN-QZ-04 **FAIL** (when grading is down).

### F7 — MEDIUM: Chat hangs forever with no error when it can't run
- **What:** Sending "What does ADOC do?" showed "Wingman is thinking…" for 60+ seconds. No request was sent, and no error or timeout appeared (`learner-chat-60s.png`).
- **Cause here:** No chat model is configured. A real deployment would have one, but the UI should still tell the learner when chat is unavailable.
- **Test cases:** LRN-CLS-06 **BLOCKED / FAIL** (no error).

### F8 — MEDIUM: Approving supersedes everything else, and there's no rollback
- **Supersedes all:** Approving a candidate marks **every other** ready or still-generating candidate at that level as Superseded.
- **No re-approve:** Superseded candidates lose their Approve button, so the UI can't switch back to an earlier release. I had to reset one in the database to re-approve it.
- **Generating runs too:** An in-flight generation is also superseded.
- **Test cases:** ADM-CUR-12 PASS (as coded), but confirm it's intended.

### F9 — MEDIUM: Learners can't reach L2 / L3 from the UI
- **What:** Start Mission always opens L1. The home page has no level choice, even with an L2 release live. L2 is only reachable by direct link.
- **Test cases:** LRN-HOME-03 PASS for L1. L2/L3 learner path **missing**.

### F10 — LOW: Small bugs
| # | Issue | Test case |
|---|---|---|
| a | A learner's `DELETE /api/stages/{liveId}` returns **500** (an uncaught `StageAccessError`) instead of 403/404. The classroom is not deleted. | LRN-AC-11 |
| b | Bloom's breakdown in the learner timeline mixes points with question counts ("Understand: 2/1"). The short-answer question, tagged `understand`, shows as "Unclassified" because its result row carries no `bloomsLevel`. | ADM-LRN-06 |
| c | A learner with `Quizzes done: 1/1` shows status **In progress** (because no scenes were visited). Confusing when combined with F2. | ADM-LRN-02 |
| d | The default language is `zh-CN`. A browser that sends no `Accept-Language` gets a half-Chinese, half-English admin page (`admin-curriculum-initial.png`). English browsers are fine. | — |
| e | "Regenerate lesson audio" stays enabled when the server reports TTS is unavailable. It fails with a clear message. | ADM-CUR-20 |
| f | Invalid pass marks (−1, 101, empty) are blocked by the browser's number field, but no inline message appears. The server rejects them properly (400). | ADM-LRN-10 |
| g | Multiple choice is all-or-nothing (1 of 2 correct = 0 of 2 points). Confirm that's intended. | LRN-QZ-03 |
| h | The flashcards endpoint returned an empty deck (`cards: []`) for the seeded slides. Not investigated. It may need generated content. | LRN-CLS-07 |
| i | The sidebar collapse state isn't remembered after a reload. | ADM-NAV-03 |

---

## Results by test case

**PASS** = worked as expected · **FAIL** = see the finding · **BLOCKED** = needs a service not available locally · **NOT RUN**

### Authentication (both roles)
| ID | Result | Notes |
|---|---|---|
| AUTH-01 | PASS | `/classroom/abc?x=1` → `/login?next=%2Fclassroom%2Fabc%3Fx%3D1` |
| AUTH-02 | PASS | `/` → `/login` with no `next` |
| AUTH-03 | PASS | 401 `UNAUTHORIZED` |
| AUTH-04 | PASS | `/login`, `/api/health`, `/api/auth/session`, `/api/access-code/status` open |
| AUTH-05 | PASS | Brand images load on `/login` |
| AUTH-06/07 | BLOCKED | Real Google consent can't be reached |
| AUTH-08 | PASS | `//evil.com`, `https://evil.com`, `/\evil.com`, `%2F%2Fevil.com` all stay on-site |
| AUTH-09 | PASS | `?next=/admin/learners` honoured |
| AUTH-10 | PASS | A signed-in user is redirected off `/login` |
| AUTH-11 | PASS | Sign out (under the "Hi, Lee" greeting) clears the cookie; `/` then goes to `/login` |
| AUTH-12 | PASS | Wrong-secret and expired cookies are treated as signed out (401) |
| AUTH-13 | PASS | Correct shape, `isAdmin` true/false |
| AUTH-14..17 | NOT RUN | |

### Admin
| ID | Result | Notes |
|---|---|---|
| ADM-AUTH-01 | PASS | Lands on `/admin/curriculum` |
| ADM-AUTH-02 | PASS | `ADMIN@GroundSchool.test` treated as admin |
| ADM-AUTH-03/04 | NOT RUN | |
| ADM-AUTH-05 | PASS | |
| ADM-NAV-01 | PASS | Shield and Users shortcuts work |
| ADM-NAV-02 | PASS | All 5 links work and set `aria-current="page"` |
| ADM-NAV-03 | PASS | 220 → 16 → 220 px (not remembered, F10i) |
| ADM-NAV-04 | PASS | |
| ADM-CUR-01..04 | PASS | Level switch, readiness L1 61/20, L2 22/20, L3 22/20 |
| ADM-CUR-05 | BLOCKED | No models configured, so the selector is empty |
| ADM-CUR-06 | PASS (fails clearly) | "No model is configured for course.outline…"; a double-click sent 1 request |
| ADM-CUR-07..10 | BLOCKED | Needs real generation |
| ADM-CUR-11 | PASS | Preview opens `?from=curriculum`; "Back to candidate review" returns to `#candidate-review` |
| ADM-CUR-12 | PASS | See F8 |
| ADM-CUR-13 | NOT RUN | |
| ADM-CUR-14 | PASS | Approving L2 left L1 unchanged |
| ADM-CUR-15 | PASS | Cancel keeps it, OK deletes it |
| ADM-CUR-16 | PASS | Live cleared; learners see "Classroom not released yet." |
| ADM-CUR-18/19 | PASS (fails clearly) | Live warning dialog; 502 "No model is configured for course.agents" shown |
| ADM-CUR-20/21 | PASS (fails clearly) | Live warning dialog; "No enabled server TTS capability is available" |
| ADM-CUR-22..25 | BLOCKED / NOT RUN | |
| ADM-CHR-01 | PASS | |
| ADM-CHR-02 | PASS | |
| ADM-CHR-03 | PASS | L1 dropdown lists "(Live)" and "(superseded)" |
| ADM-CHR-04 | PASS | Empty-cast message |
| ADM-CHR-05..10 | BLOCKED | No cast, because character generation needs a model |
| ADM-LRN-01 | PASS | Seen after the release was deleted (see F5) |
| ADM-LRN-02 | PASS | F10c |
| ADM-LRN-03 | PASS | Completed / In progress / Not started / All |
| ADM-LRN-04 | PASS | Name, email (case-insensitive), owner ID |
| ADM-LRN-05 | PASS | Admin row has an Admin badge and is hidden when unchecked. **Note:** "Show admins" is *on* by default |
| ADM-LRN-06 | PASS | Scene dwell, attempts, email status; F10b |
| ADM-LRN-08 | PASS | "Using the default until you save" (80%) |
| ADM-LRN-09 | PASS | 0, 100, 70.5, 70 saved |
| ADM-LRN-10 | PASS (server) | API 400 for −1, 101, "abc", null, 1e9, bad JSON; F10f |
| ADM-LRN-12 | PASS | "Email is not configured…"; send buttons disabled |
| ADM-LRN-13..19 | BLOCKED | No SMTP. Statuses show "Skipped · smtp_unconfigured" |
| ADM-QB-01..05 | PASS | 222 questions; Apply filter shows 14; Q001 changed to understand and back, kept after reload, stats updated |
| ADM-QB-06 | PASS | Unknown ID 404, invalid level 400 |
| ADM-PR-01..04 | PASS | Empty → "Enter prompt text before saving."; missing marker and wrong level are not saved |
| ADM-PR-05 | PASS | API: `missing_sortie_marker`, `invalid_assessment_level`, oversize text rejected |
| ADM-PR-07 | PASS | Reset dialog; back to built-in |
| ADM-PR-08 | PASS | "You have unsaved prompt changes. Discard them?" |
| ADM-PR-09 | BLOCKED | |
| ADM-PR-10 | PASS | "No prompts logged yet." |
| ADM-CLS-01 | PASS | Rubrics, learner-ID field, Pass/Fail, evidence notes (`admin-probe-pack.png`) |
| ADM-CLS-02 | PASS | "Enter the learner owner id…" / "Each dimension needs pass/fail and an evidence note." |
| ADM-CLS-03 | PASS | Saved and read back, with `assessorId` |
| ADM-CLS-04 | PASS | Banner shown |
| ADM-CLS-06 | PASS | Admin activity is flagged `isAdmin` |

### Learner
| ID | Result | Notes |
|---|---|---|
| LRN-AC-01..03 | PASS | `isAdmin: false`; lands on `/`; no admin shortcuts |
| LRN-AC-04 | PASS | All 5 admin pages redirect to `/` with **no** admin API call made |
| LRN-AC-05 | PASS | |
| LRN-AC-06/07 | PASS | All 23 admin endpoints: learner 403; signed-out, forged and expired 401. Database unchanged |
| LRN-AC-08 | PASS | Malformed body still 403 |
| LRN-AC-09 | PASS | Forged signature → 401 |
| LRN-AC-10 | PARTIAL | F3 |
| LRN-AC-11 | PASS (F10a) | PATCH 404, publish/unpublish 403, PUT 403, DELETE 500. Classroom intact |
| LRN-AC-12 | PASS | No edit or Pro-mode controls |
| LRN-AC-13 | FAIL | F4 |
| LRN-HOME-01 | PASS | "Hi, Lee" |
| LRN-HOME-02 | PASS | Start Mission disabled until the briefing finishes |
| LRN-HOME-03 | PASS | Opens `/classroom/gs-l1-a?from=curriculum-release&level=L1` |
| LRN-HOME-04 | PASS | "Classroom not released yet. An admin must approve a lesson first." |
| LRN-HOME-06 | PASS | No topic input |
| LRN-HOME-08 | PASS | Learner got the newly approved release |
| LRN-CLS-01 | PASS | |
| LRN-CLS-02 | BLOCKED | No TTS |
| LRN-CLS-03 | PASS | Toolbar next/prev, scene counter |
| LRN-CLS-04 | PASS | "Back to courses" → `/` |
| LRN-CLS-05 | PASS | Visits recorded with dwell times in the admin timeline |
| LRN-CLS-06 | FAIL | F7 |
| LRN-CLS-07 | ? | F10h |
| LRN-CLS-08 | PASS | "Course not found / Back to home" |
| LRN-QZ-01 | PASS | |
| LRN-QZ-02 | PASS | |
| LRN-QZ-03 | PASS | F10g |
| LRN-QZ-04 | FAIL | F6 |
| LRN-QZ-05 | NOT RUN | |
| LRN-QZ-06 | PASS | F1 |
| LRN-QZ-07 | PASS | Retry → new attempt `…:retry:1`, 4/5 "Excellent!"; admin shows ×2 |
| LRN-QZ-08 | PASS | |
| LRN-QZ-09 | BLOCKED | No SMTP |
| LRN-QZ-11 | PASS | Quiz still usable when grading returned 500 |
| LRN-QZ-13 | FAIL | F2 |
| LRN-QZ-14 | FAIL | F1 |
| LRN-QZ-15 | PASS | Status → Completed |
| Save-as-you-go | PASS | Unfinished answers were restored when the classroom was reopened ("In Progress 2/3") |

### Cross-role
| ID | Result | Notes |
|---|---|---|
| X-01 | PASS (switch) / FAIL (reporting, F5) | |
| X-02 | PASS | A learner who reloads a deleted live classroom gets "Course not found" |
| X-03 | BLOCKED | |
| X-04 | PASS | |
| X-07 | NOT RUN | |

---

## Suggested next steps
1. **F1 and F3:** Strip `answer`, `analysis` and `goodLooksLike` / `notesForAssessor` from scene data served to non-admins. Grade on the server, and gate result detail until release. Restrict Downloads for learners.
2. **F2:** Compute the score on the server from the stored attempt (the quiz-attempt session records already exist), instead of trusting the client's `earned` / `total`. Reject unknown stage and scene IDs.
3. **F4:** Decide whether capability-by-id is acceptable for Ground School. If not, gate reads on owner, admin, or a released / published classroom.
4. **F5:** Let the Learners page pick any past release, or show attempts across all releases.
5. Then re-run the BLOCKED rows in an environment with a model, TTS and SMTP configured.
