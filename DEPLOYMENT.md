# ERGONS Screen Monitoring System — Deployment & Configuration Guide

## 1. Architecture Overview
- **Zero-Storage Video:** Screen media is captured locally via `navigator.mediaDevices.getDisplayMedia()` and transmitted peer-to-peer over WebRTC (`RTCPeerConnection`) **only** when an authorized Admin holds an active monitoring lock.
- **Exclusive Locks:** Server-authoritative PostgreSQL RPCs (`server/supabase/monitoring.sql`) enforce:
  - 1 Admin = 1 active participant
  - 1 Participant = 1 active admin
  - Maximum 3 simultaneous monitoring sessions (`3/3`)
  - Atomic participant switching (old session is preserved if the new participant is unavailable)
  - 45s lease expiration + 10s heartbeats + `lease_token` ownership validation

## 2. Database Setup (Supabase PostgreSQL)
Run the following SQL scripts in order inside the **Supabase SQL Editor**:
1. `server/supabase/schema.sql`
2. `server/supabase/monitoring.sql`

> **Important:** Make sure `SUPABASE_SERVICE_ROLE_KEY` in `server/.env` is your **secret `service_role` key** (`sb_secret_...`), **NOT** a `sb_publishable_` key. Never expose `SUPABASE_SERVICE_ROLE_KEY` in frontend `VITE_*` variables.

## 3. Environment Variables

### Backend (`server/.env`)
```env
PORT=4000
CLIENT_ORIGIN=http://localhost:5173
SUPABASE_URL=https://<your-project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<your-service-role-secret-key>
SUPABASE_JWT_SECRET=<your-supabase-jwt-secret>

# Optional TURN Relay (only needed when direct P2P fails behind strict NAT/firewalls)
# Do NOT invent credentials. Use a real TURN provider (e.g. Metered, Twilio, coturn).
TURN_URLS=turn:global.relay.metered.ca:80,turns:global.relay.metered.ca:443
TURN_USERNAME=<your-turn-username>
TURN_CREDENTIAL=<your-turn-credential>
```

### Frontend (`.env`)
```env
VITE_API_URL=http://localhost:4000
VITE_WS_URL=ws://localhost:4000
```

## 4. Free-Tier & TURN Considerations
- **Supabase Free Tier:** Metadata/lock RPCs and Realtime signaling use minimal bandwidth. No video is ever uploaded or stored in Supabase Storage or PostgreSQL.
- **Direct P2P First:** Google STUN (`stun:stun.l.google.com:19302`) is enabled by default for free P2P connectivity.
- **TURN Relay Costs:** TURN servers are **not** included in Supabase Free Tier. On restrictive campus/corporate symmetric NATs, configure `TURN_URLS`, `TURN_USERNAME`, and `TURN_CREDENTIAL` and monitor your TURN provider's monthly GB quota (video is capped at ~450 kbps / 15 fps for up to 3 concurrent streams).
