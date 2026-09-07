-- LX-3 — Item authoring and review workflow
--
-- This migration is HAND-AUTHORED, on the same terms as LX-2's: Prisma cannot
-- express the CHECK constraints, constraint triggers, GIN index or views below,
-- so `prisma migrate dev` must never be run here. `prisma/schema.prisma` mirrors
-- this file for the generated client only. See docs/adr/0002-item-review-workflow.md.
--
-- What this adds, and why each piece is in the database rather than in code:
--
--   * `source_spec`, `author_id` and `created_from` become mandatory at INSERT.
--     LX-2 required them one step later, at `in_review`. That was already the
--     right instinct in the wrong place: provenance is knowable at the blank
--     page and unrecoverable a week later, so the blank page is where it has to
--     be demanded. Backfilling it is the thing LX-1 established we will not do.
--
--   * `item_review` — who looked at an item, what they decided, and, when they
--     rejected it, which of the review checklist's failure modes it fell into.
--     Reason codes are an enum rather than free text because the whole point of
--     recording them is to count them.
--
--   * A status transition graph enforced by trigger. `draft -> approved` is not
--     an edge, so no code path, script or hand-typed UPDATE can produce it.
--
--   * An approval must be evidenced by an `item_review` row written by somebody
--     other than the author, dated after the submission it approves. Blocking
--     self-approval in the UI blocks it for people who were not going to do it
--     anyway; blocking it here blocks it for the 23:00 psql session too.
--
--   * An approved item is frozen. Without this, "reviewed" degrades to "was
--     reviewed once, before the stem was rewritten".

-- ---------------------------------------------------------------------------
-- 0. Preconditions
--
-- Tightening provenance to INSERT-time is only meaningful if nothing already
-- stored is missing it. Refuse the migration rather than invent values.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  n_missing integer;
BEGIN
  SELECT count(*) INTO n_missing
    FROM item
   WHERE source_spec IS NULL OR btrim(source_spec) = ''
      OR author_id IS NULL
      OR created_from IS NULL;

  IF n_missing > 0 THEN
    RAISE EXCEPTION USING
      MESSAGE = format('LX-3: %s item row(s) have incomplete provenance', n_missing),
      HINT    = 'Provenance cannot be backfilled — nobody now remembers which guide section those items were written to. Fix or delete the rows by hand, then re-run this migration.';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 1. Provenance is required at creation
-- ---------------------------------------------------------------------------

ALTER TABLE item ALTER COLUMN source_spec   SET NOT NULL;
ALTER TABLE item ALTER COLUMN author_id     SET NOT NULL;
ALTER TABLE item ALTER COLUMN created_from  SET NOT NULL;

ALTER TABLE item
  ADD CONSTRAINT item_source_spec_present CHECK (btrim(source_spec) <> '');

-- Superseded by the three NOT NULLs above plus item_source_spec_present. Kept
-- in the history rather than the schema: the rule did not weaken, it moved
-- earlier.
ALTER TABLE item DROP CONSTRAINT item_provenance_required_once_reviewed;

COMMENT ON COLUMN item.source_spec IS
  'The guide section this item was written to. Required at INSERT (LX-3), not at review: it is knowable before the first keystroke and unrecoverable afterwards.';

-- ---------------------------------------------------------------------------
-- 2. public_ref accepts every subject code
--
-- LX-2 constrained public_ref to ^LX-[A-Z0-9]+-…, but two seeded subject codes
-- contain an underscore (ARM_HIST, ARM_LANG_LIT). The first Armenian History
-- item written would have had nowhere to put its reference. Widened to the same
-- shape `subject.code` itself is constrained to.
--
-- item_public_ref_check is Postgres' generated name for the inline CHECK on
-- item.public_ref in the LX-2 migration.
-- ---------------------------------------------------------------------------

ALTER TABLE item DROP CONSTRAINT item_public_ref_check;
ALTER TABLE item
  ADD CONSTRAINT item_public_ref_shape
  CHECK (public_ref ~ '^LX-[A-Z][A-Z0-9_]*-[0-9]{6}(-P[0-9]{2})?$');

-- ---------------------------------------------------------------------------
-- 3. submitted_at
--
-- Set by the transition trigger, never by the caller. It does two jobs: it
-- orders the review queue oldest-first, and it is what makes "approved by a
-- review of *this* version" checkable — an approval must post-date the
-- submission it approves.
-- ---------------------------------------------------------------------------

ALTER TABLE item ADD COLUMN submitted_at timestamptz;

COMMENT ON COLUMN item.submitted_at IS
  'When the item last entered in_review. Trigger-maintained; cleared on a return to draft.';

-- ---------------------------------------------------------------------------
-- 4. Reference allocation
--
-- Human-facing references are allocated in the database so that two authors
-- creating an item at the same moment cannot be handed the same one. The
-- advisory lock is transaction-scoped and per subject, so MATH and BIO authors
-- never wait on each other.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION lx_next_item_ref(p_subject_id uuid) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  subject_code text;
  next_number  integer;
BEGIN
  SELECT s.code INTO subject_code FROM subject s WHERE s.id = p_subject_id;
  IF subject_code IS NULL THEN
    RAISE EXCEPTION 'subject % does not exist', p_subject_id;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lx_item_ref:' || subject_code));

  SELECT coalesce(max(substring(public_ref from '^LX-[A-Z][A-Z0-9_]*-([0-9]{6})$')::integer), 0) + 1
    INTO next_number
    FROM item
   WHERE subject_id = p_subject_id
     AND parent_item_id IS NULL;

  IF next_number > 999999 THEN
    RAISE EXCEPTION 'subject %: item references are exhausted', subject_code;
  END IF;

  RETURN 'LX-' || subject_code || '-' || lpad(next_number::text, 6, '0');
END;
$$;

COMMENT ON FUNCTION lx_next_item_ref(uuid) IS
  'Allocates the next public_ref for a subject under a transaction-scoped advisory lock. Parts take the parent ref plus -P01, -P02, …';

-- ---------------------------------------------------------------------------
-- 5. Review decisions and rejection reasons
--
-- The reason list is deliberately closed and deliberately short, and every
-- entry corresponds to a numbered check in docs/review-checklist.md. A free-text
-- box would be easier to write and impossible to count, and counting is the
-- point: we want to know what we keep getting wrong.
--
-- Adding a reason is an ALTER TYPE ... ADD VALUE plus a checklist entry plus a
-- bump of CHECKLIST_VERSION. Removing one is not supported — historical reviews
-- mean what they meant.
-- ---------------------------------------------------------------------------

CREATE TYPE review_decision AS ENUM ('approved', 'rejected');

CREATE TYPE item_rejection_reason AS ENUM (
  -- Check 1 — exactly one defensible correct answer
  'multiple_defensible_answers',
  'keyed_answer_wrong',
  -- Check 2 — plausible distractors
  'implausible_distractor',
  -- Check 3 — the answer is not inferable from the question itself
  'cued_by_wording',
  'cued_by_option_length',
  -- Check 4 — difficulty rating
  'difficulty_misrated',
  -- Check 5 — matches the stated guide section
  'outside_stated_guide_section',
  -- Check 6 — it says what it means
  'stem_ambiguous',
  'factual_error',
  'language_or_typography',
  -- Check 7 — it is not one we already have
  'duplicate_item',
  -- Anything the list does not yet name. Frequent use of this is the signal to
  -- add a reason, and the comment says what it should be called.
  'other'
);

CREATE TABLE item_review (
  id          uuid            PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     uuid            NOT NULL REFERENCES item (id) ON DELETE CASCADE,
  reviewer_id uuid            NOT NULL REFERENCES content_author (id) ON DELETE RESTRICT,
  decision    review_decision NOT NULL,

  -- A reason code says what kind of wrong. Only the comment says what to change,
  -- so a rejection without one is a bounce, not a review.
  comment     text,
  reasons     item_rejection_reason[] NOT NULL DEFAULT '{}',

  -- Which version of docs/review-checklist.md the reviewer worked through. When
  -- the checklist gains a check, this is how we know which items were never
  -- looked at for it.
  checklist_version text NOT NULL CHECK (btrim(checklist_version) <> ''),

  created_at timestamptz NOT NULL DEFAULT now(),

  -- cardinality(), not array_length(): array_length of an empty array is NULL,
  -- and a CHECK whose expression is NULL passes. That is exactly the case this
  -- constraint exists to refuse.
  CONSTRAINT item_review_rejection_is_actionable CHECK (
    decision <> 'rejected'
    OR (comment IS NOT NULL AND btrim(comment) <> '' AND cardinality(reasons) > 0)
  ),
  CONSTRAINT item_review_approval_has_no_reasons CHECK (
    decision <> 'approved' OR cardinality(reasons) = 0
  ),
  CONSTRAINT item_review_reasons_are_not_null CHECK (
    array_position(reasons, NULL::item_rejection_reason) IS NULL
  )
);

CREATE INDEX item_review_item_idx     ON item_review (item_id, created_at DESC);
CREATE INDEX item_review_reviewer_idx ON item_review (reviewer_id, created_at DESC);
-- "How often is it this reason?" is the query this table exists to answer.
CREATE INDEX item_review_reasons_idx  ON item_review USING gin (reasons);

-- ---------------------------------------------------------------------------
-- 6. Who may record a review
--
-- Immediate (not deferred) on purpose: it reads item.status, which must still be
-- `in_review`. So a caller records the decision and *then* transitions the item,
-- never the other way round. The approval-evidence check in §8 is the deferred
-- half and does not care about ordering.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION lx_item_review_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  it       record;
  reviewer record;
BEGIN
  SELECT i.public_ref, i.author_id, i.parent_item_id, i.status
    INTO it
    FROM item i WHERE i.id = NEW.item_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'review references item %, which does not exist', NEW.item_id;
  END IF;

  IF it.parent_item_id IS NOT NULL THEN
    RAISE EXCEPTION 'item %: a part is reviewed as part of its parent task, not on its own', it.public_ref;
  END IF;

  IF it.status <> 'in_review' THEN
    RAISE EXCEPTION 'item %: only an item at in_review can be reviewed (status is %)', it.public_ref, it.status;
  END IF;

  IF it.author_id = NEW.reviewer_id THEN
    RAISE EXCEPTION 'item %: an author cannot review their own item — a second pair of eyes means a different pair', it.public_ref;
  END IF;

  SELECT a.display_name, a.is_active INTO reviewer
    FROM content_author a WHERE a.id = NEW.reviewer_id;

  IF NOT reviewer.is_active THEN
    RAISE EXCEPTION 'item %: % is not an active content author', it.public_ref, reviewer.display_name;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER item_review_guard
  BEFORE INSERT ON item_review
  FOR EACH ROW EXECUTE FUNCTION lx_item_review_guard();

-- A review is an audit record: it says what somebody thought at a moment, and
-- editing it makes the rejection statistics fiction. DELETE is left to the
-- ON DELETE CASCADE from `item`, so deleting an abandoned draft still works.
CREATE OR REPLACE FUNCTION lx_item_review_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'item_review rows are immutable; record a new review instead';
END;
$$;

CREATE TRIGGER item_review_no_update
  BEFORE UPDATE ON item_review
  FOR EACH ROW EXECUTE FUNCTION lx_item_review_immutable();

-- ---------------------------------------------------------------------------
-- 7. The status transition graph
--
--        draft ──submit──> in_review ──approve──> approved ──retire──> retired
--          ^                   │                     │                   │
--          └──── reject ───────┘                     │                   │
--          └──── withdraw for revision ──────────────┘                   │
--          └──── revive ─────────────────────────────────────────────────┘
--
-- Everything not drawn above is refused, `draft -> approved` most of all.
--
-- Returning to draft clears approved_at and submitted_at: a withdrawn item has
-- to be submitted and reviewed again, and §8 checks the dates to make sure the
-- approval it is relying on is not the one from before the edit.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION lx_item_status_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  allowed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('draft', 'in_review') THEN
      RAISE EXCEPTION 'item %: an item is created at draft or in_review; % is reached by transition, not by INSERT',
        NEW.public_ref, NEW.status;
    END IF;
    IF NEW.status = 'in_review' THEN
      NEW.submitted_at := coalesce(NEW.submitted_at, now());
    ELSE
      NEW.submitted_at := NULL;
    END IF;
    NEW.approved_at := NULL;
    NEW.retired_at  := NULL;
    RETURN NEW;
  END IF;

  IF NEW.status = OLD.status THEN
    -- Not a transition. Keep the trigger-maintained stamps out of the caller's
    -- reach anyway.
    NEW.submitted_at := OLD.submitted_at;
    NEW.approved_at  := OLD.approved_at;
    NEW.retired_at   := OLD.retired_at;
    RETURN NEW;
  END IF;

  allowed := CASE OLD.status
    WHEN 'draft'     THEN NEW.status = 'in_review'
    WHEN 'in_review' THEN NEW.status IN ('draft', 'approved')
    WHEN 'approved'  THEN NEW.status IN ('draft', 'retired')
    WHEN 'retired'   THEN NEW.status = 'draft'
  END;

  IF NOT coalesce(allowed, false) THEN
    RAISE EXCEPTION 'item %: % -> % is not a legal transition. Legal: draft->in_review, in_review->draft|approved, approved->draft|retired, retired->draft',
      NEW.public_ref, OLD.status, NEW.status;
  END IF;

  NEW.submitted_at := OLD.submitted_at;
  NEW.approved_at  := OLD.approved_at;
  NEW.retired_at   := OLD.retired_at;

  IF NEW.status = 'in_review' THEN
    NEW.submitted_at := now();
  ELSIF NEW.status = 'approved' THEN
    NEW.approved_at := now();
  ELSIF NEW.status = 'retired' THEN
    NEW.retired_at := now();
  ELSIF NEW.status = 'draft' THEN
    -- Back to the author. Nothing that was true of the reviewed version is true
    -- of this one until it has been through review again.
    NEW.submitted_at := NULL;
    NEW.approved_at  := NULL;
    NEW.retired_at   := NULL;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER item_status_guard
  BEFORE INSERT OR UPDATE ON item
  FOR EACH ROW EXECUTE FUNCTION lx_item_status_guard();

-- ---------------------------------------------------------------------------
-- 8. An approval must be evidenced
--
-- Deferred, so an approval and the review that justifies it can be written in
-- one transaction in either order, and so an extended task and its parts can
-- move together.
--
-- Parts are exempt: a part is reviewed with its parent, and the answer-key
-- trigger from LX-2 already refuses a parent and its parts at differing
-- statuses.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION lx_validate_item_approval(p_item_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  it        record;
  n_reviews integer;
BEGIN
  SELECT * INTO it FROM item WHERE id = p_item_id;
  IF NOT FOUND THEN
    RETURN;  -- deleted later in the same transaction
  END IF;

  IF it.status <> 'approved' OR it.parent_item_id IS NOT NULL THEN
    RETURN;
  END IF;

  IF it.submitted_at IS NULL THEN
    RAISE EXCEPTION 'item %: approved without ever having been submitted for review', it.public_ref;
  END IF;

  SELECT count(*) INTO n_reviews
    FROM item_review r
   WHERE r.item_id     = p_item_id
     AND r.decision    = 'approved'
     AND r.reviewer_id <> it.author_id
     AND r.created_at  >= it.submitted_at;

  IF n_reviews = 0 THEN
    RAISE EXCEPTION 'item %: approval requires a recorded review by somebody other than the author, dated after this submission', it.public_ref;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION lx_item_approval_trigger() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM lx_validate_item_approval(NEW.id);
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER item_approval_evidence_check
  AFTER INSERT OR UPDATE ON item
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION lx_item_approval_trigger();

-- ---------------------------------------------------------------------------
-- 9. An approved item is frozen
--
-- "A second pair of eyes before anything reaches a student" is only true if what
-- the reviewer read is what the student gets. Editing an approved item is not
-- forbidden — it is routed: withdraw to draft, edit, submit, get reviewed again.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION lx_item_freeze_approved() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Only same-status edits are frozen; the transitions themselves are §7's job.
  IF OLD.status NOT IN ('approved', 'retired') OR NEW.status <> OLD.status THEN
    RETURN NEW;
  END IF;

  IF ROW(NEW.stem, NEW.explanation, NEW.topic_id, NEW.subject_id, NEW.difficulty,
         NEW.format, NEW.point_value, NEW.source_spec, NEW.created_from,
         NEW.created_from_ref, NEW.author_id, NEW.public_ref)
     IS DISTINCT FROM
     ROW(OLD.stem, OLD.explanation, OLD.topic_id, OLD.subject_id, OLD.difficulty,
         OLD.format, OLD.point_value, OLD.source_spec, OLD.created_from,
         OLD.created_from_ref, OLD.author_id, OLD.public_ref)
  THEN
    RAISE EXCEPTION 'item %: an % item is frozen. Withdraw it to draft to edit; it then needs review again',
      OLD.public_ref, OLD.status;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER item_freeze_approved
  BEFORE UPDATE ON item
  FOR EACH ROW EXECUTE FUNCTION lx_item_freeze_approved();

-- The answer key is the half of an item most worth changing quietly, so it gets
-- the same treatment.
CREATE OR REPLACE FUNCTION lx_answer_key_freeze() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  it record;
BEGIN
  SELECT i.public_ref, i.status INTO it
    FROM item i
   WHERE i.id = coalesce(NEW.item_id, OLD.item_id);

  -- Not found = the owning item is being deleted and this is its cascade.
  IF FOUND AND it.status IN ('approved', 'retired') THEN
    RAISE EXCEPTION 'item %: the answer key of an % item is frozen. Withdraw it to draft to change it',
      it.public_ref, it.status;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER item_option_freeze_approved
  BEFORE INSERT OR UPDATE OR DELETE ON item_option
  FOR EACH ROW EXECUTE FUNCTION lx_answer_key_freeze();

CREATE TRIGGER item_accepted_answer_freeze_approved
  BEFORE INSERT OR UPDATE OR DELETE ON item_accepted_answer
  FOR EACH ROW EXECUTE FUNCTION lx_answer_key_freeze();

-- ---------------------------------------------------------------------------
-- 10. Views
--
-- Both exist so that the queue and the rejection statistics are answerable from
-- psql by somebody who is not running the application — which is the difference
-- between a metric we look at and a metric we intend to look at.
-- ---------------------------------------------------------------------------

CREATE VIEW item_review_queue AS
SELECT
  i.id,
  i.public_ref,
  s.code                AS subject_code,
  t.code                AS topic_code,
  i.format,
  i.difficulty,
  i.point_value,
  i.author_id,
  a.display_name        AS author_name,
  i.submitted_at,
  now() - i.submitted_at AS waiting_for,
  (SELECT count(*) FROM item_review r
    WHERE r.item_id = i.id AND r.decision = 'rejected') AS prior_rejections
FROM item i
JOIN subject s        ON s.id = i.subject_id
JOIN topic t          ON t.id = i.topic_id
JOIN content_author a ON a.id = i.author_id
WHERE i.status = 'in_review'
  AND i.parent_item_id IS NULL
ORDER BY i.submitted_at;

COMMENT ON VIEW item_review_queue IS
  'Top-level items awaiting a reviewer, oldest submission first. A reviewer must filter out their own authored rows — the database refuses them anyway.';

CREATE VIEW item_rejection_reason_stats AS
SELECT
  s.code       AS subject_code,
  reason,
  count(*)     AS rejection_count,
  count(DISTINCT r.item_id) AS items_affected,
  min(r.created_at) AS first_seen,
  max(r.created_at) AS last_seen
FROM item_review r
JOIN item i    ON i.id = r.item_id
JOIN subject s ON s.id = i.subject_id
-- Named alias(column) rather than a bare `AS reason`, so `reason` is
-- unambiguously the column and not the one-column table it came from.
CROSS JOIN LATERAL unnest(r.reasons) AS unnested(reason)
WHERE r.decision = 'rejected'
GROUP BY s.code, reason;

COMMENT ON VIEW item_rejection_reason_stats IS
  'What we keep getting wrong, per subject. One row per (subject, reason); a rejection citing three reasons contributes to three rows.';
