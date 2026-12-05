-- =============================================================================
-- Beer Olympics - shared olympics day storage (account-free, code join)
-- =============================================================================
-- Run once in Supabase Dashboard > SQL Editor. Safe to re-run.
-- Anyone with the 6-character code can read and write the board.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.olympics_docs (
  board TEXT NOT NULL,
  col TEXT NOT NULL,
  id TEXT NOT NULL,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (board, col, id),
  CONSTRAINT olympics_board_ok CHECK (board ~ '^[a-z0-9-]{1,40}$'),
  CONSTRAINT olympics_col_ok CHECK (
    col IN ('meta', 'players', 'teams', 'events', 'probes')
  ),
  CONSTRAINT olympics_id_ok CHECK (id ~ '^[A-Za-z0-9._-]{1,80}$'),
  CONSTRAINT olympics_data_ok CHECK (jsonb_typeof(data) = 'object' AND pg_column_size(data) <= 65536)
);

ALTER TABLE public.olympics_docs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read olympics boards" ON public.olympics_docs;
DROP POLICY IF EXISTS "Anyone can add to olympics boards" ON public.olympics_docs;
DROP POLICY IF EXISTS "Anyone can edit olympics boards" ON public.olympics_docs;
DROP POLICY IF EXISTS "Anyone can remove from olympics boards" ON public.olympics_docs;

CREATE POLICY "Anyone can read olympics boards" ON public.olympics_docs
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Anyone can add to olympics boards" ON public.olympics_docs
  FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "Anyone can edit olympics boards" ON public.olympics_docs
  FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Anyone can remove from olympics boards" ON public.olympics_docs
  FOR DELETE TO anon, authenticated USING (true);

CREATE OR REPLACE FUNCTION public.olympics_cap()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM public.olympics_docs
       WHERE board = NEW.board AND col = NEW.col AND id = NEW.id
     )
     AND (SELECT COUNT(*) FROM public.olympics_docs WHERE board = NEW.board) >= 4000 THEN
    RAISE EXCEPTION 'board_full';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS olympics_cap ON public.olympics_docs;
CREATE TRIGGER olympics_cap
  BEFORE INSERT ON public.olympics_docs
  FOR EACH ROW EXECUTE FUNCTION public.olympics_cap();

CREATE OR REPLACE FUNCTION public.olympics_state(p_board TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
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

CREATE OR REPLACE FUNCTION public.olympics_update(p_board TEXT, p_col TEXT, p_id TEXT, p_patch JSONB)
RETURNS BOOLEAN
LANGUAGE sql
VOLATILE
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.olympics_docs TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.olympics_state(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.olympics_update(TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;
