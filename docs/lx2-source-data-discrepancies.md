# LX-2 — Discrepancies in the supplied ATC exam configurations

Recorded 2026-08-26 while implementing the LX-2 schema. Every item below is in
the source data supplied with the ticket, not in the schema. Nothing here was
silently corrected: where the numbers do not balance, the blueprint is **not
seeded**, because `blueprint_rule` totals are enforced by a database constraint
and inventing a figure to satisfy it would defeat the point of the constraint.

## Blocking — blueprint not seeded

### 1. Physics: section 3 does not yield an integer point value

```
Section 1: 35 questions x 1 point   = 35
Section 2: 19 questions x 2 points  = 38
Section 3:  6 questions x 1.16 pts  =  6.96   <- declared max_section_score: 7
                                      ------
                                        79.96 vs declared 80
```

`points_per_question: 1.16` is the only non-integer per-question value in any of
the eleven subjects, and it is almost certainly a back-calculation from
`80 - 73 = 7` divided over 6 claims. Either the six claims are not equally
weighted, or one of the other two sections is wrong, or the paper's maximum is
not 80.

**Needed:** the real section-3 weighting from the ԳԹԿ Physics guide.

### 2. Biology: section 2's arithmetic contradicts itself

```
Section 1: 45 questions x 1 point  = 45
Section 2: 19 questions x 1 point  = 19   <- declared max_section_score: 23
Section 3:  6 questions x 2 points = 12
                                     ----
      as declared: 45 + 23 + 12       = 80
      as computed: 45 + 19 + 12       = 76
```

Also note the total question count of 70 is consistent (45 + 19 + 6), so the
error is in the point values, not the counts. Four points are unaccounted for.

**Needed:** the real per-question values for questions 46–64.

## Blocking — subject seeded, no items possible

### 3. Geography: no taxonomy supplied

Geography is the only subject whose block contains no `code,parent_code,armenian_name`
CSV. Its exam configuration is internally consistent (40x1 + 14x2 + 6x2 = 80
points over 60 questions) and has been seeded, but with no topics in the tree no
item can be created for it, because `item.topic_id` is `NOT NULL`.

Separately, the Geography block contains a **copy of the French Language JSON**
immediately before the Geography JSON. Treated as a paste artefact and ignored.

**Needed:** the Geography strand/topic list.

## Non-blocking — seeded as supplied, worth a proofread

### 4. Two typos in taxonomy display names

Both are reproduced verbatim in `data/taxonomy/`, since the CSVs are the import
source and silently editing them would hide the problem rather than fix it.

| File | Code | Supplied value | Looks like |
|---|---|---|---|
| `RUS.csv` | `RUS_GRAM_SYN` | `Շարահյուսություն (Синтаксиս)` | final letter is Armenian `ս`, should be Cyrillic `с` |
| `FRE.csv` | `FRE_GRAM_PRON` | `Դերանուններ (Pronom))` | doubled closing parenthesis |

These are pupil-visible strings.

### 5. The closing multi-claim task is described inconsistently

Every subject's parameter table describes the final exercise as carrying 6–8
sub-questions, but several subjects' section JSON prices that section as one
point per question:

| Subject | Final task | Section 3 pricing | Consistent? |
|---|---|---|---|
| Mathematics | Q45, 6 sub-questions | 1 item x 6 points | yes |
| Chemistry | Q55, 6 sub-questions | 5 items x 3 points | unclear |
| Armenian Lang. & Lit. | Q80, 6–8 sub-questions | 10 items x 1 point | no — Q80 alone should be worth 6–8 |
| Armenian History | Q80, 6 sub-questions | 10 items x 1 point | no |
| English / Russian / German / French | Q80, 6–8 sub-questions | 10 items x 1 point | no |

The top-level totals balance in every case, so these blueprints are seeded, but
the section-3 composition is probably wrong for the language subjects and for
history. Mathematics is the only subject where the guide's description and the
section pricing agree, which is one reason it is the reference implementation.

The schema represents this correctly either way: an `extended` item is a parent
row whose parts are child rows, and the parent's `point_value` is checked
against the sum of its parts. Only the blueprint figures are in question.

**Needed:** for each subject, whether the final section is *N ordinary items* or
*one extended item with N claims*.

## Consistent as supplied

Mathematics (45 items / 50 points), Armenian Language & Literature, Armenian
History, English, Russian, German, French (all 80 / 80), Chemistry (55 / 80) and
Geography (60 / 80) all balance and are seeded as `active` blueprints with
`is_verified = true`.

## One value we generated rather than sourced

The ATC guides publish **section structure but not a topic distribution**. There
is therefore no source for "N items from strand X" for any subject.

`LX_MATH_TOPIC_WEIGHTED` v1 exists to exercise the rule model end to end. Its
weights are ours, it is seeded as `draft` with `is_verified = false`, and its
`notes` field says so. It must not go `active` until someone has counted topic
frequencies across several past papers.
