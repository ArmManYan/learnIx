# The English item bank

The record for the "first subject with enough approved content to generate
several non-overlapping practice papers" ticket. What was decided, what was
written, what has *not* happened yet, and what the next person has to do.

> **Ticket numbering.** The ticket that commissioned this bank asks for items to
> pass "LX-4 review". There is no LX-4 review spec. In this repository the review
> workflow is **LX-3** — [ADR-0002](adr/0002-item-review-workflow.md) and
> [review-checklist.md](review-checklist.md), both of which name LX-3 — and
> **LX-4 is the paper generator**, still unbuilt, referenced as future work by
> ADR-0002 §2 and by [attempt-engine-design.md](attempt-engine-design.md). The
> blueprint and item schema are LX-2, as the ticket says. Everything below follows
> the LX-3 review workflow; read "LX-4 review" in the ticket as LX-3.

## Why English

**English was chosen on authoring cost, not on demand.** Of the ten subjects with
a taxonomy, it is the only one whose items are written in the language they test,
so every stem, option and answer key can be drafted and checked without an
Armenian-language pass — and, more importantly, without a second Armenian
proof-reader in the loop before an item is even reviewable. The answer keys are
verifiable by any competent English speaker, which matters because the ticket
requires a spot-check *by somebody other than the author*: for English that pool
is the whole team, whereas for Armenian History it is a historian and for
Chemistry it is somebody who will re-do the arithmetic. English also needs no
diagrams, tables or figures, which the schema has nowhere to put, and its
taxonomy is shallow and complete (four strands, twelve leaves), so "coverage per
topic" is a tractable target rather than a survey. The cost of the choice is that
the English paper is the largest one — 80 items, so a 3× floor is 240 items
rather than Mathematics' 135 — and that is the trade that was made deliberately:
many cheap items we can write well, rather than fewer expensive ones we cannot.

Subjects that were ruled out earlier for reasons that are not about cost:
Physics and Biology have no seeded blueprint (their supplied figures do not
balance) and Geography has no taxonomy. See
[lx2-source-data-discrepancies.md](lx2-source-data-discrepancies.md).

## The blueprint

`ATC_ENG_UNIFIED` — the official paper — was already entered and verified under
LX-2 and is unchanged. It carries **no topic distribution**, because the ATC
guide publishes section structure and does not publish one. A blueprint with no
topic rules cannot express "every topic node has enough items", so this ticket
adds a second blueprint alongside it, exactly as Mathematics already does:

`LX_ENG_TOPIC_WEIGHTED` — `draft`, `is_verified = false`, in
`data/blueprints/atc-unified-2026.json` under the ENG subject's
`topicWeightedBlueprint` key. It reproduces the official section names, item
counts and point values without adjustment, and adds rules under each section.

**Two things in it are ours, and neither is verified against the guide:**

1. **The topic weights.** Argued from the section names and from what each
   taxonomy strand covers. They have *not* been counted off past papers. Until
   somebody does that, this blueprint must not go active.
2. **The section formats.** The guide leaves sections 2 and 3 without a stated
   item format (`"format": null` in the supplied configuration). Section 1 is
   `mcq` because the guide names it. Reading "Gap Filling" as `short_answer` and
   "Matching & True/False/Not Stated Claims" as `extended` is our reading, and it
   is the reading the item bank was written to. If the guide turns out to make
   section 2 multiple-choice, sixty items change format.

What *is* validated against the guide: the section names, the item counts
(50/20/10), the points per item (1/1/1), the paper totals (80 items, 80 points),
the duration and the conversion table reference — all carried across from
`ATC_ENG_UNIFIED` unchanged, and all re-checked by the seed's blueprint
arithmetic and by the database's `COMMIT`-time totals trigger.

## What was written

240 top-level items in `data/items/ENG/`, one file per (section, topic), each
file a JSON array of items in the `pnpm item create` format.

| Section | Format | Items/paper | Written | Files |
|---|---|---|---|---|
| 1 — Reading Comprehension & Multiple Choice | `mcq` | 50 | 150 | `s1-*.json` |
| 2 — Grammar & Vocabulary Gap Filling | `short_answer` | 20 | 60 | `s2-*.json` |
| 3 — Matching & True/False/Not Stated Claims | `extended` | 10 | 30 | `s3-*.json` |

The 30 `extended` items carry two claims each, so the bank is 240 top-level items
and 300 questions.

### Coverage per topic

Every rule in `LX_ENG_TOPIC_WEIGHTED` is satisfied **exactly three times over** —
not approximately, and not on average across a strand. Section 1's rules name a
difficulty, so the count is per (topic, difficulty); sections 2 and 3 leave
difficulty unconstrained, so the count is per topic.

| Topic | S1 mcq (easy/med/hard) | S2 short_answer | S3 extended |
|---|---|---|---|
| `ENG_READ_MAIN` | 6 / 9 / 3 | — | 12 |
| `ENG_READ_INF` | — / 9 / 6 | — | 12 |
| `ENG_GRAM_TENSE` | 6 / 6 / 3 | 9 | — |
| `ENG_GRAM_PASS` | 3 / 6 / — | 6 | — |
| `ENG_GRAM_DIR` | 3 / 6 / — | 6 | — |
| `ENG_GRAM_MOD` | 3 / 6 / — | 6 | — |
| `ENG_GRAM_COND` | 3 / 6 / 3 | 6 | — |
| `ENG_VOCAB_SYN` | 6 / 6 / — | — | 6 |
| `ENG_VOCAB_CTX` | 3 / 6 / 3 | 6 | — |
| `ENG_VOCAB_CONF` | 3 / 6 / — | 6 | — |
| `ENG_USAGE_PREP` | 6 / 6 / — | 9 | — |
| `ENG_USAGE_ERR` | 3 / 6 / — | — | — |
| `ENG_USAGE_CLOZE` | — / 6 / 3 | 6 | — |

All twelve leaf topics are covered. The four strand nodes (`ENG_READ`,
`ENG_GRAM`, `ENG_VOCAB`, `ENG_USAGE`) carry no rules of their own and are covered
transitively — every rule is written with `include_descendants`, so a rule naming
a strand would draw the whole subtree.

A dash means the blueprint asks for nothing there. `ENG_USAGE_ERR` appears in
section 1 only, because an "odd word out" task is a multiple-choice task and
nothing else.

Once these are approved, `blueprint_rule_supply` should report `surplus = 2 ×
required_count` for every rule in `LX_ENG_TOPIC_WEIGHTED`. That view is the check
to run, not this table.

### Difficulty distribution

| | easy | medium | hard | total |
|---|---|---|---|---|
| Section 1 (`mcq`) | 45 | 84 | 21 | 150 |
| Section 2 (`short_answer`) | 20 | 30 | 10 | 60 |
| Section 3 (`extended`) | 5 | 16 | 9 | 30 |
| **All** | **70 (29%)** | **130 (54%)** | **40 (17%)** | **240** |

**How difficulty was assigned, and why you should not trust it yet.** It is a
guess. There is no response data — no pupil has answered any of these items —
so every rating is the author's judgement against the definitions in
[review-checklist.md](review-checklist.md) §4: `easy` = one step, one idea;
`medium` = a step plus an application, or a common misconception to avoid;
`hard` = two ideas combined, or a multi-step chain without a slip. Nothing more
principled than that was available.

Two specific things to distrust:

- **The section 1 shape is not a judgement at all.** Its 45/84/21 split is
  whatever the blueprint's rules add up to at 3×, and those rules are themselves
  our provisional weights. It is a consequence of the blueprint, not evidence
  about the items.
- **The `hard` band is the least reliable.** "Hard" was assigned to items needing
  two moves — a mixed conditional, an inversion, a passage where the answer
  contradicts the obvious reading. A bank whose `hard` items are really `medium`
  produces practice tests that flatter the pupil, which is the one failure mode a
  practice test must not have. Expect the first pass of real attempt data to move
  a chunk of this band down.

Re-rate from response data as soon as there is any. Until then, treat
`difficulty` as a selection key that makes papers *varied*, not as a claim that
they are *calibrated*.

### Answer-key balance

Across the 210 multiple-choice questions (150 in section 1, 60 claims inside the
extended tasks), the correct label falls: Ա 56, Բ 62, Գ 53, Դ 39. Դ looks light
until you notice that 48 of the 60 claim questions have three options and no Դ at
all; against the 162 four-option questions the expected count is 40.5, so Դ at 39
is where it should be. `pnpm review key-balance --subject ENG` is the check to
run after loading, and it is worth running again after any batch of rewrites.

### Three papers, and not one more

The ticket asks for a sanity-check that distinct papers can actually be drawn,
rather than just for the item count to clear its floor. Assembling papers greedily
against the 42 rules of `LX_ENG_TOPIC_WEIGHTED`, drawing only items no earlier
paper used:

| Paper | Items | Reused from an earlier paper |
|---|---|---|
| 1 | 80 | 0 |
| 2 | 80 | 0 |
| 3 | 80 | 0 |
| 4 | — | cannot assemble: `ENG_READ_MAIN`/`easy` needs 2, 0 unused remain |

Three fully disjoint 80-item papers, pairwise overlap zero, consuming **all 240
items with nothing left over**.

**That is the good news and the warning in one number.** The bank is *exactly* 3×,
and the slack is zero on all 42 rules — not on most of them, on every one. The
third paper is therefore not a guarantee; it is a guarantee *conditional on every
single item surviving review*. The moment a reviewer rejects one item, the rule it
belonged to drops to `3n − 1` and only two disjoint papers can be drawn from it
until that item is fixed and re-approved.

Since the point of the LX-3 review is that some items will be sent back, plan for
this rather than discovering it: the first review batch gives a rejection rate, and
the buffer to author is that rate applied per rule, not spread across the bank.
Rejections cluster by *kind* of item, so a 10% overall rate can empty one rule and
leave the rest untouched. Do not size the buffer before there is a rate to size it
from — items written now would carry the same blind spots as the items that are
about to be rejected.

## Status: written, not approved

**No item in this bank is `approved`, and none can be from here.** The
acceptance criterion "all items went through review" (the ticket says "LX-4
review"; the workflow is LX-3 — see the note at the top) is the one thing this
ticket cannot close on its own, by design:

- The database refuses a review by the item's own author
  ([ADR-0002](adr/0002-item-review-workflow.md)). Everything here has one author,
  so the second pair of eyes has to be somebody else. That is the control
  working, not a gap.
- Nothing in this repository was executed while the bank was written — this
  machine has no Node, pnpm or Docker. The files have been validated against
  `src/authoring/input.ts` and `src/authoring/preflight.ts` by re-implementing
  their rules, not by running them. Treat `pnpm item create` as the first real
  test.

What *is* true of every item: `source_spec`, `author_id` (supplied at create
time) and `created_from` are present on all 240, so no item can reach `approved`
with a null `source_spec`. The enforcement is stronger than "refused at review" —
LX-3 dropped `item_provenance_required_once_reviewed` and replaced it with
`source_spec NOT NULL` plus `CHECK (btrim(source_spec) <> '')`
(`item_source_spec_present`), so an item with no `source_spec` is refused at
`INSERT` and never becomes a draft, let alone an approved row.

### The acceptance query

The ticket wants proof that no `approved` row has a null `source_spec`. Run this
after loading and after every review batch; it is the gate, and it must return
zero rows:

```sql
SELECT public_ref, status, source_spec
  FROM item
 WHERE status = 'approved'
   AND (source_spec IS NULL OR btrim(source_spec) = '');
```

Today it returns zero rows because nothing is `approved` yet, which is a true
answer to the question and not evidence that the gate works. The check that
carries weight now is the one over the files, and it passes: **240 of 240 items
carry a non-blank `source_spec`, and so do all 60 claims inside the extended
tasks.** Re-run it whenever the bank is edited:

```bash
pnpm test:unit                          # asserts it, among the rest
```

### What `source_spec` says, and why it is not a section number

Every item cites the section of the supplied ATC structure guidelines plus its
taxonomy node, e.g.

> `ATC English Test Structure Guidelines — Section 1 (Questions 1-50), Reading Comprehension & Multiple Choice; taxonomy ENG_GRAM_TENSE`

That is as fine-grained as the supplied material goes. The configuration handed
over with LX-2 has sections and counts; it has no syllabus subsections and no
paragraph numbering, so a citation like "§3.2" would be invented, and check 5 of
the review checklist — *open the section named in `source_spec`* — would send the
reviewer to a section that does not exist. **If the full guide arrives with
numbered syllabus subsections, these strings should be tightened**, which is a
`pnpm item update` over drafts or a withdraw-and-update over approved items.

## Loading the bank

`pnpm item create` now accepts a file holding a JSON array as well as a single
item. The whole file is validated before anything is written, so a batch with one
bad item is refused entire.

```bash
pnpm item authors add you@learnix.local "Your Name"      # the author
pnpm item authors add colleague@learnix.local "Their Name"   # the reviewer

# one file at a time, so a failure names the file it came from
pnpm item create data/items/ENG/s1-gram-tense.json --author you@learnix.local
# ... and so on for the other 24 files

pnpm item list --subject ENG --status draft              # expect 240
pnpm item submit LX-ENG-000001 LX-ENG-000002 ...         # submit takes many refs
```

Then, as somebody who is not the author:

```bash
pnpm review queue --subject ENG
pnpm review show LX-ENG-000001
pnpm review approve LX-ENG-000001 --checklist-confirmed
```

240 reviews at five minutes each is twenty hours of somebody's attention. That is
the real cost of this ticket and it has not been paid yet. There is deliberately
no bulk-approve: an approval is a claim that a person did all seven checks, and a
script cannot make that claim.

### Answer keys still need spot-checking

The ticket asks for the keys to be spot-checked against the guide by somebody
other than the author. The author cannot do this and has not. Suggested sample if
a full second pass is not affordable: **every `hard` item (40), plus the whole of
`s1-usage-err.json` and `s1-vocab-conf.json`**. Those two files are where a
single-word key is most easily wrong and least easily noticed, and the `hard`
band is where a wrong key does the most damage to a pupil's report.

### What has been re-checked, and what that is not

The bank was re-verified from the files on 2026-08-30, again without running any
of the repository's own code, by re-implementing the rules a second time and
independently of the first. Every mechanical claim in this document reproduced:
240 items in 25 files, 60 child claims, zero structural violations against
`src/authoring/input.ts`, all 42 rules at exactly 3×, the difficulty table, the
key-label counts (Ա 56, Բ 62, Գ 53, Դ 39 over 162 four-option and 48 three-option
questions), zero duplicate stems, and zero blank `source_spec`.

**None of that is the spot-check the ticket asks for.** It confirms the bank is
structurally sound and internally consistent; it says nothing about whether any
given key is the *right answer*. A re-check by the same author is arithmetic, not
a second opinion — the whole point of Step 5 is that somebody else reads the
English and decides the key is correct, and that has still not happened. Two
distinct things are outstanding, and neither substitutes for the other:

| Owed | Who can do it | Status |
|---|---|---|
| LX-3 review of all 240 items | anybody who is not the author | not started |
| Answer-key spot-check against the guide | anybody who is not the author | not started |

## Automated findings you will see, and what they mean

`pnpm item create` prints the preflight findings. The bank produces **no
blocking findings**. It produces 16 warnings, and they fall into two groups —
both of which are the check being right about a pattern and wrong about these
items.

**`option_is_prefix` (15 warnings, all in grammar and confusable-word files).**
The check flags an option that is the opening of another option, on the grounds
that a pupil reads the pair as a hint. In a word-form item the pair *is the
item*: `take` / `takes`, `live` / `lived`, `must` / `mustn't`, `principle` /
`principled`, `stationary` / `stationery`. Removing the overlap removes the thing
being tested. These were left as they are.

**`stem_word_echoed_in_key` (1 warning, `s1-read-main.json[3]`).** The check
flags a word of five or more characters that appears in the stem and in the
correct option but in no distractor. It assumes a short stem. A reading item's
stem contains the whole passage, so nearly every content word in a paraphrased
key trips it. Twelve such warnings were real word-matching cues and the keys were
rewritten as paraphrases; the one that remains is a detail-retrieval item whose
answer is a proper noun printed in the passage (`China`), where the echo is the
question, not a leak.

That second group is worth acting on in the tooling rather than in the items: the
check as written will fire on most passage-bearing reading items forever, and a
warning that is usually noise stops being read. Suggested fix — skip the echo
check when the stem is over some length, or compare the key only against the
sentence carrying the question rather than the whole stem.

## Files

```
data/blueprints/atc-unified-2026.json   ENG.topicWeightedBlueprint added
data/items/ENG/s1-*.json                13 files, 150 mcq items
data/items/ENG/s2-*.json                 9 files,  60 short_answer items
data/items/ENG/s3-*.json                 3 files,  30 extended items
scripts/item.ts                          create accepts an array; submit takes many refs
tests/unit/eng-item-bank.test.ts         parses the bank, asserts the 3x coverage
                                        and assembles three disjoint papers
```

`pnpm test:unit` re-checks the whole bank against `parseItemInput`, the blocking
preflight findings and every rule of `LX_ENG_TOPIC_WEIGHTED`. It needs no
database, so it is the cheap guard when items are edited or the weights change.
