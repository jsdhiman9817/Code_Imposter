-- ============================================================================
-- CODE MAFIA by ERGONS ("Trust No Cursor")
-- Supabase PostgreSQL Migration Script (Safe on Fresh OR Existing Databases)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. MEMBERS: Participant & Host metadata
CREATE TABLE IF NOT EXISTS public.members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  college TEXT,
  whatsapp TEXT,
  email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. CREDENTIALS: Stores ONLY code_hash (never plaintext Access IDs)
CREATE TABLE IF NOT EXISTS public.credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash TEXT UNIQUE NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'participant' CHECK (account_type IN ('participant', 'admin', 'super_admin')),
  batch_room TEXT NOT NULL DEFAULT '01',
  assigned_role TEXT NOT NULL DEFAULT 'AUTO',
  member_id UUID REFERENCES public.members(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'unused' CHECK (status IN ('unused', 'active', 'blocked', 'deleted')),
  session_id TEXT,
  last_login TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_by TEXT,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Migrate legacy public.credentials columns BEFORE creating indexes
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'credentials' AND column_name = 'role_type')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'credentials' AND column_name = 'account_type') THEN
    ALTER TABLE public.credentials RENAME COLUMN role_type TO account_type;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'credentials' AND column_name = 'session_token')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'credentials' AND column_name = 'session_id') THEN
    ALTER TABLE public.credentials RENAME COLUMN session_token TO session_id;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'credentials' AND column_name = 'code_hash') THEN
    ALTER TABLE public.credentials ADD COLUMN code_hash TEXT;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'credentials' AND column_name = 'login_code') THEN
      UPDATE public.credentials
      SET code_hash = encode(sha256((COALESCE(login_code, id::text))::bytea), 'hex')
      WHERE code_hash IS NULL;
      ALTER TABLE public.credentials DROP COLUMN login_code;
    ELSE
      UPDATE public.credentials
      SET code_hash = encode(sha256(id::text::bytea), 'hex')
      WHERE code_hash IS NULL;
    END IF;
    ALTER TABLE public.credentials ALTER COLUMN code_hash SET NOT NULL;
  END IF;

  ALTER TABLE public.credentials ADD COLUMN IF NOT EXISTS batch_room TEXT NOT NULL DEFAULT '01';
  ALTER TABLE public.credentials ADD COLUMN IF NOT EXISTS assigned_role TEXT NOT NULL DEFAULT 'AUTO';
  ALTER TABLE public.credentials ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
  ALTER TABLE public.credentials ADD COLUMN IF NOT EXISTS created_by TEXT;
  ALTER TABLE public.credentials ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_credentials_code_hash ON public.credentials (code_hash);
CREATE INDEX IF NOT EXISTS idx_credentials_code_hash ON public.credentials (code_hash);
CREATE INDEX IF NOT EXISTS idx_credentials_account_type ON public.credentials (account_type);
CREATE INDEX IF NOT EXISTS idx_credentials_status ON public.credentials (status);
CREATE INDEX IF NOT EXISTS idx_credentials_session_id ON public.credentials (session_id);
CREATE INDEX IF NOT EXISTS idx_credentials_is_test ON public.credentials (is_test);

-- 3. GAMES: Event rooms, live phase/timers & test mode separation
CREATE TABLE IF NOT EXISTS public.games (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_name TEXT UNIQUE NOT NULL,
  event_name TEXT NOT NULL DEFAULT 'CODE IMPOSTER // SEASON 01',
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'in_progress', 'finished')),
  current_round INT NOT NULL DEFAULT 1,
  current_phase TEXT NOT NULL DEFAULT 'LOBBY',
  timer_remaining INT NOT NULL DEFAULT 180,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  valid_from TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.games ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.games ADD COLUMN IF NOT EXISTS valid_from TIMESTAMPTZ;
ALTER TABLE public.games ADD COLUMN IF NOT EXISTS event_name TEXT NOT NULL DEFAULT 'CODE IMPOSTER // SEASON 01';
ALTER TABLE public.games ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
ALTER TABLE public.games ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_games_room_name ON public.games (room_name);
CREATE INDEX IF NOT EXISTS idx_games_is_test ON public.games (is_test);

-- 4. BROADCASTS: Host announcements with 5s-10s display duration
CREATE TABLE IF NOT EXISTS public.broadcasts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT 'all',
  duration INT NOT NULL DEFAULT 8 CHECK (duration BETWEEN 5 AND 10),
  sent_by TEXT NOT NULL,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'broadcasts' AND column_name = 'created_at')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'broadcasts' AND column_name = 'sent_at') THEN
    ALTER TABLE public.broadcasts RENAME COLUMN created_at TO sent_at;
  END IF;

  ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS target TEXT NOT NULL DEFAULT 'all';
  ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS duration INT NOT NULL DEFAULT 8;
  ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS sent_by TEXT NOT NULL DEFAULT 'HOST';
  ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'broadcasts' AND column_name = 'target_type') THEN
    ALTER TABLE public.broadcasts ALTER COLUMN target_type DROP NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_broadcasts_sent_at ON public.broadcasts (sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_broadcasts_is_test ON public.broadcasts (is_test);

-- 5. GAME_SNAPSHOTS: Auto-saved state after every phase & round for crash recovery
CREATE TABLE IF NOT EXISTS public.game_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id UUID REFERENCES public.games(id) ON DELETE CASCADE,
  round INT NOT NULL,
  phase TEXT NOT NULL,
  state JSONB NOT NULL,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.game_snapshots ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_game_snapshots_saved_at ON public.game_snapshots (saved_at DESC);
CREATE INDEX IF NOT EXISTS idx_game_snapshots_is_test ON public.game_snapshots (is_test);

-- 6. HELP_REQUESTS: Player support requests with 1/min rate limit & admin resolution
CREATE TABLE IF NOT EXISTS public.help_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id UUID REFERENCES public.credentials(id) ON DELETE SET NULL,
  player_name TEXT NOT NULL,
  room TEXT NOT NULL,
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolved_by TEXT,
  admin_reply TEXT,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

ALTER TABLE public.help_requests ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_help_requests_status ON public.help_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_help_requests_is_test ON public.help_requests (is_test);

-- 7. WARNINGS: Tab-switch & fullscreen anti-cheat log
CREATE TABLE IF NOT EXISTS public.warnings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player UUID REFERENCES public.credentials(id) ON DELETE SET NULL,
  player_name TEXT,
  room TEXT,
  type TEXT NOT NULL,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  time TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'warnings' AND column_name = 'room_id')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'warnings' AND column_name = 'room') THEN
    ALTER TABLE public.warnings RENAME COLUMN room_id TO room;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'warnings' AND column_name = 'reason')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'warnings' AND column_name = 'type') THEN
    ALTER TABLE public.warnings RENAME COLUMN reason TO type;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'warnings' AND column_name = 'created_at')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'warnings' AND column_name = 'time') THEN
    ALTER TABLE public.warnings RENAME COLUMN created_at TO time;
  END IF;

  ALTER TABLE public.warnings ADD COLUMN IF NOT EXISTS player UUID REFERENCES public.credentials(id) ON DELETE SET NULL;
  ALTER TABLE public.warnings ADD COLUMN IF NOT EXISTS player_name TEXT;
  ALTER TABLE public.warnings ADD COLUMN IF NOT EXISTS room TEXT;
  ALTER TABLE public.warnings ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'tab_switch';
  ALTER TABLE public.warnings ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE public.warnings ADD COLUMN IF NOT EXISTS time TIMESTAMPTZ NOT NULL DEFAULT NOW();

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'warnings' AND column_name = 'login_code') THEN
    ALTER TABLE public.warnings DROP COLUMN login_code;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_warnings_player ON public.warnings (player);
CREATE INDEX IF NOT EXISTS idx_warnings_time ON public.warnings (time DESC);

-- 8. ADMIN_LOG: Immutable audit trail for every admin action
CREATE TABLE IF NOT EXISTS public.admin_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  details TEXT,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  time TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.admin_log ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_admin_log_time ON public.admin_log (time DESC);
CREATE INDEX IF NOT EXISTS idx_admin_log_is_test ON public.admin_log (is_test);

-- ============================================================================
-- SECURITY: Enable Row Level Security (RLS) on ALL tables
-- Zero public/anon read/write policies -> only backend service_role can query.
-- ============================================================================
ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.help_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warnings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_log ENABLE ROW LEVEL SECURITY;

INSERT INTO public.games (room_name, event_name, status, current_round, current_phase, timer_remaining, is_test)
VALUES ('ROOM-01', 'CODE IMPOSTER // SEASON 01', 'waiting', 1, 'LOBBY', 180, FALSE)
ON CONFLICT (room_name) DO NOTHING;
