# ADR-0001 — Representing the LX-2 topic taxonomy as an adjacency list with a trigger-maintained materialized path

- **Status:** Accepted
- **Date:** 2026-08-26
- **Ticket:** LX-2
- **Deciders:** Dev A (Tech Lead)

> Numbering note: `docs/armenian-exam-prep-platform-design.md` §18 sketches a
> provisional ADR list. This is the first ADR actually written; that list will be
> renumbered against the ADRs in this directory rather than the reverse.

## Context

The LX-2 taxonomy is a per-subject tree: subject → strand → topic → sub-topic.
Its shape, from the ATC guides supplied with the ticket:

- 14–23 nodes per subject, 11 subjects, so roughly 200 nodes in total.
- Two levels below the subject for most subjects; three for Armenian Language
  (`ARM_LANG` → `ARM_LANG_MORP` → `ARM_LANG_MORP_NOUN`). Nothing suggests it will
  ever go deeper than four.
- It changes when the ATC publishes a new guide — about once a year — and it
  changes as a whole file, not row by row. There is no user-facing editor for it
  and there will not be one.

Three queries matter:

1. **Subtree membership**, on the hot path. A `blueprint_rule` naming a strand
   (`MATH_EQ`) must draw from every item under it. Every practice-test generation
   runs one of these per rule.
2. **Ancestry / breadcrumb**, for display and for rolling per-topic results up to
   strand level in the weakness report.
3. **Ordered whole-tree read**, for the authoring UI and the seed.

Whatever we choose is hard to change later: it is the join target for every item
and every blueprint rule.

## Decision

Store the tree as an **adjacency list** (`topic.parent_id`) as the source of
truth, plus a **materialized path** (`topic.path`, e.g. `/MATH_EQ/MATH_EQ_LIN/`)
and `topic.depth`, both **computed by a database trigger** and never written by
the application.

- `lx_topic_compute_path()` (BEFORE INSERT OR UPDATE) derives `path` and `depth`
  from the parent row, and refuses a parent in a different subject or a parent
  that would create a cycle.
- `lx_topic_repath_descendants()` (AFTER UPDATE) touches the direct children when
  a node's path changes; the BEFORE trigger then recomputes each of them from the
  corrected parent, cascading down and terminating at the leaves.
- Subtree queries are `path LIKE '/MATH_EQ/%'`, served by a
  `text_pattern_ops` index on `(subject_id, path)`.
- CHECK constraints assert the path's shape and that it ends in the node's own
  code, so a hand-written `UPDATE` that bypassed the trigger could not persist a
  malformed path.

## Options considered

### A. Adjacency list alone, subtree queries by recursive CTE

Simplest possible schema, no derived state to keep correct. Every subtree query
is a `WITH RECURSIVE`, which at 200 rows costs nothing measurable.

Rejected as insufficient on its own, though it is a close call. Two reasons: the
recursive CTE has to be repeated (or hidden in a view) at every call site, and
rolling attempt results up to strand level in analytics means either a recursive
CTE per report or carrying an ancestry array anyway. Once you want ancestry
cheaply, you want the path.

### B. Adjacency list + trigger-maintained materialized path — **chosen**

Keeps the adjacency list as the authoritative structure, so the ORM sees an
ordinary self-referencing relation and no third table exists. Adds one derived
text column that turns both subtree membership and full ancestry into
non-recursive, indexed operations.

Cost: derived state, which is only safe because it is computed by a trigger and
constrained by CHECKs rather than maintained by application code.

### C. Closure table

The textbook answer, and the right one for a large or frequently-restructured
tree: an extra `topic_ancestor(ancestor_id, descendant_id, depth)` table makes
every subtree and ancestry query a plain indexed join with no string matching.

Rejected because the write path is where its cost sits — every insert or move
rewrites a set of ancestor rows — and we are paying that complexity for a
200-row, import-only tree that is rewritten once a year. It also puts a third
table between `item` and `topic` for every analytics query. If the taxonomy ever
becomes genuinely large or user-editable, this is the option to revisit.

### D. Postgres `ltree`

The purpose-built type. `path <@ 'MATH.MATH_EQ'` with a GiST index is both the
fastest and the most readable subtree query available, and our topic codes are
already valid ltree labels (`^[A-Z0-9_]+$`) — chosen deliberately so this door
stays open.

Rejected for now on tooling, not on merit: Prisma has no `ltree` type, so the
column would be `Unsupported("ltree")`, which Prisma cannot filter on. Every
subtree query — the hot path — would have to drop to `$queryRaw`, losing the
generated types that ADR-004 chose Prisma for. It also adds an extension
dependency to every environment including the shadow database. At 200 rows the
performance advantage over a `text_pattern_ops` prefix scan is not measurable.

### E. Nested sets

Rejected without much deliberation: excellent read performance, but any
insertion renumbers a large fraction of the table, and the encoding is opaque to
anyone reading the rows. Wrong trade for a tree that is read constantly and
restructured annually.

## Consequences

**Good**

- Subtree membership is an indexed prefix scan with no recursion and no extra
  join. `blueprint_rule_supply` defines the semantics once, in the migration.
- Ancestry is available by parsing `path`, without a query.
- The tree cannot become inconsistent from application code: paths, depths,
  cross-subject parents and cycles are all handled in the database.
- Prisma models the tree as an ordinary self-relation; no raw SQL on any hot
  path.

**Bad / accepted risks**

- `path` is derived state. It is protected by triggers and CHECKs, but a
  `TRUNCATE`-and-reload or a `COPY` that disabled triggers would need care.
- Subtree matching is string matching. A code that is a prefix of another code is
  not a hazard here because the path is delimited by `/` on both sides, but the
  delimiter must never appear in a code — enforced by the `code` CHECK.
- Renaming a topic code rewrites its subtree's paths. Acceptable: codes come from
  the ATC guide and are stable within an edition.
- `depth` and `path` appear writable in the Prisma client. They have defaults so
  the client can omit them, and the trigger overwrites whatever is passed; the
  model carries a doc comment saying so.

## Action items

- [x] Trigger, CHECK constraints and indexes in
      `prisma/migrations/20260826120000_lx2_taxonomy_and_blueprints/migration.sql`.
- [x] Topic codes constrained to `^[A-Z0-9_]+$` so a later move to `ltree` needs
      no data migration.
- [ ] Revisit if the taxonomy exceeds ~5,000 nodes or gains a user-facing editor
      — at that point closure table (C) becomes the better trade.
- [ ] Revisit `ltree` (D) if Prisma gains native support, or if we adopt a
      query builder that types custom Postgres operators.
