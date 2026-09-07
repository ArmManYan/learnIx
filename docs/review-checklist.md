# Item review checklist

**Version 2026-08-27.** Every review records the version it was performed under,
so when this document gains a check we can find the items nobody ever looked at
for it. Changing the checks here means changing `src/authoring/checklist.ts` and
bumping `CHECKLIST_VERSION` in the same commit.

This is the second pair of eyes. Nothing reaches a pupil without one, and the
database will not let you be the pair of eyes on your own item.

## How a review runs

```bash
pnpm review queue                       # oldest submission first, your own items excluded
pnpm review show LX-MATH-000001         # the item, the automated findings, this checklist
pnpm review approve LX-MATH-000001 --checklist-confirmed
pnpm review reject  LX-MATH-000001 --reason cued_by_option_length --comment "..."
```

Budget five minutes. **Work the item yourself before you look at the key** — most
of what this checklist catches is invisible once you know the answer.

Approving is a claim that you did all seven checks. Rejecting sends the item back
to its author as a draft, with your reasons and your comment attached; the item
keeps its reference and its history, and you will see it again.

A rejection needs **at least one reason code and a comment**. The code says what
kind of wrong. Only the comment says what to change, and the author is a
colleague who will fix it in four minutes if you tell them what you saw.

---

## 1. Exactly one defensible correct answer

Could a well-prepared pupil argue that a second option is also correct, or that
the keyed one is not?

Work the item cold. Then read each distractor and ask *under what reading is this
true?* A distractor that is true under a reasonable reading is a second correct
answer, however clearly the guide says otherwise. "Choose the **best** answer"
does not repair this; it moves the argument to the appeal.

For `short_answer`, the equivalent question is whether the accepted-answer list
covers every form a correct pupil would write — `0.5` and `1/2`, with and without
the unit, both Armenian spellings.

- `multiple_defensible_answers` — a second option can be argued for
- `keyed_answer_wrong` — the key is simply not the right answer

## 2. Plausible distractors

Is every wrong option something a pupil who misunderstood *this topic* would
actually choose?

The good distractor is a specific mistake: the sign dropped, the units not
converted, the definition confused with its neighbour. A distractor nobody picks
is a wasted option — it makes a four-option item behave like a three-option one
and makes the item easier than its difficulty rating claims.

Filler ("none of these", a number an order of magnitude off, a joke) fails this
check.

- `implausible_distractor`

## 3. The answer is not inferable from the question itself

Cover the options with your hand. Is the answer still a matter of knowing the
topic? Now uncover them and look for the tells:

- **Length.** The longest, most carefully qualified option is the correct one far
  too often, because the author writes the truth carefully and the distractors
  quickly. `pnpm review show` flags this automatically, but the automated check
  only compares characters — read for it too.
- **Grammatical agreement.** Only one option that agrees with the stem's number,
  case or gender is a free mark for a pupil who knows no physics.
- **Absolutes.** "always", "never", «միշտ», «երբեք» read as false to a test-wise
  pupil. In a distractor that is a mild tell; in the key it is a trap the
  well-prepared pupil falls into.
- **Word echo.** A term from the stem repeated in the correct option and nowhere
  else lets a pupil match words instead of knowing anything.
- **Convergence.** If three options share a feature and one does not, the odd one
  out is guessable regardless of content.

- `cued_by_wording` — the stem, or the shape of the options, gives it away
- `cued_by_option_length` — the key is the long one

## 4. Difficulty rating sanity-checked

Rate the **item**, not the topic. A trivial question about a hard topic is easy.

- `easy` — most pupils who prepared at all get it right; one step, one idea.
- `medium` — pupils who studied this topic get it right; a step and an
  application, or a common misconception to avoid.
- `hard` — pupils who can combine two ideas, or carry a multi-step calculation
  without a slip.

The rating is what a blueprint rule selects on, so a bank whose "hard" items are
medium produces practice tests that flatter the pupil — which is the one thing a
practice test must never do. If you disagree by one level, say the level you
would give in the comment; the author usually just changes it.

- `difficulty_misrated`

## 5. Matches the stated guide section

Open the section named in the item's `source_spec`. Is this item testing what
that section covers, at the depth it covers it?

Then check the topic node: an item filed under the wrong topic still gets
selected into a paper, and it distorts the pupil's weakness report — they are
told they are weak at something they were never asked about.

An item that is *good* but sits outside its stated section is still a rejection.
Either the `source_spec` is wrong or the item is; both are the author's to
resolve.

- `outside_stated_guide_section`

## 6. It says what it means

Read the stem the way a tired seventeen-year-old will, once, at speed.

- Is there exactly one way to read it?
- Is it factually right — including units, notation, and significant figures?
- Is the Armenian correct, and is any transliteration or borrowed term the one
  the guide uses?
- Does it reference a diagram, table or passage that is not there?

- `stem_ambiguous`
- `factual_error`
- `language_or_typography`

## 7. We do not already have it

Search the same topic and difficulty for what this item duplicates:

```bash
pnpm item list --subject MATH --status approved
```

A near-duplicate is worse than a missing item: a generated practice test can draw
both, and a pupil who sees the same question twice stops trusting the product.
Two items testing the same misconception with different numbers are duplicates.

- `duplicate_item`

---

## When none of the codes fit

Reject with `other` and say in the comment what the code should have been called.
`other` appearing near the top of `pnpm review reasons` is the signal to add a
check to this document.

## What we keep getting wrong

```bash
pnpm review reasons                  # all time, by subject
pnpm review reasons --since 2026-08-01
pnpm review key-balance --subject MATH
```

Read this monthly. It is the only feedback loop we have on how we write items, as
opposed to how any one item turned out. The top row is the next thing to fix in
the way we author — a briefing, a template change, an extra automated check —
not in the item that produced it.

## Version history

| Version | Change |
|---|---|
| 2026-08-27 | First checklist. Seven checks, twelve reason codes (LX-3). |
