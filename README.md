# CODE MAFIA // ERGONS (*"Trust No Cursor"*)

Real-time multiplayer social deduction & collaborative debugging platform built with **React + Vite + Tailwind CSS**, **Node.js + Express + Socket.IO + Yjs**, **WebRTC 1-to-Many Audio**, and **Supabase PostgreSQL**.

---

## 1. Supabase Database Setup

1. Create a new project in [Supabase](https://supabase.com/).
2. Open the **SQL Editor** in your Supabase dashboard.
3. Copy the entire contents of [`server/supabase/schema.sql`](server/supabase/schema.sql) and click **Run**.
4. Run [`server/supabase/monitoring.sql`](server/supabase/monitoring.sql) after the base schema to create consent and atomic monitoring-lease controls. It stores lease metadata only; it does not store screen media.

---

## 2. Environment Variables

### Backend (`server/.env`)
Copy `server/.env.example` to `server/.env` and configure your Supabase keys and secret `SUPER_ADMIN_ID`:

```env
PORT=4000
CLIENT_ORIGIN=http://localhost:5173,http://127.0.0.1:5173
SUPER_ADMIN_ID=EGS-9001
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-secret-key
SUPABASE_JWT_SECRET=your-supabase-jwt-signing-secret
```

> **Local Fallback:** If `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are omitted, the server runs in clean in-memory mode with zero dummy users—sign in with `SUPER_ADMIN_ID` from `server/.env` to provision `EGS-XXXX` Participant and Admin IDs.
>
> Screen monitoring requires Supabase PostgreSQL and a server-only JWT signing secret accepted by the project for HS256 tokens. It is intentionally unavailable in in-memory fallback mode. Never expose the service-role key or JWT signing secret to the browser.

### Frontend (`.env` at project root / `client/.env.example`)
Copy `.env.example` to `.env` in the root directory:

```env
VITE_API_URL=http://127.0.0.1:4000
VITE_WS_URL=ws://127.0.0.1:4000
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-publishable-or-anon-key
```

### Participant Screen Capture
After participant authentication, the participant must click the screen-sharing prompt. The browser then asks them to choose a source; select **Entire Screen**. The app requests fullscreen from that same click. Browsers do not allow websites to grant capture permission or force fullscreen silently. If Supabase is not configured, capture remains local and remote viewing is unavailable.

Admin player cards and the player detail panel show whether capture is active and display the local-only warning. The participant’s local capture continues independently of an admin closing a viewer; the participant can stop sharing, and the app stops it when the event ends. This status indicator does not provide live video playback.

---

## 3. Running Locally & Provisioning IDs

Open two terminals:

**Terminal 1 — Start Backend (Express + Socket.IO + Yjs):**
```bash
cd server
npm install
npm run dev
```

**Terminal 2 — Start Frontend (React + Vite):**
```bash
npm install
npm run dev
```

Visit `http://localhost:5173`:
1. Enter your secret `SUPER_ADMIN_ID` (from `server/.env`) → routes to **`/super-admin`**.
2. Create uniform `EGS-XXXX` **Participant IDs** (single or bulk) and **Admin IDs**.
3. Log in with any generated `EGS-XXXX` ID—the server reads `role_type` and automatically routes to `/admin` or the 5-second Role Reveal → `/arena`.

---

## 4. Production Deployment (Vercel + Render / Railway)

### Backend on Render or Railway
1. Create a new **Web Service** pointing to the `server/` root directory.
2. Build Command: `npm install`
3. Start Command: `npm start`
4. Set environment variables: `PORT`, `CLIENT_ORIGIN` (your Vercel URL), `SUPER_ADMIN_ID`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY`.
5. Ping `GET /api/health` 15 minutes before an event to avoid cold-start latency.

### Frontend on Vercel
1. Import the repository root in Vercel (`Framework Preset: Vite`, `Build Command: npm run build`, `Output Directory: dist`).
2. Add Environment Variables:
   - `VITE_API_URL=https://your-backend-service.onrender.com`
   - `VITE_WS_URL=wss://your-backend-service.onrender.com`
3. [`vercel.json`](vercel.json) is included for SPA deep-link rewrites.
