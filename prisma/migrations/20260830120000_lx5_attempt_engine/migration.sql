-- LX-5 — The attempt engine.
--
-- The run-time counterpart to LX-2 (blueprints) and LX-3 (authoring and review):
-- given a blueprint, assemble a paper, and let a pupil take it with the server
-- as the sole authority on the clock, the paper and the answer key.
--
-- Design: docs/attempt-engine-design.md. The four decisions this migration
-- implements are §7 Q1-Q4 of that note; where this file departs from the
-- platform design doc it says so at the point of departure.
--
-- What this adds, and why each piece is in the database rather than in code:
--
--   * `blueprint.late_write_policy` / `grace_seconds`. LX-2 has
--     `duration_minutes` and *nothing else about time* — no expiry column, no
--     deadline-behaviour enum. The reject-vs-auto-submit rule the attempt engine
--     needs was never encoded, so it is encoded here, on the blueprint, which is
--     where a per-paper rule belongs. See §7 Q2 and docs/lx5-attempt-engine.md.
--
--   * A transition trigger for `attempt`, mirroring LX-3's `lx_item_status_guard`.
--     The state machine belongs to the database for the same reason the item one
--     does: the service layer is not the only writer, and a psql session at 23:00
--     in exam season must not be able to do what the CLI will not.
--
--   * `started_at`, `deadline_at`, `submitted_at` are trigger-maintained and
--     ignore whatever the caller passes — the same rule LX-3 applies to
--     `approved_at`. This is requirement 4 of the ticket ("no trusting
--     client-supplied timestamps") made structural: there is no code path,
--     including a hand-written UPDATE, that can set a deadline.
--
--   * `attempt_item_presentation`, a view that physically lacks the `answer_key`
--     column. Pre-submission reads go through it. You cannot select a column a
--     view does not have, so "remember not to leak the key" stops being a rule
--     anybody has to remember.
--
--   * `attempt_result.attempt_id` is a PRIMARY KEY, not an index. That is the
--     second guard against double-scoring: even if the conditional UPDATE that
--     claims the submission were ever weakened, the second scoring INSERT fails
--     at the database.

-- ---------------------------------------------------------------------------
-- 1. Amending LX-2: the late-write rule
--
-- Two columns rather than one `expiry_behaviour`, because there are two
-- questions and one name for both would hide that:
--
--   * a *late write* (an answer, or a manual submit, after the deadline) is
--     governed by `late_write_policy`;
--   * an *abandoned* attempt left past its deadline is auto-submitted by
--     `sweepExpired`, regardless of the policy. The pupil who closed the tab is
--     not the pupil trying to type past the bell.
--
-- The default is `accept_within_grace` with 30 seconds, which absorbs network
-- latency and client clock skew without absorbing a deliberate stall.
-- ---------------------------------------------------------------------------

CREATE TYPE blueprint_late_write_policy AS ENUM ('reject', 'accept_within_grace');

ALTER TABLE blueprint
  ADD COLUMN late_write_policy blueprint_late_write_policy
    NOT NULL DEFAULT 'accept_within_grace',
  ADD COLUMN grace_seconds integer NOT NULL DEFAULT 30
    CHECK (grace_seconds >= 0 AND grace_seconds <= 300);

COMMENT ON COLUMN blueprint.late_write_policy IS
  'What happens to a write that arrives after deadline_at. Governs late writes only; an abandoned attempt is auto-submitted by the sweeper either way. LX-5, because LX-2 never encoded it.';
COMMENT ON COLUMN blueprint.grace_seconds IS
  'Latency and clock-skew allowance on top of deadline_at, for accept_within_grace. Capped at 300: a grace window long enough to be worth gaming is not a grace window.';

-- ---------------------------------------------------------------------------
-- 2. The pupil
--
-- Deliberately NOT content_author. The LX-2 migration is explicit that the two
-- must not be merged — authors are internal staff and pupils are minors, and
-- merging them would put minors' rows in the provenance chain.
--
-- No email, no birth date, no school. `external_ref` is an opaque handle
-- allocated by whatever identity provider eventually lands; this table is the
-- join point, not the identity store. Data minimisation, design doc §22.1.
-- ---------------------------------------------------------------------------

CREATE TABLE student (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_ref text        NOT NULL UNIQUE CHECK (btrim(external_ref) <> ''),
  display_name text,
  locale       text        NOT NULL DEFAULT 'hy',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);

COMMENT ON TABLE student IS
  'The pupil identity join point. Deliberately separate from content_author (LX-2 forbids merging them) and deliberately minimal: these are minors.';

CREATE TRIGGER student_set_updated_at
  BEFORE UPDATE ON student
  FOR EACH ROW EXECUTE FUNCTION lx_set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. Attempts
-- ---------------------------------------------------------------------------

CREATE TYPE attempt_status AS ENUM ('generated', 'in_progress', 'submitted', 'abandoned');
CREATE TYPE attempt_submission_reason AS ENUM ('student', 'expiry');
CREATE TYPE attempt_scale_basis AS ENUM ('linear_approximation', 'official_conversion_table');

-- `timestamptz + interval` is only STABLE, because an interval with days or
-- months moves by a different number of hours across a DST change. A generated
-- column needs IMMUTABLE. Adding a whole number of *seconds* is independent of
-- the time zone, so declaring that narrower operation immutable is true, not a
-- workaround. Postgres will not inline an IMMUTABLE SQL function whose body is
-- less strict, so the declared volatility is the one the column check sees.
CREATE FUNCTION lx_add_seconds(ts timestamptz, secs integer)
RETURNS timestamptz
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$ SELECT ts + make_interval(secs => secs) $$;

CREATE TABLE attempt (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_ref  text NOT NULL UNIQUE CHECK (public_ref ~ '^LX-A-[0-9]{6}$'),

  student_id   uuid NOT NULL REFERENCES student   (id) ON DELETE RESTRICT,
  blueprint_id uuid NOT NULL REFERENCES blueprint (id) ON DELETE RESTRICT,
  subject_id   uuid NOT NULL REFERENCES subject   (id) ON DELETE RESTRICT,

  status attempt_status NOT NULL DEFAULT 'generated',

  -- Audit and debugging only. The attempt_item rows are the paper; a seed replay
  -- is not, and never becomes, the source of truth — it only reproduces the
  -- paper if the pool, the weights and the algorithm are byte-identical later,
  -- and they will not be (design doc §9.3).
  seed              bigint NOT NULL,
  generator_version text   NOT NULL,

  -- The blueprint as it was when this attempt was generated. Changing a
  -- blueprint's duration next year must not move a running attempt's deadline.
  blueprint_snapshot jsonb   NOT NULL,
  duration_minutes   integer NOT NULL CHECK (duration_minutes > 0),
  late_write_policy  blueprint_late_write_policy NOT NULL,
  grace_seconds      integer NOT NULL CHECK (grace_seconds >= 0 AND grace_seconds <= 300),

  -- The hook §9.4's relaxation ladder will need. Created now, always empty:
  -- fail-loudly is the default and the ladder is deferred, so a silently
  -- shortened paper is not reachable by accident. See §7 Q3.
  generation_notes jsonb NOT NULL DEFAULT '[]'::jsonb,

  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),

  -- All three are trigger-maintained. A caller's value is discarded.
  started_at   timestamptz,
  deadline_at  timestamptz,
  submitted_at timestamptz,
  submission_reason attempt_submission_reason,

  -- The one place the write window is defined. Generated rather than computed at
  -- each call site so that the answer-save guard and the submit guard cannot
  -- drift apart. NULL until the clock starts, which is what makes "you cannot
  -- answer an attempt you have not started" fall out for free.
  write_deadline_at timestamptz GENERATED ALWAYS AS (
    lx_add_seconds(
      deadline_at,
      CASE WHEN late_write_policy = 'reject' THEN 0 ELSE grace_seconds END
    )
  ) STORED,

  CONSTRAINT attempt_started_has_clock CHECK (
    status <> 'in_progress' OR (started_at IS NOT NULL AND deadline_at IS NOT NULL)
  ),
  CONSTRAINT attempt_submitted_has_reason CHECK (
    status <> 'submitted' OR (submitted_at IS NOT NULL AND submission_reason IS NOT NULL)
  )
);

COMMENT ON COLUMN attempt.write_deadline_at IS
  'deadline_at plus the grace the policy allows. The single definition of "too late to write", so the answer guard and the submit guard cannot disagree.';
COMMENT ON COLUMN attempt.generation_notes IS
  'Always empty today. The hook for design doc §9.4 relaxation, which is deferred: fail-loudly is the default and a relaxation must be an explicit opt-in, never a fallback.';

CREATE INDEX attempt_student_idx ON attempt (student_id, created_at DESC);
CREATE INDEX attempt_recent_idx  ON attempt (student_id, blueprint_id, created_at DESC);
CREATE INDEX attempt_expiry_idx  ON attempt (deadline_at) WHERE status = 'in_progress';

CREATE TRIGGER attempt_set_updated_at
  BEFORE UPDATE ON attempt
  FOR EACH ROW EXECUTE FUNCTION lx_set_updated_at();

-- One question, as it was presented.
--
-- `presented` and `answer_key` are separate columns rather than one document
-- because the boundary between them is the security boundary (§3 of the design
-- note): the view below selects the first and not the second.
CREATE TABLE attempt_item (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES attempt (id) ON DELETE CASCADE,

  ordinal         integer NOT NULL CHECK (ordinal > 0),
  section_ordinal integer NOT NULL CHECK (section_ordinal > 0),

  -- Where it came from. ON DELETE RESTRICT: an item that has been sat cannot be
  -- deleted out from under the attempt that shows it.
  item_id uuid NOT NULL REFERENCES item  (id) ON DELETE RESTRICT,
  topic_id uuid NOT NULL REFERENCES topic (id) ON DELETE RESTRICT,
  rule_id uuid          REFERENCES blueprint_rule (id) ON DELETE SET NULL,

  point_value numeric(6, 2) NOT NULL CHECK (point_value > 0),

  presented  jsonb NOT NULL,
  answer_key jsonb NOT NULL,

  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT attempt_item_ordinal_unique UNIQUE (attempt_id, ordinal),
  -- One item never appears twice in the same paper.
  CONSTRAINT attempt_item_once_per_attempt UNIQUE (attempt_id, item_id)
);

COMMENT ON COLUMN attempt_item.presented IS
  'Stem, options in presented order, parts. Everything the pupil may see before submitting.';
COMMENT ON COLUMN attempt_item.answer_key IS
  'Correct labels, accepted answers, explanations. Read by scoring and post-submission review only — never by a pre-submission code path, which goes through attempt_item_presentation.';

CREATE INDEX attempt_item_attempt_idx ON attempt_item (attempt_id, ordinal);
CREATE INDEX attempt_item_item_idx    ON attempt_item (item_id);

-- The pupil's response. The primary key is attempt_item_id, which is what makes
-- the save a one-statement idempotent upsert rather than a check-then-write.
CREATE TABLE attempt_answer (
  attempt_item_id uuid PRIMARY KEY REFERENCES attempt_item (id) ON DELETE CASCADE,
  response  jsonb,
  flagged   boolean     NOT NULL DEFAULT false,
  answered_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE attempt_answer IS
  'One row per answered question, written as the pupil answers. This is the source of truth that resume and auto-submit-on-expiry both read; if answers lived in client state, neither could be correct.';

-- The score. attempt_id is the PRIMARY KEY: that is the double-scoring guard.
CREATE TABLE attempt_result (
  attempt_id uuid PRIMARY KEY REFERENCES attempt (id) ON DELETE CASCADE,

  raw_points   numeric(7, 2) NOT NULL,
  max_points   numeric(7, 2) NOT NULL CHECK (max_points > 0),
  scaled_score numeric(5, 2) NOT NULL,

  -- Which mapping produced scaled_score. Stored rather than derived, because it
  -- is a fact about how this attempt was marked and must not change under it:
  -- if the ATC conversion tables ever arrive, attempts scored before that stay
  -- honestly labelled as approximations until they are rescored.
  --
  -- LX-2 names a conversion table per subject (`blueprint.conversion_table_ref`,
  -- e.g. ATC_ENG_LANG_CONVERSION_V1) and none of those tables was supplied, so
  -- every row written today is 'linear_approximation'.
  scale_basis  attempt_scale_basis NOT NULL DEFAULT 'linear_approximation',

  correct_count    integer NOT NULL CHECK (correct_count    >= 0),
  incorrect_count  integer NOT NULL CHECK (incorrect_count  >= 0),
  unanswered_count integer NOT NULL CHECK (unanswered_count >= 0),

  scoring_version text        NOT NULL,
  scored_at       timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE attempt_result IS
  'One row per submitted attempt. The primary key is the point: a second scoring INSERT fails at the database even if the conditional UPDATE that claims the submission were ever weakened.';

CREATE TABLE attempt_topic_score (
  attempt_id uuid NOT NULL REFERENCES attempt (id) ON DELETE CASCADE,
  topic_id   uuid NOT NULL REFERENCES topic   (id) ON DELETE RESTRICT,

  raw_points numeric(7, 2) NOT NULL,
  max_points numeric(7, 2) NOT NULL,
  correct_count  integer NOT NULL CHECK (correct_count  >= 0),
  answered_count integer NOT NULL CHECK (answered_count >= 0),
  question_count integer NOT NULL CHECK (question_count > 0),

  PRIMARY KEY (attempt_id, topic_id)
);

COMMENT ON TABLE attempt_topic_score IS
  'Per-topic breakdown, materialised at scoring time. Claims inside an extended task are counted at claim level, which is why an extended item contributes to several topics.';

-- ---------------------------------------------------------------------------
-- 4. Reference allocation
--
-- Same shape as lx_next_item_ref: allocated in the database under a
-- transaction-scoped advisory lock, so two pupils starting at the same moment
-- cannot be handed the same reference. Attempts are not per subject, so the
-- lock is a single global one.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION lx_next_attempt_ref() RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  next_number integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('lx_attempt_ref'));

  SELECT coalesce(max(substring(public_ref from '^LX-A-([0-9]{6})$')::integer), 0) + 1
    INTO next_number
    FROM attempt;

  IF next_number > 999999 THEN
    RAISE EXCEPTION 'attempt references are exhausted';
  END IF;

  RETURN 'LX-A-' || lpad(next_number::text, 6, '0');
END;
$$;

COMMENT ON FUNCTION lx_next_attempt_ref() IS
  'Allocates the next attempt public_ref under a transaction-scoped advisory lock.';

-- ---------------------------------------------------------------------------
-- 5. The transition guard
--
--   generated   -> in_progress | abandoned
--   in_progress -> submitted
--   everything else raises, and nothing may be INSERTed at `submitted`.
--
-- `expired` is deliberately not a state. An attempt past its deadline is still
-- `in_progress` until something closes it, and closure always ends at
-- `submitted` with submission_reason recording who closed it. One terminal state
-- keeps scoring, the review screen and the completion-rate metric from needing
-- two code paths.
--
-- started_at / deadline_at / submitted_at are set here and only here. A caller
-- who supplies them — including a hand-written UPDATE — has them overwritten.
-- That is the "never trust a client timestamp" rule expressed as a mechanism
-- rather than as a convention.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION lx_attempt_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  allowed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'generated' THEN
      RAISE EXCEPTION 'attempt %: an attempt is created at generated; % is reached by transition, not by INSERT',
        NEW.public_ref, NEW.status;
    END IF;
    NEW.started_at        := NULL;
    NEW.deadline_at       := NULL;
    NEW.submitted_at      := NULL;
    NEW.submission_reason := NULL;
    RETURN NEW;
  END IF;

  IF NEW.status = OLD.status THEN
    -- Not a transition. The stamps stay out of the caller's reach anyway.
    NEW.started_at        := OLD.started_at;
    NEW.deadline_at       := OLD.deadline_at;
    NEW.submitted_at      := OLD.submitted_at;
    NEW.submission_reason := OLD.submission_reason;
    RETURN NEW;
  END IF;

  allowed := CASE OLD.status
    WHEN 'generated'   THEN NEW.status IN ('in_progress', 'abandoned')
    WHEN 'in_progress' THEN NEW.status = 'submitted'
    WHEN 'submitted'   THEN false
    WHEN 'abandoned'   THEN false
  END;

  IF NOT coalesce(allowed, false) THEN
    RAISE EXCEPTION 'attempt %: % -> % is not a legal transition. Legal: generated->in_progress|abandoned, in_progress->submitted',
      NEW.public_ref, OLD.status, NEW.status;
  END IF;

  -- The three timestamps are the trigger's, on every path. `submission_reason`
  -- is deliberately NOT reset from OLD here: it is a fact the caller supplies
  -- (who closed the attempt — the pupil, or the sweeper) and the only thing this
  -- trigger does with it is require it on the transition that needs it, and
  -- clear it on the ones that must not carry it.
  NEW.started_at   := OLD.started_at;
  NEW.deadline_at  := OLD.deadline_at;
  NEW.submitted_at := OLD.submitted_at;

  IF NEW.status = 'in_progress' THEN
    -- The clock. Duration comes from the attempt's own snapshot, not from the
    -- blueprint, so editing the blueprint cannot move a running deadline.
    NEW.started_at        := now();
    NEW.deadline_at       := now() + make_interval(mins => NEW.duration_minutes);
    NEW.submission_reason := NULL;
  ELSIF NEW.status = 'submitted' THEN
    IF NEW.submission_reason IS NULL THEN
      RAISE EXCEPTION 'attempt %: a submission must record why it happened (student or expiry)', NEW.public_ref;
    END IF;
    NEW.submitted_at := now();
  ELSE
    NEW.submission_reason := NULL;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER attempt_transition_guard
  BEFORE INSERT OR UPDATE ON attempt
  FOR EACH ROW EXECUTE FUNCTION lx_attempt_transition();

-- An attempt's paper is fixed once the clock starts. Without this, the items a
-- pupil is being marked on could be swapped after they had seen them.
--
-- INSERT and UPDATE only, deliberately. Guarding DELETE as well would make an
-- attempt undeletable, because `ON DELETE CASCADE` from `attempt` fires this
-- trigger per row — which would break both ordinary cleanup and the erasure
-- path a pupil's account deletion will need. Removing one question from a live
-- paper is a corruption this does not catch; losing the ability to delete a
-- minor's data is a worse one to accept in exchange.
CREATE OR REPLACE FUNCTION lx_attempt_item_freeze() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  st  attempt_status;
  ref text;
BEGIN
  SELECT a.status, a.public_ref INTO st, ref
    FROM attempt a
   WHERE a.id = NEW.attempt_id;

  IF st IS DISTINCT FROM 'generated' THEN
    RAISE EXCEPTION 'attempt %: the paper is fixed once the attempt leaves generated (status is %)', ref, st;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER attempt_item_freeze
  BEFORE INSERT OR UPDATE ON attempt_item
  FOR EACH ROW EXECUTE FUNCTION lx_attempt_item_freeze();

-- ---------------------------------------------------------------------------
-- 6. The answer-key boundary
--
-- This view is the first of the three layers in design note §3, and the only one
-- that makes the mistake impossible rather than merely detectable: the
-- pre-submission repository reads from here, and `answer_key` is not in the
-- select list. A future change that wants to leak the key has to edit a view,
-- which is a visible thing to do.
-- ---------------------------------------------------------------------------

CREATE VIEW attempt_item_presentation AS
  SELECT id, attempt_id, ordinal, section_ordinal, item_id, topic_id, point_value, presented
    FROM attempt_item;

COMMENT ON VIEW attempt_item_presentation IS
  'attempt_item without answer_key. Every pre-submission read goes through this; you cannot select a column a view does not have.';

-- How much approved content each rule can draw on, per student, once recently
-- seen items are removed. The generator needs both numbers to say which of the
-- two problems it hit — "we never wrote enough" and "this pupil has seen them
-- all" have completely different fixes.
--
-- The eligibility predicate is deliberately identical to blueprint_rule_supply's
-- (LX-2), including `status = 'approved'`, `parent_item_id IS NULL` and the
-- include_descendants subtree semantics. source_spec is additionally asserted
-- non-null here: LX-3 makes that structurally guaranteed for every row, and
-- restating it is what makes this view answer the ticket's question on its own.
CREATE OR REPLACE FUNCTION lx_rule_eligible_items(p_rule_id uuid)
RETURNS TABLE (item_id uuid)
LANGUAGE sql STABLE AS $$
  SELECT i.id
    FROM blueprint_rule r
    LEFT JOIN topic rt ON rt.id = r.topic_id
    JOIN item i
      ON  i.subject_id = r.subject_id
      AND i.status     = 'approved'
      AND i.parent_item_id IS NULL
      AND i.source_spec IS NOT NULL
      AND btrim(i.source_spec) <> ''
      AND (r.difficulty IS NULL OR i.difficulty = r.difficulty)
      AND (r.format     IS NULL OR i.format     = r.format)
      AND (
            r.topic_id IS NULL
         OR i.topic_id = r.topic_id
         OR (r.include_descendants AND EXISTS (
               SELECT 1 FROM topic it
                WHERE it.id = i.topic_id
                  AND it.path LIKE rt.path || '%'
            ))
      )
   WHERE r.id = p_rule_id;
$$;

COMMENT ON FUNCTION lx_rule_eligible_items(uuid) IS
  'The approved, source_spec-bearing, top-level items one blueprint rule may draw on. Same predicate as blueprint_rule_supply, in function form so the generator can subtract per-student exclusions from it.';
