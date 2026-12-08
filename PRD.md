# Product Requirements Document (PRD): Code Mafia

**Document Status:** Final v1.2  
**Event Name:** Code Mafia (Tagline: *Trust No Cursor*)  
**Organization:** Ergons  
**Target Platform:** Web Application (Desktop/Laptop Browsers)  

---

## 1. Executive Summary & Product Vision

**Code Mafia** is a real-time multiplayer, tech-themed social deduction web game inspired by *Among Us* and *Mafia*. Designed as Ergons' debut flagship community event, the platform brings 12 to 20 participants per room into a shared live code editor where **Developers** collaborate to debug JavaScript code while **Bugs** secretly sabotage it.

Unlike traditional hackathons, Code Mafia combines live collaborative debugging with rapid 25-second spotlight voice/text defenses and a points-based bluffing/deduction voting system—making it engaging for both hardcore programmers and casual tech enthusiasts while driving organic social media visibility for Ergons.

### Core Objectives
* **100% Browser-Based Experience:** Run live collaborative coding, in-browser code execution, single-speaker voice audio, and voting without needing external apps like Discord.
* **Server-Authoritative Fairness:** Keep roles, timers, and points strictly on the backend to prevent client-side inspection or tampering.
* **Complete Host Control:** Provide organizers with a real-time Admin Command Center for live player monitoring, credential/ID lifecycle management, broadcast alerts, and match pacing.

---

## 2. Target Audience & User Personas

| Persona | Description | Primary Needs |
| :--- | :--- | :--- |
| **Developer (Majority)** | College student / tech enthusiast assigned to fix code and identify impostors. | Clean VS Code-like editor, clear test-case feedback, fair speaking time, and intuitive voting UI. |
| **Bug (Impostor — 2 to 3 per room)** | Secret saboteur tasked with breaking code without getting caught. | Exclusive access during the Bug Phase, clear character-change limits, and bluffing opportunities to earn bonus points. |
| **Debugger (Detective — 1 per room)** | Special Developer role with investigative power. | Once-per-round private scan interface to verify one player's true alignment (`Bug` vs `Developer`). |
| **Event Admin / Host (Ergons Team)** | Organizer managing the live event (non-playing referee). | Real-time grid of player activity, one-click ID reset/block, highlighted broadcast banners, and match pacing controls. |

---

## 3. System Architecture & Tech Stack

| Layer | Technology / Library | Justification & Role |
| :--- | :--- | :--- |
| **Frontend Framework** | **React + Vite + Tailwind CSS** | Fast SPA rendering, responsive Dark Mode cyber/developer UI, and clean fullscreen API integration. |
| **Collaborative Code Editor** | **Monaco Editor (`@monaco-editor/react`)** | Provides a familiar VS Code editing experience with custom keybindings to block copy-paste. |
| **Real-Time Code Sync (CRDT)** | **Yjs (`y-monaco` + `y-websocket`)** | Enables conflict-free simultaneous typing for up to 20 players with all remote cursors anonymized as `"Anonymous"`. |
| **Backend & Game Engine** | **Node.js + Express + Socket.IO** | Server-authoritative state machine managing timers, secret role distribution, phase locks, spotlight queues, and score calculations. |
| **Single-Speaker Voice Audio** | **WebRTC Peer-to-Peer (`1-to-many`)** | Only the active Spotlight Speaker's microphone transmits audio directly to room peers—eliminating heavy media-server costs and bandwidth spikes. |
| **On-Demand Screen Monitoring** | **Browser Screen Capture + WebRTC + Supabase Realtime** | Capture is explicitly approved by the participant and remains local while idle. Video is sent only during an authorized admin viewing session; no screen recording or video storage. |
| **In-Browser Code Execution** | **Browser Web Worker (JavaScript)** | Executes shared JS code against hidden unit test suites safely inside the client browser, protected by a hard **3-second timeout guard** against infinite loops. |
| **Database & Session Auth** | **Supabase (PostgreSQL)** | Stores registered members, single-use login IDs, device session locks, anti-cheat warnings, broadcasts, and admin audit logs. |
| **Hosting & Deployment** | **Vercel/Netlify (Frontend) + Render/Railway (Backend)** | Zero-config static hosting for frontend and persistent WebSocket support for the Node.js game server. |

---

## 4. Functional Requirements

### 4.1 Registration & Single-Device Authentication
* **Pre-Event Registration:** Collects Name, College, WhatsApp Number, and Email (with explicit notice that admins monitor in-game activity during the event).
* **Unique Credential Generation:** Each approved participant receives a unique `login_code` (e.g., `ERG-101`).
* **Single-Device Session Lock:**
  * Upon first login, backend validates `status === 'unused'`, updates status to `active`, generates a `session_token` saved in `localStorage`, and locks the ID to that single browser session.
  * Duplicate logins on another device/browser are blocked.
  * **Auto-Reconnect:** Accidental refreshes or brief network drops restore the player's active session via `session_token` without anti-cheat penalties.

### 4.2 Pre-Game Lobby & Mic Check
* Displays joined participants (capped at **20 players per room**; larger events split into multiple rooms).
* Interactive **Microphone Permission & Audio Check** in the lobby so permissions are granted prior to match start (with automatic fallback to live text input if a player has no mic).
* **Screen Capture Consent:** After participant authentication, require a separate user click to invoke the browser's screen picker and request fullscreen. The participant must select **Entire Screen**; browsers do not allow the site to grant this permission or enter fullscreen silently.
* Keep the approved capture local while no admin is viewing. Do not upload, relay, or record screen video while idle. Show a persistent participant-side **“Screen sharing on · local only”** indicator with a Stop control; stop capture at event end or if the participant withdraws permission.
* The browser picker is authoritative about the source. Request a monitor/display surface and validate the selected surface where the browser exposes that setting; explain how to choose **Entire Screen** when it does not.

### 4.3 Core Gameplay Loop (3 Rounds per Match)
All timers, role assignments, and phase transitions are controlled strictly by the Node.js server.

#### Step 0: Role Assignment (5 Seconds)
* Server randomly assigns roles per room:
  * **12–15 Players:** 2 Bugs, 1 Debugger, remaining Developers.
  * **16–20 Players:** 3 Bugs, 1 Debugger, remaining Developers.
* Each player receives a private 5-second Role Reveal overlay. No other player's role is transmitted to clients until the final leaderboard.

#### Step 1: Developer Phase (5 Minutes)
* Server loads a pre-written JavaScript challenge containing 3–4 intentional bugs and saves a **Round Start Code Snapshot** for admin recovery.
* All players edit the shared Monaco Editor simultaneously.
* **Anonymity & Anti-Cheat:** All remote cursors show `"Anonymous"`. Copy-paste (`Ctrl+C`, `Ctrl+V`, `Cmd+V`) and right-click context menus are disabled inside the editor.

#### Step 2: Bug Phase (2 Minutes)
* Developers' and Debugger's screens lock/darken with a waiting overlay.
* Only **Bugs** retain editor access to inject subtle errors.
* **Sabotage Guardrail:** Each Bug is capped at a **50-character diff limit** per phase to prevent deleting the entire file.

#### Step 3: Debugger Check (25 Seconds)
* All editors lock.
* The **Debugger** selects 1 player from a dropdown to privately verify whether they are a `Bug` or `Developer`.

#### Step 4: Automated Code Run & Team Scoring (15 Seconds)
* Code runs inside a Web Worker (with a 3-second infinite-loop kill switch) against hidden unit tests.
* Screen displays total **Tests Passed vs. Tests Failed** (without attributing lines to individual players).
* **Team Bonus Points:**
  * **100% Tests Pass:** All Developers + Debugger earn **+150 Points**.
  * **Any Test Fails:** All Bugs earn **+150 Points**.

#### Step 5: Rapid Spotlight Defense (25 Seconds per Player)
* **Layout:** Left sidebar lists all room players with status badges (`Waiting`, `Speaking 🎙️`, `Done`). Center Stage highlights the active speaker.
* **Turn Execution:** Server automatically selects the next player (or Admin overrides via **"Select Next"** button).
* For **25 seconds**, ONLY the selected player's microphone (WebRTC 1-to-many) and a live text input box unlock (displaying `"[Name] is typing..."` live to peers).
* At `00:00`, the speaker's mic auto-mutes and the next player enters Center Stage.

#### Step 6: Guess & Points Voting Poll (15 Seconds per Suspect)
* No mid-game elimination; everyone plays all 3 rounds.
* Server/Admin selects 4–5 players per round (ensuring everyone is voted on across the 3 rounds) to appear on the Voting Stage.
* All other players get **15 seconds** to vote between two buttons: **[ Developer ]** or **[ Bug ]** (roles stay hidden until game end).
* **Points Calculation:**
  * **Correct Voters:** Each voter who guesses the player's true alignment earns **+100 Points**.
  * **Bluff Bonus (Suspect):** The player on stage earns **+50 Points** for *every* voter who guessed wrong.

#### Step 7: Final Reveal & Winners Leaderboard (End of Round 3)
* Full-screen reveal showing every player's true role (`Developer`, `Bug`, `Debugger`) and final points.
* Crowns **1st, 2nd, and 3rd Place Winners** (tie-breaker: highest number of accurate votes cast).

---

## 5. Anti-Cheat & Integrity Rules

* **Mandatory Full-Screen Mode:** Initiates on game start.
* **Tab-Switch & Focus Detection:** Monitored via `visibilitychange` and `fullscreenchange` during coding phases (paused during spotlight/voting if needed).
  * **1st Violation:** Warning modal + logged to Supabase `warnings` table + visible on Admin Grid.
  * **2nd Violation:** Automatic disqualification and session lock.
* **Socket Rate-Limiting:** Server caps editor updates at 20 events/second per socket to prevent automated spam scripts.

---

## 6. Admin Command Center (`/admin`)

Accessible via a dedicated `/admin` route verified on the backend against `ADMIN_PASSWORD` and protected via secure session/JWT tokens.

### 6.1 Live Members Monitoring Grid
Real-time card view of all connected players showing:
* Player Name, College, and Online/Offline badge.
* True Role badge (`Developer`, `Bug`, `Debugger`).
* Current Points and Anti-Cheat Warning count.
* **Screen-Capture Status:** Show **“Screen sharing on · local only”** while a participant has granted capture. If Supabase is disconnected, show **“Supabase is not connected. Screen capture is local only; remote viewing is unavailable.”**
* **On-Demand Live View:** Provide a distinct admin viewing control; transmit video only while that admin is viewing. Admin Stop closes only the viewing connection and must not stop the participant’s local capture. Limit the system to three concurrent admin/participant viewing sessions, with one viewer per participant and one participant per admin.
* **Lightweight Live Activity Preview:** Read-only snippet/status of what the player is typing or viewing. Never record or persist screen video.

### 6.2 Highlighted Broadcast Banner
* Admin sends custom alerts targeted to **All Players**, **Specific Room**, or **Single Player**.
* Pops up as a high-contrast animated banner with an alert chime for **8 seconds**.

### 6.3 Credential / ID Manager
* **Create:** Generate single custom IDs or bulk-generate random IDs with CSV export.
* **Reset:** Clears `session_token` and reverts status to `unused` so players facing network/device issues can re-login.
* **Block / Unblock:** Immediately disconnects the target player's Socket.IO session and prevents future logins.
* **Soft Delete:** Marks credential status as `deleted` while preserving historical audit logs.

### 6.4 Match Pacing & Recovery Controls
* `Start Match`, `Pause / Resume Timer`, `Select Next Spotlight Speaker`, `Trigger Voting Poll`, `Restore Round Code Snapshot`, and `Kick Player`, plus a live `admin_logs` audit feed.

---

## 7. Database Schema (Supabase PostgreSQL)

| Table Name | Columns | Purpose |
| :--- | :--- | :--- |
| **`members`** | `id` (PK), `name`, `college`, `whatsapp`, `email`, `created_at` | Stores registered participant profiles. |
| **`credentials`** | `id` (PK), `login_code` (Unique), `member_id` (FK), `status` (`unused`, `active`, `blocked`, `deleted`), `session_token`, `last_login` | Manages single-use login codes and device session locks. |
| **`rooms`** | `id` (PK), `room_name`, `status` (`waiting`, `in_progress`, `finished`), `current_round`, `current_phase`, `timer_remaining` | Tracks live room state and synchronization. |
| **`warnings`** | `id` (PK), `room_id` (FK), `member_id` (FK), `reason`, `created_at` | Records tab-switch and fullscreen violations. |
| **`broadcasts`** | `id` (PK), `target_type` (`all`, `room`, `member`), `target_id`, `message`, `created_at` | Stores admin announcement history. |
| **`admin_logs`** | `id` (PK), `action`, `target_id`, `details`, `created_at` | Audit trail for blocks, resets, kicks, and match overrides. |
| **`participant_screen_consent`** | `participant_id` (PK), `active`, `granted_at`, `heartbeat_at`, `expires_at` | Short-lived record that an authenticated participant has explicitly enabled local screen capture. |
| **`screen_monitoring_sessions`** | `id` (PK), `admin_id`, `participant_id`, `lease_token`, `status`, `heartbeat_at`, `expires_at` | Atomic viewing leases enforce the three-session cap and prevent duplicate viewers. Contains no video or recording data. |

---

## 8. Non-Functional Requirements & Edge Cases

* **Concurrency & Latency:** Supports up to 20 simultaneous editors per room with `<150ms` CRDT cursor/text sync latency.
* **Screen Viewing Capacity:** At most three active screen-viewing connections across the event; idle local capture creates no video upload load.
* **Cold-Start Mitigation:** Organizers must ping the Render/Railway server health endpoint 15 minutes before event start to wake free/sleep instances.
* **Infinite Loop Protection:** Web Worker terminates strictly at `3000ms` and reports `Time Limit Exceeded (Tests Failed)` without crashing the UI.
* **Fallback Contingency:** Pre-configured Ergons Discord server and WhatsApp role distribution list ready as backup in case of critical hosting downtime.