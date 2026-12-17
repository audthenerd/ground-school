# Ground School — Test Cases: Admin vs Non-Admin (Learner)

Derived from the current code on `main` (commit `e399aaf`). Role model:

- **Admin**: a Google-signed-in user whose email is on `ADMIN_EMAILS` (comma-separated, case-insensitive). Gets `OWNER_ROLES.admin`; `/api/auth/session` returns `isAdmin: true`.
- **Learner (non-admin)**: any other signed-in Google user.
- **Anonymous**: no Google session. Only relevant when Google OAuth is *not* fully configured, or for checking the sign-in gate.

Admin UI pages (`/admin/*`) are client-gated (they redirect non-admins to `/`); the real enforcement is server-side on every `/api/admin/*` route (403 `{ "error": "forbidden" }`). Test both layers.

**Suggested test accounts:** `admin@…` (on allowlist), `ADMIN@…` (same email, different case), `learner1@…`, `learner2@…` (not on allowlist).

**Preconditions for most cases:** server persistence (PostgreSQL) configured, Google OAuth env set (`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `AUTH_SESSION_SECRET`, `AUTH_PUBLIC_ORIGIN`), at least one approved (live) L1 classroom unless stated otherwise.

---

## 1. Shared: authentication & session (both roles)

| ID | Case | Steps | Expected |
|---|---|---|---|
| AUTH-01 | Unauthenticated page visit redirects to login | Clear cookies, open `/classroom/abc?x=1` | 302 to `/login?next=%2Fclassroom%2Fabc%3Fx%3D1` |
| AUTH-02 | Unauthenticated root visit | Open `/` signed out | Redirect to `/login` with no `next` param |
| AUTH-03 | Unauthenticated API call | `GET /api/stages` signed out | 401 `{ errorCode: "UNAUTHORIZED", error: "Sign in required" }` |
| AUTH-04 | Public paths stay open | Signed out: `/login`, `/api/health`, `/api/auth/session`, `/api/access-code/status` | Not redirected / not 401 |
| AUTH-05 | Static assets load on login page | Signed out, load `/login` | Brand SVG/PNG under `/brand/`, `/logos/` load (no redirect) |
| AUTH-06 | Google sign-in happy path | Click "Sign in with Google", complete consent | Session cookie set; landed per role (see ADM-AUTH-01 / LRN-AUTH-01) |
| AUTH-07 | Google sign-in failure | Cancel consent / tamper with `state` on callback | Back on `/login` with "Google sign-in failed (reason)" |
| AUTH-08 | Open-redirect protection | Signed in, visit `/login?next=//evil.com`, `?next=https://evil.com`, `?next=/\evil.com` | Redirect to `/` (or admin default), never off-origin |
| AUTH-09 | Deep-link return | Signed out, open `/admin/learners`, sign in | Returned to `/admin/learners` (`next` honoured) |
| AUTH-10 | Signed-in user hits `/login` | Visit `/login` while signed in | Redirected away (not shown the login page) |
| AUTH-11 | Sign out | Click "Sign out" | Session cookie cleared; next page visit redirects to `/login` |
| AUTH-12 | Tampered / expired session cookie | Edit cookie value or use an expired one | Treated as signed out (redirect / 401) |
| AUTH-13 | Session endpoint shape | `GET /api/auth/session` signed in | `authenticated: true`, `email`, `name`, `picture`, `isAdmin` boolean; `cache-control: no-store` |
| AUTH-14 | Google not configured | Unset OAuth env, open `/login` | "Google sign-in is not configured on this deployment."; app does not force login |
| AUTH-15 | Anonymous → claim on sign-in | Use app anonymously (OAuth off→on or before sign-in), then sign in | Previous work moves to the Google account; on failure shows "Signed in, but could not move your previous work…" |
| AUTH-16 | Access code gate (`ACCESS_CODE` set) | No `openmaic_access` cookie, call `/api/stages` | 401 "Access code required"; page shows access-code modal; correct code unlocks |
| AUTH-17 | Wrong access code | Enter wrong code | Rejected, still locked |

---

## 2. Admin test cases

### 2.1 Admin identity & navigation

| ID | Case | Steps | Expected |
|---|---|---|---|
| ADM-AUTH-01 | Default landing | Admin signs in with no `next` | Redirected to `/admin/curriculum` |
| ADM-AUTH-02 | Case-insensitive allowlist | Sign in as `ADMIN@…` when allowlist has `admin@…` | Treated as admin |
| ADM-AUTH-03 | Allowlist whitespace/dupes | `ADMIN_EMAILS=" a@x.com , ,b@x.com,a@x.com"` | Both a and b are admins; no crash |
| ADM-AUTH-04 | Removed from allowlist | Remove admin email, restart, reload | Now behaves as a learner (redirected from `/admin/*`, 403 on APIs) |
| ADM-AUTH-05 | `isAdmin` flag | `GET /api/auth/session` | `isAdmin: true` |
| ADM-NAV-01 | Home header shortcuts | Open `/` as admin | Shield (Admin curriculum) and Users (Admin characters) buttons visible and navigate correctly |
| ADM-NAV-02 | Sidebar links | On any `/admin/*` page | Sidebar shows Curriculum, Characters, Learners, Question bank, Prompts; active item highlighted; each link works |
| ADM-NAV-03 | Sidebar collapse/expand/resize | Collapse, expand, drag edge | Width clamps to 170–400px; collapsed handle visible; state works |
| ADM-NAV-04 | Admin can also use learner flow | From `/` click Start Mission | Opens live classroom like a learner (see LRN-HOME) |

### 2.2 Curriculum (`/admin/curriculum`)

| ID | Case | Steps | Expected |
|---|---|---|---|
| ADM-CUR-01 | Page loads | Open page | Title "Ground School Curriculum", level selector (L1 Immersed / L2 Capable / L3 Lead-Capable), model selector, Live release panel, candidates list |
| ADM-CUR-02 | No live release | Fresh DB | "No classroom is live yet." |
| ADM-CUR-03 | Level switching | Switch L1 → L2 → L3, and open `?level=L2` | Candidates, live release and bank readiness reload per level |
| ADM-CUR-04 | Bank readiness | Select each level | Readiness panel shows question-bank counts for that level's Bloom's levels (L1 remember/understand, L2 apply/analyze, L3 evaluate/create) |
| ADM-CUR-05 | Model selector | Change generation model, generate | Request uses selected model; default = first available model |
| ADM-CUR-06 | Generate candidate | Click "Generate candidates" | Button shows "Starting generation…"; new candidate with status Generating |
| ADM-CUR-07 | Generation progress | Watch a generating candidate | Phases: Preparing materials → Building outline → Setting up cast → Generating scene N of M; elapsed time, ETA, scene ratio; activity log expandable |
| ADM-CUR-08 | Stale progress | Stall a run | "no run update for …" warning shown |
| ADM-CUR-09 | Failed generation | Force a provider error | Status Failed; Resume button available |
| ADM-CUR-10 | Resume | Click Resume on failed/paused candidate | "Resuming…", generation continues; error toast "Failed to resume generation" on failure |
| ADM-CUR-11 | Preview candidate | Click "Preview classroom" on Ready candidate | Opens `/classroom/{id}?fresh=1&from=curriculum&level=Lx`; back arrow returns to `/admin/curriculum?level=Lx#candidate-review` |
| ADM-CUR-12 | Approve candidate | Click Approve on Ready candidate | "Approving…"; candidate becomes Live; previous live becomes Superseded |
| ADM-CUR-13 | Approve not-ready candidate | Try approve (API) a Generating/Failed candidate | Rejected (400/409), live unchanged |
| ADM-CUR-14 | Live is per-level | Approve L2 candidate | L1 live unchanged; learners at L1 still see L1 |
| ADM-CUR-15 | Delete candidate | Delete → confirm | Confirm text "…cannot be undone"; candidate removed; cancel keeps it |
| ADM-CUR-16 | Delete live classroom | Delete live → confirm | Warning "Students will have no shared classroom until you approve another"; afterwards learners see "not released" |
| ADM-CUR-17 | Delete nonexistent id | `DELETE /api/admin/curriculum/rsaf-commands/candidates/does-not-exist` | 404 |
| ADM-CUR-18 | Regenerate characters (candidate) | Click, confirm | New Instructor and Wingman (with avatars); "New classroom cast" with "Open preview" |
| ADM-CUR-19 | Regenerate live cast | Click "Regenerate live cast", confirm | Live-specific warning; learners see new cast immediately |
| ADM-CUR-20 | Regenerate lesson audio | Click, confirm | "Lesson audio updated: N clip(s) regenerated, M failed"; uses current voices + active TTS (MERaLiON primary, ElevenLabs failover) |
| ADM-CUR-21 | Regenerate live lesson audio | On live release | Live-specific confirm; audio updated for learners |
| ADM-CUR-22 | TTS failover | Make MERaLiON fail | Clips regenerated via ElevenLabs; failures counted in summary |
| ADM-CUR-23 | Manage characters link | Click "Manage characters & voices" | Goes to `/admin/characters` for that level/classroom |
| ADM-CUR-24 | Session expires mid-action | Expire cookie then click Approve | Redirect/handled gracefully (no silent success) |
| ADM-CUR-25 | Double-click protection | Double-click Generate / Approve | Only one request sent / one action taken |

### 2.3 Characters (`/admin/characters`)

| ID | Case | Steps | Expected |
|---|---|---|---|
| ADM-CHR-01 | Page loads | Open page | Level selector, classroom dropdown, cast list (Instructor, Wingman) |
| ADM-CHR-02 | No ready classrooms | Level with none | "No ready classrooms for this level" |
| ADM-CHR-03 | Classroom dropdown per level | Switch levels | Dropdown lists only that level's ready/live classrooms |
| ADM-CHR-04 | Empty cast | Classroom without agents | "No characters on this classroom yet. Regenerate…" |
| ADM-CHR-05 | Change voice | Pick a different voice for Instructor | "Voice binding saved. Existing classroom audio is unchanged…" ; persists on reload |
| ADM-CHR-06 | Voice change does not rewrite audio | Change voice, play an old clip | Old clip still in previous voice until audio regenerated |
| ADM-CHR-07 | Voice preview | Use voice picker preview | Audio plays for selected voice |
| ADM-CHR-08 | Regenerate lesson audio here | Click `admin-regenerate-lesson-audio` | Clips rewritten with new binding |
| ADM-CHR-09 | Save failure | Make PATCH fail | "Failed to save character voice"; UI reverts |
| ADM-CHR-10 | Invalid voice/agent via API | PATCH agent-voices with unknown agent / bad body | 400, nothing saved |

### 2.4 Learners (`/admin/learners`)

| ID | Case | Steps | Expected |
|---|---|---|---|
| ADM-LRN-01 | Empty state | No activity | "No learner activity recorded yet." |
| ADM-LRN-02 | Roster | After learners use classroom | Rows show name/email, visits, quiz score, prompts, scenes, quizzes done, current scene, last active |
| ADM-LRN-03 | Status filter | Filter All / Not started / In progress / Completed | Only matching rows; "No learners match your filters." when none |
| ADM-LRN-04 | Search | Search by name, email, owner ID | Filters correctly, case-insensitive |
| ADM-LRN-05 | Show admins toggle | Toggle "Show admins" | Admin rows (with Admin badge) hidden by default, shown when toggled |
| ADM-LRN-06 | Learner timeline | Expand a learner | Timeline of visits (dwell, "still open"), quiz attempts, prompts; scene checklist (Not visited / visited; quiz pending/complete with attempts) |
| ADM-LRN-07 | Unknown learner | Learner with no profile | Shown as "Unknown learner" |
| ADM-LRN-08 | Pass mark default | Fresh DB | "Using the default until you save" |
| ADM-LRN-09 | Save pass mark | Enter 70, Save | "Pass mark saved."; persists; used in result emails |
| ADM-LRN-10 | Invalid pass mark | Enter -1, 101, "abc", empty | "Enter a percentage from 0 to 100."; API returns 400 |
| ADM-LRN-11 | Pass mark boundaries | 0 and 100 | Accepted |
| ADM-LRN-12 | Email not configured | No `SMTP_USER`/`SMTP_APP_PASSWORD` | "Email is not configured…"; send buttons disabled/handled |
| ADM-LRN-13 | Bulk unfinished-quiz reminders | Click send, confirm | Confirm shows total & with-email counts; summary "Sent X, skipped Y, failed Z"; admins and finished learners skipped |
| ADM-LRN-14 | Individual reminder | Send to one learner (incl. one who finished) | Confirm names learner; email sent; row shows "Individual quiz reminder sent {time}" |
| ADM-LRN-15 | Learner without email | Send reminder | "No email on file"; counted as skipped |
| ADM-LRN-16 | Result email status | After a learner's quiz is graded | Row shows Received / Not received / Send failed / Skipped; "Required after a quiz is graded" before any grade |
| ADM-LRN-17 | Resend result email | Learner with failed result email → Resend | "Resending…"; status updates to Received |
| ADM-LRN-18 | SMTP failure | Break SMTP creds | Status Failed; "Could not send the email." |
| ADM-LRN-19 | Email need indicators | Learner with unfinished vs finished quizzes | "Needed now" vs "Optional"/"Not needed" correct per type |

### 2.5 Question bank (`/admin/question-bank`)

| ID | Case | Steps | Expected |
|---|---|---|---|
| ADM-QB-01 | Page loads | Open page | Questions listed; Bloom's breakdown stats; "Showing N of M questions" |
| ADM-QB-02 | Bloom filter | Click a level chip, click again | Filtered list; second click clears; "(filtered: level)" text |
| ADM-QB-03 | Unclassified filter | Click Unclassified | Only questions without Bloom's level |
| ADM-QB-04 | Search | Search by ID (Q041), text, topic | Matches shown |
| ADM-QB-05 | Set Bloom's level | Click a level on a question | Ring highlights choice; persists on reload; stats update |
| ADM-QB-06 | Invalid PATCH | Unknown `questionId` / invalid `bloomsLevel` / bad JSON | 404 / 400 / 400 |
| ADM-QB-07 | Readiness reflects changes | Reclassify questions, revisit curriculum | Bank readiness counts change |

### 2.6 Prompts (`/admin/prompts`)

| ID | Case | Steps | Expected |
|---|---|---|---|
| ADM-PR-01 | Defaults | Fresh DB | System brief and sortie requirement shown with source "Built-in default" |
| ADM-PR-02 | Save brief | Edit, Save | "Prompt saved."; source "Saved by admin" |
| ADM-PR-03 | Empty prompt | Clear text, Save | "Enter prompt text before saving." |
| ADM-PR-04 | Missing sortie marker | Remove `THIS SORTIE — RSAF Commands only`, Save | "Keep the line THIS SORTIE — RSAF Commands only…"; not saved |
| ADM-PR-05 | Mismatched level line | On L2 tab set `ASSESSMENT_LEVEL: L1`, Save | "Keep a matching ASSESSMENT_LEVEL line for this tab." |
| ADM-PR-06 | Per-level requirement | Edit L1, switch to L2 | L2 has its own text; L1 change not leaked |
| ADM-PR-07 | Reset to built-in | Reset → confirm | Admin text removed; source back to Built-in |
| ADM-PR-08 | Unsaved changes guard | Edit, switch tab / navigate away | "You have unsaved prompt changes. Discard them?" |
| ADM-PR-09 | Prompts used by next generation | Save brief, generate candidate | New run uses saved brief/requirement |
| ADM-PR-10 | Student prompts log | Curriculum page "Student prompts" section | Learner chat prompts listed; link to learner activity; "No prompts logged yet." when empty |

### 2.7 Admin in the classroom

| ID | Case | Steps | Expected |
|---|---|---|---|
| ADM-CLS-01 | Probe pack (L2/L3) — admin view | Open L2/L3 classroom probe pack scene as admin | Rubrics visible; learner-id field, pass/fail and evidence note per probe; Save |
| ADM-CLS-02 | Probe marks validation | Save without learner id / with an empty evidence note / unmarked probe | "Enter the learner owner id before saving marks." / incomplete error; nothing saved |
| ADM-CLS-03 | Save probe marks | Fill all, Save | Saved via `/api/admin/classroom/probe-results`; GET returns them |
| ADM-CLS-04 | Probe banner | Any probe pack | "Assessor instrument for F2F. Completing this pack does not award Capable / Lead-Capable." |
| ADM-CLS-05 | Flashcard admin tools | `POST /api/admin/flashcards/sample` and `/slides` | Works for admin; wrong content-type → 415 |
| ADM-CLS-06 | Admin's own activity | Admin plays classroom & takes quiz | Recorded, but marked Admin in learner roster and excluded from bulk reminders |

---

## 3. Non-admin (learner) test cases

### 3.1 Access control — must be denied

| ID | Case | Steps | Expected |
|---|---|---|---|
| LRN-AC-01 | `isAdmin` false | `GET /api/auth/session` | `isAdmin: false` |
| LRN-AC-02 | Default landing | Sign in with no `next` | Lands on `/` (not admin) |
| LRN-AC-03 | No admin shortcuts on home | Open `/` | Shield & Users header buttons absent (`admin-open-curriculum`, `admin-open-characters`) |
| LRN-AC-04 | Admin pages redirect | Visit each: `/admin/curriculum`, `/admin/characters`, `/admin/learners`, `/admin/question-bank`, `/admin/prompts` | Redirected to `/`; no admin data flashes on screen before redirect |
| LRN-AC-05 | Deep link to admin after login | Signed out → `/admin/learners` → sign in as learner | Ends on `/`, not the admin page |
| LRN-AC-06 | Admin GET APIs forbidden | Call each GET: `/api/admin/learners`, `/question-bank`, `/quiz-settings`, `/prompt-settings`, `/curriculum/rsaf-commands`, `/curriculum/rsaf-commands/prompts`, `/curriculum/rsaf-commands/agent-voices`, `/classroom/probe-results` | 403 `{ "error": "forbidden" }`, no data |
| LRN-AC-07 | Admin write APIs forbidden | POST/PUT/PATCH/DELETE: approve, candidates, candidates/{id}, candidates/{id}/resume, regenerate-agents, regenerate-speech, agent-voices PATCH, question-bank PATCH, quiz-settings PUT, prompt-settings PUT, emails/reminders, emails/quiz-results, classroom/probe-results POST, flashcards/sample, flashcards/slides | 403 each; DB state unchanged (verify live release, pass mark, prompts, voices, Bloom levels untouched) |
| LRN-AC-08 | Forbidden check before validation | Send malformed body to an admin POST | 403 (not 400) — no info about schema leaked |
| LRN-AC-09 | Spoofed role | Tamper session cookie payload to add admin / edit `isAdmin` client-side | Server still returns 403 (signature invalid → signed out, or role recomputed) |
| LRN-AC-10 | Probe pack learner view | Open L2/L3 probe pack scene | High-level preview only: no rubrics, no learner-id field, no Save |
| LRN-AC-11 | Can't publish/delete others' stages | `POST /api/stages/{liveStageId}/publish`, `DELETE /api/stages/{liveStageId}`, `PUT/PATCH` | 403/404; live classroom unaffected |
| LRN-AC-12 | Can't edit shared classroom | Open live classroom | No edit / Pro mode toggle; slides/quiz not editable |
| LRN-AC-13 | Can't read another learner's data | As learner2, request learner1's stage ids, flashcards, scores | 404; no cross-learner data |
| LRN-AC-14 | Workbench disabled | If workbench flag off, open `/workbench` | 404 |

### 3.2 Home & starting the mission

| ID | Case | Steps | Expected |
|---|---|---|---|
| LRN-HOME-01 | Greeting | Open `/` | "Hi, {given name}" |
| LRN-HOME-02 | Sortie briefing | Wait for briefing typewriter | Start Mission enabled only after briefing completes |
| LRN-HOME-03 | Start mission (live exists) | Click Start Mission | Opens `/classroom/{liveId}?from=curriculum-release&level=L1` |
| LRN-HOME-04 | No live release | Admin deletes live, learner clicks Start | Error banner "not released" (`home-curriculum-error`); no classroom generated |
| LRN-HOME-05 | API failure | Make `/api/curriculum/rsaf-commands` fail | "load failed" error; button recovers |
| LRN-HOME-06 | Learners can't generate | Inspect home | No free-text topic input; Start never triggers per-learner generation |
| LRN-HOME-07 | Invalid level param | `GET /api/curriculum/rsaf-commands?level=L9` | 400 `invalid_level` |
| LRN-HOME-08 | Release switches live | Admin approves new candidate; learner reloads & starts | Learner gets the new live stage |
| LRN-HOME-09 | Theme & language | Toggle light/dark/system; change language | Applied and persisted |
| LRN-HOME-10 | Settings dialog | Open settings | Only options allowed for learners; locked models/keys (per `openmaic.yml`) can't be changed |
| LRN-HOME-11 | Library (if visible) | Recent / folders / search / rename / delete own courses | Works on learner's own courses only |

### 3.3 Classroom playback

| ID | Case | Steps | Expected |
|---|---|---|---|
| LRN-CLS-01 | Classroom loads | Open live classroom | Slides render, scene sidebar, Instructor & Wingman shown with avatars |
| LRN-CLS-02 | Lesson audio | Play | Speech plays in the bound voices |
| LRN-CLS-03 | Navigation | Next/previous scene, sidebar jumps, keyboard shortcuts | Correct scene; progress kept |
| LRN-CLS-04 | Back to home | Click back arrow | Goes to `/` (not admin curriculum) |
| LRN-CLS-05 | Visit analytics | Visit scenes, leave | Visits open/close recorded; dwell shows in admin learner timeline; failures do not break navigation |
| LRN-CLS-06 | Classroom chat | Ask a question in chat | Answer grounded in classroom; prompt appears in admin Student prompts / timeline |
| LRN-CLS-07 | Flashcards | Open flashcards section | Deck shows; "pending" while generation incomplete |
| LRN-CLS-08 | Non-existent classroom | `/classroom/does-not-exist` | "Course not found" with Back to home |
| LRN-CLS-09 | Mobile / small screen | Run on phone viewport | Usable layout |

### 3.4 Quizzes & results

| ID | Case | Steps | Expected |
|---|---|---|---|
| LRN-QZ-01 | Quiz intro | Reach quiz scene | Title, question count, total points, Start Quiz; notice about score recording / result email |
| LRN-QZ-02 | Single choice | Answer & submit | Scored correctly |
| LRN-QZ-03 | Multiple choice | Select subset / all / none | "select all correct answers" hint; partial / full / zero scoring correct |
| LRN-QZ-04 | Short answer | Type answer | Char count shown; "AI is grading…" then AI feedback |
| LRN-QZ-05 | Unanswered questions | Submit with blanks | Shown as "Not answered", 0 points |
| LRN-QZ-06 | Report | After grading | Quiz Report with correct/incorrect, analysis, rating (Excellent / Keep going / Needs review) |
| LRN-QZ-07 | Retry | Click Retry, resubmit | New attempt recorded; attempt count increments in admin view |
| LRN-QZ-08 | Score recorded | Submit | `/api/classroom/analytics/quiz-score` called; score in admin roster |
| LRN-QZ-09 | Result email | Submit with SMTP configured | Learner receives result email; pass/fail uses admin pass mark |
| LRN-QZ-10 | Pass mark boundary | Score exactly equal to pass mark | Marked passed (score ≥ pass mark) |
| LRN-QZ-11 | Persistence failure | Make score endpoint fail | Quiz UX still works (best-effort) |
| LRN-QZ-12 | Level-appropriate questions | Take L1 vs L2 vs L3 quizzes | Bloom's mix matches level (L1 40/60 remember/understand; L2 apply/analyze; L3 evaluate/create) |
| LRN-QZ-13 | Forged score | POST arbitrary score / another stageId to quiz-score | Only recorded against own owner id; can't write for another learner |
| LRN-QZ-14 | Answer key not exposed | Inspect network before submitting | Correct answers not exposed in a way that reveals them pre-submit (product requirement) |
| LRN-QZ-15 | Completion status | Finish all quizzes | Admin roster status → Completed; learner excluded from unfinished reminders |

### 3.5 Emails from the learner's side

| ID | Case | Steps | Expected |
|---|---|---|---|
| LRN-EM-01 | Unfinished-quiz reminder | Leave quiz unfinished, admin sends bulk | Learner receives reminder |
| LRN-EM-02 | Finished learner not in bulk | Finish all quizzes, admin sends bulk | No email to this learner |
| LRN-EM-03 | Individual reminder | Admin sends individual | Learner receives it even if finished |
| LRN-EM-04 | Email content & links | Open any email | Correct name, score, link opens the app (sign-in if needed) |

---

## 4. Cross-role / regression scenarios

| ID | Case | Expected |
|---|---|---|
| X-01 | Admin approves new L1 → learner mid-session reloads | Learner moves to the new release; old analytics remain tied to old stage |
| X-02 | Admin deletes live while learner in classroom | Learner's next load shows not-found / not-released, no crash |
| X-03 | Admin regenerates live cast while learner playing | Learner sees new cast on reload |
| X-04 | Admin is also counted as learner | Admin activity marked Admin; hidden by default; skipped by bulk reminders |
| X-05 | Two admins approve different candidates at once | Exactly one live release per level ends up live |
| X-06 | Promote learner to admin (env change + restart) | Learner gets admin pages; their activity now shows Admin badge |
| X-07 | Persistence not configured | All `/api/admin/*` and stage/analytics routes return 404; `/api/curriculum/rsaf-commands` returns `available: false` |
