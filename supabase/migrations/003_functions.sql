-- ============================================================
-- 003 · Funções
-- ============================================================
--
-- Funções de trigger, RPCs chamadas pelo app e helpers de RLS.
-- No fim, as permissões das funções que NÃO podem ser executadas por
-- qualquer papel (as demais usam o padrão do Supabase).
-- ============================================================

SET check_function_bodies = false;

CREATE FUNCTION public._bcast_bump(bid uuid, col text, delta integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
BEGIN
  EXECUTE format(
    'UPDATE broadcasts SET %I = GREATEST(0, %I + $1), updated_at = NOW() WHERE id = $2',
    col, col
  ) USING delta, bid;
END;
$_$;

CREATE FUNCTION public._bcast_cols_for_status(s text) RETURNS text[]
    LANGUAGE plpgsql IMMUTABLE
    AS $$
BEGIN
  -- 'pending' contributes to nothing.
  IF s = 'pending' THEN RETURN ARRAY[]::TEXT[]; END IF;
  IF s = 'sent'      THEN RETURN ARRAY['sent_count']; END IF;
  IF s = 'delivered' THEN RETURN ARRAY['sent_count','delivered_count']; END IF;
  IF s = 'read'      THEN RETURN ARRAY['sent_count','delivered_count','read_count']; END IF;
  IF s = 'replied'   THEN RETURN ARRAY['sent_count','delivered_count','read_count','replied_count']; END IF;
  IF s = 'failed'    THEN RETURN ARRAY['failed_count']; END IF;
  RETURN ARRAY[]::TEXT[];
END;
$$;

CREATE FUNCTION public.broadcast_recipient_aggregate_trigger() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  old_cols TEXT[];
  new_cols TEXT[];
  c TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    new_cols := _bcast_cols_for_status(NEW.status);
    FOREACH c IN ARRAY new_cols LOOP
      PERFORM _bcast_bump(NEW.broadcast_id, c, 1);
    END LOOP;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    old_cols := _bcast_cols_for_status(OLD.status);
    FOREACH c IN ARRAY old_cols LOOP
      PERFORM _bcast_bump(OLD.broadcast_id, c, -1);
    END LOOP;
    RETURN OLD;
  END IF;

  -- UPDATE: only care if status changed.
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    old_cols := _bcast_cols_for_status(OLD.status);
    new_cols := _bcast_cols_for_status(NEW.status);
    -- Subtract the old contributions, add the new.
    FOREACH c IN ARRAY old_cols LOOP
      PERFORM _bcast_bump(NEW.broadcast_id, c, -1);
    END LOOP;
    FOREACH c IN ARRAY new_cols LOOP
      PERFORM _bcast_bump(NEW.broadcast_id, c, 1);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.claim_ai_reply_slot(conversation_id uuid, max_replies integer) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  WITH claimed AS (
    UPDATE conversations
    SET ai_reply_count = ai_reply_count + 1
    WHERE id = conversation_id
      AND ai_reply_count < max_replies
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$;

CREATE FUNCTION public.enforce_profile_privilege_columns() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  IF (NEW.account_role IS DISTINCT FROM OLD.account_role
      OR NEW.account_id IS DISTINCT FROM OLD.account_id)
     AND current_user = 'authenticated'
  THEN
    RAISE EXCEPTION
      'account_role and account_id cannot be changed directly; use the account member/invitation RPCs'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

CREATE FUNCTION public.filter_contacts_by_tags(p_tag_ids uuid[], p_search text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS TABLE(contact public.contacts, total_count bigint)
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  WITH matched AS (
    -- Distinct contacts having ANY of the selected tags (OR),
    -- narrowed by the same name/phone/email search as the list.
    SELECT DISTINCT c.id, c.created_at
    FROM contacts c
    JOIN contact_tags ct ON ct.contact_id = c.id
    WHERE ct.tag_id = ANY(p_tag_ids)
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
      )
  ),
  page AS (
    -- count(*) OVER() is evaluated before LIMIT, so it is the full
    -- match total regardless of the page being returned.
    SELECT id, count(*) OVER() AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT p_limit OFFSET p_offset
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_full_name TEXT;
  v_account_id UUID;
BEGIN
  v_full_name := COALESCE(NEW.raw_user_meta_data->>'full_name', '');

  INSERT INTO public.accounts (name, owner_user_id)
  VALUES (COALESCE(NULLIF(v_full_name, ''), NEW.email, 'My account'), NEW.id)
  RETURNING id INTO v_account_id;

  INSERT INTO public.profiles (user_id, full_name, email, account_id, account_role)
  VALUES (NEW.id, v_full_name, NEW.email, v_account_id, 'owner');

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to bootstrap account/profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.increment_automation_execution_count(p_automation_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  UPDATE automations
  SET
    execution_count = execution_count + 1,
    last_executed_at = NOW()
  WHERE id = p_automation_id;
$$;

CREATE FUNCTION public.increment_flow_execution_count(p_flow_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  UPDATE flows
  SET
    execution_count = execution_count + 1,
    last_executed_at = NOW()
  WHERE id = p_flow_id;
$$;

CREATE FUNCTION public.is_account_member(target_account_id uuid, min_role public.account_role_enum DEFAULT 'viewer'::public.account_role_enum) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND CASE p.account_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
        >=
          CASE min_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
  );
$$;

CREATE FUNCTION public.match_ai_knowledge_fts(p_account_id uuid, p_query text, p_match_count integer) RETURNS TABLE(id uuid, content text, rank real)
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  SELECT c.id,
         c.content,
         ts_rank(c.fts, plainto_tsquery('simple', p_query)) AS rank
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.fts @@ plainto_tsquery('simple', p_query)
  ORDER BY rank DESC
  LIMIT GREATEST(p_match_count, 0);
$$;

CREATE FUNCTION public.match_ai_knowledge_semantic(p_account_id uuid, p_query_embedding text, p_match_count integer) RETURNS TABLE(id uuid, content text, distance real)
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  SELECT c.id,
         c.content,
         (c.embedding <=> p_query_embedding::vector(1536)) AS distance
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.embedding IS NOT NULL
  ORDER BY c.embedding <=> p_query_embedding::vector(1536)
  LIMIT GREATEST(p_match_count, 0);
$$;

CREATE FUNCTION public.notify_conversation_assigned() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_agent_id IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_agent_id IS NULL
       OR NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Skip self-assignment — nothing to notify the agent about.
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  -- No pre-rendered English sentence here (previously 'New conversation
  -- assigned' + concatenated body) — the client composes translated
  -- text from `type` + actor_name/contact_name, so the notification
  -- reads in whichever language the recipient's account is set to.
  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, actor_name, contact_name
  ) VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'conversation_assigned',
    NEW.id,
    NEW.contact_id,
    auth.uid(),
    v_actor_name,
    v_contact_name
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let a notification failure block the assignment itself.
  RAISE WARNING 'Failed to create assignment notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.peek_invitation(p_token_hash text) RETURNS json
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_inv account_invitations%ROWTYPE;
  v_account_name TEXT;
BEGIN
  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash;

  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'reason', 'not_found');
  END IF;

  IF v_inv.accepted_at IS NOT NULL THEN
    RETURN json_build_object('ok', false, 'reason', 'used');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    RETURN json_build_object('ok', false, 'reason', 'expired');
  END IF;

  SELECT name INTO v_account_name
  FROM accounts
  WHERE id = v_inv.account_id;

  RETURN json_build_object(
    'ok', true,
    'account_name', v_account_name,
    'role', v_inv.role,
    'expires_at', v_inv.expires_at
  );
END;
$$;

CREATE FUNCTION public.recompute_broadcast_counts(bid uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  UPDATE broadcasts b SET
    sent_count      = agg.sent_count,
    delivered_count = agg.delivered_count,
    read_count      = agg.read_count,
    replied_count   = agg.replied_count,
    failed_count    = agg.failed_count,
    updated_at      = NOW()
  FROM (
    SELECT
      COUNT(*) FILTER (WHERE status IN ('sent','delivered','read','replied')) AS sent_count,
      COUNT(*) FILTER (WHERE status IN ('delivered','read','replied'))        AS delivered_count,
      COUNT(*) FILTER (WHERE status IN ('read','replied'))                    AS read_count,
      COUNT(*) FILTER (WHERE status = 'replied')                              AS replied_count,
      COUNT(*) FILTER (WHERE status = 'failed')                               AS failed_count
    FROM broadcast_recipients
    WHERE broadcast_id = bid
  ) agg
  WHERE b.id = bid;
END;
$$;

CREATE FUNCTION public.record_webhook_failure(endpoint_id uuid, max_failures integer) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  UPDATE webhook_endpoints
  SET failure_count = failure_count + 1,
      is_active = CASE
        WHEN failure_count + 1 >= max_failures THEN false
        ELSE is_active
      END
  WHERE id = endpoint_id;
$$;

CREATE FUNCTION public.redeem_invitation(p_token_hash text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  -- Caller's current account + its owner.
  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id;

  IF v_old_account_id IS NULL THEN
    -- Defensive — every authenticated user has a profile post-017.
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  -- Edge case: the inviter sent themselves a link, or the
  -- caller is somehow already in the inviter's account.
  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  -- Safety: the caller must be the SOLE OWNER of their current
  -- account (i.e. their fresh personal account from signup or a
  -- prior removal). Any other state means they're either:
  --   - a member of another shared account (joining a second
  --     would silently orphan their access to the first), or
  --   - the owner of an account with teammates (they'd abandon
  --     their team to join the inviter's).
  -- Either way, the safe answer is "make a different login".
  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Belt: even if they own their account, refuse if it has any
  -- domain data — joining would orphan their contacts, deals,
  -- broadcasts, automations, flows, templates, etc.
  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Move the profile first so the cascade-on-delete of the old
  -- account doesn't try to nuke this user's profile too.
  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  -- Clean up the orphan personal account. Empty by the checks
  -- above, so this is purely housekeeping — no cascades fire
  -- because no other rows reference it.
  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

CREATE FUNCTION public.remove_account_member(p_user_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot remove the account owner; transfer ownership first'
      USING ERRCODE = '22023';
  END IF;

  -- Spin up a fresh personal account for the removed user. Mirror
  -- of handle_new_user's logic — keep them whole, just relocated.
  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

CREATE FUNCTION public.set_member_role(p_user_id uuid, p_new_role public.account_role_enum) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  -- Caller must be authenticated.
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  -- Resolve caller's account + role.
  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  -- Caller must be admin+.
  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  -- Can't change own role via this endpoint.
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  -- Resolve target.
  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  -- Target must be in caller's account.
  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  -- Owner role changes go through transfer_account_ownership.
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to demote an owner'
      USING ERRCODE = '22023';
  END IF;
  IF p_new_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to promote to owner'
      USING ERRCODE = '22023';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id;
END;
$$;

CREATE FUNCTION public.touch_presence(p_status text DEFAULT 'online'::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('online', 'away') THEN
    RAISE EXCEPTION 'Invalid presence status: %', p_status
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id INTO v_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'No account for caller' USING ERRCODE = '22023';
  END IF;

  INSERT INTO member_presence (user_id, account_id, status, last_seen_at)
  VALUES (auth.uid(), v_account_id, p_status, now())
  ON CONFLICT (user_id) DO UPDATE
    SET status       = excluded.status,
        last_seen_at = now(),
        account_id   = excluded.account_id;
END;
$$;

-- Renumbers every task of one of the CALLER's stages to 1024, 2048, ...,
-- keeping the current order. Called when two neighbours' fractional
-- positions get too close (see src/lib/tasks/ordering.ts). Runs as the
-- caller (SECURITY INVOKER): RLS plus the user_id filter keep it to their
-- own tasks, including ones not loaded on screen.
CREATE FUNCTION public.renumber_task_stage(p_stage_id uuid) RETURNS void
    LANGUAGE sql
    SET search_path TO 'public'
    AS $$
  UPDATE public.tasks t
  SET "position" = r.rn * 1024
  FROM (
    SELECT id, row_number() OVER (ORDER BY "position", id) AS rn
    FROM public.tasks
    WHERE stage_id = p_stage_id AND user_id = auth.uid()
  ) r
  WHERE t.id = r.id;
$$;

CREATE FUNCTION public.transfer_account_ownership(p_new_owner_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the account owner can transfer ownership'
      USING ERRCODE = '42501';
  END IF;

  IF p_new_owner_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You are already the owner'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_new_owner_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  -- Demote current owner first so the temporary state where the
  -- account has zero owners is never visible — both writes happen
  -- in the same function transaction.
  UPDATE profiles SET account_role = 'admin'
  WHERE user_id = auth.uid();

  UPDATE profiles SET account_role = 'owner'
  WHERE user_id = p_new_owner_user_id;

  UPDATE accounts SET owner_user_id = p_new_owner_user_id
  WHERE id = v_caller_account_id;
END;
$$;

CREATE FUNCTION public.update_ai_configs_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_ai_knowledge_documents_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- Joins two contacts of the same person into one. Typical case: a customer
-- wrote while hiding their number behind a WhatsApp username, so a contact
-- was created with only the BSUID (wa_user_id); later their phone shows up
-- and matches an older contact. p_loser is folded into p_survivor:
--   * the loser's conversation (one per contact) is merged into the
--     survivor's: messages, reactions, deals, flow runs, notifications and
--     AI usage move over, unread counts add up, the newest last message wins;
--   * every contact-scoped row moves over (tags and custom values keep the
--     survivor's on conflict);
--   * the survivor keeps its own data and only fills what it lacks;
--     marketing opt-out keeps the strictest choice (consent).
-- All in one transaction. Server-only (service_role).
CREATE FUNCTION public.merge_contacts(p_survivor uuid, p_loser uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  s       contacts%ROWTYPE;
  l       contacts%ROWTYPE;
  v_sconv conversations%ROWTYPE;
  v_lconv conversations%ROWTYPE;
BEGIN
  IF p_survivor IS NULL OR p_loser IS NULL OR p_survivor = p_loser THEN
    RAISE EXCEPTION 'merge_contacts: two different contact ids are required';
  END IF;

  -- Lock both rows in a stable order so concurrent webhooks can't deadlock.
  PERFORM 1 FROM contacts WHERE id IN (p_survivor, p_loser) ORDER BY id FOR UPDATE;
  SELECT * INTO s FROM contacts WHERE id = p_survivor;
  SELECT * INTO l FROM contacts WHERE id = p_loser;
  IF s.id IS NULL OR l.id IS NULL THEN
    RAISE EXCEPTION 'merge_contacts: contact not found';
  END IF;
  IF s.account_id <> l.account_id THEN
    RAISE EXCEPTION 'merge_contacts: contacts belong to different accounts';
  END IF;

  -- 1. Conversation. UNIQUE (account_id, contact_id): at most one each.
  SELECT * INTO v_lconv FROM conversations WHERE contact_id = p_loser FOR UPDATE;
  IF v_lconv.id IS NOT NULL THEN
    SELECT * INTO v_sconv FROM conversations WHERE contact_id = p_survivor FOR UPDATE;
    IF v_sconv.id IS NULL THEN
      UPDATE conversations SET contact_id = p_survivor, updated_at = now()
        WHERE id = v_lconv.id;
    ELSE
      -- Re-point every conversation-scoped row BEFORE deleting the loser's
      -- conversation (messages etc. cascade; deals has no ON DELETE rule
      -- and would block the delete).
      UPDATE messages          SET conversation_id = v_sconv.id WHERE conversation_id = v_lconv.id;
      UPDATE message_reactions SET conversation_id = v_sconv.id WHERE conversation_id = v_lconv.id;
      UPDATE deals             SET conversation_id = v_sconv.id WHERE conversation_id = v_lconv.id;
      UPDATE flow_runs         SET conversation_id = v_sconv.id WHERE conversation_id = v_lconv.id;
      UPDATE notifications     SET conversation_id = v_sconv.id WHERE conversation_id = v_lconv.id;
      UPDATE ai_usage_log      SET conversation_id = v_sconv.id WHERE conversation_id = v_lconv.id;

      UPDATE conversations SET
        unread_count = COALESCE(v_sconv.unread_count, 0) + COALESCE(v_lconv.unread_count, 0),
        status = CASE
          WHEN 'open'    IN (v_sconv.status, v_lconv.status) THEN 'open'
          WHEN 'pending' IN (v_sconv.status, v_lconv.status) THEN 'pending'
          ELSE 'closed' END,
        assigned_agent_id     = COALESCE(v_sconv.assigned_agent_id, v_lconv.assigned_agent_id),
        ai_autoreply_disabled = v_sconv.ai_autoreply_disabled OR v_lconv.ai_autoreply_disabled,
        ai_reply_count        = v_sconv.ai_reply_count + v_lconv.ai_reply_count,
        ai_handoff_summary    = COALESCE(v_sconv.ai_handoff_summary, v_lconv.ai_handoff_summary),
        last_message_text = CASE
          WHEN v_lconv.last_message_at IS NOT NULL
           AND (v_sconv.last_message_at IS NULL OR v_lconv.last_message_at > v_sconv.last_message_at)
          THEN v_lconv.last_message_text ELSE v_sconv.last_message_text END,
        last_message_at = GREATEST(v_sconv.last_message_at, v_lconv.last_message_at),
        updated_at = now()
      WHERE id = v_sconv.id;

      DELETE FROM conversations WHERE id = v_lconv.id;
    END IF;
  END IF;

  -- 2. Contact-scoped rows with no per-contact uniqueness.
  UPDATE contact_notes                 SET contact_id = p_survivor WHERE contact_id = p_loser;
  UPDATE broadcast_recipients          SET contact_id = p_survivor WHERE contact_id = p_loser;
  UPDATE automation_logs               SET contact_id = p_survivor WHERE contact_id = p_loser;
  UPDATE automation_pending_executions SET contact_id = p_survivor WHERE contact_id = p_loser;
  UPDATE notifications                 SET contact_id = p_survivor WHERE contact_id = p_loser;

  -- Scheduled automations: don't queue the same automation twice.
  DELETE FROM automation_scheduled_queue q
    WHERE q.contact_id = p_loser
      AND EXISTS (SELECT 1 FROM automation_scheduled_queue x
                  WHERE x.contact_id = p_survivor AND x.automation_id = q.automation_id);
  UPDATE automation_scheduled_queue SET contact_id = p_survivor WHERE contact_id = p_loser;

  -- UNIQUE (contact_id, tag_id) / (contact_id, custom_field_id): the
  -- survivor's own row wins; the loser's duplicate goes with the loser.
  UPDATE contact_tags t SET contact_id = p_survivor
    WHERE t.contact_id = p_loser
      AND NOT EXISTS (SELECT 1 FROM contact_tags x
                      WHERE x.contact_id = p_survivor AND x.tag_id = t.tag_id);
  UPDATE contact_custom_values v SET contact_id = p_survivor
    WHERE v.contact_id = p_loser
      AND NOT EXISTS (SELECT 1 FROM contact_custom_values x
                      WHERE x.contact_id = p_survivor AND x.custom_field_id = v.custom_field_id);

  -- One open deal per contact per pipeline: a clashing open deal of the
  -- loser stays as it is and loses its contact link (ON DELETE SET NULL)
  -- instead of being changed or deleted.
  UPDATE deals d SET contact_id = p_survivor
    WHERE d.contact_id = p_loser
      AND NOT (d.status = 'open' AND EXISTS (
        SELECT 1 FROM deals x
        WHERE x.contact_id = p_survivor AND x.pipeline_id = d.pipeline_id AND x.status = 'open'));

  -- One active flow run per contact: history always moves; the loser's
  -- active run moves only if the survivor has none.
  UPDATE flow_runs SET contact_id = p_survivor
    WHERE contact_id = p_loser AND status <> 'active';
  UPDATE flow_runs SET contact_id = p_survivor
    WHERE contact_id = p_loser AND status = 'active'
      AND NOT EXISTS (SELECT 1 FROM flow_runs x
                      WHERE x.contact_id = p_survivor AND x.status = 'active');

  -- 3. Drop the loser first (frees its unique phone / wa_user_id), then
  -- fill the survivor's gaps.
  DELETE FROM contacts WHERE id = p_loser;

  UPDATE contacts SET
    phone             = CASE WHEN COALESCE(s.phone, '') = '' THEN COALESCE(l.phone, '') ELSE s.phone END,
    name              = COALESCE(NULLIF(s.name, ''), NULLIF(l.name, ''), s.name),
    email             = COALESCE(NULLIF(s.email, ''), l.email),
    company           = COALESCE(NULLIF(s.company, ''), l.company),
    avatar_url        = COALESCE(NULLIF(s.avatar_url, ''), l.avatar_url),
    wa_user_id        = COALESCE(s.wa_user_id, l.wa_user_id),
    wa_parent_user_id = COALESCE(s.wa_parent_user_id, l.wa_parent_user_id),
    marketing_opted_out    = s.marketing_opted_out OR l.marketing_opted_out,
    marketing_opted_out_at = CASE
      WHEN s.marketing_opted_out AND l.marketing_opted_out
        THEN LEAST(s.marketing_opted_out_at, l.marketing_opted_out_at)
      WHEN s.marketing_opted_out THEN s.marketing_opted_out_at
      WHEN l.marketing_opted_out THEN l.marketing_opted_out_at
      ELSE NULL END,
    updated_at = now()
  WHERE id = p_survivor;

  RETURN p_survivor;
END;
$$;


-- ============================================================
-- Permissões restritas
-- ============================================================

-- Só o servidor (service_role): rodam com privilégio de dono e não
-- verificam quem chama, então não podem ficar expostas na API.
REVOKE ALL ON FUNCTION public._bcast_bump(bid uuid, col text, delta integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public._bcast_bump(bid uuid, col text, delta integer) TO service_role;

REVOKE ALL ON FUNCTION public.claim_ai_reply_slot(conversation_id uuid, max_replies integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.claim_ai_reply_slot(conversation_id uuid, max_replies integer) TO service_role;

REVOKE ALL ON FUNCTION public.merge_contacts(p_survivor uuid, p_loser uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.merge_contacts(p_survivor uuid, p_loser uuid) TO service_role;

REVOKE ALL ON FUNCTION public.recompute_broadcast_counts(bid uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.recompute_broadcast_counts(bid uuid) TO service_role;

REVOKE ALL ON FUNCTION public.record_webhook_failure(endpoint_id uuid, max_failures integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.record_webhook_failure(endpoint_id uuid, max_failures integer) TO service_role;

REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(p_tag_ids uuid[], p_search text, p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.filter_contacts_by_tags(p_tag_ids uuid[], p_search text, p_limit integer, p_offset integer) TO anon;
GRANT ALL ON FUNCTION public.filter_contacts_by_tags(p_tag_ids uuid[], p_search text, p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.filter_contacts_by_tags(p_tag_ids uuid[], p_search text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.increment_automation_execution_count(p_automation_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.increment_automation_execution_count(p_automation_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.increment_flow_execution_count(p_flow_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.increment_flow_execution_count(p_flow_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(p_account_id uuid, p_query text, p_match_count integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.match_ai_knowledge_fts(p_account_id uuid, p_query text, p_match_count integer) TO anon;
GRANT ALL ON FUNCTION public.match_ai_knowledge_fts(p_account_id uuid, p_query text, p_match_count integer) TO authenticated;
GRANT ALL ON FUNCTION public.match_ai_knowledge_fts(p_account_id uuid, p_query text, p_match_count integer) TO service_role;

REVOKE ALL ON FUNCTION public.match_ai_knowledge_semantic(p_account_id uuid, p_query_embedding text, p_match_count integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.match_ai_knowledge_semantic(p_account_id uuid, p_query_embedding text, p_match_count integer) TO anon;
GRANT ALL ON FUNCTION public.match_ai_knowledge_semantic(p_account_id uuid, p_query_embedding text, p_match_count integer) TO authenticated;
GRANT ALL ON FUNCTION public.match_ai_knowledge_semantic(p_account_id uuid, p_query_embedding text, p_match_count integer) TO service_role;

REVOKE ALL ON FUNCTION public.peek_invitation(p_token_hash text) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.peek_invitation(p_token_hash text) TO anon;
GRANT ALL ON FUNCTION public.peek_invitation(p_token_hash text) TO authenticated;
GRANT ALL ON FUNCTION public.peek_invitation(p_token_hash text) TO service_role;

REVOKE ALL ON FUNCTION public.redeem_invitation(p_token_hash text) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.redeem_invitation(p_token_hash text) TO anon;
GRANT ALL ON FUNCTION public.redeem_invitation(p_token_hash text) TO authenticated;
GRANT ALL ON FUNCTION public.redeem_invitation(p_token_hash text) TO service_role;

REVOKE ALL ON FUNCTION public.remove_account_member(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.remove_account_member(p_user_id uuid) TO anon;
GRANT ALL ON FUNCTION public.remove_account_member(p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.remove_account_member(p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.set_member_role(p_user_id uuid, p_new_role public.account_role_enum) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.set_member_role(p_user_id uuid, p_new_role public.account_role_enum) TO anon;
GRANT ALL ON FUNCTION public.set_member_role(p_user_id uuid, p_new_role public.account_role_enum) TO authenticated;
GRANT ALL ON FUNCTION public.set_member_role(p_user_id uuid, p_new_role public.account_role_enum) TO service_role;

REVOKE ALL ON FUNCTION public.renumber_task_stage(p_stage_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.renumber_task_stage(p_stage_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.renumber_task_stage(p_stage_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.transfer_account_ownership(p_new_owner_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.transfer_account_ownership(p_new_owner_user_id uuid) TO anon;
GRANT ALL ON FUNCTION public.transfer_account_ownership(p_new_owner_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.transfer_account_ownership(p_new_owner_user_id uuid) TO service_role;
