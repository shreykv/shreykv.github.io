-- =============================================================================
-- Lock the party boards (Pour Decisions and Beer Olympics)
-- =============================================================================
-- Before: anyone could list, change or delete every board without its code.
-- After: every read and write needs the board's code. No board data is changed.
-- Run once in Supabase Dashboard > SQL Editor > New Query. Safe to re-run.
-- The site has to be updated at the same time: older pages cannot save after this.
-- =============================================================================

BEGIN;

-- ---------- Pour Decisions ----------

-- Nobody touches the table directly. Every read and write goes through the
-- functions below, and each one needs the board's code, so boards cannot be
-- listed, and one board's code gives no access to another board.
ALTER TABLE public.goofproof_docs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read goofproof boards" ON public.goofproof_docs;
DROP POLICY IF EXISTS "Anyone can add to goofproof boards" ON public.goofproof_docs;
DROP POLICY IF EXISTS "Anyone can edit goofproof boards" ON public.goofproof_docs;
DROP POLICY IF EXISTS "Anyone can remove from goofproof boards" ON public.goofproof_docs;

REVOKE ALL ON public.goofproof_docs FROM PUBLIC, anon, authenticated;

-- The whole board as { cols: { <collection>: { <id>: <data> } } } in a single
-- row, so reads are not cut off by the API's per-request row limit.
CREATE OR REPLACE FUNCTION public.goofproof_state(p_board TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object('cols', COALESCE(jsonb_object_agg(c.col, c.docs), '{}'::jsonb))
  FROM (
    SELECT col, jsonb_object_agg(id, data) AS docs
    FROM public.goofproof_docs
    WHERE board = p_board
    GROUP BY col
  ) c;
$$;

-- Claims a new code. A code that is already taken fails as a duplicate (HTTP 409).
CREATE OR REPLACE FUNCTION public.goofproof_create(p_board TEXT, p_data JSONB)
RETURNS VOID
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.goofproof_docs (board, col, id, data)
  VALUES (p_board, 'meta', 'trip', p_data);
$$;

-- Adds a document, or replaces it if it is already there.
CREATE OR REPLACE FUNCTION public.goofproof_set(p_board TEXT, p_col TEXT, p_id TEXT, p_data JSONB)
RETURNS VOID
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.goofproof_docs (board, col, id, data)
  VALUES (p_board, p_col, p_id, p_data)
  ON CONFLICT (board, col, id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW();
$$;

-- Shallow-merges a patch into an existing document. Returns false when the
-- document does not exist, which the app treats as "this edit no longer applies".
CREATE OR REPLACE FUNCTION public.goofproof_update(p_board TEXT, p_col TEXT, p_id TEXT, p_patch JSONB)
RETURNS BOOLEAN
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH u AS (
    UPDATE public.goofproof_docs
    SET data = data || p_patch, updated_at = NOW()
    WHERE board = p_board AND col = p_col AND id = p_id
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM u);
$$;

-- Removes one document from one board.
CREATE OR REPLACE FUNCTION public.goofproof_delete(p_board TEXT, p_col TEXT, p_id TEXT)
RETURNS VOID
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.goofproof_docs WHERE board = p_board AND col = p_col AND id = p_id;
$$;

GRANT EXECUTE ON FUNCTION public.goofproof_state(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.goofproof_create(TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.goofproof_set(TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.goofproof_update(TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.goofproof_delete(TEXT, TEXT, TEXT) TO anon, authenticated;

-- ---------- Beer Olympics ----------

-- Nobody touches the table directly. Every read and write goes through the
-- functions below, and each one needs the board's code, so boards cannot be
-- listed, and one board's code gives no access to another board.
ALTER TABLE public.olympics_docs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read olympics boards" ON public.olympics_docs;
DROP POLICY IF EXISTS "Anyone can add to olympics boards" ON public.olympics_docs;
DROP POLICY IF EXISTS "Anyone can edit olympics boards" ON public.olympics_docs;
DROP POLICY IF EXISTS "Anyone can remove from olympics boards" ON public.olympics_docs;

REVOKE ALL ON public.olympics_docs FROM PUBLIC, anon, authenticated;

-- The whole board as { cols: { <collection>: { <id>: <data> } } } in a single
-- row, so reads are not cut off by the API's per-request row limit.
CREATE OR REPLACE FUNCTION public.olympics_state(p_board TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object('cols', COALESCE(jsonb_object_agg(c.col, c.docs), '{}'::jsonb))
  FROM (
    SELECT col, jsonb_object_agg(id, data) AS docs
    FROM public.olympics_docs
    WHERE board = p_board
    GROUP BY col
  ) c;
$$;

-- Claims a new code. A code that is already taken fails as a duplicate (HTTP 409).
CREATE OR REPLACE FUNCTION public.olympics_create(p_board TEXT, p_data JSONB)
RETURNS VOID
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.olympics_docs (board, col, id, data)
  VALUES (p_board, 'meta', 'day', p_data);
$$;

-- Adds a document, or replaces it if it is already there.
CREATE OR REPLACE FUNCTION public.olympics_set(p_board TEXT, p_col TEXT, p_id TEXT, p_data JSONB)
RETURNS VOID
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.olympics_docs (board, col, id, data)
  VALUES (p_board, p_col, p_id, p_data)
  ON CONFLICT (board, col, id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW();
$$;

-- Shallow-merges a patch into an existing document. Returns false when the
-- document does not exist, which the app treats as "this edit no longer applies".
CREATE OR REPLACE FUNCTION public.olympics_update(p_board TEXT, p_col TEXT, p_id TEXT, p_patch JSONB)
RETURNS BOOLEAN
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH u AS (
    UPDATE public.olympics_docs
    SET data = data || p_patch, updated_at = NOW()
    WHERE board = p_board AND col = p_col AND id = p_id
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM u);
$$;

-- Removes one document from one board.
CREATE OR REPLACE FUNCTION public.olympics_delete(p_board TEXT, p_col TEXT, p_id TEXT)
RETURNS VOID
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.olympics_docs WHERE board = p_board AND col = p_col AND id = p_id;
$$;

GRANT EXECUTE ON FUNCTION public.olympics_state(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.olympics_create(TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.olympics_set(TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.olympics_update(TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.olympics_delete(TEXT, TEXT, TEXT) TO anon, authenticated;

COMMIT;

-- Tell the API about the new functions straight away.
NOTIFY pgrst, 'reload schema';

-- Check: all four columns should say false for both tables.
SELECT t AS board_table,
       has_table_privilege('anon', t, 'SELECT') AS can_read,
       has_table_privilege('anon', t, 'INSERT') AS can_add,
       has_table_privilege('anon', t, 'UPDATE') AS can_edit,
       has_table_privilege('anon', t, 'DELETE') AS can_delete
FROM unnest(ARRAY['public.goofproof_docs', 'public.olympics_docs']) AS t;
