-- Consent-based, on-demand screen monitoring coordination.
-- This table stores lease metadata only; screen media is never persisted.

CREATE TABLE IF NOT EXISTS public.participant_screen_consent (
  participant_id UUID PRIMARY KEY REFERENCES public.credentials(id) ON DELETE CASCADE,
  active BOOLEAN NOT NULL DEFAULT FALSE,
  share_state TEXT NOT NULL DEFAULT 'not_started'
    CHECK (share_state IN ('not_started', 'active', 'stopped')),
  granted_at TIMESTAMPTZ,
  heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.participant_screen_consent
  ADD COLUMN IF NOT EXISTS share_state TEXT NOT NULL DEFAULT 'not_started';

CREATE TABLE IF NOT EXISTS public.screen_monitoring_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID NOT NULL REFERENCES public.credentials(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES public.credentials(id) ON DELETE CASCADE,
  lease_token UUID NOT NULL DEFAULT gen_random_uuid(),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'released', 'expired')),
  connection_status TEXT NOT NULL DEFAULT 'connecting'
    CHECK (connection_status IN ('connecting', 'connected', 'failed', 'disconnected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '45 seconds',
  ended_at TIMESTAMPTZ,
  CHECK (admin_id <> participant_id)
);

ALTER TABLE public.screen_monitoring_sessions
  ADD COLUMN IF NOT EXISTS connection_status TEXT NOT NULL DEFAULT 'connecting';

CREATE UNIQUE INDEX IF NOT EXISTS uq_screen_monitoring_active_admin
  ON public.screen_monitoring_sessions (admin_id)
  WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS uq_screen_monitoring_active_participant
  ON public.screen_monitoring_sessions (participant_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_screen_monitoring_active_expiry
  ON public.screen_monitoring_sessions (expires_at)
  WHERE status = 'active';

ALTER TABLE public.screen_monitoring_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participant_screen_consent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.screen_monitoring_sessions FROM anon, authenticated;
REVOKE ALL ON public.participant_screen_consent FROM anon, authenticated;
GRANT ALL ON public.screen_monitoring_sessions TO service_role;
GRANT ALL ON public.participant_screen_consent TO service_role;

CREATE OR REPLACE FUNCTION public.monitoring_set_consent(
  p_participant_id UUID,
  p_granted BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_credential public.credentials%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(742901183);

  SELECT * INTO v_credential
  FROM public.credentials
  WHERE id = p_participant_id
    AND account_type = 'participant'
    AND status = 'active';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'PARTICIPANT_NOT_ACTIVE');
  END IF;

  IF p_granted THEN
    INSERT INTO public.participant_screen_consent (
      participant_id, active, share_state, granted_at, heartbeat_at, expires_at
    )
    VALUES (
      p_participant_id, TRUE, 'active', NOW(), NOW(), NOW() + INTERVAL '30 seconds'
    )
    ON CONFLICT (participant_id) DO UPDATE
    SET active = TRUE, share_state = 'active', granted_at = NOW(), heartbeat_at = NOW(),
        expires_at = NOW() + INTERVAL '30 seconds';
  ELSE
    INSERT INTO public.participant_screen_consent (
      participant_id, active, share_state, granted_at, heartbeat_at, expires_at
    )
    VALUES (
      p_participant_id, FALSE, 'stopped', NULL, NOW(), NOW()
    )
    ON CONFLICT (participant_id) DO UPDATE
    SET active = FALSE, share_state = 'stopped', heartbeat_at = NOW(), expires_at = NOW();

    UPDATE public.screen_monitoring_sessions
    SET status = 'released', connection_status = 'disconnected', ended_at = NOW()
    WHERE participant_id = p_participant_id AND status = 'active';
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'active', p_granted);
END;
$$;

CREATE OR REPLACE FUNCTION public.monitoring_acquire(
  p_admin_id UUID,
  p_participant_id UUID,
  p_replace_existing BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_admin public.credentials%ROWTYPE;
  v_participant public.credentials%ROWTYPE;
  v_session public.screen_monitoring_sessions%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(742901183);

  UPDATE public.screen_monitoring_sessions
  SET status = 'expired', ended_at = NOW()
  WHERE status = 'active' AND expires_at <= NOW();

  SELECT * INTO v_admin
  FROM public.credentials
  WHERE id = p_admin_id
    AND account_type IN ('admin', 'super_admin')
    AND status = 'active';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'ADMIN_NOT_ACTIVE');
  END IF;

  SELECT * INTO v_participant
  FROM public.credentials
  WHERE id = p_participant_id
    AND account_type = 'participant'
    AND status = 'active'
    AND (expires_at IS NULL OR expires_at > NOW());
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'PARTICIPANT_NOT_ACTIVE');
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.participant_screen_consent c
    WHERE c.participant_id = p_participant_id
      AND c.active
      AND c.expires_at > NOW()
  ) THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'PARTICIPANT_NOT_CONSENTED');
  END IF;

  SELECT * INTO v_session
  FROM public.screen_monitoring_sessions
  WHERE status = 'active' AND admin_id = p_admin_id;

  IF FOUND AND v_session.participant_id = p_participant_id THEN
    UPDATE public.screen_monitoring_sessions
    SET heartbeat_at = NOW(), expires_at = NOW() + INTERVAL '45 seconds'
    WHERE id = v_session.id
    RETURNING * INTO v_session;
    RETURN jsonb_build_object('ok', TRUE, 'session', to_jsonb(v_session));
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.screen_monitoring_sessions
    WHERE status = 'active' AND participant_id = p_participant_id
  ) THEN
    DECLARE
      v_holder_id UUID;
      v_holder_name TEXT;
    BEGIN
      SELECT s.admin_id, COALESCE(m.name, 'Admin')
      INTO v_holder_id, v_holder_name
      FROM public.screen_monitoring_sessions s
      JOIN public.credentials c ON c.id = s.admin_id
      LEFT JOIN public.members m ON m.id = c.member_id
      WHERE s.status = 'active' AND s.participant_id = p_participant_id
      LIMIT 1;
      RETURN jsonb_build_object(
        'ok', FALSE,
        'error', 'PARTICIPANT_ALREADY_VIEWED',
        'assigned_admin_id', v_holder_id,
        'assigned_admin_name', v_holder_name
      );
    END;
  END IF;

  IF v_session.id IS NOT NULL AND NOT p_replace_existing THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'ADMIN_ALREADY_VIEWING');
  END IF;

  IF (SELECT count(*) FROM public.screen_monitoring_sessions WHERE status = 'active') >= 3
     AND v_session.id IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'MONITORING_CAPACITY_FULL');
  END IF;

  IF v_session.id IS NOT NULL THEN
    UPDATE public.screen_monitoring_sessions
    SET status = 'released', ended_at = NOW()
    WHERE id = v_session.id;
  END IF;

  INSERT INTO public.screen_monitoring_sessions (admin_id, participant_id)
  VALUES (p_admin_id, p_participant_id)
  RETURNING * INTO v_session;

  RETURN jsonb_build_object('ok', TRUE, 'session', to_jsonb(v_session));
END;
$$;

CREATE OR REPLACE FUNCTION public.monitoring_consent_heartbeat(p_participant_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.participant_screen_consent c
  SET heartbeat_at = NOW(), expires_at = NOW() + INTERVAL '30 seconds'
  WHERE c.participant_id = p_participant_id
    AND c.active
    AND EXISTS (
      SELECT 1 FROM public.credentials cred
      WHERE cred.id = p_participant_id
        AND cred.account_type = 'participant'
        AND cred.status = 'active'
    );

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'CONSENT_NOT_ACTIVE');
  END IF;
  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

CREATE OR REPLACE FUNCTION public.monitoring_heartbeat(
  p_session_id UUID,
  p_admin_id UUID,
  p_lease_token UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.screen_monitoring_sessions%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(742901183);

  IF NOT EXISTS (
    SELECT 1
    FROM public.screen_monitoring_sessions s
    JOIN public.participant_screen_consent c
      ON c.participant_id = s.participant_id
    WHERE s.id = p_session_id
      AND s.admin_id = p_admin_id
      AND s.lease_token = p_lease_token
      AND s.status = 'active'
      AND s.expires_at > NOW()
      AND c.active
      AND c.expires_at > NOW()
  ) THEN
    UPDATE public.screen_monitoring_sessions
    SET status = 'released', ended_at = NOW()
    WHERE id = p_session_id AND admin_id = p_admin_id AND status = 'active';
    RETURN jsonb_build_object('ok', FALSE, 'error', 'SESSION_NOT_OWNED_OR_CONSENT_EXPIRED');
  END IF;

  UPDATE public.screen_monitoring_sessions
  SET heartbeat_at = NOW(), expires_at = NOW() + INTERVAL '45 seconds'
  WHERE id = p_session_id
    AND admin_id = p_admin_id
    AND lease_token = p_lease_token
    AND status = 'active'
    AND expires_at > NOW()
  RETURNING * INTO v_session;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'SESSION_NOT_OWNED_OR_EXPIRED');
  END IF;
  RETURN jsonb_build_object('ok', TRUE, 'session', to_jsonb(v_session));
END;
$$;

CREATE OR REPLACE FUNCTION public.monitoring_release_by_actor(
  p_session_id UUID,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.screen_monitoring_sessions%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(742901183);

  UPDATE public.screen_monitoring_sessions
  SET status = 'released', ended_at = NOW()
  WHERE id = p_session_id
    AND status = 'active'
    AND (admin_id = p_actor_id OR participant_id = p_actor_id)
  RETURNING * INTO v_session;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'SESSION_NOT_OWNED');
  END IF;
  RETURN jsonb_build_object('ok', TRUE, 'session', to_jsonb(v_session));
END;
$$;

CREATE OR REPLACE FUNCTION public.can_access_monitoring_topic(p_topic TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_topic !~* '^monitoring:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN FALSE
    ELSE EXISTS (
      SELECT 1
      FROM public.screen_monitoring_sessions s
      WHERE s.id = substring(p_topic FROM 12)::UUID
        AND s.status = 'active'
        AND s.expires_at > NOW()
        AND auth.uid() IN (s.admin_id, s.participant_id)
        AND EXISTS (
          SELECT 1
          FROM public.participant_screen_consent c
          WHERE c.participant_id = s.participant_id
            AND c.active
            AND c.expires_at > NOW()
        )
    )
  END
$$;

REVOKE ALL ON FUNCTION public.monitoring_acquire(UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.monitoring_set_consent(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.monitoring_consent_heartbeat(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.monitoring_heartbeat(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.monitoring_release_by_actor(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.can_access_monitoring_topic(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.monitoring_acquire(UUID, UUID, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.monitoring_set_consent(UUID, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.monitoring_consent_heartbeat(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.monitoring_heartbeat(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.monitoring_release_by_actor(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.can_access_monitoring_topic(TEXT) TO authenticated, service_role;

DROP POLICY IF EXISTS "monitoring participants can receive broadcasts" ON realtime.messages;
CREATE POLICY "monitoring participants can receive broadcasts"
ON realtime.messages FOR SELECT TO authenticated
USING (
  extension = 'broadcast'
  AND public.can_access_monitoring_topic(realtime.topic())
);

DROP POLICY IF EXISTS "monitoring participants can send broadcasts" ON realtime.messages;
CREATE POLICY "monitoring participants can send broadcasts"
ON realtime.messages FOR INSERT TO authenticated
WITH CHECK (
  extension = 'broadcast'
  AND public.can_access_monitoring_topic(realtime.topic())
);

-- ============================================================================
-- Standardized RPC Wrappers & Status Inspection Functions
-- ============================================================================

CREATE OR REPLACE FUNCTION public.acquire_monitoring_lock(
  p_admin_id UUID,
  p_participant_id UUID
)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.monitoring_acquire(p_admin_id, p_participant_id, FALSE);
$$;

CREATE OR REPLACE FUNCTION public.switch_monitoring_participant(
  p_admin_id UUID,
  p_new_participant_id UUID
)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.monitoring_acquire(p_admin_id, p_new_participant_id, TRUE);
$$;

CREATE OR REPLACE FUNCTION public.release_monitoring_lock(
  p_session_id UUID,
  p_actor_id UUID,
  p_lease_token UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.screen_monitoring_sessions%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(742901183);

  UPDATE public.screen_monitoring_sessions
  SET status = 'released',
      connection_status = 'disconnected',
      ended_at = NOW()
  WHERE id = p_session_id
    AND status = 'active'
    AND (admin_id = p_actor_id OR participant_id = p_actor_id)
    AND (p_lease_token IS NULL OR lease_token = p_lease_token)
  RETURNING * INTO v_session;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'SESSION_NOT_OWNED');
  END IF;
  RETURN jsonb_build_object('ok', TRUE, 'session', to_jsonb(v_session));
END;
$$;

CREATE OR REPLACE FUNCTION public.heartbeat_monitoring_session(
  p_session_id UUID,
  p_admin_id UUID,
  p_lease_token UUID,
  p_connection_status TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_res JSONB;
BEGIN
  v_res := public.monitoring_heartbeat(p_session_id, p_admin_id, p_lease_token);
  IF COALESCE((v_res->>'ok')::BOOLEAN, FALSE) AND p_connection_status IS NOT NULL
     AND p_connection_status IN ('connecting', 'connected', 'failed', 'disconnected') THEN
    UPDATE public.screen_monitoring_sessions
    SET connection_status = p_connection_status
    WHERE id = p_session_id AND admin_id = p_admin_id AND lease_token = p_lease_token;
  END IF;
  RETURN v_res;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_monitoring_status()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sessions JSONB;
  v_consents JSONB;
BEGIN
  PERFORM pg_advisory_xact_lock(742901183);

  UPDATE public.screen_monitoring_sessions
  SET status = 'expired', connection_status = 'disconnected', ended_at = NOW()
  WHERE status = 'active' AND expires_at <= NOW();

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'admin_id', s.admin_id,
    'admin_name', COALESCE(m_adm.name, 'Admin'),
    'participant_id', s.participant_id,
    'participant_name', COALESCE(m_part.name, 'Participant'),
    'status', s.status,
    'connection_status', s.connection_status,
    'created_at', s.created_at,
    'heartbeat_at', s.heartbeat_at,
    'expires_at', s.expires_at
  )), '[]'::JSONB)
  INTO v_sessions
  FROM public.screen_monitoring_sessions s
  JOIN public.credentials c_adm ON c_adm.id = s.admin_id
  LEFT JOIN public.members m_adm ON m_adm.id = c_adm.member_id
  JOIN public.credentials c_part ON c_part.id = s.participant_id
  LEFT JOIN public.members m_part ON m_part.id = c_part.member_id
  WHERE s.status = 'active';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'participant_id', c.participant_id,
    'active', (c.active AND c.expires_at > NOW()),
    'share_state', CASE
      WHEN c.active AND c.expires_at > NOW() THEN 'active'
      WHEN c.share_state = 'stopped' THEN 'stopped'
      ELSE 'not_started'
    END,
    'heartbeat_at', c.heartbeat_at,
    'expires_at', c.expires_at
  )), '[]'::JSONB)
  INTO v_consents
  FROM public.participant_screen_consent c;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'max_sessions', 3,
    'active_count', jsonb_array_length(v_sessions),
    'sessions', v_sessions,
    'consents', v_consents
  );
END;
$$;

REVOKE ALL ON FUNCTION public.acquire_monitoring_lock(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.switch_monitoring_participant(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_monitoring_lock(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.heartbeat_monitoring_session(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_monitoring_status() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.acquire_monitoring_lock(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.switch_monitoring_participant(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_monitoring_lock(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.heartbeat_monitoring_session(UUID, UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_monitoring_status() TO service_role;
