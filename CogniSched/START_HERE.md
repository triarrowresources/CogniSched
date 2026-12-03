# CogniSched — full web app + webcam focus coach

Final Year Project: *Design and Development of an AI-Based Adaptive Study Planner for Cognitive Load Management and Procrastination Prediction* (Elilhan Thamilanban, MSU).

This folder replaces the earlier `fullstack-starter`. It keeps the same stack (React + Vite + Tailwind, Flask, SQLite) and builds out every Chapter 3 module and a webcam distraction coach.

**Version 2** adds procrastination *prediction* with a pre-start nudge, camera-aware planning (fatigue swap, focus span, auto-pause), if-then plans, a supportive tone, Telegram reminders, XP/streaks/focus plant/badges, a weekly Study Wrapped, a chronotype quiz and study buddies. Section 4B is a tour.

**Version 3** is the "Study Atelier" redesign, based on your CogniSched-2 prototype: the library photograph behind every page, a floating glass menu, editorial headings, a task board and an immersive focus studio. Nothing about how the app works changed. Section 4C lists the new controls.

| Folder | What it is |
| --- | --- |
| `backend/` | Flask API, SQLite database, the Chapter 3 algorithms plus the v2 engines, background worker, 41 automated tests |
| `frontend/` | React web app (responsive: works in a phone's browser too), 12 webcam-engine tests |
| `docs/FYP_ANALYSIS.md` | How the code maps to your report, and what to update in Chapters 1–3 |

---

## 0. Upgrading from an earlier version? Keep your account and data

Your account, tasks and sessions live in `backend/instance/` of the **old** folder. That folder is deliberately not inside this zip.

1. Copy the old `backend/instance` folder into this folder's `backend/` (so you have `backend/instance/cognisched.sqlite3`).
2. Create the `.venv` again (section 2). A virtual environment can't be moved between folders.
3. Run `npm install` again in `frontend` (section 3).

On first start the database upgrades itself: it adds the new columns and tables and changes nothing you already have. You can start fresh instead by skipping step 1.

## 1. Install the tools (once)

- **Visual Studio Code** – https://code.visualstudio.com/download
- **Python 3.9 or newer** – the Python that comes with macOS works; otherwise https://www.python.org/downloads/ (Windows: tick *Add python.exe to PATH*)
- **Node.js 22 LTS or newer** – https://nodejs.org/en/download

Close and reopen VS Code after installing. Open this folder with **File → Open Folder**.

## 2. Terminal 1 — start the backend (Flask API)

Right-click `backend` → **Open in Integrated Terminal**, then run one line at a time.

Windows (PowerShell):
```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe app.py
```
macOS / Linux:
```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python app.py
```
You should see `Running on http://127.0.0.1:5011` and `CogniSched background worker started`. Leave it running: the worker stores predictions, reschedules missed blocks and sends Telegram reminders even when no browser tab is open.

## 3. Terminal 2 — start the website (React)

Right-click `frontend` → **Open in Integrated Terminal**:

```sh
npm install
npm run dev
```
(Windows PowerShell may need `npm.cmd install` and `npm.cmd run dev`.)

Use `npm install`, not `npm ci`: two new packages were added (`@mediapipe/tasks-vision` for the face AI and `chart.js` for the dashboards), so the lock file updates itself on the first install. The install also copies the MediaPipe runtime into `public/mediapipe/` and downloads the face model (a few MB) into `public/models/`.

Open **http://127.0.0.1:5173** in Chrome or Edge.

## 4. Try every feature in five minutes

1. **Create an account.** Every task and session belongs only to you.
2. On **Today**, press **Load sample data for a demo**. You get three weeks of labelled sample sessions, so the charts and alerts have something to show. Remove them later in **Settings**.
3. **Tasks → New task.** Choose difficulty 5. While you type, CogniSched previews the slot it will choose and explains why (cognitive load model, FR8).
4. **Focus** → **Start focusing**. The camera turns on by itself (allow it the first time). Sit normally for 3 seconds while it calibrates.
   - Hold your phone up so the camera can see it for about 2 seconds: a "Phone spotted" warning plays and a dashed red box appears around the phone.
   - Turn your head away for about 4 seconds: a red warning appears, the screen border flashes and an alert sound plays (repeating and getting louder until you look back).
   - Look down at your phone for about 5 seconds: you get a "phone?" warning.
   - Close your eyes for about 3 seconds: you get a "sleepy?" warning.
   - Talk (or pretend to be on a call) for about 8 seconds: you get a "Talking" warning.
   - Stare at one spot without moving your eyes for about 20 seconds: you get a "Blank stare (zoning out?)" warning.
   - Switch to another browser tab for 8 seconds: a sound and a notification call you back.
   - **Turn camera off** asks you to confirm. The camera then stays off until you turn it back on, the off time is listed in the session review as "Camera turned off" and it counts against the camera focus score.
5. **Finish** → rate the session → label each camera cue (Distraction / Study reference / Break / Other) → **Save session**.
6. **Insights** shows the delay trend, delays by subject, the 24-hour productivity curve, the underestimation radar, on-screen time, alert history with *"Was this really procrastination?"* buttons, and precision/recall/F1 for Chapter 4. CSV export and Print report are at the top.
7. **Planner** shows the week, your fixed classes (add a lecture and watch tasks avoid it) and every automatic reschedule with its reason.

## 4B. What's new in version 2 (and how to see each feature)

| Feature | Where | Try it |
| --- | --- | --- |
| **Delay-risk prediction + pre-start nudge** | Pop-up 15 min before each block; **Insights → How well does CogniSched predict late starts?** | Create a task, choose **I'll pick a time** about 10 minutes from now. Within a minute a nudge shows the risk %, the reasons, "How do you feel about starting it?", your if-then plan and **Start with just 2 minutes**. Choosing "Dreading it" raises the risk. Started on time despite a high risk = "You beat the prediction" (+15 XP). |
| **Late-start nudge** | Pop-up 15–30 min after a missed start | Don't start the task above. A kind "still a good time to start" nudge appears. |
| **Just 2 minutes** | Today, Focus, nudges | A 2-minute countdown, then 🎉 and a choice to keep going or stop. |
| **Camera feeds the planner** | Session summary | Your rating and the camera's focus score are blended (60% you, 40% camera) before updating the productivity curve. |
| **Fatigue swap** | Focus | Eyes closing twice (or yawning) offers to move your next hard task after a rest and pull a light one forward. **Swap my plan** does it. |
| **Auto-pause when away** | Focus | 10 minutes without your face (or with the tab hidden) pauses the timer. When you finish you can remove the away time. |
| **Focus span + split** | **Insights → Your focus span**; **Split** on task cards; a split option in the new-task form | Learned from minutes until your first camera cue (3+ sessions). Blocks are never shorter than 20 minutes or more than 12 parts. |
| **If-then plans** | New-task form | "If … then I will …" with one-tap ideas. Shown in nudges and Telegram; Insights compares on-time starts with and without a plan. |
| **Supportive tone** | Everywhere; switch off in **Settings → Tone and body clock** | Late starts and alerts get a kind, self-forgiving note plus one tiny next step. |
| **Rewards** | **Progress**, Today card, Focus | XP (mostly for on-time starts), levels Seed → Rainforest, a streak with shields, a focus plant that grows while you focus and wilts during an alert, a weekly garden and 10 badges. |
| **Study Wrapped** | **Study Wrapped** in the sidebar; Monday banner | Last week vs the week before, best hour, most improved subject, and a **Share / download image** card. |
| **Chronotype quiz** | Today prompt; **Settings → Tone and body clock** | 5-question rMEQ. Sets the starting productivity curve until your own ratings take over. |
| **Study buddies** | **Progress → Study buddies** | Share your 6-letter code. Buddies see "focusing / not studying" and minutes only, never video or task names. Cheers are limited to one per 10 minutes. |
| **Telegram reminders** | **Settings → Telegram** | Section 6A. |

While a focus session is running, nudges for other tasks show as a small message instead of a pop-up, and a nudge never covers another open dialog.

## 4C. The Study Atelier design (version 3)

| What | Where | How to use it |
| --- | --- | --- |
| **Study atmosphere** | The sun icon in the top menu, or **Focus → Set the scene** | *Library* (the photograph), *After hours* (darker) or *Blueprint* (a grid, no photo). Remembered in this browser. |
| **Immersive focus** | **Focus → Immersive view** | The menus fade away so only your session is left. **Esc** or **Exit immersive** brings them back. |
| **Search** | The magnifier icon, or **Ctrl K** (⌘K on a Mac) | Type a page, an action ("new task") or part of a task name, then press Enter. Opening a task takes you straight to the focus studio. |
| **Task board** | **Tasks → Board / List** | *To begin*, *In progress*, *Done* columns. The list view keeps the filters. Your choice is remembered. |
| **Session scratchpad** | **Focus → Set the scene** | Park a stray thought. Each task keeps its own notes in this browser. |
| **Deadline runway** | **Today** | The next seven days and what's due on each. Choose a day to see its tasks. |

Motion follows what you do: the menu highlight slides to the page you choose, the header tightens when you scroll, dialogs rise in, and the focus ring breathes while a session runs. If your device has **Reduce motion** switched on, all of this is turned off.

## 5. One-server mode (how it runs when deployed)

```sh
cd frontend
npm run build
```
Then restart the backend. Flask now serves the whole app at **http://127.0.0.1:5011**, with no second terminal needed.

## 6. Telegram reminders and the ✦ study assistant

**A. Reminders with Telegram (optional, free)**

CogniSched can message students on Telegram 15 minutes before each block, nudge them if a start slips, pass on buddy cheers and send the Monday Study Wrapped. Students can also send `/today` to the bot.

1. In Telegram, open **@BotFather**, send `/newbot`, choose a name and a username ending in `bot`. BotFather replies with a **token** like `123456:ABC...`. Keep it secret.
2. Start the backend with the token (and the address students use to open CogniSched, so the links in messages work):
   - PowerShell: `$env:TELEGRAM_BOT_TOKEN="123456:ABC..."; $env:COGNISCHED_APP_URL="http://127.0.0.1:5173"; .\.venv\Scripts\python.exe app.py`
   - macOS/Linux: `TELEGRAM_BOT_TOKEN=123456:ABC... COGNISCHED_APP_URL=http://127.0.0.1:5173 .venv/bin/python app.py`
3. Each student opens **Settings → Telegram → Connect Telegram**. Telegram opens the bot; they press **Start**, then **I've pressed Start** in CogniSched. They can switch each message type on or off there, and `/stop` in Telegram disconnects.

The server needs no public address for this: the worker collects messages from Telegram itself (polling), so it works from your laptop. Messages only go out while the backend is running. `TELEGRAM_BOT_USERNAME` is optional (it is looked up automatically).

**B. The ✦ study assistant (free AI tutor)**

The round ✦ button in the bottom-right corner opens a chat for quick questions while you study. During a focus session it knows which task you're on (task name, subject and difficulty only; switch this off with **Share task** in the chat or in **Settings**), your timer keeps running, and **Save to notes** puts any answer in that task's scratchpad. The "Looks stuck" wellbeing tip has a one-tap **Ask the study assistant** button, and **Ctrl K / ⌘K → Ask the study assistant** opens it too. It explains and hints rather than writing graded work.

It uses **Groq's free plan** (no credit card). To switch it on:
1. Go to https://console.groq.com/keys, sign in (a Google account works), press **Create API Key** and copy the key (it starts with `gsk_`).
2. In the `backend` folder, copy `.env.example` to a new file named `.env` and paste the key after `GROQ_API_KEY=`. `.env` is in `.gitignore`, so the key is never committed.
3. Restart the backend (`.venv/bin/python app.py`). The chat header now says **Free AI · Groq · gpt-oss-20b**.

How it works: the browser sends the question to your Flask server, the server adds the key and asks Groq, and the answer streams back word by word. The key never reaches the browser. CogniSched doesn't store the questions; the conversation lives in the browser tab until you close it or press **New chat**. If one free model is busy, the server switches to the second one automatically. Each student can ask 20 questions per 10 minutes and 120 per day (`USER_LIMITS` in `backend/cognisched/assistant.py`). Groq's free plan currently allows about 1,000 requests a day per model for the whole server; check your own limits at https://console.groq.com/settings/limits.

Other free options (set in `backend/.env`):
- **Google Gemini:** `COGNISCHED_AI_PROVIDER=gemini` and `GEMINI_API_KEY=...` (free key: https://aistudio.google.com/apikey). Its free daily limits are lower than Groq's.
- **Ollama, fully offline:** install https://ollama.com, run `ollama pull llama3.2`, then set `COGNISCHED_AI_PROVIDER=ollama`. Answers come from your own computer, so nothing leaves it, but it needs a reasonably fast machine.
- **Any OpenAI-compatible service:** `COGNISCHED_AI_PROVIDER=custom`, `COGNISCHED_AI_BASE_URL=https://.../v1`, `COGNISCHED_AI_MODEL=...` and `COGNISCHED_AI_API_KEY=...`.

Model names change over time. If the chat says the model isn't available, set `COGNISCHED_AI_MODEL` to one your service lists (several can be given, separated by commas). Each student can hide the ✦ button in **Settings → How CogniSched talks to you**.

## 7. Deploying (so others can use it)

Any host that runs Python can serve it as one service. Example settings (Render or similar):

- **Build command:** `pip install -r backend/requirements.txt gunicorn && cd frontend && npm install && npm run build`
- **Start command:** `cd backend && gunicorn --threads 8 app:app` (the threads let several students stream assistant answers at once)
- **Environment variables:** `GROQ_API_KEY` (for the study assistant), `COGNISCHED_SECRET_KEY` (a long random string), `COGNISCHED_SECURE_COOKIES=1`, `COGNISCHED_BEHIND_PROXY=1`, `COGNISCHED_DATABASE=/var/data/cognisched.sqlite3` (on a persistent disk)

Free tiers often wipe local files on every deploy. Without a persistent disk, the SQLite data is lost. Check your host's storage before running the two-week user evaluation on it.

`python app.py` starts the background worker by itself. With gunicorn, run the worker as a **second process** (a "background worker" service on Render): `cd backend && flask --app app worker`. Give it the same environment variables, plus `TELEGRAM_BOT_TOKEN` and `COGNISCHED_APP_URL=https://your-site` if you use Telegram. Run only **one** worker. `flask --app app run-scheduler` still exists for a single reschedule pass from cron.

## 8. Run the automated tests

```sh
# backend folder
.\.venv\Scripts\python.exe -m unittest discover -s tests -v     # Windows
.venv/bin/python -m unittest discover -s tests -v               # macOS/Linux
# frontend folder
npm test
```
The 53 backend tests cover accounts, ownership, CSRF, the Sprint 2 "five overdue tasks" scenario, the Sprint 3 "20-session dataset" scenario and the 0.8/0.2 weighted update. The v2 tests add: the prediction score and its metrics; nudges shown once and resolved with the real outcome; the camera/self-rating blend; focus span; split; the fatigue swap; XP, streak shields and badges; Study Wrapped; the chronotype scoring; buddies and cheer limits; Telegram linking and the worker (with a fake Telegram); upgrading a version 1 database, the object-detection cue types and rebuilding an older cue table; and the study assistant with a fake AI service: off until a key is set, the streamed answer, task context (and keeping it private), validation, falling back to the second model, friendly errors, per-student limits and reading `.env`. The 34 frontend tests cover the distraction engine: one alert per episode, repeat alarms, glances and blinks ignored, each kind's delay, paper-notes mode, the head-pose maths, phone alerts, the object tracker's smoothing, talking vs. a single yawn, a blank stare vs. reading, quiet mode and the focus streak; and the wellbeing coach: PERCLOS drowsiness, blink rate, posture, the "stuck" face, the 20-20-20 eye break (done and missed) and switching nudges off; and the assistant's safe Markdown (only http/https links), plain-text export, hiding half-streamed markers, the stream splitter and the starter questions.

## 9. How the webcam coach decides you are distracted

`frontend/src/focus/` holds the coach:

| File | Job |
| --- | --- |
| `faceLandmarker.js` | Loads Google MediaPipe Face Landmarker: 478 face points, 52 expression scores, head rotation |
| `objectDetector.js` | Loads MediaPipe Object Detector (EfficientDet-Lite0, COCO classes) to spot a phone, a remote/game controller or a second person |
| `headPose.js` | Turns each frame into numbers: head turn/tilt in degrees, eyes closed, gaze down/sideways, jaw open, smile, brow lowered |
| `distractionEngine.js` | Compares those numbers to your 3-second calibration, reads expressions over short windows (talking, blank stare), smooths object detections (`ObjectTracker`), applies the warning delays and keeps the focus streak |
| `wellbeing.js` | Gentle nudges from the same face data: sleepy eyes (PERCLOS), blink rate, posture, "looks stuck" and camera-checked 20-20-20 eye breaks |
| `useFocusMonitor.js` | Always-on camera for the whole session, about 8 face and 2 object analyses per second, alarms, tab-switch detection, "camera off" logging, clean shutdown |
| `alarm.js` | Generated alert sounds (chime / beep / alarm), spoken reminder, vibration, notifications |

| Cue | Rule (Balanced sensitivity) | Default delay |
| --- | --- | --- |
| Phone in view | the object detector sees a "cell phone" (score ≥ 0.30) in 2+ checks within 2.5 s. Overrides face cues, and still works in paper-notes mode | 2 s |
| Gadget in view | a "remote" (TV remotes, most game controllers) with score ≥ 0.40 | 4 s |
| Someone else in view | two or more people in the frame | 8 s |
| Looking away | head turned more than 22° from calibration, or eyes far to the side | 4 s |
| Head down (phone) | head tilted down more than 16°, or eyes down with a smaller tilt | 5 s |
| Not at desk | no face found | 8 s |
| Eyes closed | both eyelids closed beyond your calibrated level | 3 s |
| Talking / laughing | the jaw opens and closes 3+ times within 2 s (one yawn never counts). Also catches reading aloud and chewing | 8 s |
| Blank stare (zoning out?) | for 5 s the eyes move less than 0.07 and the head less than 2.5°. Reading moves the eyes, so it does not count | 20 s |
| Left the tab | the study tab is hidden | 6 s |
| Yawn | mouth wide open for 1.2 s (fatigue note, never an alarm; 3 in 10 min suggests a break) | — |

**Wellbeing nudges** (a soft chime and a tip, never the alarm, never stored; each can be switched off):

| Nudge | When |
| --- | --- |
| 20-20-20 eye break | After 20 on-screen minutes: look about 6 m away for 20 s. The camera checks you looked away and pauses face alerts (not phone alerts) for up to 45 s |
| Sleepy eyes | Eyelids mostly closed for 15 %+ of the last minute (PERCLOS, the drowsy-driver measure). Also offers the fatigue plan swap |
| Low blink rate | Fewer than 6 blinks a minute over 2 minutes |
| Posture | Face 30 % bigger than at calibration (leaning in) or 12 % lower (slumped) for 20 s |
| Looks stuck | Furrowed or raised brows with pressed lips or a frown for half of a minute |

The camera panel also shows your blink rate, the **focus streak** (minutes since the last alert, and your best this session) and the time until the next eye break.

All delays, sounds, volume, repeat interval, voice, vibration and sensitivity are in **Settings → AI focus coach**, along with **Camera always on during focus sessions** (on by default). **Paper-notes mode** ignores looking down while you read a book; a phone the camera can see is still detected. A phone kept below the desk, out of the camera's view, can only be caught by the "Head down" cue. Video never leaves the device: only the cue type, time and duration are saved.

## 10. Where to change things

| You want to change… | Edit |
| --- | --- |
| Distraction thresholds | `frontend/src/focus/distractionEngine.js` (`THRESHOLDS`, `DEFAULTS`) |
| Study assistant: AI service, models, limits, instructions | `backend/cognisched/assistant.py` (`PROVIDERS`, `USER_LIMITS`, `GUIDE`) |
| Study assistant: look, starter questions | `frontend/src/assistant/` (`Assistant.jsx`, `prompts.js`) and the "Study assistant" section of `index.css` |
| Expression cues (talking, blank stare) | `frontend/src/focus/distractionEngine.js` (`TALK`, `STARE`) |
| Wellbeing nudges (PERCLOS, blink, posture, stuck, eye break) | `frontend/src/focus/wellbeing.js` (`WELLBEING`) |
| Which objects count, and their score thresholds | `frontend/src/focus/distractionEngine.js` (`OBJECT_CLASSES`, `PERSON`, `OBJECT_TIMING`) |
| Alarm sounds | `frontend/src/focus/alarm.js` (`PATTERNS`) |
| Procrastination rules (30 min, 50%, 4 sessions, 1.5×) | `backend/cognisched/engines/procrastination.py` |
| Rescheduling algorithm | `backend/cognisched/engines/scheduler.py` |
| Cognitive load model (0.8 / 0.2) | `backend/cognisched/engines/cognitive_load.py` |
| Delay-risk factors, weights, thresholds (60 / 40, 15 min lead) | `backend/cognisched/engines/prediction.py` (`WEIGHTS`, `HIGH`, `MEDIUM`, `LEAD_MINUTES`) |
| Camera blend (60/40), fatigue swap, focus span, split | `backend/cognisched/engines/focus.py` |
| XP values, levels, streak shields, badges | `backend/cognisched/engines/rewards.py` |
| Supportive wording | `backend/cognisched/engines/kindness.py` |
| Chronotype quiz, Study Wrapped, buddies | `backend/cognisched/coach.py` |
| Telegram messages and timing | `backend/cognisched/telegram.py`, `backend/cognisched/worker.py` |
| Colours (night, harbour blue, sky, paper, lamp amber) | `frontend/src/index.css` (`@theme`, at the top) |
| The background photograph | Replace `frontend/public/assets/study-library.webp` (keep the name) |
| Atmospheres (Library / After hours / Blueprint) | `frontend/src/lib/atmosphere.js` and the "scene" rules in `index.css` |
| Animations (page entrance, dialogs, focus ring) | `index.css`, the sections marked with ───── headings |
| Page headings and the stats band | `PageIntro` and `StatBand` in `frontend/src/components/ui.jsx` |
| Top menu, phone tab bar, footer | `frontend/src/components/Shell.jsx` (pages listed in `frontend/src/lib/nav.js`) |
| Pages | `frontend/src/pages/*.jsx` |

After editing Python, stop the backend (Ctrl+C) and start it again. React changes appear on save.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| ✦ says "isn't switched on yet" | Add `GROQ_API_KEY` to `backend/.env` (section 6B) and restart the backend |
| ✦ says "The free AI is busy" | The free plan's per-minute limit was reached. Wait a minute; the server already tries a second model |
| "CogniSched can't reach its server" | Terminal 1 must be running `app.py` on port 5011 |
| `npm ci` fails | Use `npm install` (section 3) |
| Camera: "permission is blocked" | Click the camera icon in the address bar → Allow, then **Turn camera back on** |
| Camera: "busy in another app" | Close Zoom/Teams/Camera app |
| "face model could not load" / "Phone detection could not load" | The first run needs internet, or run `npm run setup:ai` once while online |
| Phone not detected | Keep it where the camera can see it, with good light; the model misses phones that are mostly hidden by a hand. Strict sensitivity does not change phone detection |
| No sound | Press **Test the alert sound**; check the volume and that the tab is not muted |
| "Your session expired" | Refresh the page |
| Too many / too few alerts | Settings → AI focus coach → sensitivity and per-cue delays, then **Recalibrate** in Focus. If you saved coach settings before this update, your old delays are kept: lower them there |
| "Talking" fires while reading aloud | Settings → AI focus coach → untick **Talking / laughing** |
| Old account missing after upgrading | Copy the old `backend/instance` folder in (section 0) and restart the backend |
| Settings says Telegram "isn't switched on" | Start the backend with `TELEGRAM_BOT_TOKEN` (section 6A) |
| No Telegram messages | The backend must be running; look for `Telegram … failed` in its terminal (wrong token or no internet). Check the toggles in Settings → Telegram |
| No nudge pop-up | Nudges come 15 min before a block that has a planned time, at most once, and wait while a session or another dialog is open |
| The photo background doesn't show | Restart the dev server after copying the folder, then hard-refresh (Ctrl/⌘ Shift R). An installed app may show the old look once until it updates |
| The menus disappeared on Focus | You're in immersive view: press **Esc** |
