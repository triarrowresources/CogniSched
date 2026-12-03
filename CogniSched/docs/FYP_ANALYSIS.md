# CogniSched — FYP analysis and report alignment

This analysis covers everything in `Final Year Project 2.zip` (Chapters 1–3, the Chapter 2 drafts, the presentation, the diagrams) and the two build kits. It shows how the new code implements your report, and which report statements must change so the report and the system match when you are examined. Sections 3B, 4 (items k–r), 5B and 6 cover version 2. Section 3C and item s cover the version 3 interface redesign.

## 1. What your report specifies

- **Problem → objective → research question chain.** There are three problems: cascading schedule failure, no behavioural feedback, and cognitive-load blindness. They map to the objectives O1 adaptive rescheduling, O2 procrastination detection and O3 cognitive-load scheduling, plus O4 evaluation, and to RQ1–RQ3.
- **Ten functional requirements** (FR1–FR10) and six non-functional requirements (NFR1–NFR6), Table 3.1/3.2.
- **Three algorithms** with exact parameters: EDF rescheduling (3.5.2); delay > 30 min, > 50 % across 4 sessions, > 1.5× overrun (3.5.3); 30-minute slots updated as 0.8·old + 0.2·new (3.5.4).
- **ERD with five tables** and **seven task states** (PLANNED, IN_PROGRESS, COMPLETED, OVERDUE, RESCHEDULED, AT_RISK, REVIEWED).
- **Evaluation:** 15 students, two weeks, pre/post questionnaire, SUS, Wilcoxon, precision/recall/F1 from student confirmation, success criteria of 90 % rescheduling coverage, 80 % precision and 75 % recall.

## 2. Requirement traceability (report → code)

| Requirement | Where it is implemented | Verified by |
| --- | --- | --- |
| FR1 register, profile, study hours, difficulty tolerance | `backend/cognisched/auth.py`, `frontend/src/pages/SettingsPage.jsx` | `AccountTests` |
| FR2 task with title, subject, duration, difficulty 1–5, planned start, deadline | `tasks.py`, `TaskForm.jsx` | `TaskTests` |
| FR3 actual start/finish + productivity rating | `sessions.py` (pauses excluded from active time), `FocusPage.jsx` | `test_pause_is_excluded_and_finish_runs_pipeline` |
| FR4 detect non-completion, redistribute by deadline | `engines/scheduler.py::reschedule_overdue`, called every minute by the open app ("System Timer") and every 5 minutes by the background worker (`worker.py`) | Sprint 2 scenario test (5 tasks) |
| FR5 rules A/B/C | `engines/procrastination.py` | Sprint 3 scenario test (20 sessions, boundary cases) |
| FR6 procrastination dashboard | `InsightsPage.jsx` (trend, subjects, alert history) | browser test |
| FR7 weighted productivity per slot | `engines/cognitive_load.py::update_profile` | `test_weighted_update_formula` |
| FR8 hard tasks → strong slots, light → weak, medium → above median | `cognitive_load.py::recommend`, shown live in the task form | `test_hard_tasks_take_strong_slots…` |
| FR9 Chart.js charts | `ChartCanvas.jsx`: line, bar, radar, productivity curve, on-screen time | browser test |
| FR10 export | CSV export (tasks, sessions, alerts, cues) + print view | `test_sample_data_insights_evaluation_and_export` |
| NFR2/NFR3 evaluation | `GET /api/evaluation`: precision, recall, F1, rescheduling coverage, cue confirmation | `InsightTests` |
| NFR5 privacy | Data in SQLite; video processed only in the browser; per-user ownership checks on every query | `test_ownership_is_enforced_everywhere` |

The ERD tables keep your names and columns: `users`, `tasks`, `task_sessions`, `procrastination_alerts`, `productivity_profiles`. Four supporting tables were added: `commitments` (classes the planner must avoid), `reschedule_events` (history of each move, so the original plan is never lost), `distraction_events` (webcam cues), and monitoring preferences on the user row.

Version 2 adds four tables: `delay_predictions` (one per planned block: risk score, factors, the student's feeling, the support chosen, the real outcome), `notification_log` (each nudge or message sent once per channel), `buddies` and `cheers`. It also adds columns: `users` (chronotype, Telegram link, buddy code, app settings), `tasks` (`if_cue`, `then_action`, `parent_task_id` for split parts) and `task_sessions` (`camera_score`, `blended_rating`, `auto_paused`, `removed_seconds`). A version 1 database upgrades itself on start.

## 3. What was added beyond Chapter 3

1. **Webcam focus coach.** MediaPipe Face Landmarker runs in the browser and detects four cues: looking away, head down (phone), face absent and eyes closed. A fifth cue comes from leaving the tab. Each cue has a delay so that glances and blinks are ignored. Alerts use sound (repeating, escalating), an optional spoken reminder, vibration, notification and a flashing border. Yawns are logged as fatigue context. One continuous episode produces one stored cue, and the student labels each cue after the session.
2. **Mobile app.** The responsive layout has a phone tab bar and installs as a PWA (manifest, icons, service worker). A Capacitor project packages it as an Android/iOS app.
3. **Fixed commitments, daily budget and break gaps** in the scheduler, so it never books study time on top of a lecture.
4. **In-app evaluation instruments.** *"Was this really procrastination?"* buttons give the true and false positives. *"Did you put off starting this?"* gives the false negatives. Recall, which Chapter 3 describes but had no way to collect, is now measurable.
5. **Labelled sample data** for demonstrations, removable in one click.

## 3B. Version 2 modules

| Module | What it does | Code | Tests |
| --- | --- | --- | --- |
| **Delay-risk prediction** | Before each planned block, scores the chance of starting more than 30 minutes late from six weighted factors: subject history 0.30, personal late-start rate 0.15, time-slot productivity 0.15, difficulty 0.15, previous reschedules 0.10, the student's own feeling about the task 0.15. Laplace smoothing; high ≥ 60 %, medium ≥ 40 %. Each factor is shown to the student as a reason. | `engines/prediction.py` | `PredictionTests` |
| **Pre-start nudge** | 15 minutes before a block: risk, reasons, "How do you feel about starting it?", the if-then plan, a reflection prompt and a 2-minute start. 15–30 minutes after a missed start: a kind "still a good time" nudge. Every response is stored. | `prediction.py::upcoming_nudges`, `NudgeModal.jsx` | `test_nudge_once_then_outcome_resolved_on_start` |
| **Prediction evaluation** | Each prediction is resolved with what really happened (session start offset, finished early, or missed). Live accuracy, precision, recall and Brier score, plus a walk-forward backtest that predicts each past session using only earlier data. A block the student moved themselves is excluded. | `prediction.py::resolve`, `metrics`, `backtest` | `test_missed_block_…`, `test_metrics` |
| **Camera → planner** | Camera focus score = 1 + 4 × on-screen share − fatigue penalty. With ≥ 5 monitored minutes it is blended with the self-rating (0.6 self + 0.4 camera) before the §3.5.4 update. | `engines/focus.py` | `test_finish_blends_camera…` |
| **Fatigue swap** | Two eyes-closed episodes or repeated yawns → move the next hard task (difficulty ≥ 4, within 6 h) to the best slot ≥ 3 h later and pull a light task (≤ 2) forward, only if the student agrees. | `focus.py::fatigue_relief` | `test_fatigue_relief_…` |
| **Focus span + split** | Median minutes to the first camera cue (≥ 3 sessions, 10–90). Split makes blocks of at least 20 minutes and at most 12 parts, each scheduled by the cognitive load model. | `focus.py::focus_span`, `split_task` | `test_split_…`, `test_default_split_…` |
| **Auto-pause** | 10 minutes away from the camera or the tab pauses the timer; the reflection lets the student remove away time. A 14-hour session in your own data shows why. | `useFocusMonitor.js`, `sessions.py` | `test_finish_blends_camera_removes_away_time…` |
| **If-then plans** | Implementation intentions stored on each task, shown in nudges and Telegram; Insights compares on-time starts with and without a plan. | `tasks.py`, `TaskForm.jsx`, `insights.py` | `TaskTests`, browser test |
| **Supportive tone** | Self-forgiving wording on late starts, missed blocks and alerts, with one tiny next step; can be switched off. | `engines/kindness.py` | `SupportTests` |
| **Rewards** | XP mostly for on-time starts and beating a high prediction (raw hours earn little), levels, streak with shields, focus plant, weekly garden, 10 badges. | `engines/rewards.py`, `ProgressPage.jsx` | `MotivationTests` |
| **Study Wrapped** | Weekly comparison with the week before, best hour, most improved subject, shareable image; Monday fresh-start framing. | `coach.py::wrapped`, `WrappedPage.jsx` | `MotivationTests` |
| **Chronotype quiz** | rMEQ (5 items, 4–25; ≤ 11 evening, 12–17 neither, ≥ 18 morning) sets the starting curve (± 0.2) until ratings take over. | `coach.py`, `cognitive_load.py::prior_score` | `MotivationTests` |
| **Study buddies** | Mutual link by code; buddies see status and minutes only; preset cheers, one per 10 minutes. | `coach.py` | `MotivationTests` |
| **Telegram + worker** | Reminders, nudges, reschedule notices, cheers, weekly summary and `/today`. The worker runs every 30 s without any browser open. | `telegram.py`, `worker.py` | `TelegramTests` (fake Telegram) |

## 3C. Version 3: the "Study Atelier" interface

The interface follows your CogniSched-2 prototype (`docs/ART-DIRECTION.md` there): the library photograph behind every page, a floating glass menu, Helvetica headings with one Georgia italic line, numbered stages of the study cycle (01 Plan, 02 Focus, 03 Reflect), and a navy/harbour-blue palette. It changes presentation only: no API, database or algorithm changed, and the same automated and browser tests pass.

| Addition | Purpose | Code |
| --- | --- | --- |
| Study atmospheres (Library / After hours / Blueprint) | A calm, consistent study environment; a darker option for evening work | `lib/atmosphere.js`, `index.css` |
| Immersive focus view | Removes navigation during a session, which supports the focus objective | `FocusPage.jsx` |
| Focus ring | Shows progress towards the estimate at a glance; turns red during a distraction alert | `FocusPage.jsx` |
| Task board | Status at a glance (To begin / In progress / Done), alongside the list | `TasksPage.jsx` |
| Deadline runway, session scratchpad, search (Ctrl/⌘ K) | Faster navigation; scratchpad notes stay in the browser | `TodayPage.jsx`, `FocusPage.jsx`, `CommandPalette.jsx` |

Accessibility: keyboard search and Esc to leave immersive view, a skip link, visible focus rings, text contrast on the photograph kept by a dark wash, and every animation switched off when the device asks for reduced motion.

## 4. Report statements to update (important)

These are places where your documents now disagree with the system, or with each other. Fix them before submission, and agree points (a) and (b) with Madam Rosidah.

| # | Where | Problem | Suggested change |
| --- | --- | --- | --- |
| a | Ch1 §1.5.5 Out of scope | Says "will not be developed as a native mobile application" and "does not integrate biometric or physiological sensors". | The mobile app is a PWA plus an optional Capacitor shell over the same web code; state that. Describe the webcam as an **optional, on-device behavioural cue detector (not a biometric measurement)**. Keep "no physiological sensors" (heart rate, EEG). |
| b | Ch1 objectives / scope §1.5.1 | The webcam module is not in any objective. | Extend Objective 2 ("…delivers personalised alerts…") to include real-time distraction cues during focus sessions. Alternatively, add it to the functional scope as a sixth module. Adding an RQ is optional. |
| c | Ch1 §1.5.3, Table 3.3, presentation slide 10 | Lists Bootstrap 5, vanilla JS, NumPy 1.26 and Pandas 2.x. | The stack is React 19 + Vite + Tailwind CSS 4 + Chart.js 4 on the front end, and Flask 3 + SQLite on the back end. The rule engine and weighted average use plain Python, not NumPy or Pandas. Add MediaPipe Tasks Vision (face landmarker) to the table. Update the package diagram (Fig 3.10) to frontend/backend/engines. |
| d | Ch3 Sprint 3 vs §3.5.3 | One says "minimum of four sessions", the other says "session_count exceeds 4". | The code uses **at least 4** (`CHRONIC_MIN_SESSIONS = 4`). Use the same wording in both places. |
| e | Ch3 Sprint 4 vs §3.5.4 | Sprint 4 describes normalised weights (1.0, 0.8, 0.64…). §3.5.4 gives 0.8·old + 0.2·new. These are different formulas. | The code implements §3.5.4 exactly. Rewrite the Sprint 4 paragraph to match. |
| f | Ch3 Sprint 2 | "Python background function at regular intervals". | Now literally true: a background worker thread (started by `python app.py`, or `flask --app app worker` when deployed) reschedules every 5 minutes; the open app also triggers it every minute. |
| g | Ch1 §1.4 vs build kit | The report has 4 objectives; `REFERENCE_ALIGNMENT.md` assumed 3. | Keep 4 (O4 = evaluation), and say so consistently in Ch1, the slides and Ch5. |
| h | NFR5 | "Without transmission to third-party servers". | True for all user data. The face model file is downloaded once from Google's model server unless you run `npm run setup:ai`, which hosts it yourself. Note this. |
| i | Ch3 state machine (Fig 3.14) | REVIEWED is reached "after results are displayed". | In the app, the student marks a completed task as reviewed. Either keep that or describe it in the figure. |
| j | Folder contents | `TABLE_OF_CONTENTS_2.docx` belongs to a different project (MindGuard AI, wearables). | Do not use it as your template. |
| k | Title, Ch1 O2/RQ2, §3.5 | The title promises *procrastination prediction*, but Chapter 3 only specifies detection after the fact. | Version 2 makes the title accurate. Add §3.5.5 *Delay-risk prediction* (factors, weights, thresholds, Laplace smoothing, the 15-minute lead) and reword O2 to "detect **and predict** procrastination and deliver personalised interventions". |
| l | §3.5.4 | The weighted update uses the self-rating only. | The input is now the blended rating (0.6 self + 0.4 camera) when the camera ran ≥ 5 minutes; otherwise the self-rating, as before. Describe it, or set `CAMERA_WEIGHT = 0` in `focus.py` to keep §3.5.4 exactly. Agree with Madam Rosidah. |
| m | ERD (Fig 3.x), data dictionary | Five tables. | Add `delay_predictions`, `notification_log`, `buddies`, `cheers` and the new columns (section 2). |
| n | NFR5 privacy, ethics form | "Without transmission to third-party servers." | **Telegram messages (task titles, times) pass through Telegram's servers.** It is off unless the operator sets a bot token *and* the student connects, and each message type can be switched off. State this, and make it optional in the consent form. Study buddies share status and minutes only. |
| o | Ch3 architecture / deployment | One web process. | Add the background worker and the optional Telegram Bot API to the architecture and deployment diagrams. |
| p | Ch3 sequence diagrams | — | Add one for the nudge: worker/app → prediction stored → nudge shown → feeling (re-score) → intervention chosen → session start → outcome resolved. |
| q | Ch4 evaluation plan | Precision/recall of detection only. | Add prediction metrics (live + backtest, accuracy, precision, recall, Brier), the distribution of chosen interventions, and the if-then comparison. Report the if-then result as observational, not causal. |
| r | Ch2 | No literature for the new interventions. | Add the sources in section 5B. |
| s | Ch3 interface design, Ch4 screenshots, slides | Screens show the earlier green design. | Replace them with the version 3 screens. Describe the design language (section 3C) and say that the atmosphere and scratchpad are stored only in the browser. |

## 5. How to write up the webcam module (Ch2/Ch3/Ch4)

- **Chapter 2.** Your matrix already cites D'Mello & Graesser (2012): facial-expression sensing helps tutoring systems, but it needed sensors "not viable for deployment in student-facing web applications". Browser-based face landmark models remove that barrier. That is your gap statement for this module.
- **Chapter 3.** Add an activity diagram for *enable → calibrate (3 s) → per-frame classification → warning delay → alarm → recovery → cue stored → student review*. Include the threshold table from `START_HERE.md` §9. State that the thresholds are **engineering defaults to be validated**, not psychological constants.
- **Ethics.** The camera starts only after a click, video stays on the device, and only the cue type, time and duration are stored. Participants can use every other feature with the camera off. Put this in the consent form for the 15-student evaluation.
- **Chapter 4 metric.** Report the share of camera cues that students labelled *Distraction* versus *Study reference / Break / Other* (shown on the Insights page). Do not report an "attention accuracy %". Face direction is an observable cue, not a measure of attention.

## 5B. Writing up version 2 (Ch2/Ch3/Ch4)

- **Self-forgiveness wording.** Wohl, Pychyl & Bennett (2010), *Personality and Individual Differences*, 48(7), 803–808: students who forgave themselves for procrastinating before one exam procrastinated less before the next. This supports `kindness.py`.
- **If-then plans.** Gollwitzer & Sheeran (2006), *Advances in Experimental Social Psychology*, 38, 69–119: meta-analysis, medium-to-large effect on goal attainment (d = .65).
- **Chronotype.** Adan & Almirall (1991), *Personality and Individual Differences*, 12(3), 241–253: the reduced Morningness–Eveningness Questionnaire (rMEQ) and its cut-offs.
- **Monday fresh start.** Dai, Milkman & Riis (2014), *Management Science*, 60(10), 2563–2582: temporal landmarks such as the start of a week increase aspirational behaviour.
- **Reflection prompts.** The nudge questions follow Wessel, Bradley & Hood (2021), found during the feature research. Check the full reference (journal, volume, pages) before citing.
- **The feeling factor.** Experience-sampling research finds that students delay tasks they appraise as more aversive. Cite the original study from the feature research rather than a secondary summary.
- **Gamification.** Describe the rewards as engagement design. Measure engagement (sessions per week, on-time rate before and after) rather than claiming an effect.
- **Novelty claim (keep it honest).** Webcam focus alarms and auto-rescheduling planners each exist on their own. The contribution is the *closed loop*: a transparent prediction before the block, a choice of evidence-based supports, camera evidence feeding the cognitive load model, and every outcome stored to evaluate the prediction.

## 6. Honest limitations to state

- Head-pose and eye thresholds were tested with simulated face data and unit tests, not yet with real students. Calibrate them in your pilot: wearing glasses, low light, and laptop versus phone camera angle all matter.
- Reading paper notes looks like "head down". Paper-notes mode exists, but it also disables phone detection.
- On phones, the browser pauses the page when you switch apps, so a tab-switch alert fires only when the student returns (desktop browsers can alert in the background).
- The service worker never caches account data. The app needs a connection; offline mode was out of scope in Ch1.
- Rescheduling only places work inside the next 14 days, inside study hours and the daily budget. When nothing fits, it says why and marks the task AT_RISK instead of moving the deadline.
- The prediction weights are set by hand for transparency, not trained. On the sample data the backtest is modest (high accuracy, low recall), which is expected for synthetic data. Re-check the weights after the pilot, using the stored predictions and outcomes.
- Telegram was tested against a local fake server that implements the same Bot API calls, not against Telegram itself. Fatigue detection was tested with simulated faces. The 10-minute auto-pause was checked by tests on the server side and by code review, not in a live 10-minute browser run.
- A student could earn on-time XP by setting a planned time just before starting. This doesn't affect the research data (predictions and delays are stored separately), but mention it.
- Phones pause web pages in the background, so in-app nudges need the app open; Telegram covers the rest.
