-- LX-2 — Taxonomy, item bank and blueprints
--
-- This migration is HAND-AUTHORED. Prisma cannot express partial indexes, CHECK
-- constraints, composite foreign keys against unique tuples, or constraint
-- triggers, and every one of those is load-bearing here. `prisma/schema.prisma`
-- mirrors this file for the client types only; see docs/adr/0001.
--
-- Design notes worth reading before editing:
--   * The topic tree is an adjacency list with a trigger-maintained
--     materialized path. See docs/adr/0001-topic-tree-representation.md.
--   * Provenance on `item` is enforced at the database level rather than in the
--     application, because LX-1 established that it cannot be retrofitted once
--     items exist without it.
--   * Answer keys are explicit. Nothing in this schema lets "the first option"
--     or "option A" mean "the correct one".

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------

-- The three formats LX-2 specifies. Two exam shapes that appear in the ATC
-- guides are compositions of these rather than members of the enum:
--   * true/false claim  -> `mcq` with two options
--   * matching task     -> `extended` whose parts are `mcq`
CREATE TYPE item_format AS ENUM ('mcq', 'short_answer', 'extended');

CREATE TYPE item_difficulty AS ENUM ('easy', 'medium', 'hard');

CREATE TYPE item_status AS ENUM ('draft', 'in_review', 'approved', 'retired');

-- `item.created_from`: what the item was derived from. Deliberately a closed
-- set — this is the field a takedown request is executed against.
CREATE TYPE item_origin AS ENUM (
  'original',         -- written from the guide by one of our authors
  'past_paper',       -- transcribed from a published ATC past paper
  'official_sample',  -- from a sample/specimen paper published by the ATC
  'adapted',          -- reworked from a third-party source
  'licensed'          -- reproduced under a signed licence
);

CREATE TYPE blueprint_status AS ENUM ('draft', 'active', 'archived');

CREATE TYPE answer_match_mode AS ENUM (
  'exact',       -- byte-for-byte after trimming
  'normalized',  -- case/whitespace/punctuation folded (Armenian-aware)
  'numeric'      -- parsed as a number and compared within numeric_tolerance
);

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION lx_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- content_author
--
-- Authors are internal content staff, never pupils. Kept separate from the
-- (not-yet-existing) pupil identity table on purpose: a pupil is never an item
-- author, and merging the two would put minors' rows in the provenance chain.
-- ---------------------------------------------------------------------------

CREATE TABLE content_author (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text        NOT NULL CHECK (btrim(display_name) <> ''),
  email        text        NOT NULL UNIQUE,
  is_active    boolean     NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- subject
--
-- One row per unified examination subject. Carries the paper-level constants
-- from the ATC guide that are properties of the subject rather than of any one
-- blueprint version.
-- ---------------------------------------------------------------------------

CREATE TABLE subject (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code       text        NOT NULL UNIQUE CHECK (code ~ '^[A-Z][A-Z0-9_]*$'),
  name_hy    text        NOT NULL CHECK (btrim(name_hy) <> ''),
  name_en    text        NOT NULL CHECK (btrim(name_en) <> ''),
  sort_order integer     NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER subject_set_updated_at
  BEFORE UPDATE ON subject
  FOR EACH ROW EXECUTE FUNCTION lx_set_updated_at();

-- ---------------------------------------------------------------------------
-- topic — the LX-2 taxonomy
--
-- subject -> strand (depth 0) -> topic (depth 1) -> sub-topic (depth 2+)
--
-- `code` is the official code from the ATC guide and is the natural key inside
-- a subject. `path` and `depth` are derived by trigger and must never be
-- written by hand.
-- ---------------------------------------------------------------------------

CREATE TABLE topic (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid        NOT NULL REFERENCES subject (id) ON DELETE RESTRICT,
  -- The parent FK is composite (added below) so it also pins the subject; a
  -- second plain FK on parent_id would only duplicate the check.
  parent_id  uuid,
  code       text        NOT NULL CHECK (code ~ '^[A-Z0-9_]+$'),
  name_hy    text        NOT NULL CHECK (btrim(name_hy) <> ''),
  name_en    text,
  -- depth/path are always overwritten by lx_topic_compute_path(), which runs
  -- BEFORE the CHECK constraints below. The defaults exist only so a caller can
  -- omit them; the values here are never what ends up stored.
  depth      smallint    NOT NULL DEFAULT 0,
  path       text        NOT NULL DEFAULT '/',
  sort_order integer     NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT topic_code_unique_per_subject UNIQUE (subject_id, code),
  -- Lets other tables reference a topic and its subject as one tuple, so a
  -- cross-subject reference is impossible rather than merely discouraged.
  CONSTRAINT topic_id_subject_unique UNIQUE (id, subject_id),
  CONSTRAINT topic_root_has_depth_zero CHECK ((parent_id IS NULL) = (depth = 0)),
  CONSTRAINT topic_path_shape CHECK (path ~ '^(/[A-Z0-9_]+)+/$'),
  CONSTRAINT topic_path_ends_with_own_code CHECK (path LIKE ('%/' || code || '/'))
);

-- Parent must exist and must live in the same subject. MATCH SIMPLE means a
-- NULL parent_id (a strand) satisfies this trivially.
ALTER TABLE topic
  ADD CONSTRAINT topic_parent_same_subject
  FOREIGN KEY (parent_id, subject_id) REFERENCES topic (id, subject_id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX topic_path_unique ON topic (subject_id, path);
CREATE INDEX topic_parent_idx ON topic (parent_id);
-- Subtree lookup: `path LIKE '/MATH_EQ/%'` is an index range scan on this.
CREATE INDEX topic_path_prefix_idx ON topic (subject_id, path text_pattern_ops);

CREATE OR REPLACE FUNCTION lx_topic_compute_path() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parent_path    text;
  parent_depth   smallint;
  parent_subject uuid;
BEGIN
  IF NEW.parent_id IS NULL THEN
    NEW.depth := 0;
    NEW.path  := '/' || NEW.code || '/';
  ELSE
    SELECT t.path, t.depth, t.subject_id
      INTO parent_path, parent_depth, parent_subject
      FROM topic t
     WHERE t.id = NEW.parent_id;

    IF parent_path IS NULL THEN
      RAISE EXCEPTION 'topic %: parent_id % does not exist', NEW.code, NEW.parent_id;
    END IF;

    IF parent_subject <> NEW.subject_id THEN
      RAISE EXCEPTION 'topic %: parent belongs to a different subject', NEW.code;
    END IF;

    -- A node may not appear inside its own ancestry.
    IF parent_path LIKE ('%/' || NEW.code || '/%') THEN
      RAISE EXCEPTION 'topic %: would create a cycle (parent path %)', NEW.code, parent_path;
    END IF;

    NEW.depth := (parent_depth + 1)::smallint;
    NEW.path  := parent_path || NEW.code || '/';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER topic_compute_path
  BEFORE INSERT OR UPDATE ON topic
  FOR EACH ROW EXECUTE FUNCTION lx_topic_compute_path();

-- Re-parenting a node has to move its whole subtree. Touching the direct
-- children re-fires the BEFORE trigger on each of them, which recomputes their
-- path from the (already corrected) parent, and so on down. It terminates at
-- the leaves and does no work when the path did not actually change.
CREATE OR REPLACE FUNCTION lx_topic_repath_descendants() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.path IS DISTINCT FROM OLD.path THEN
    UPDATE topic SET updated_at = now() WHERE parent_id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER topic_repath_descendants
  AFTER UPDATE ON topic
  FOR EACH ROW EXECUTE FUNCTION lx_topic_repath_descendants();

-- ---------------------------------------------------------------------------
-- item
--
-- One row = one question. An `extended` task (the multi-claim exercise that
-- closes every ATC paper) is one parent row plus one child row per claim, so a
-- claim keeps its own topic, its own point value and its own answer key, and
-- per-topic analytics work at claim level.
-- ---------------------------------------------------------------------------

CREATE TABLE item (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_ref     text        NOT NULL UNIQUE CHECK (public_ref ~ '^LX-[A-Z0-9]+-[0-9]{6}(-P[0-9]{2})?$'),
  subject_id     uuid        NOT NULL REFERENCES subject (id) ON DELETE RESTRICT,
  topic_id       uuid        NOT NULL,

  parent_item_id uuid        REFERENCES item (id) ON DELETE CASCADE,
  part_ordinal   smallint    CHECK (part_ordinal IS NULL OR part_ordinal > 0),

  format         item_format     NOT NULL,
  difficulty     item_difficulty NOT NULL,
  point_value    numeric(6,2)    NOT NULL CHECK (point_value > 0),
  status         item_status     NOT NULL DEFAULT 'draft',

  stem           text        NOT NULL CHECK (btrim(stem) <> ''),
  explanation    text,

  -- Provenance. LX-1: not retrofittable, so it is enforced here and not in the
  -- application layer.
  source_spec      text,          -- the guide section the item was written to
  author_id        uuid REFERENCES content_author (id) ON DELETE RESTRICT,
  created_from     item_origin,
  created_from_ref text,          -- the specific paper/page/exercise, if any

  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  approved_at  timestamptz,
  retired_at   timestamptz,

  -- Pins the item's topic to the item's own subject. A part's subject is
  -- checked against its parent's by lx_validate_item_answer_key.
  CONSTRAINT item_topic_in_subject
    FOREIGN KEY (topic_id, subject_id) REFERENCES topic (id, subject_id),

  -- All four provenance fields are mandatory from `in_review` onward. An item
  -- that nobody can attribute never reaches a pupil.
  CONSTRAINT item_provenance_required_once_reviewed CHECK (
    status = 'draft'
    OR (
      source_spec IS NOT NULL AND btrim(source_spec) <> ''
      AND author_id    IS NOT NULL
      AND created_from IS NOT NULL
      AND created_at   IS NOT NULL
    )
  ),

  CONSTRAINT item_part_fields_move_together
    CHECK ((parent_item_id IS NULL) = (part_ordinal IS NULL)),
  -- One level of nesting only: a part is never itself an extended task.
  CONSTRAINT item_parts_are_not_extended
    CHECK (parent_item_id IS NULL OR format <> 'extended'),
  CONSTRAINT item_approved_at_set CHECK (status <> 'approved' OR approved_at IS NOT NULL),
  CONSTRAINT item_retired_at_set  CHECK (status <> 'retired'  OR retired_at  IS NOT NULL)
);

CREATE UNIQUE INDEX item_part_ordinal_unique
  ON item (parent_item_id, part_ordinal)
  WHERE parent_item_id IS NOT NULL;

-- The selection pool query. Only top-level items are ever selected into a
-- paper; parts come along with their parent.
CREATE INDEX item_pool_idx
  ON item (subject_id, topic_id, difficulty, format)
  WHERE status = 'approved' AND parent_item_id IS NULL;

CREATE INDEX item_topic_idx  ON item (topic_id);
CREATE INDEX item_author_idx ON item (author_id);
CREATE INDEX item_status_idx ON item (subject_id, status);

CREATE TRIGGER item_set_updated_at
  BEFORE UPDATE ON item
  FOR EACH ROW EXECUTE FUNCTION lx_set_updated_at();

-- ---------------------------------------------------------------------------
-- item_option — the answer key for `mcq`
--
-- `label` is the option's identity (what an answer key and a pupil's response
-- refer to). `sort_order` is only its position on the printed page. They are
-- separate columns precisely so that shuffling presentation order can never
-- change which option is correct.
-- ---------------------------------------------------------------------------

CREATE TABLE item_option (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id    uuid        NOT NULL REFERENCES item (id) ON DELETE CASCADE,
  label      text        NOT NULL CHECK (btrim(label) <> ''),
  body       text        NOT NULL CHECK (btrim(body) <> ''),
  is_correct boolean     NOT NULL DEFAULT false,
  sort_order smallint    NOT NULL CHECK (sort_order > 0),
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT item_option_label_unique      UNIQUE (item_id, label),
  CONSTRAINT item_option_sort_order_unique UNIQUE (item_id, sort_order)
);

-- At most one correct option per item; the "at least one" half is enforced by
-- lx_validate_item_answer_key so that the two together mean exactly one.
CREATE UNIQUE INDEX item_option_single_correct
  ON item_option (item_id)
  WHERE is_correct;

CREATE INDEX item_option_item_idx ON item_option (item_id);

-- ---------------------------------------------------------------------------
-- item_accepted_answer — the answer key for `short_answer`
-- ---------------------------------------------------------------------------

CREATE TABLE item_accepted_answer (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id           uuid              NOT NULL REFERENCES item (id) ON DELETE CASCADE,
  value             text              NOT NULL CHECK (btrim(value) <> ''),
  match_mode        answer_match_mode NOT NULL DEFAULT 'normalized',
  numeric_tolerance numeric(12,6)     CHECK (numeric_tolerance IS NULL OR numeric_tolerance >= 0),
  unit              text,
  is_primary        boolean           NOT NULL DEFAULT false,
  note              text,
  created_at        timestamptz       NOT NULL DEFAULT now(),

  CONSTRAINT item_accepted_answer_unique UNIQUE (item_id, value, match_mode),
  -- A tolerance is meaningful for numeric matching and meaningless otherwise.
  CONSTRAINT item_accepted_answer_tolerance_iff_numeric
    CHECK ((match_mode = 'numeric') = (numeric_tolerance IS NOT NULL))
);

CREATE UNIQUE INDEX item_accepted_answer_single_primary
  ON item_accepted_answer (item_id)
  WHERE is_primary;

CREATE INDEX item_accepted_answer_item_idx ON item_accepted_answer (item_id);

-- ---------------------------------------------------------------------------
-- Answer-key completeness
--
-- Drafts may be half-written. Anything at `in_review` or beyond must have an
-- answer key that matches its format. Checked at COMMIT so an item and its
-- options can be inserted in any order inside one transaction.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION lx_validate_item_answer_key(p_item_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  it           record;
  n_options    integer;
  n_correct    integer;
  n_answers    integer;
  n_primary    integer;
  n_parts      integer;
  parts_points numeric;
BEGIN
  SELECT * INTO it FROM item WHERE id = p_item_id;
  IF NOT FOUND THEN
    RETURN;  -- deleted later in the same transaction
  END IF;

  IF it.status = 'draft' THEN
    RETURN;
  END IF;

  SELECT count(*), count(*) FILTER (WHERE is_correct)
    INTO n_options, n_correct
    FROM item_option WHERE item_id = p_item_id;

  SELECT count(*), count(*) FILTER (WHERE is_primary)
    INTO n_answers, n_primary
    FROM item_accepted_answer WHERE item_id = p_item_id;

  SELECT count(*), coalesce(sum(point_value), 0)
    INTO n_parts, parts_points
    FROM item WHERE parent_item_id = p_item_id;

  IF it.format = 'mcq' THEN
    IF n_options < 2 THEN
      RAISE EXCEPTION 'item %: an mcq item needs at least 2 options, found %', it.public_ref, n_options;
    END IF;
    IF n_correct <> 1 THEN
      RAISE EXCEPTION 'item %: an mcq item needs exactly 1 correct option, found %', it.public_ref, n_correct;
    END IF;
    IF n_answers > 0 THEN
      RAISE EXCEPTION 'item %: an mcq item must not carry accepted answers', it.public_ref;
    END IF;

  ELSIF it.format = 'short_answer' THEN
    IF n_answers < 1 THEN
      RAISE EXCEPTION 'item %: a short_answer item needs at least 1 accepted answer', it.public_ref;
    END IF;
    IF n_primary <> 1 THEN
      RAISE EXCEPTION 'item %: a short_answer item needs exactly 1 primary accepted answer, found %', it.public_ref, n_primary;
    END IF;
    IF n_options > 0 THEN
      RAISE EXCEPTION 'item %: a short_answer item must not carry options', it.public_ref;
    END IF;

  ELSIF it.format = 'extended' THEN
    IF n_parts < 2 THEN
      RAISE EXCEPTION 'item %: an extended item needs at least 2 parts, found %', it.public_ref, n_parts;
    END IF;
    IF n_options > 0 OR n_answers > 0 THEN
      RAISE EXCEPTION 'item %: an extended item carries its answer key on its parts, not on itself', it.public_ref;
    END IF;
    IF parts_points <> it.point_value THEN
      RAISE EXCEPTION 'item %: point_value % does not equal the sum of its parts (%)', it.public_ref, it.point_value, parts_points;
    END IF;
    IF EXISTS (
      SELECT 1 FROM item p WHERE p.parent_item_id = p_item_id AND p.subject_id <> it.subject_id
    ) THEN
      RAISE EXCEPTION 'item %: a part belongs to a different subject from its parent', it.public_ref;
    END IF;
    -- A task and its claims move through the workflow together. Without this an
    -- approved task could be made of unreviewed parts, and the parts skip their
    -- own answer-key checks while they are drafts.
    IF EXISTS (
      SELECT 1 FROM item p WHERE p.parent_item_id = p_item_id AND p.status <> it.status
    ) THEN
      RAISE EXCEPTION 'item %: every part must be at status %, not a mix', it.public_ref, it.status;
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION lx_item_answer_key_trigger() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM lx_validate_item_answer_key(NEW.id);
  IF NEW.parent_item_id IS NOT NULL THEN
    PERFORM lx_validate_item_answer_key(NEW.parent_item_id);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION lx_item_child_answer_key_trigger() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM lx_validate_item_answer_key(coalesce(NEW.item_id, OLD.item_id));
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER item_answer_key_check
  AFTER INSERT OR UPDATE ON item
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION lx_item_answer_key_trigger();

CREATE CONSTRAINT TRIGGER item_option_answer_key_check
  AFTER INSERT OR UPDATE OR DELETE ON item_option
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION lx_item_child_answer_key_trigger();

CREATE CONSTRAINT TRIGGER item_accepted_answer_answer_key_check
  AFTER INSERT OR UPDATE OR DELETE ON item_accepted_answer
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION lx_item_child_answer_key_trigger();

-- ---------------------------------------------------------------------------
-- blueprint — the specification for a whole paper
--
-- Practice tests are generated from a blueprint. Nothing in this schema
-- supports hand-assembling a paper.
-- ---------------------------------------------------------------------------

CREATE TABLE blueprint (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id             uuid             NOT NULL REFERENCES subject (id) ON DELETE RESTRICT,
  code                   text             NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9_]*$'),
  version                integer          NOT NULL DEFAULT 1 CHECK (version > 0),
  name                   text             NOT NULL CHECK (btrim(name) <> ''),
  status                 blueprint_status NOT NULL DEFAULT 'draft',

  duration_minutes       integer          NOT NULL CHECK (duration_minutes > 0),
  total_item_count       integer          NOT NULL CHECK (total_item_count > 0),
  total_point_value      numeric(7,2)     NOT NULL CHECK (total_point_value > 0),
  final_scale_min        numeric(5,2)     NOT NULL,
  final_scale_max        numeric(5,2)     NOT NULL,
  allow_negative_marking boolean          NOT NULL DEFAULT false,
  conversion_table_ref   text,

  -- Provenance, same rule as items: a blueprint states which guide it encodes.
  source_spec text NOT NULL CHECK (btrim(source_spec) <> ''),
  author_id   uuid NOT NULL REFERENCES content_author (id) ON DELETE RESTRICT,
  -- false = the section/point structure is ours, not lifted from a guide.
  is_verified boolean NOT NULL DEFAULT false,
  notes       text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT blueprint_code_version_unique UNIQUE (code, version),
  CONSTRAINT blueprint_id_subject_unique   UNIQUE (id, subject_id),
  CONSTRAINT blueprint_scale_ordered       CHECK (final_scale_max > final_scale_min)
);

-- At most one live version of a given blueprint at a time.
CREATE UNIQUE INDEX blueprint_single_active_version
  ON blueprint (code)
  WHERE status = 'active';

CREATE INDEX blueprint_subject_idx ON blueprint (subject_id, status);

CREATE TRIGGER blueprint_set_updated_at
  BEFORE UPDATE ON blueprint
  FOR EACH ROW EXECUTE FUNCTION lx_set_updated_at();

-- ---------------------------------------------------------------------------
-- blueprint_section — the paper's structural spine
--
-- The ATC guides describe a paper as an ordered set of sections ("Questions
-- 1-32, multiple choice, 1 point each"). Rules hang off sections so that both
-- the structural totals and the topic distribution are checkable.
-- ---------------------------------------------------------------------------

CREATE TABLE blueprint_section (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  blueprint_id uuid         NOT NULL REFERENCES blueprint (id) ON DELETE CASCADE,
  ordinal      smallint     NOT NULL CHECK (ordinal > 0),
  name         text         NOT NULL CHECK (btrim(name) <> ''),
  item_count   integer      NOT NULL CHECK (item_count > 0),
  point_value  numeric(7,2) NOT NULL CHECK (point_value > 0),

  CONSTRAINT blueprint_section_ordinal_unique UNIQUE (blueprint_id, ordinal),
  CONSTRAINT blueprint_section_id_blueprint_unique UNIQUE (id, blueprint_id)
);

-- ---------------------------------------------------------------------------
-- blueprint_rule — "N items from topic X at difficulty Y"
--
-- topic_id NULL      = any topic in the subject
-- difficulty NULL    = any difficulty
-- format NULL        = any format
-- include_descendants = a rule naming a strand draws from the whole subtree
-- ---------------------------------------------------------------------------

CREATE TABLE blueprint_rule (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  blueprint_id         uuid            NOT NULL,
  section_id           uuid            NOT NULL,
  -- Denormalized so the composite FKs below can make a cross-subject rule
  -- structurally impossible.
  subject_id           uuid            NOT NULL,
  ordinal              smallint        NOT NULL CHECK (ordinal > 0),

  topic_id             uuid,
  include_descendants  boolean         NOT NULL DEFAULT true,
  difficulty           item_difficulty,
  format               item_format,

  item_count           integer         NOT NULL CHECK (item_count > 0),
  point_value_per_item numeric(6,2)    NOT NULL CHECK (point_value_per_item > 0),

  CONSTRAINT blueprint_rule_ordinal_unique UNIQUE (section_id, ordinal),
  CONSTRAINT blueprint_rule_blueprint_subject
    FOREIGN KEY (blueprint_id, subject_id) REFERENCES blueprint (id, subject_id) ON DELETE CASCADE,
  CONSTRAINT blueprint_rule_section_in_blueprint
    FOREIGN KEY (section_id, blueprint_id) REFERENCES blueprint_section (id, blueprint_id) ON DELETE CASCADE,
  CONSTRAINT blueprint_rule_topic_in_subject
    FOREIGN KEY (topic_id, subject_id) REFERENCES topic (id, subject_id)
);

CREATE INDEX blueprint_rule_blueprint_idx ON blueprint_rule (blueprint_id);
CREATE INDEX blueprint_rule_section_idx   ON blueprint_rule (section_id);
CREATE INDEX blueprint_rule_topic_idx     ON blueprint_rule (topic_id);

-- ---------------------------------------------------------------------------
-- Blueprint arithmetic
--
--   sum(rule.item_count)                          = section.item_count
--   sum(rule.item_count * rule.point_value_per_item) = section.point_value
--   sum(section.item_count)                       = blueprint.total_item_count
--   sum(section.point_value)                      = blueprint.total_point_value
--
-- A blueprint with no sections is an empty shell and is allowed while drafting;
-- an `active` blueprint must have sections. Everything else must balance,
-- checked at COMMIT.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION lx_validate_blueprint(p_blueprint_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  bp          record;
  sec         record;
  n_sections  integer;
  sec_items   integer;
  sec_points  numeric;
  rule_items  integer;
  rule_points numeric;
BEGIN
  SELECT * INTO bp FROM blueprint WHERE id = p_blueprint_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT count(*), coalesce(sum(item_count), 0), coalesce(sum(point_value), 0)
    INTO n_sections, sec_items, sec_points
    FROM blueprint_section WHERE blueprint_id = p_blueprint_id;

  IF n_sections = 0 THEN
    IF bp.status = 'active' THEN
      RAISE EXCEPTION 'blueprint %/v%: an active blueprint must have at least one section', bp.code, bp.version;
    END IF;
    RETURN;
  END IF;

  IF sec_items <> bp.total_item_count THEN
    RAISE EXCEPTION 'blueprint %/v%: sections hold % items but the paper declares %',
      bp.code, bp.version, sec_items, bp.total_item_count;
  END IF;

  IF sec_points <> bp.total_point_value THEN
    RAISE EXCEPTION 'blueprint %/v%: sections hold % points but the paper declares %',
      bp.code, bp.version, sec_points, bp.total_point_value;
  END IF;

  FOR sec IN
    SELECT * FROM blueprint_section WHERE blueprint_id = p_blueprint_id ORDER BY ordinal
  LOOP
    SELECT coalesce(sum(item_count), 0),
           coalesce(sum(item_count * point_value_per_item), 0)
      INTO rule_items, rule_points
      FROM blueprint_rule WHERE section_id = sec.id;

    IF rule_items <> sec.item_count THEN
      RAISE EXCEPTION 'blueprint %/v% section % (%): rules request % items but the section declares %',
        bp.code, bp.version, sec.ordinal, sec.name, rule_items, sec.item_count;
    END IF;

    IF rule_points <> sec.point_value THEN
      RAISE EXCEPTION 'blueprint %/v% section % (%): rules award % points but the section declares %',
        bp.code, bp.version, sec.ordinal, sec.name, rule_points, sec.point_value;
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION lx_blueprint_trigger() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM lx_validate_blueprint(NEW.id);
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION lx_blueprint_child_trigger() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM lx_validate_blueprint(coalesce(NEW.blueprint_id, OLD.blueprint_id));
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER blueprint_totals_check
  AFTER INSERT OR UPDATE ON blueprint
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION lx_blueprint_trigger();

CREATE CONSTRAINT TRIGGER blueprint_section_totals_check
  AFTER INSERT OR UPDATE OR DELETE ON blueprint_section
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION lx_blueprint_child_trigger();

CREATE CONSTRAINT TRIGGER blueprint_rule_totals_check
  AFTER INSERT OR UPDATE OR DELETE ON blueprint_rule
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION lx_blueprint_child_trigger();

-- ---------------------------------------------------------------------------
-- Convenience view: how much approved content each rule can actually draw on.
-- The generator (LX-3) needs this; having it here keeps the subtree-matching
-- semantics of `include_descendants` defined in exactly one place.
-- ---------------------------------------------------------------------------

CREATE VIEW blueprint_rule_supply AS
SELECT
  r.id                AS rule_id,
  r.blueprint_id,
  r.section_id,
  r.item_count        AS required_count,
  count(i.id)         AS available_count,
  count(i.id) - r.item_count AS surplus
FROM blueprint_rule r
LEFT JOIN topic rt ON rt.id = r.topic_id
LEFT JOIN item i
  ON  i.subject_id = r.subject_id
  AND i.status     = 'approved'
  AND i.parent_item_id IS NULL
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
GROUP BY r.id, r.blueprint_id, r.section_id, r.item_count;
