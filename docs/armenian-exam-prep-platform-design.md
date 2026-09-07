# Armenian University Entrance Exam Preparation Platform
## Product, Architecture & Engineering Operating Model — v0.1 (Design Only, No Code)

**Prepared as:** CTO / Product Manager / Solution Architect / Agile Coach
**Date:** 25 August 2026
**Status:** Draft for founder review. Sections marked **[RESEARCH]** are open questions, not decisions.
**Audience:** Dev A (senior; Product Owner / Tech Lead / Reviewer) and Dev B (Software Engineer, learning professional practice).

---

# 1. Executive Summary

## 1.1 What you asked for vs. what I recommend

You asked for a platform that digitises Armenian preparation books and lets pupils take randomised mock exams. That is a good product hypothesis. However, three things in the brief need to be challenged before any of it gets built, because each one can invalidate months of work.

### Challenge 1 — Copyright is not a section-7 side-note; it is the project's kill switch

The brief treats copyright as one workstream among twenty. It is not. **You cannot legally build the product as described without resolving rights first**, and no amount of good architecture compensates for a content base you are not allowed to publish.

The research picture is more favourable than it might appear, and more specific:

- The unified entrance examinations (միասնական քննություններ / UEE) are administered by the **Assessment and Testing Center** (Գնահատման և թեստավորման կենտրոն, ATC/GTC), a state non-commercial organisation (SNCO) under the Ministry of Education, Science, Culture and Sport. Its founding government decision explicitly authorises it to engage in commercial activity including **publication of books and educational materials**.
- The «շտեմարան» exercise books your product depends on are commercially published — e.g. Զանգակ (zangak.am) sells subject-specific *շտեմարան* volumes for state final and unified examinations.
- Past exam papers **and their answers** are already published publicly, both on ATC-linked sites (dimord.am/public/tests) and third-party aggregators (test.am).

**Implication:** you likely have *two distinct content sources with completely different legal profiles*, and the brief conflates them.

| Source | Likely rights position | Strategic value |
|---|---|---|
| Published **past exam papers** (ATC) | Officially published, widely mirrored; possibly usable with attribution — **[RESEARCH: verify under RA Copyright Law, incl. any official-documents exception]** | **This is your MVP content.** Highest authenticity, lowest legal risk, already digital (PDF) |
| Commercial **շտեմարան** books (ATC + publishers) | Almost certainly protected; commercial reproduction requires a licence | Volume play, Post-MVP, requires a signed agreement |
| **Originally authored** questions aligned to the published syllabus | You own them | Fallback if licensing fails; expensive but unblockable |

**Recommendation:** build the MVP on published past exam papers plus a small set of originally authored questions. Treat շտեմարան licensing as a parallel business workstream owned by Dev A, not an engineering task. *Facts and syllabus topics are not copyrightable; the specific expression of questions is.* Do not let the team start bulk-digitising books before a lawyer signs off. **[LEGAL — requires qualified Armenian IP counsel; nothing here is legal advice.]**

### Challenge 2 — The market is small enough to change what "success" means

Roughly **12,447 applicants registered for the first phase** of the 2026/27 unified examination, against 12,720 allocated university places; total applications across phases in a recent year were around 21,000, with more than half of school graduates participating.

So the addressable market is on the order of **10,000–20,000 pupils per cohort, once per year, with sharply seasonal demand** (registration phases in December and June).

Consequences you should internalise now:

- At a plausible 10–20% paid conversion and a locally realistic price point, annual revenue is measured in **tens of thousands of dollars, not millions**. This is a viable small business or an excellent portfolio/teaching project. It is not a venture-scale company on entrance exams alone.
- **Seasonality is a product constraint**, not a marketing detail. Usage will spike before December and June. Design load expectations and launch timing around this — a private beta launched in March hits a demand trough.
- The natural expansion paths (which change the data model if you ignore them and are cheap if you anticipate them) are: **grades 5–11 current-assessment and school-leaving tests** (same publisher, same format, 7× the audience), **teacher/tutor B2B**, and **diaspora Armenian-language learners**.

**Recommendation:** name the entity `Assessment` or `ExamProgram` rather than `UniversityEntranceExam` in the domain model, and keep grade-level as a first-class field, so the grades 5–11 expansion needs no migration. That is the one piece of "future-proofing" I think is worth paying for; almost all others are not.

### Challenge 3 — You have competitors, and one of them is free

- **test.am** already publishes ATC test papers with answers, free, organised by grade and exam.
- **testprof.am** is an Armenian online testing platform with AI question generation and proctoring.
- **Khan Academy Armenia** (localised via Ayb) covers the learning/explanation side free of charge.
- Private tutors («ռեպետիտոր») are the incumbent, and they are the real competition for the pupil's money.

Nobody appears to be doing the thing you actually propose: **a randomised, timed, exam-realistic practice engine with per-topic weakness tracking over a unified question bank.** That is the wedge. Static PDFs are not a substitute for adaptive repetition and diagnostics.

**Your differentiator is the engine and the feedback loop, not the content.** This should make you *more* willing to start with legally-safe content and *less* willing to spend six months digitising books before validating the loop.

## 1.2 The recommended shape of the thing

- **One subject at launch.** Not six. The recommendation is a **text-only subject (Armenian History or Armenian Language)** for the MVP, because it defers KaTeX-in-ingestion, diagram assets, and numeric-answer grading — the three most expensive parts — while validating the core hypothesis identically. Mathematics is the highest-demand subject and should be second, not first. (Rendering LaTeX is a one-day job; *reliably converting scanned formulas into correct LaTeX at scale* is a multi-week job. Do not confuse them.)
- **One question type at launch:** single-choice with 4 options. Extensible by design, but only one implementation ships.
- **No admin CRUD application in the MVP.** Content authoring happens in a **spreadsheet with a strict schema**, imported through a validating CLI importer with a human-approved publication step. This removes an entire application from the MVP and is genuinely how small content businesses operate for the first year.
- **One deployable:** Next.js full-stack + PostgreSQL. No microservices, no separate API service, no queue until an actual long-running job exists.
- **The critical path is content, not code.** 500 verified questions is the private-beta gate, and verification is human-rate-limited. Plan engineering around that, not the reverse.

## 1.3 Headline estimates (2 devs, ~2 productive hours/person/weekday)

| Milestone | Optimistic | Realistic | Pessimistic |
|---|---|---|---|
| M0 Foundations & tooling | 1.5 weeks | 2.5 weeks | 4 weeks |
| M1 First vertical slice | 3 weeks | 5 weeks | 7 weeks |
| M2 Internal alpha | 7 weeks | 10 weeks | 14 weeks |
| M3 MVP feature-complete | 11 weeks | 15 weeks | 22 weeks |
| M4 Private beta (real pupils) | 14 weeks | 19 weeks | 28 weeks |
| M5 Public beta | 18 weeks | 26 weeks | 38 weeks |

These are calendar weeks from Day 1 and they are **not precise**. The dominant variance is not engineering skill; it is legal clearance and human content verification throughput.

## 1.4 A note on tooling

The brief specifies Jira + Confluence, and for the teaching objective that is the right call — they are what a professional team will actually put in front of Dev B, and learning Jira's workflow/DoR/DoD machinery transfers directly to employment. I'd note one practical risk: if you already run other projects in Notion, running two systems creates real switching cost. My recommendation is to keep **Jira for this project deliberately**, precisely because the friction is the lesson, and accept the duplication for the ~6 months of the MVP.

---

# 2. Assumptions & Unknowns

Everything below is an explicit assumption. Where I could not verify something, I have marked it rather than inventing a requirement.

## 2.1 Stated assumptions (challenge these first)

| # | Assumption | Why it matters | If wrong |
|---|---|---|---|
| A1 | Target users are Armenian pupils in grades 11–12 preparing for unified entrance exams | Defines personas, language, seasonality | Different content model and marketing |
| A2 | Primary UI language is **Armenian**; English/Russian are Post-MVP | i18n from day 1, Armenian typography and collation | Retrofit cost is moderate, not fatal |
| A3 | Pupils have reliable smartphone access; desktop is secondary | **Mobile-first design is mandatory** | Layout rework |
| A4 | The real exam is predominantly **multiple-choice with a machine-scored component** | Single-choice is the MVP question type | Scoring model changes |
| A5 | You will monetise eventually (freemium), but MVP is free | No payments in MVP | Payment integration is a 2–3 week add |
| A6 | Both developers are in Europe/Berlin; users are in Armenia (UTC+4) | Timezone handling, latency, EU hosting → GDPR exposure | Hosting-region decision changes |
| A7 | Dev A is senior (Java/Spring, Python, TypeScript, LLM systems); Dev B is less experienced | Review burden falls on Dev A; teaching time is real cost | Velocity assumptions change |
| A8 | ~2 productive hours/person/weekday, side-project cadence, holidays and work crunches will happen | All estimates | Multiply everything |
| A9 | Content will be entered by humans initially, AI-assisted later | Ingestion architecture | Timeline shifts significantly |
| A10 | You are willing to launch with one subject | MVP scope | Timeline roughly doubles per extra subject at MVP |

## 2.2 Open unknowns — [RESEARCH] items that must be closed

**Legal / content**
- R1. Copyright status of published ATC past exam papers under RA law — is there an official-documents or state-works exception, and does it survive commercial use?
- R2. Who holds rights to շտեմարան books — ATC, the publisher (e.g. Զանգակ), or the individual authors?
- R3. Is there a licensing route with ATC, given its charter permits commercial publication?
- R4. Does reproducing questions *with attribution, for non-commercial educational use* have a different status than the eventual commercial product? (Affects whether MVP and monetised product need separate clearance.)
- R5. Terms of use of dimord.am / atc.am / test.am — does scraping/re-publication violate site terms independently of copyright?

**Exam rules (do not invent these)**
- R6. Exact question counts, time limits, and section structure per subject for the current unified examination.
- R7. Scoring model: raw points per item, weighting by difficulty, and whether **negative marking** exists. *(Design assumes no negative marking until proven otherwise; the engine supports it as configuration.)*
- R8. Score scale and how the score maps to admission competitiveness.
- R9. Whether exams are computer-based or paper-based **now** — a computer-based UEE was piloted with World Bank support in 2018; current status unverified. This changes how "exam-realistic" the simulation UI should be.
- R10. Official published syllabus/topic taxonomy per subject — this is the backbone of the `Topic` entity and of weak-topic analytics.
- R11. Exam calendar for the next 18 months (phases appear to fall around December and June).

**Privacy / minors**
- R12. Age of digital consent in Armenia and whether parental consent is required for a minor's account.
- R13. Whether RA Law on Protection of Personal Data applies as the primary regime, GDPR as well (EU hosting / EU-established operators), or both.
- R14. Whether a data-processing agreement is required with each hosting vendor.

**Product**
- R15. Willingness to pay and price sensitivity among Armenian pupils/parents.
- R16. What proportion of pupils practise on mobile vs. desktop.
- R17. Whether teachers would pay for class-level dashboards (potential B2B pivot).

## 2.3 Assumptions I am explicitly refusing to make

- I have **not** invented exam durations, question counts, or scoring rules. Everywhere those appear in this document they are configuration values with placeholder defaults, marked as such.
- I have **not** assumed the questions in your books have verified-correct answers. Empirically, printed answer keys contain errors, and a wrong answer in a study product is a trust-destroying bug. The ingestion design treats answer correctness as something to be *verified*, not *imported*.

---

# 3. Product Vision

> **For** Armenian pupils preparing for university entrance examinations,
> **who** currently practise from static books and PDFs with no feedback on what they are getting wrong,
> **the platform** is a mobile-first exam simulator and practice tool
> **that** generates realistic randomised exams from a unified question bank and shows each pupil exactly which topics are costing them points,
> **unlike** printed շտեմարան books, free PDF archives, and generic quiz tools,
> **our product** closes the loop: practise → measure → target the weakness → re-practise.

**One-sentence version:** *We turn a shelf of exercise books into a personal exam coach.*

**Vision guardrails (what we will not become):**
- Not a video-lesson platform (Khan Academy Armenia occupies that space, free).
- Not a proctoring or official-testing vendor.
- Not a social network or leaderboard-driven gamification product — the users are minors under exam stress, and competitive ranking is a wellbeing risk we are choosing to avoid.

**North-star metric:** *weekly exam attempts completed per active pupil.* It captures value delivery (they finished a realistic exam) and habit (they came back), and it is hard to game with vanity growth.

---

# 4. Personas

### P1 — Anahit, 17, grade 12, Yerevan — **primary persona, MVP is built for her**
- Preparing for two competitive subjects. Sees a tutor once or twice a week. Studies from a printed շտեմարան in the evening.
- Uses her phone for everything; laptop is shared with the family.
- **Pains:** doesn't know if she's actually improving; the book gives answers but not *why*; she keeps redoing the questions she's already good at because they're on the page she's open to; no sense of real exam pacing.
- **Success looks like:** "I did a 60-question timed exam on the bus, got 42, and it told me trigonometric equations are killing me."
- **Design consequences:** mobile-first, works on flaky mobile data, sessions must survive a phone lock/reconnect, low data usage, Armenian language.

### P2 — Gor, 16, grade 11, Gyumri — **secondary, validates non-capital reach**
- A year out from exams, less urgency, more browsing. Weaker connectivity.
- **Pains:** doesn't yet know what the exam even looks like.
- **Design consequence:** the product must be usable without knowing what to study — a "just give me an exam" button beats a course catalogue.

### P3 — Karine, 45, parent — **buyer, not user**
- Pays for tutoring; would pay for a tool if she believes it works.
- **Pains:** cannot tell whether money spent is working.
- **Design consequence (Post-MVP):** a parent-visible progress summary is the monetisation hook. Note the privacy tension — a minor's data shared with a parent needs an explicit, considered decision. **[LEGAL]**

### P4 — Tigran, 34, tutor — **Future, potential B2B pivot**
- Teaches 15 pupils. Would love to assign practice sets and see results.
- **Design consequence:** keep the data model capable of a `Group`/`Cohort` concept later. Do not build it now.

### P5 — Content Editor (initially Dev A / a hired student) — **internal persona, MVP-critical**
- Enters and verifies questions. **Their throughput is the project's critical path.**
- **Pains:** transcription is tedious; formulas are painful; ambiguous answer keys.
- **Design consequence:** the authoring workflow deserves as much design attention as the pupil UI. This is the single most under-weighted persona in the original brief.

---

# 5. MVP Definition

## 5.1 The hypothesis being tested

> *Armenian pupils will voluntarily complete timed, randomised mock exams on a phone, come back within 7 days, and act on the weakness feedback.*

If that is false, no amount of subjects, question types, or admin tooling saves the product. Everything not required to test it is cut.

## 5.2 MVP scope — the whole of it

**Content**
- **One subject** (recommended: Armenian History — text-only, high enrolment, published past papers available).
- **One question type:** single-choice, 4 options, exactly one correct.
- **300–500 verified questions minimum** before private beta. Below ~300, randomisation is transparently repetitive.
- Explanations displayed **if present**; not required per question.
- Full source traceability on every question.

**Pupil-facing**
1. Sign up / sign in (email + password, or email magic link).
2. Start a mock exam — a single button, using a preconfigured blueprint.
3. Take the exam: one question per screen on mobile, question navigator, flag-for-review, countdown timer, autosave.
4. Submit (manually or on timeout).
5. See score and per-topic breakdown.
6. Review every question: what you answered, the correct answer, explanation if available, source reference.
7. See a list of past attempts with scores.
8. Delete your account and data.

**Internal**
9. Spreadsheet → validating importer → review → publish pipeline (CLI + a minimal read-only review page).
10. Staging and production environments, CI, error tracking, backups.

**That is the entire MVP.** Roughly 10 user-visible capabilities.

## 5.3 What is deliberately cut from MVP, and why

| Cut | Why |
|---|---|
| Practice mode | Exam mode tests the hypothesis; practice mode is the *first* Post-MVP addition and reuses 80% of the engine |
| Multiple subjects | Multiplies content cost, tests nothing new |
| Question types beyond single-choice | Model is extensible; shipping one implementation is enough |
| Admin CRUD console | A spreadsheet + importer does this for the first year |
| Teacher/parent accounts | Different persona, different product |
| Weak-topic *recommendations* (as opposed to reporting) | Reporting proves the value; recommendations are optimisation |
| Payments | Free MVP; monetisation after validation |
| LaTeX / KaTeX rendering | Deferred with the subject choice. **If you insist on Mathematics first, this returns to MVP** and adds ~2 sprints |
| Images/diagrams in questions | Same |
| Social, streaks, leaderboards | Explicit wellbeing decision |
| AI-assisted ingestion | Premature; you don't have the human review capacity to validate its output yet |
| Native mobile apps | PWA-grade responsive web is sufficient |
| Offline mode | Attractive for Gyumri connectivity, but expensive. Post-MVP; MVP must merely *survive* a dropped connection |

## 5.4 MVP exit criteria

The MVP is done when **all** of the following hold:
1. 30+ real pupils have created accounts and each completed ≥1 exam.
2. ≥60% of pupils who *start* an exam *finish* it.
3. ≥30% of pupils return within 7 days for a second attempt.
4. Zero known incorrect answer keys in published content.
5. p95 page load under 2.5s on a 3G-class mobile connection from Armenia.
6. Legal clearance obtained for every published question.

Criterion 6 is a gate, not a metric. No public launch without it.

---

# 6. MVP vs Post-MVP vs Future

| # | Feature | Class | Rationale |
|---|---|---|---|
| 1 | Email/password or magic-link auth | **MVP** | Needed to persist attempts |
| 2 | Single subject, single-choice questions | **MVP** | Minimum content surface |
| 3 | Randomised exam generation from a blueprint | **MVP** | The core hypothesis |
| 4 | Server-authoritative timer | **MVP** | "Exam-realistic" is meaningless without it |
| 5 | Answer autosave & resume | **MVP** | Mobile reality; without it, completion rate is a lie |
| 6 | Scoring + per-topic breakdown | **MVP** | The feedback half of the loop |
| 7 | Full attempt review with source citation | **MVP** | Trust and legal attribution |
| 8 | Attempt history list | **MVP** | Cheap; proves progress |
| 9 | Account deletion | **MVP** | Privacy obligation, minors involved |
| 10 | Spreadsheet import + validation + publish workflow | **MVP** | Content is the critical path |
| 11 | Staging env, CI, error tracking, DB backups | **MVP** | Non-negotiable engineering hygiene |
| 12 | Armenian UI (i18n scaffolding) | **MVP** | Users are Armenian; scaffolding now is cheap |
| 13 | **Practice mode** (untimed, immediate feedback, filter by chapter/topic) | **Post-MVP** | Highest-value next feature; ~1.5 sprints on top of the engine |
| 14 | Second and third subjects | **Post-MVP** | Content, not engineering |
| 15 | KaTeX rendering + math ingestion | **Post-MVP** | Unlocks Mathematics/Physics/Chemistry |
| 16 | Images/diagrams in questions | **Post-MVP** | Needed for sciences |
| 17 | Progress dashboard over time | **Post-MVP** | Retention driver |
| 18 | Weak-topic targeted practice generation | **Post-MVP** | The "coach" promise, fully realised |
| 19 | Multiple-choice, numeric, true/false types | **Post-MVP** | Add per real exam requirements only |
| 20 | Admin content console (CRUD + review queue UI) | **Post-MVP** | When a non-technical editor joins |
| 21 | Question-level flag/report by pupils | **Post-MVP** | Cheap and enormously valuable for answer-key quality — arguably promote to MVP if editor capacity is thin |
| 22 | Payments / freemium | **Post-MVP** | After validation |
| 23 | Email notifications / study reminders | **Post-MVP** | Retention; needs consent handling for minors |
| 24 | Offline / PWA caching | **Post-MVP** | Regional connectivity |
| 25 | AI-assisted OCR ingestion with human review | **Post-MVP** | Only once review capacity exists |
| 26 | Item analysis (empirical difficulty, discrimination) | **Future** | Requires volume of response data |
| 27 | Adaptive testing / IRT | **Future** | Requires calibrated item bank |
| 28 | Teacher/tutor accounts, groups, assignments | **Future** | B2B pivot |
| 29 | Parent progress view | **Future** | Privacy design work required first |
| 30 | Grades 5–11 assessments expansion | **Future** | 7× audience; **model for it now, build later** |
| 31 | Matching / free-text / essay grading | **Future** | Only if real exams require it |
| 32 | Native apps | **Future** | Rarely justified over a good PWA |
| 33 | Multi-language UI (EN/RU) | **Future** | Diaspora expansion |

---

# 7. User Journeys

## 7.1 J1 — First-time pupil takes a mock exam (MVP happy path)

```mermaid
journey
    title Anahit's first session
    section Discover
      Hears about it from a classmate: 4: Anahit
      Opens link on phone: 5: Anahit
      Sees "Take a mock History exam" CTA: 5: Anahit
    section Sign up
      Enters email and password: 3: Anahit
      Confirms email: 2: Anahit
    section Exam
      Taps Start Exam: 5: Anahit
      Sees rules and duration: 4: Anahit
      Answers questions one by one: 4: Anahit
      Flags two uncertain questions: 5: Anahit
      Submits before timer ends: 4: Anahit
    section Feedback
      Sees score immediately: 5: Anahit
      Sees weakest topics: 5: Anahit
      Reviews wrong answers with explanations: 5: Anahit
      Starts a second exam: 5: Anahit
```

**Design decisions this journey forces:**
- The landing page must offer the exam **before** the account. Recommendation: allow anonymous exam start, require account only at *submission* to see results. This is a meaningful conversion decision — **[RESEARCH: validate with pupils]** — and it is cheap if the attempt is created with a nullable `user_id` and claimed on sign-up.
- Email confirmation is friction at exactly the wrong moment. Recommendation: magic-link sign-in (one step, no password to remember, verifies email inherently).

## 7.2 J2 — Returning pupil targets a weakness (Post-MVP)

1. Signs in → dashboard shows score trend and three weakest topics.
2. Taps a weak topic → "Practice 15 questions on Trigonometric Equations."
3. Untimed, immediate feedback per question, explanation shown after answering.
4. Session summary: 11/15, up from 6/15 last time.
5. Prompted to retake a full mock exam to see the effect on the total score.

This journey is the actual product promise. The MVP proves people will do step 1 and 5; Post-MVP delivers 2–4.

## 7.3 J3 — Content editor publishes a batch (MVP, internal)

1. Editor transcribes 50 questions into the spreadsheet template (fixed columns, controlled vocabularies for subject/chapter/topic/difficulty).
2. Exports CSV, runs `pnpm content:import batch-2026-01.csv --dry-run`.
3. Importer validates: schema, exactly one correct option, non-empty stem, topic exists in taxonomy, no duplicate against existing questions (normalised-text hash), source fields complete.
4. Errors are reported per row with line numbers; the batch fails as a unit.
5. Clean run imports as `DRAFT`.
6. A **second person** opens the review page and verifies each question against the source, marking `VERIFIED` or `REJECTED` with a reason.
7. Dev A runs `pnpm content:publish --batch batch-2026-01`, which refuses to publish anything not `VERIFIED` and not legally cleared.
8. Questions become eligible for exam generation.

**The two-person rule on answer correctness is non-negotiable.** The importer must never be able to publish; only a human-approved transition can.

## 7.4 J4 — Pupil's connection drops mid-exam (MVP, failure path)

1. Answer is selected → optimistic local state + debounced `PUT /attempts/:id/answers/:ordinal`.
2. Network fails → request queued in memory, subtle "not saved" indicator, exam continues.
3. Connection returns → queue flushes; each save is idempotent (last-write-wins on `(attempt_id, ordinal)`).
4. If the browser closes entirely, reopening the attempt URL restores server-side state; the timer is recomputed from the server-side deadline, so time genuinely elapsed.

This path is why "autosave" is MVP and not a nice-to-have — Anahit is on a bus.

## 7.5 J5 — Pupil deletes their account (MVP)

1. Settings → Delete account → typed confirmation.
2. Immediate: personal data (email, auth credentials, sessions) deleted or irreversibly anonymised.
3. Attempt records are retained **only** in anonymised, aggregated form for item statistics, with no identifier linking back. **[LEGAL: confirm this satisfies the applicable regime for minors' data.]**
4. Confirmation email, and the account cannot be recovered.

---

# 8. Domain Model

## 8.1 The two structural decisions that matter most

Almost everything else in the data model is routine. These two are not, and getting them wrong is expensive to reverse.

### Decision 1 — Separate the *bibliographic* hierarchy from the *curricular* taxonomy

The brief lists `Chapter` and `Topic` in the same chain, which implies `Book → Part → Chapter → Topic → Question`. **That is wrong and it will break weak-topic analytics.**

- A **Chapter** is a property of a *book*. Book A's chapter 3 and Book B's chapter 5 may cover the same material. Chapters change between editions.
- A **Topic** is a property of the *syllabus*. "Trigonometric equations" is the same topic no matter which book it came from.

If topics hang off chapters, then "your weakest topic" is computed per-book, which is meaningless once you have two books, and the whole analytics promise collapses.

**Therefore:**
- `Question → SourceRef → BookEdition → Volume → Chapter` (provenance chain, book-specific, immutable)
- `Question → Topic → Subject` (curricular chain, canonical, cross-book)

A question has **exactly one** source reference and **one primary topic** plus optional secondary topics. Single primary topic keeps analytics interpretable; the many-to-many secondary link keeps it honest for questions that straddle two areas.

### Decision 2 — Content is versioned; attempts snapshot it

A pupil reviews an exam from three months ago. Since then, an editor fixed a typo in question #245 and corrected a wrong answer key. What should the pupil see?

**Answer: exactly what they were shown, plus a note if the correct answer was subsequently corrected.**

This requires:
- `Question` (stable identity, lifecycle status) + `QuestionVersion` (immutable content payload, options, correct answer, explanation).
- `ExamAttemptItem` stores `question_version_id`, **and** a denormalised JSON snapshot of exactly what was rendered (stem, options in the order shown).

The JSON snapshot is deliberate redundancy. It costs storage and it saves you from every future migration breaking historical attempts. For an item bank of tens of thousands of questions and attempts numbering in the hundreds of thousands, the storage cost is trivial. Take the redundancy.

## 8.2 Entity–relationship overview

```mermaid
erDiagram
    USER ||--o{ EXAM_ATTEMPT : takes
    USER ||--o| STUDENT_PROFILE : has
    USER ||--o{ USER_ROLE : has

    SUBJECT ||--o{ TOPIC : "syllabus contains"
    TOPIC ||--o{ TOPIC : "parent of"
    SUBJECT ||--o{ BOOK : "has"
    BOOK ||--o{ BOOK_EDITION : "published as"
    BOOK_EDITION ||--o{ BOOK_VOLUME : "split into"
    BOOK_VOLUME ||--o{ BOOK_CHAPTER : "contains"

    QUESTION ||--|{ QUESTION_VERSION : "versioned as"
    QUESTION }o--|| TOPIC : "primary topic"
    QUESTION ||--o{ QUESTION_TOPIC : "secondary topics"
    QUESTION ||--|| SOURCE_REF : "traced to"
    SOURCE_REF }o--|| BOOK_CHAPTER : "located in"
    QUESTION_VERSION ||--o{ ANSWER_OPTION : "offers"
    QUESTION }o--|| INGESTION_BATCH : "imported in"

    EXAM_TEMPLATE ||--o{ EXAM_BLUEPRINT_RULE : "composed of"
    EXAM_TEMPLATE }o--|| SUBJECT : "for"
    EXAM_TEMPLATE ||--o{ EXAM_ATTEMPT : "instantiated as"
    EXAM_ATTEMPT ||--|{ EXAM_ATTEMPT_ITEM : "presents"
    EXAM_ATTEMPT_ITEM }o--|| QUESTION_VERSION : "snapshot of"
    EXAM_ATTEMPT_ITEM ||--o| STUDENT_ANSWER : "answered by"
    EXAM_ATTEMPT ||--o| ATTEMPT_RESULT : "scored into"
    ATTEMPT_RESULT ||--o{ TOPIC_SCORE : "broken down by"
```

## 8.3 Entity reference

### Identity

| Entity | Key fields | Notes |
|---|---|---|
| `User` | `id`, `email`, `email_verified_at`, `locale`, `created_at`, `deleted_at` | **No name, no birth date, no school, no phone.** Minimal PII by design (see §22) |
| `UserRole` | `user_id`, `role` (`STUDENT`/`EDITOR`/`ADMIN`) | Role table, not a column — users can hold several |
| `StudentProfile` | `user_id`, `target_subjects[]`, `exam_year` | Optional, self-declared, no verification |

Deliberate omissions: there is no separate `Student` table. A student *is* a user with the `STUDENT` role plus an optional profile. Splitting `User`/`Student`/`Admin` into separate tables (as the brief's list implies) creates join pain and identity ambiguity for no benefit at this scale.

### Content taxonomy

| Entity | Key fields | Notes |
|---|---|---|
| `Subject` | `id`, `code`, `name_hy`, `name_en`, `grade_level`, `program` | `program` anticipates the grades 5–11 expansion — see §1.1 Challenge 2 |
| `Topic` | `id`, `subject_id`, `parent_topic_id`, `code`, `name_hy`, `sort_order` | Self-referencing tree, ~2–3 levels. **Seeded from the official published syllabus [RESEARCH R10]** |
| `Book` | `id`, `subject_id`, `title_hy`, `publisher`, `authors` | |
| `BookEdition` | `id`, `book_id`, `year`, `isbn`, `licence_status`, `licence_ref` | `licence_status` ∈ `UNKNOWN`/`CLEARED`/`LICENSED`/`PROHIBITED`. **This field is a publication gate.** |
| `BookVolume` | `id`, `edition_id`, `number`, `title_hy` | The "part 1..6" concept |
| `BookChapter` | `id`, `volume_id`, `number`, `title_hy` | Book-specific, not curricular |
| `SourceRef` | `question_id`, `chapter_id`, `page`, `original_number` | e.g. Part 3, Trigonometry, p. 88, #245 |

### Questions

| Entity | Key fields | Notes |
|---|---|---|
| `Question` | `id`, `subject_id`, `primary_topic_id`, `type`, `status`, `difficulty`, `current_version_id`, `batch_id`, `content_hash` | `status` ∈ `DRAFT`/`NEEDS_REVIEW`/`VERIFIED`/`PUBLISHED`/`REJECTED`/`RETIRED` |
| `QuestionVersion` | `id`, `question_id`, `version`, `stem` (rich text), `explanation`, `payload` (JSONB), `created_by`, `created_at` | Immutable once created |
| `AnswerOption` | `id`, `question_version_id`, `label`, `content`, `is_correct`, `sort_order` | For choice-type questions |
| `QuestionTopic` | `question_id`, `topic_id` | Secondary topics only |
| `QuestionStat` | `question_id`, `times_presented`, `times_correct`, `p_value`, `updated_at` | Empirical difficulty; populated by a nightly job, Post-MVP |

**On question types — the extensibility model.** Use a **single `questions` table with a `type` discriminator and a JSONB `payload`, validated at the application boundary by a per-type Zod schema.**

```
type: SINGLE_CHOICE   payload: { optionCount: 4 }                       + AnswerOption rows
type: MULTI_CHOICE    payload: { minSelect, maxSelect, partialCredit }  + AnswerOption rows
type: NUMERIC         payload: { value, tolerance, unit }
type: TRUE_FALSE      payload: {}                                       + 2 AnswerOption rows
type: MATCHING        payload: { left[], right[], pairs[] }
type: SHORT_TEXT      payload: { acceptedAnswers[], normalisation }
```

Rejected alternatives, explicitly:
- **Table-per-type** — six joins, six migrations per change, no benefit at this size.
- **EAV** — unqueryable, untypeable, a well-known trap.
- **Fully schemaless documents in Postgres** — loses the referential integrity that makes the source/topic traceability trustworthy.

The hybrid gives relational integrity for everything you query on (subject, topic, difficulty, status) and schema flexibility for the type-specific bits you only ever read whole. Each type is registered in a `QuestionTypeRegistry` in code providing: the Zod schema, the renderer, and the grader. **Adding a question type should be one registry entry plus three implementations — never a schema migration.**

**On difficulty:** MVP uses `difficulty` ∈ `EASY`/`MEDIUM`/`HARD` assigned by the editor (or `UNKNOWN`). This is subjective and probably inaccurate. That's acceptable — it's replaced Post-MVP by empirical p-values from `QuestionStat` once you have response volume. Do not build IRT now; do store the response data that makes it possible later.

### Exams

| Entity | Key fields | Notes |
|---|---|---|
| `ExamTemplate` | `id`, `subject_id`, `name`, `mode`, `question_count`, `duration_seconds`, `scoring_config` (JSONB), `is_active` | The blueprint. `mode` ∈ `EXAM`/`PRACTICE` |
| `ExamBlueprintRule` | `id`, `template_id`, `topic_id?`, `difficulty?`, `count`, `weight` | Stratification rules |
| `ExamAttempt` | `id`, `user_id?`, `template_id`, `status`, `seed`, `generator_version`, `started_at`, `deadline_at`, `submitted_at`, `template_snapshot` (JSONB) | `user_id` nullable to support anonymous start |
| `ExamAttemptItem` | `id`, `attempt_id`, `ordinal`, `question_version_id`, `presented_snapshot` (JSONB), `option_order` (int[]) | The exact thing shown |
| `StudentAnswer` | `attempt_item_id`, `response` (JSONB), `answered_at`, `time_spent_ms`, `flagged` | One row per item, upserted |
| `AttemptResult` | `attempt_id`, `raw_score`, `max_score`, `percentage`, `correct_count`, `incorrect_count`, `unanswered_count`, `scored_at`, `scoring_version` | Computed once at submission |
| `TopicScore` | `attempt_id`, `topic_id`, `correct`, `total`, `percentage` | Materialised at scoring time, not computed on read |

`template_snapshot` on the attempt is the same defensive redundancy as `presented_snapshot`: if you change a template's duration next year, last year's attempts still explain themselves.

### Ingestion

| Entity | Key fields |
|---|---|
| `IngestionBatch` | `id`, `source_description`, `imported_by`, `imported_at`, `row_count`, `status` |
| `ReviewRecord` | `id`, `question_id`, `reviewer_id`, `decision`, `reason`, `reviewed_at` |
| `ContentIssue` | `id`, `question_id`, `reported_by?`, `type`, `description`, `status` — pupil-reported and internal defects |

## 8.4 Handling new editions without breaking old data

The requirement "future editions can be added without breaking previous data" resolves cleanly because of the two structural decisions:

- A new edition creates **new** `BookEdition` / `BookVolume` / `BookChapter` rows. Nothing existing is touched.
- Questions from the new edition are **new `Question` rows** with their own `SourceRef`, even if the text is identical to the previous edition's.
- Duplicate detection runs on `content_hash` (normalised stem + sorted option texts). When a new-edition question collides with an existing one, the importer flags it and the editor decides: link as `duplicate_of` (so exam generation never presents both in one attempt), or keep separate.
- Retiring a book edition sets `status = RETIRED` on its questions. **Never delete.** Historical attempts referencing them stay intact.

The duplicate-of link is the piece the brief didn't ask for and genuinely needs — without it, "Mathematics 2025" and "Mathematics 2026" will happily serve the same question twice in one exam and destroy the product's credibility.

---

# 9. Random Exam Engine Design

This is the heart of the product, so it gets the most rigour.

## 9.1 Two modes, one engine

| Dimension | **Exam Simulation Mode** (MVP) | **Practice Mode** (Post-MVP) |
|---|---|---|
| Purpose | Measure performance under realistic conditions | Learn and improve on a specific area |
| Timer | Server-authoritative countdown, hard deadline | None (elapsed time recorded only) |
| Feedback | **Only after submission** | Immediately after each answer |
| Navigation | Free movement, flag-for-review, change answers | Forward-only by default |
| Question selection | Blueprint-driven stratified sample | Filtered by topic/chapter/difficulty, or "my weak topics" |
| Length | Fixed by blueprint | Pupil chooses (10/20/50) or "until I stop" |
| Scoring | Full scoring + topic breakdown, stored as a result | Session summary only; not part of the score trend |
| Resume | Resumable within the deadline | Resumable indefinitely |
| Counts toward stats | Yes | Recorded separately — mixing them corrupts the progress trend |
| Explanations | On review screen | Inline, immediately |

**Critical design point:** practice results and exam results must be **statistically separated**. A pupil who did 200 easy practice questions on their strongest topic has not improved their exam score, and the dashboard must not claim they have. Same tables, different `mode` on the template, filtered analytics.

## 9.2 Generation algorithm

**Inputs:** `template_id`, `user_id?`, `seed` (generated, stored).

```
1. LOAD blueprint rules for the template.
2. BUILD the eligible pool:
     status = PUBLISHED
     AND subject = template.subject
     AND edition.licence_status IN (CLEARED, LICENSED)
     AND type IN template.allowed_types
     AND question NOT IN recent_exclusions(user, window)
3. FOR EACH rule (topic × difficulty × count):
     a. Filter pool by the rule's predicates.
     b. If |candidates| < count -> record a shortfall, do NOT fail yet.
     c. Weighted sample without replacement, seeded PRNG.
        Weight = w_recency x w_exposure x w_quality
     d. Remove chosen questions and their duplicate_of siblings from the pool.
4. IF total shortfall > 0 -> run the RELAXATION LADDER (9.4).
5. SHUFFLE the selected questions into presentation order (seeded).
6. FOR EACH question: shuffle answer-option order (seeded), unless
     the question is marked order_locked (e.g. "all of the above").
7. PERSIST ExamAttempt + ExamAttemptItem rows with snapshots.
8. RETURN attempt.
```

**Weighting factors:**
- `w_recency` — down-weight questions this pupil saw recently: `1.0` if never seen, `0.2` if seen in the last 30 days, `0.5` if seen 30–90 days ago. Down-weight, never exclude outright — hard exclusion starves small pools.
- `w_exposure` — mild inverse weighting by global presentation count, so new questions enter circulation instead of the same 50 recycling forever.
- `w_quality` — questions with open `ContentIssue` reports are down-weighted to near zero without being unpublished.

**`order_locked` matters.** Shuffling options is standard practice, but a question whose option D is "all of the above" becomes nonsense when shuffled. The importer must detect likely positional references and force `order_locked`. This is exactly the kind of detail that produces embarrassing bug reports in week one.

## 9.3 Reproducibility — done correctly

The brief asks for "reproducibility of generated exams." There is a trap here worth naming: **do not rely on replaying the seed to reconstruct an attempt.** The seed only reproduces the same exam if the pool, the weights, and the algorithm are byte-identical — and they will not be, a week later.

**The design instead:**
- **Truth = the persisted `ExamAttemptItem` rows** (with `presented_snapshot` and `option_order`). This is what "reviewing a completed exam" reads. It is exact, forever, regardless of code changes.
- **`seed` + `generator_version` are stored for audit and debugging only** — "why did this pupil get four questions on the same topic?" — and never as the source of truth for replay.
- A `POST /admin/attempts/:id/replay` diagnostic can re-run generation at a pinned `generator_version` for investigation.

## 9.4 Insufficient-pool handling (the relaxation ladder)

With 300 questions in one subject, blueprint rules *will* be unsatisfiable. Handle it deterministically instead of throwing:

```
Step 1: relax difficulty within the topic (HARD -> MEDIUM -> any)
Step 2: relax to the parent topic
Step 3: relax the recency exclusion (allow recently-seen questions)
Step 4: relax to any topic within the subject
Step 5: reduce the exam length, warn the pupil explicitly
Step 6: refuse to generate; show "not enough content yet"
```

Every relaxation applied is recorded in `ExamAttempt.generation_notes` (JSONB). This is observability that will save hours: when a pupil complains the exam was "too easy," you can see the engine relaxed to MEDIUM three times because the HARD pool was empty.

## 9.5 Timing — server-authoritative

```mermaid
stateDiagram-v2
    [*] --> GENERATED: POST /exams (blueprint)
    GENERATED --> IN_PROGRESS: POST /attempts/:id/start (sets started_at + deadline_at)
    IN_PROGRESS --> IN_PROGRESS: PUT answers (idempotent upsert)
    IN_PROGRESS --> SUBMITTED: POST /attempts/:id/submit
    IN_PROGRESS --> EXPIRED: now() > deadline_at
    EXPIRED --> SUBMITTED: auto-submit on next contact
    SUBMITTED --> SCORED: scoring job (synchronous in MVP)
    SCORED --> [*]
    GENERATED --> ABANDONED: never started, TTL 24h
```

Rules:
- `deadline_at` is set **server-side** at start. The client displays a countdown derived from the server clock, re-synced on every save response. A client-only timer is trivially bypassed by changing the device clock.
- Answers submitted after `deadline_at` are **rejected** — but with a **grace window of 30 seconds** to absorb network latency and clock skew. Without the grace window you will punish honest pupils on slow connections; without a limit you accept cheating.
- If a pupil disappears mid-exam, the attempt sits `IN_PROGRESS` past its deadline. A nightly job transitions expired attempts to `SUBMITTED` and scores them with whatever was answered. Do not leave them dangling — they corrupt completion-rate metrics, which is the metric the whole MVP is being judged on.
- Submission is **idempotent**: a second submit returns the existing result rather than rescoring. Double-tap on mobile is not an edge case.

## 9.6 Scoring

Scoring is a **pure function**: `(items, answers, scoring_config) -> result`. No database access, fully unit-testable, versioned via `scoring_version`.

```json
{
  "pointsPerQuestion": 1,
  "negativeMarkingEnabled": false,
  "negativeMarkPerWrong": 0,
  "unansweredPenalty": 0,
  "partialCreditPolicy": "NONE",
  "roundingMode": "HALF_UP"
}
```

Defaults with reasoning:
- **Negative marking is off**, and this is a placeholder awaiting **[RESEARCH R7]**. Guessing behaviour changes completely under negative marking, so a mock exam with the wrong penalty rule actively mistrains the pupil. Flag this to users: "scoring approximates the official exam; official rules are set by the ATC."
- **Unanswered ≠ incorrect** in the reporting, even when both score zero. A pupil who ran out of time has a pacing problem; a pupil who answered wrong has a knowledge problem. Different feedback, so keep the counts separate.
- Partial credit for multi-select is `NONE` in MVP, configurable later.

**Topic breakdown** is computed at scoring time and materialised into `TopicScore`. Computing it on read means every dashboard render re-joins the whole attempt history.

## 9.7 Review of a completed exam

Reads exclusively from `ExamAttemptItem.presented_snapshot` and `StudentAnswer`. Shows: the question as presented, options in the presented order, the pupil's choice, the correct choice, explanation if available, source citation, and time spent.

Plus one thing worth building in the MVP: **if the question's correct answer was changed after this attempt was scored**, display a notice and offer a rescore. This turns your worst content failure — a wrong answer key — from a trust catastrophe into a visible act of integrity.

## 9.8 API surface (MVP)

```
POST   /api/exams                        { templateId }        -> attempt (GENERATED)
POST   /api/attempts/:id/start                                 -> { deadlineAt, items[] }
GET    /api/attempts/:id                                       -> attempt state (resume)
PUT    /api/attempts/:id/items/:ordinal  { response, flagged } -> 204 (idempotent)
POST   /api/attempts/:id/submit                                -> result
GET    /api/attempts/:id/result                                -> score + topic breakdown
GET    /api/attempts/:id/review                                -> full item-by-item review
GET    /api/attempts?limit&cursor                              -> history
POST   /api/questions/:id/issues         { type, description } -> report a problem
DELETE /api/me                                                 -> account deletion
```

Notes: exam items are returned **without** correctness data — the correct answer must never appear in a network response before submission. This sounds obvious and is a very common bug; make it an explicit test case.

---

# 10. Content Ingestion Strategy

## 10.1 The honest framing

Digitising 10,000 questions at a realistic 2–4 minutes per question of transcription plus verification is **300–650 person-hours**. At your stated capacity that is more than a year of the entire team doing nothing else.

This means: **the content pipeline is not a supporting system. It is the business.** Three consequences:

1. The MVP target is **300–500 questions**, not thousands. That is 15–35 hours — achievable.
2. Content work must be **separable from engineering** so it can be delegated (a paid student, an intern, a co-founder's spare hours) without touching the codebase.
3. **AI-assisted extraction is the eventual answer, but it is Post-MVP** — because AI extraction multiplies the *review* burden, and you have no review capacity to spare in the first months.

## 10.2 Pipeline

```mermaid
flowchart TD
    A[Source: PDF or printed book] --> B{Legal clearance?}
    B -- No --> Z[STOP - do not ingest]
    B -- Yes --> C[Transcription into spreadsheet template]
    C --> D[CSV export]
    D --> E[Validating importer CLI]
    E -- Validation errors --> C
    E -- Clean --> F[(DB: status = DRAFT)]
    F --> G[Automated checks:<br/>duplicate hash, option sanity,<br/>topic exists, positional refs]
    G --> H[status = NEEDS_REVIEW]
    H --> I[Human review by a SECOND person]
    I -- Reject --> J[status = REJECTED + reason]
    I -- Approve --> K[status = VERIFIED]
    K --> L{Licence status<br/>CLEARED or LICENSED?}
    L -- No --> M[Hold: verified but unpublishable]
    L -- Yes --> N[Publish command]
    N --> O[status = PUBLISHED - eligible for exams]
    O --> P[Pupil-reported issues]
    P --> I
    O --> Q[Post-MVP: empirical stats flag suspicious items]
    Q --> I
```

**The one rule that must never bend:** no automated process may transition a question to `PUBLISHED`. The publish command reads only `VERIFIED` rows and refuses anything else. This is enforced in code, tested, and reviewed.

## 10.3 Status model

| Status | Meaning | Who sets it | Exam-eligible |
|---|---|---|---|
| `DRAFT` | Imported, not checked | Importer | No |
| `NEEDS_REVIEW` | Passed automated checks, awaiting human | System | No |
| `VERIFIED` | A human confirmed stem, options, correct answer, and source against the original | Editor (≠ importer) | No |
| `PUBLISHED` | Verified **and** legally cleared | Admin, explicit command | **Yes** |
| `REJECTED` | Unusable; reason recorded | Editor | No |
| `RETIRED` | Was published, withdrawn (superseded, wrong, licence revoked) | Admin | No — but historical attempts still render |

`RETIRED` is the status the brief omits and you will need within weeks.

## 10.4 The spreadsheet template (MVP authoring UI)

| Column | Validation |
|---|---|
| `external_ref` | Required, unique within batch — lets an editor correct a row and re-import |
| `subject_code` | Must exist |
| `topic_code` | Must exist in the seeded taxonomy — **forces topic discipline at entry** |
| `book_code`, `edition_year`, `volume`, `chapter`, `page`, `original_number` | Required; the traceability chain |
| `type` | `SINGLE_CHOICE` only in MVP |
| `difficulty` | `EASY`/`MEDIUM`/`HARD`/`UNKNOWN` |
| `stem` | Required, min length, no leading numbering |
| `option_a..d` | All required, non-identical |
| `correct_option` | Exactly one of A–D |
| `explanation` | Optional |
| `order_locked` | Boolean; auto-suggested when options match positional-reference patterns |

Why a spreadsheet rather than an admin app: a non-technical editor already knows it, it works offline, it supports copy-paste from PDF, it enables bulk edits, and it costs zero engineering. The importer supplies the rigour that a spreadsheet lacks. You build the admin console when the spreadsheet actually breaks — probably around 3,000 questions or the second editor.

## 10.5 Automated quality checks (cheap, high-value)

- **Duplicate detection** — normalised content hash plus trigram similarity for near-duplicates.
- **Option sanity** — no duplicate options, no empty options, no option that is a prefix of another.
- **Answer distribution** — if a batch has 70% correct answers on option C, the source transcription is probably misaligned. Warn on skew.
- **Positional references** — detect "all of the above" / "բոլորը" patterns → force `order_locked`.
- **Length outliers** — a 3-character stem or a 4,000-character stem is a paste error.
- **Encoding** — Armenian text mangled by a bad PDF extraction is visually obvious to a human and detectable by a script (Unicode range check). Catch it before it reaches review.

## 10.6 AI-assisted ingestion (Post-MVP design)

When you get there, the shape is:

```
PDF -> page images -> vision-model extraction to structured JSON
     -> schema validation -> confidence scoring
     -> auto-flag low-confidence items for priority review
     -> ALL items to NEEDS_REVIEW (never higher)
     -> human review, tracked accept/reject rate per model version
```

Design constraints that come from the LLM-systems experience worth applying here:
- Model output is **never** trusted for `correct_option`. Extraction of *stem and options* is a transcription task with high accuracy; determining *which answer is correct* is a reasoning task with silent failure modes. Have the model extract the printed answer key as data, and still require a human to confirm.
- Track **per-batch, per-model-version acceptance rate** as a first-class metric. If a model version drops below ~90% acceptance, it costs more in review time than manual entry saves.
- Keep raw model output and prompt version on the `IngestionBatch` for auditability.
- Cost estimate at current vision-model pricing for ~10k questions is modest (tens of dollars); the expensive resource remains human review.

## 10.7 Copyright and licensing — the blocking workstream

**[LEGAL — obtain qualified Armenian IP counsel. The following identifies issues; it is not legal advice.]**

Issues requiring resolution before any public publication:

1. **Rights in exam questions themselves.** Who authored them, who holds economic rights, and whether officially published state examination materials enjoy any exception under RA copyright law.
2. **Rights in compilations.** Even where individual questions are unprotected, a *selection and arrangement* may attract separate database/compilation rights. Copying a book's structure wholesale is a distinct risk from copying facts.
3. **Publisher agreements.** The commercial շտեմարան volumes are published by named publishers; a licence would likely be negotiated with the publisher, the ATC, or both.
4. **Site terms of use.** Terms on dimord.am / atc.am / test.am may restrict reuse independently of copyright.
5. **Commercial vs. educational use.** A free educational MVP and a paid product may sit differently; clearance obtained for one may not cover the other. Get clearance for the *intended commercial* use, not just today's use.
6. **Attribution obligations** — likely required under any licence, and cheap to build in from day one (the `SourceRef` chain already carries it).
7. **Moral rights** of the original question authors under RA law.
8. **Territorial scope** — the platform is hosted in the EU and reachable worldwide; a licence limited to Armenia may be insufficient.

**Engineering implications, enforced in code:**
- `BookEdition.licence_status` gates publication. `UNKNOWN` cannot be published. This is a foreign-key-level business rule with a test.
- Every question stores its provenance, so a takedown request can be executed as one query: `UPDATE questions SET status='RETIRED' WHERE edition_id = ?`.
- A documented takedown procedure exists before public beta, with a target response time.

**Recommended sequencing:** MVP on published past papers + originally authored questions (**A safe path exists that does not require any licence**) → in parallel, Dev A opens a licensing conversation with ATC and the publishers → scale content once cleared.

---

# 11. Technical Architecture

## 11.1 Constraints that drive the decision

| Constraint | Consequence |
|---|---|
| Two developers, ~20 person-hours/week combined | Every deployable unit, repo, and pipeline is a recurring tax. Minimise count. |
| One is learning professional practice | The stack must be mainstream and well-documented, not clever |
| Users in Armenia, developers in Berlin | Latency and hosting-region matter; measure from Yerevan, not Berlin |
| Mobile-first, unreliable connectivity | Server-rendered, small payloads, resilient to disconnects |
| Traffic is seasonal and modest (≤ 20k users/cohort) | **A single application server plus managed Postgres is genuinely sufficient.** No scaling architecture required |
| Minimal budget | Free tiers, one paid database when it matters |
| Content operations are the real workload | Batch/CLI tooling is a first-class part of the system |

**The scale reality:** peak load is plausibly a few hundred concurrent pupils in exam season. A single modest instance handles this comfortably. Any architecture proposal involving Kubernetes, message brokers, CQRS, or service decomposition should be rejected on sight.

## 11.2 Recommended stack

| Layer | Choice | Why |
|---|---|---|
| Language | **TypeScript** (strict) | One language across the whole system; shared types between client and server eliminates a class of bug and a large amount of Dev B's confusion |
| Framework | **Next.js (App Router)** full-stack | One deployable, server components suit content-heavy mobile pages, route handlers cover the API |
| Runtime | Node.js 22 LTS | |
| DB | **PostgreSQL 16** | JSONB for question payloads, strong constraints for the traceability chain, full-text search for content ops, trigram similarity for duplicate detection. No compelling reason to look elsewhere |
| ORM | **Prisma** | Best-in-class migration ergonomics and generated types; the migration story matters more than raw SQL control for a 2-person team. *(Drizzle is the reasonable alternative — closer to SQL, lighter. See ADR-004.)* |
| Validation | **Zod** | One schema source for API input, question-type payloads, and the CSV importer |
| Auth | **Auth.js (NextAuth) v5**, email magic link + optional credentials | Self-hosted, no vendor lock-in, no per-MAU cost, and no third-party processor holding minors' data |
| UI | React 19, **Tailwind CSS**, Radix primitives | Accessible primitives without a heavy component library |
| i18n | **next-intl**, Armenian default | Armenian-first from day one |
| Testing | **Vitest** (unit/integration), **Testing Library** (component), **Playwright** (E2E) | |
| CI/CD | **GitHub Actions** | |
| Hosting (app) | **Vercel** (hobby → pro) | Zero-ops, preview deployments per PR — which is a *teaching* asset as much as a technical one |
| Hosting (DB) | **Neon** (serverless Postgres, branching) | Free tier, and DB branching per preview deploy is genuinely useful |
| Object storage | **Cloudflare R2** (Post-MVP, for diagrams) | No egress fees |
| Errors | **Sentry** free tier | |
| Analytics | **Plausible** or self-hosted **Umami** | Cookieless, privacy-first — non-negotiable given minors |
| Email | **Resend** | Magic links and the occasional transactional mail |
| Local dev | **Docker Compose** (Postgres + MailHog) | Postgres in Docker, app on the host — fastest inner loop |

## 11.3 Backend: Next.js full-stack vs. NestJS vs. a separate service

| Dimension | Next.js full-stack | NestJS + separate Next frontend | Spring Boot + Next frontend |
|---|---|---|---|
| Deployables to operate | **1** | 2 | 2 |
| CI pipelines | **1** | 2 | 2 |
| Type sharing | **Automatic** | Manual (codegen or shared package) | Manual, cross-language |
| Team familiarity | High (Dev A), moderate (Dev B) | High | **Highest for Dev A** (Java/Spring background) |
| Teaching value for Dev B | High — one mental model | Medium — but teaches service boundaries | Low — two languages at once |
| Structured backend architecture | Requires **discipline** (nothing enforces layering) | **Enforced** by DI and modules | Enforced |
| Long-running jobs | Awkward — needs a separate worker | Natural | Natural |
| Cost | One free-tier host | Two hosts | Two hosts, heavier runtime |

**Decision: Next.js full-stack.** The deciding factor is not raw capability — all three work — it is that a two-person side-project team pays the operational cost of every extra deployable *every single week*, forever, and gains nothing at this scale.

**The honest caveat, and how to handle it:** Next.js gives you no architectural guardrails. It is entirely possible to end up with database queries inside React components and business logic smeared across route handlers. This is where Dev A's Spring background should be deliberately imported:

```
src/
  app/                       # Next.js routes — THIN. HTTP/JSX only.
  server/
    modules/
      exam/
        exam.service.ts      # orchestration (the "@Service" layer)
        exam.repository.ts   # all Prisma access lives here, nowhere else
        exam.generator.ts    # PURE: (pool, blueprint, seed) -> selection
        exam.scoring.ts      # PURE: (items, answers, config) -> result
        exam.schema.ts       # Zod contracts
      content/
      identity/
      analytics/
    db/                      # Prisma client, transaction helper
  lib/                       # framework-agnostic utilities
  components/
```

**Two rules enforced in code review and by lint:**
1. No Prisma import outside `*.repository.ts`.
2. `exam.generator.ts` and `exam.scoring.ts` import nothing from `server/db` — they are pure functions taking data in and returning data out. This is what makes the most business-critical logic in the product exhaustively unit-testable without a database.

Write this as **ADR-002** so the constraint is a decision with reasoning, not a preference someone can drift away from.

**When to revisit:** if AI-assisted ingestion arrives (long-running, minutes per PDF), add **one** background worker — a small Node process with a Postgres-backed queue (pg-boss). That is one extra deployable with a clear justification. It is still not microservices.

## 11.4 System context

```mermaid
flowchart TB
    subgraph Users
        S[Pupil - mobile browser]
        E[Content editor - spreadsheet]
        A[Admin - Dev A]
    end

    subgraph Vercel
        APP[Next.js application<br/>SSR + API route handlers]
    end

    subgraph Data
        PG[(Neon PostgreSQL)]
        R2[(Cloudflare R2<br/>images - Post-MVP)]
    end

    subgraph External
        RS[Resend - email]
        SN[Sentry - errors]
        PL[Plausible - analytics]
    end

    subgraph LocalOps
        CLI[Content importer CLI<br/>run from a developer machine]
    end

    S -->|HTTPS| APP
    A -->|HTTPS /admin| APP
    E -->|CSV| CLI
    CLI -->|direct connection| PG
    APP --> PG
    APP --> R2
    APP --> RS
    APP --> SN
    S -.->|cookieless events| PL
```

Note the CLI connects **directly** to the database and runs from a developer machine. That is a deliberate simplification for the MVP: no upload endpoint, no admin auth surface, no file-handling vulnerability. It also means content operations require a developer, which is an acceptable trade for the first months and the trigger to build the admin console when it stops being acceptable.

## 11.5 Request flow — starting and taking an exam

```mermaid
sequenceDiagram
    participant P as Pupil browser
    participant N as Next.js
    participant G as ExamGenerator (pure)
    participant DB as PostgreSQL

    P->>N: POST /api/exams {templateId}
    N->>DB: load template + blueprint rules
    N->>DB: load eligible question pool (published + licensed)
    N->>DB: load pupil's recent question exposure
    N->>G: generate(pool, rules, exposure, seed)
    G-->>N: ordered selection + option orders + relaxation notes
    N->>DB: TX: insert ExamAttempt + ExamAttemptItem[] with snapshots
    N-->>P: attemptId

    P->>N: POST /api/attempts/:id/start
    N->>DB: set started_at, deadline_at, status=IN_PROGRESS
    N-->>P: items (WITHOUT correctness) + deadlineAt

    loop each answer
        P->>N: PUT /api/attempts/:id/items/:ordinal
        N->>DB: upsert StudentAnswer (idempotent)
        N-->>P: 204 + serverTime (client re-syncs timer)
    end

    P->>N: POST /api/attempts/:id/submit
    N->>DB: load items + answers
    N->>N: score(items, answers, config) [pure]
    N->>DB: TX: insert AttemptResult + TopicScore[], status=SCORED
    N-->>P: result
```

## 11.6 Deployment topology

```mermaid
flowchart LR
    subgraph GitHub
        MAIN[main branch]
        PR[Pull request]
    end
    subgraph CI[GitHub Actions]
        L[lint + typecheck]
        U[unit + integration tests]
        E2E[Playwright E2E]
    end
    subgraph Envs
        PREV[Preview deploy<br/>per PR + Neon DB branch]
        STG[STAGING<br/>staging.domain<br/>Neon staging branch]
        PROD[PRODUCTION<br/>domain<br/>Neon primary]
    end

    PR --> L --> U --> E2E
    PR --> PREV
    E2E -->|green + approved| MAIN
    MAIN -->|auto| STG
    STG -->|manual promote + tag| PROD
```

## 11.7 Non-functional targets (MVP)

| Attribute | Target | Measured how |
|---|---|---|
| p95 page load, 3G-class from Yerevan | < 2.5 s | Synthetic check + real-user timing |
| p95 API response | < 300 ms | Vercel/Sentry |
| Exam generation | < 1 s for 60 questions | Load test with a 5k-question pool |
| Availability | 99% (best-effort; it's a side project) | Uptime monitor |
| RPO / RTO | 24 h / 4 h | Neon PITR + a documented restore drill |
| Concurrent exam-takers | 300 sustained | Load test before public beta |
| Accessibility | WCAG 2.1 AA on the exam flow | axe in CI + manual keyboard pass |

The load test is worth doing once, before public beta, in exam season. It is not worth doing every sprint.

---

# 12. Database / Data Model

## 12.1 Schema highlights (illustrative DDL — final form lives in Prisma migrations)

```sql
-- Identity: minimal PII by design
CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          citext UNIQUE NOT NULL,
  email_verified_at timestamptz,
  locale         text NOT NULL DEFAULT 'hy',
  created_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz
);
-- No name, no birth date, no school, no phone. See section 22.

CREATE TABLE topics (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id    uuid NOT NULL REFERENCES subjects(id),
  parent_id     uuid REFERENCES topics(id),
  code          text NOT NULL,
  name_hy       text NOT NULL,
  sort_order    int NOT NULL DEFAULT 0,
  UNIQUE (subject_id, code)
);

CREATE TYPE question_status AS ENUM
  ('DRAFT','NEEDS_REVIEW','VERIFIED','PUBLISHED','REJECTED','RETIRED');

CREATE TABLE questions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id         uuid NOT NULL REFERENCES subjects(id),
  primary_topic_id   uuid NOT NULL REFERENCES topics(id),
  type               question_type NOT NULL,
  status             question_status NOT NULL DEFAULT 'DRAFT',
  difficulty         difficulty_level NOT NULL DEFAULT 'UNKNOWN',
  current_version_id uuid,
  batch_id           uuid REFERENCES ingestion_batches(id),
  duplicate_of_id    uuid REFERENCES questions(id),
  content_hash       text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);

-- The pool query is THE hot path; index for it explicitly.
CREATE INDEX idx_questions_pool
  ON questions (subject_id, status, primary_topic_id, difficulty)
  WHERE status = 'PUBLISHED';

CREATE INDEX idx_questions_hash ON questions (content_hash);

CREATE TABLE question_versions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id  uuid NOT NULL REFERENCES questions(id),
  version      int  NOT NULL,
  stem         text NOT NULL,
  explanation  text,
  payload      jsonb NOT NULL DEFAULT '{}',
  order_locked boolean NOT NULL DEFAULT false,
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (question_id, version)
);
-- Immutable: enforced by a trigger that rejects UPDATE.

CREATE TABLE exam_attempts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid REFERENCES users(id),   -- nullable: anonymous start
  template_id        uuid NOT NULL REFERENCES exam_templates(id),
  status             attempt_status NOT NULL DEFAULT 'GENERATED',
  seed               bigint NOT NULL,
  generator_version  text   NOT NULL,
  template_snapshot  jsonb  NOT NULL,
  generation_notes   jsonb  NOT NULL DEFAULT '[]',
  started_at         timestamptz,
  deadline_at        timestamptz,
  submitted_at       timestamptz
);

CREATE INDEX idx_attempts_user_recent ON exam_attempts (user_id, submitted_at DESC);
-- Finds expired attempts for the auto-submit job:
CREATE INDEX idx_attempts_expiry ON exam_attempts (deadline_at)
  WHERE status = 'IN_PROGRESS';

CREATE TABLE exam_attempt_items (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id          uuid NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  ordinal             int  NOT NULL,
  question_id         uuid NOT NULL REFERENCES questions(id),
  question_version_id uuid NOT NULL REFERENCES question_versions(id),
  presented_snapshot  jsonb NOT NULL,   -- exactly what was rendered
  option_order        int[] NOT NULL,
  UNIQUE (attempt_id, ordinal),
  UNIQUE (attempt_id, question_id)      -- no duplicate question in one exam
);

CREATE TABLE student_answers (
  attempt_item_id uuid PRIMARY KEY REFERENCES exam_attempt_items(id) ON DELETE CASCADE,
  response        jsonb NOT NULL,
  flagged         boolean NOT NULL DEFAULT false,
  time_spent_ms   int,
  answered_at     timestamptz NOT NULL DEFAULT now()
);
-- PK on attempt_item_id makes the save endpoint a trivially idempotent upsert.
```

## 12.2 Data-integrity rules worth enforcing in the database, not just the app

1. `UNIQUE (attempt_id, question_id)` — the same question can never appear twice in one exam. Cheaper than trusting the generator.
2. `UNIQUE (attempt_id, ordinal)` — deterministic ordering.
3. Trigger rejecting `UPDATE` on `question_versions` — immutability of presented content.
4. Partial index on `status = 'PUBLISHED'` — the pool query is the only query that matters for performance.
5. `CHECK` constraint: single-choice questions have exactly one option with `is_correct = true`. (Implemented as a deferred constraint trigger or an importer-level invariant with a nightly consistency job — Postgres cannot express this as a simple CHECK.)
6. `ON DELETE CASCADE` from attempt → items → answers, so account deletion is a bounded operation.

## 12.3 Migration discipline

- **Prisma Migrate**, migrations committed, never edited after merge.
- **Expand/contract for every breaking change**: add nullable column → backfill → dual-write → switch reads → drop old. Enforced by a rule that no migration may drop a column in the same PR that stops writing to it. This is a genuinely valuable lesson for Dev B and cheap to practise now.
- Every migration is applied to staging automatically and to production manually, in the same deploy.
- Seed data (subjects, the topic taxonomy, exam templates) lives in versioned seed scripts, not in migrations.

## 12.4 Backups and recovery

- Neon point-in-time recovery covers routine failures.
- **Weekly `pg_dump` to independent storage** — vendor-independent, because "our database provider deleted our project" is a real failure mode for free tiers.
- **A restore drill is a scheduled ticket before private beta.** An untested backup is not a backup. This is worth doing as a joint exercise: Dev B runs it, Dev A watches.

---

# 13. GitHub Strategy

## 13.1 Monorepo — decided

**One repository: `armexam` (or the eventual product name).**

For two people shipping a single Next.js application, multiple repositories create cross-repo PRs, version coordination, duplicated CI, and no benefit whatsoever. Even the content importer belongs in the same repo — it shares the Prisma schema and Zod validators, and splitting it would immediately require publishing an internal package.

```
armexam/
├── .github/
│   ├── workflows/{ci.yml,e2e.yml,deploy-staging.yml,codeql.yml}
│   ├── PULL_REQUEST_TEMPLATE.md
│   ├── ISSUE_TEMPLATE/{bug.yml,chore.yml}
│   └── dependabot.yml
├── docs/
│   ├── adr/            # ADRs live in the repo AND are linked from Confluence
│   └── runbooks/
├── prisma/{schema.prisma,migrations/,seed.ts}
├── src/
│   ├── app/            # routes (thin)
│   ├── server/modules/{exam,content,identity,analytics}
│   ├── components/
│   ├── lib/
│   └── messages/       # hy.json, en.json
├── scripts/            # content importer CLI, ops scripts
├── tests/{unit,integration,e2e,fixtures}
├── docker-compose.yml
├── CONTRIBUTING.md
└── README.md
```

**ADRs live in `docs/adr/` in Git**, with Confluence linking to them. Reasoning: ADRs are reviewed in the same PR as the code they justify, they version with the code, and they cannot silently drift. Confluence is the index and the human-readable home; Git is the source of truth. (State this explicitly as **ADR-001** so it is a decision, not an accident.)

## 13.2 Branching — trunk-based with short-lived branches

`main` is always deployable. No `develop` branch, no GitFlow. GitFlow's release branches exist to coordinate many teams around infrequent releases; you are two people deploying continuously, and adopting it would teach Dev B a pattern most modern teams have abandoned.

```
main
 ├── feature/EDU-42-exam-generator
 ├── fix/EDU-88-timer-drift
 ├── chore/EDU-12-ci-pipeline
 └── docs/EDU-7-adr-002-layering
```

**Rules:** branch from `main`; live at most 2–3 days; rebase on `main` before requesting review; delete on merge; **squash merge** so `main`'s history is one commit per ticket.

## 13.3 Commit convention

Conventional Commits with the Jira key:

```
<type>(<scope>): EDU-123 <imperative summary>

<why — not what; the diff shows what>

Refs: EDU-123
```

Types: `feat`, `fix`, `chore`, `docs`, `test`, `refactor`, `perf`, `ci`, `build`.

```
feat(exam): EDU-42 add seeded stratified question selection

Blueprint rules can now be unsatisfiable with a small pool, so the
generator applies a deterministic relaxation ladder and records every
relaxation on the attempt for later diagnosis.

Refs: EDU-42
```

Enforced by **commitlint** in a Husky `commit-msg` hook plus a CI check on the PR title. Automating this is worth it — it removes an entire category of nagging code-review comment, which matters when the reviewer is also the tech lead and the PO.

## 13.4 Pull request process

```mermaid
flowchart LR
    A[Ticket: Ready for Development] --> B[Create branch from main]
    B --> C[Implement + tests]
    C --> D[Open Draft PR early]
    D --> E[CI: lint, typecheck, unit, integration, build]
    E --> F[Preview deploy + Neon DB branch]
    F --> G[Mark Ready for Review]
    G --> H[Reviewer: code + preview walkthrough]
    H -->|changes requested| C
    H -->|approved| I[E2E suite on preview]
    I --> J[Squash merge to main]
    J --> K[Auto-deploy to STAGING]
    K --> L[Ticket: Verify]
```

**Opening a draft PR on day one of the work** is a small habit with outsized value for a mentoring relationship: Dev A can see the direction early and correct a wrong approach after two hours instead of after two days.

### PR template

```markdown
## Ticket
EDU-___

## What & why
<!-- What changed and the reasoning. The diff shows the "what"; explain the "why". -->

## How to test
1.
2.

## Screenshots / recording
<!-- Required for any UI change. Mobile viewport, please. -->

## Checklist
- [ ] Acceptance criteria in the ticket are all met
- [ ] Tests added or updated (unit for logic, E2E for a user-visible flow)
- [ ] No Prisma import outside a *.repository.ts
- [ ] Migration is expand/contract safe and reversible
- [ ] No secrets, keys, or personal data in code, logs, or fixtures
- [ ] No new PII field without a note in the privacy register
- [ ] Armenian strings go through i18n, not hardcoded
- [ ] Works at 375px width
- [ ] Docs/ADR updated if a decision was made

## Risk
<!-- Low / Medium / High + rollback plan if High -->
```

### Review rules for a two-person team

- **Every change is reviewed.** Including Dev A's — Dev B reviewing senior code is one of the fastest ways to learn a codebase, and it catches real bugs.
- **Review within one working day.** A side project dies of stale PRs; this is the single most important process SLA here.
- Maximum ~400 lines changed per PR. Bigger means split the ticket.
- Reviewers use conventional comment prefixes so intent is unambiguous: `blocking:`, `suggestion:`, `question:`, `nit:`, `praise:`. **`praise:` is not decoration** — a junior developer who only ever receives criticism stops opening PRs early, which destroys the fast-feedback loop above.
- Emergency exception: Dev A may self-merge a production hotfix, and must open a retrospective PR/ticket within 24 hours.

### Branch protection on `main`
- Require PR, 1 approval, conversation resolution.
- Require status checks: `lint`, `typecheck`, `test`, `build`, `e2e`.
- Require branches up to date before merging.
- No force push, no deletion, linear history.
- Admin bypass **enabled but audited** — with two people and a production incident at 23:00, an absolute block is theatre; logging the bypass and reviewing it at retro is real.

## 13.5 GitHub Actions

| Workflow | Trigger | Jobs |
|---|---|---|
| `ci.yml` | PR, push to main | install (cached) → lint (ESLint) → format check (Prettier) → typecheck (`tsc --noEmit`) → unit+integration (Vitest, Postgres service container) → build |
| `e2e.yml` | PR marked ready, push to main | Playwright against the preview deployment; artifacts on failure (trace, video, screenshots) |
| `deploy-staging.yml` | push to main | Prisma migrate deploy → Vercel deploy → smoke test |
| `codeql.yml` | PR + weekly | CodeQL for JS/TS |
| `dependabot.yml` | weekly | grouped minor/patch updates; security updates immediate |

Also enabled: **secret scanning + push protection** (free on public repos, worth the paid tier on private) and `pnpm audit --audit-level=high` in CI.

**Target: full CI under 5 minutes.** Beyond that, people stop waiting for it and start merging on hope.

---

# 14. Jira Configuration

## 14.1 Framework: Scrum, 2-week sprints

**Scrum over Kanban**, despite Kanban being the more common recommendation for tiny teams. The reasoning is that one of the project's stated objectives is *teaching how professional teams operate*, and Scrum's cadence — planning, a committed goal, review, retrospective — is what Dev B will encounter in employment. Kanban's continuous flow is more efficient here but teaches less, and a side project with no external deadline benefits from the artificial rhythm that a sprint boundary imposes.

**Two weeks, not one.** At ~20 person-hours per week combined, a one-week sprint holds roughly 20 hours of work — barely one meaningful story — and the ceremony overhead becomes a large fraction of capacity. Two weeks gives ~40 person-hours, which is a genuine increment.

**Concession to reality:** if two consecutive sprints fail to complete their goal because life intervened, switch to Kanban with WIP limits and stop pretending. Say this out loud at the start so it is a planned adaptation, not a failure.

| Setting | Value |
|---|---|
| Project key | `EDU` |
| Board | Scrum, single board |
| Sprint length | 2 weeks, starting Monday |
| Sprint capacity | Sprint 0: 8 SP; then calibrate to actual velocity |
| Backlog refinement | Weekly, 30 min |

## 14.2 Issue hierarchy — deliberately shallow

```
Epic
 └── Story  |  Task  |  Bug
      └── Sub-task   (only when a single item exceeds ~1 day)
```

**No Initiatives.** With 12 epics and one product, an initiative layer is pure ceremony. Add it only if you later run genuinely parallel programmes (e.g. "B2B for tutors" alongside "grades 5–11 expansion").

| Type | Use for |
|---|---|
| **Epic** | A user-meaningful capability spanning several sprints |
| **Story** | User-visible value. Has a user-story sentence and AC |
| **Task** | Necessary work with no direct user value (CI, migrations, tooling). Still has AC |
| **Bug** | Defect against expected behaviour. Has steps to reproduce |
| **Sub-task** | Breakdown of one item; never estimated separately |
| **Spike** *(Task with label `spike`)* | Time-boxed research with a written outcome. **Must have a hard time-box and produce a document, not code** |

Spikes matter disproportionately here because of the volume of `[RESEARCH]` items in §2.2. A spike whose output is "we now know the official scoring rules" is as valuable as any feature.

## 14.3 Workflow

```mermaid
stateDiagram-v2
    [*] --> Backlog
    Backlog --> Ready: meets Definition of Ready
    Ready --> InProgress: dev pulls it, branch created
    InProgress --> InReview: PR opened, CI green
    InReview --> InProgress: changes requested
    InReview --> Verify: approved and merged, deployed to STAGING
    Verify --> InProgress: verification failed
    Verify --> Done: meets Definition of Done
    Backlog --> Wont: descoped
    Ready --> Backlog: blocked or deprioritised
    Done --> [*]
```

| Status | Meaning | Entry rule | Exit rule | WIP limit |
|---|---|---|---|---|
| **Backlog** | Not ready | Anyone creates | Passes DoR at refinement | — |
| **Ready for Development** | Fully specified, estimated | DoR met, in the sprint | A dev pulls it | ~1 sprint's worth |
| **In Progress** | Being built | Branch exists, assignee set | PR open, CI green | **1 per person** |
| **In Review** | PR open | PR links the ticket | Approved + merged | 2 total |
| **Verify** | On staging, awaiting check | Deployed to staging | AC verified on staging | 3 total |
| **Done** | Complete | DoD met | — | — |
| **Won't Do** | Descoped, with a reason | — | — | — |

**Transition rules that must be enforced (Jira automation, not honour system):**
- `Backlog → Ready` is only permitted at refinement, and only by the PO role.
- `In Progress` requires an assignee; Jira automation sets it when a branch named `*EDU-nnn*` is created.
- `In Progress → In Review` is set automatically when a PR referencing the key is opened.
- `In Review → Verify` is set automatically on merge to `main`.
- **`Verify → Done` is manual and must be done by someone other than the implementer.** This is the single most important rule for the teaching objective — it makes "done" mean *verified by another human*, which is the habit most junior developers lack.
- Anything in `Verify` for more than 3 days gets flagged at standup.

**Definition of "blocked":** a `Blocked` flag plus a mandatory comment naming what is blocking and who owns unblocking it. Not a status — statuses that fork the workflow make the board harder to read.

## 14.4 Estimation

**Story points, Fibonacci: 1, 2, 3, 5, 8, 13.**

For a two-person team where one is learning, the standard "points are not time" doctrine causes more confusion than it prevents. Use a **calibration anchor** instead:

> **1 point ≈ 2–3 hours of focused work for the person most likely to do it, including tests and review response.**

The anchor is a shared reference, not a conversion rate — a 5 is *not* required to be 12.5 hours. Points still capture uncertainty and complexity, and re-estimating after two sprints of real velocity is expected.

| Points | Shape |
|---|---|
| 1 | Trivial, well-understood, under half a day |
| 2 | Small, one file or one component |
| 3 | A normal story: a slice with tests |
| 5 | Substantial; some unknowns |
| 8 | Large; should probably be split |
| 13 | **Too big — split it, or spike it first.** Never bring a 13 into a sprint |

**Estimate together, always.** Dev B estimating alone learns nothing; Dev A estimating alone means Dev B commits to someone else's guess. Divergence in estimates is the most useful conversation of the whole refinement session.

## 14.5 Components, labels, priorities, versions

**Components** (one per ticket, drives ownership and reporting): `frontend`, `exam-engine`, `content-pipeline`, `identity`, `analytics`, `infrastructure`, `docs`.

**Labels** (many per ticket): `mvp`, `post-mvp`, `future`, `spike`, `tech-debt`, `security`, `privacy`, `legal-blocker`, `learning` (chosen deliberately as a teaching vehicle for Dev B), `content-ops`, `good-first-issue`.

**Priorities:**

| Priority | Meaning | Response |
|---|---|---|
| **Highest** | Production broken, data loss, legal exposure | Drop everything |
| **High** | Blocks the sprint goal or another person | This sprint |
| **Medium** | Normal sprint work | Default |
| **Low** | Nice to have | When convenient |
| **Lowest** | Someday | May never be done, and that's fine |

**Versions / releases:**

| Version | Contents | Target |
|---|---|---|
| `v0.1.0-alpha` | Full exam loop, 100 seed questions, staging only | End of Sprint 4 |
| `v0.2.0-alpha` | Content volume, review workflow, privacy | End of Sprint 6 |
| `v1.0.0-beta` | Private beta with real pupils, 500 questions | End of Sprint 7 |
| `v1.1.0` | Practice mode | Post-MVP |
| `v1.2.0` | Second subject + KaTeX | Post-MVP |

## 14.6 Definition of Ready

A ticket may enter **Ready for Development** only when **all** are true:

1. **Title** follows the convention and is understandable without opening it.
2. **User story** present (for Stories): *As a `<persona>`, I want `<capability>`, so that `<outcome>`*.
3. **Acceptance criteria** are written, testable, and unambiguous — Given/When/Then where it fits. "It works well" is not AC.
4. **Estimated** by both developers, and the estimate is ≤ 8 points.
5. **Dependencies** identified and either resolved or explicitly sequenced.
6. **Component and MVP-class label** assigned.
7. **Design/UX** attached where the ticket changes the UI — a wireframe or a reference screen, not necessarily Figma.
8. **Technical approach agreed** in one or two sentences in the ticket, for anything non-obvious. This is not a design document; it is the sentence that stops Dev B spending four hours on an approach Dev A would have rejected in four minutes.
9. **No open `[RESEARCH]` question** blocks the work — if there is one, a spike comes first.
10. **Small enough** to finish within one sprint with room to spare.

## 14.7 Definition of Done

A ticket may move to **Done** only when **all** are true:

1. All acceptance criteria demonstrably met **on STAGING**, not on a local machine.
2. Code merged to `main` via an approved PR.
3. CI fully green (lint, typecheck, unit, integration, build, E2E).
4. **Tests exist**: unit tests for business logic; an E2E test for any new user-visible flow; a regression test for any bug fix that fails before the fix and passes after.
5. No new high or critical vulnerability introduced (`pnpm audit`, CodeQL).
6. **Verified by the person who did not implement it.**
7. Documentation updated where behaviour or setup changed; an ADR written if an architectural decision was made.
8. Any new user-facing string is translated (Armenian).
9. Any new personal-data field is recorded in the privacy register with a justification.
10. Feature is behind a flag or safely inert if it is incomplete but merged.
11. No known defect knowingly left behind. If a defect is accepted, it is filed as a Bug and linked, not left in a comment.
12. The Jira ticket has its actual outcome noted where it differed from the plan — this is what makes retrospectives evidence-based rather than vibes-based.

---

# 15. Jira Epics

| Key | Epic | Class | Target |
|---|---|---|---|
| EDU-1 | Foundations & Developer Tooling | MVP | Sprint 0 |
| EDU-2 | Content Domain Model & Question Bank | MVP | Sprint 1 |
| EDU-3 | Content Ingestion & Verification Pipeline | MVP | Sprints 1–5 |
| EDU-4 | Identity & Accounts | MVP | Sprint 1–2 |
| EDU-5 | Exam Generation Engine | MVP | Sprints 2–3 |
| EDU-6 | Exam Taking Experience | MVP | Sprints 2–4 |
| EDU-7 | Scoring, Results & Review | MVP | Sprint 3–4 |
| EDU-8 | Platform Operations (CI/CD, Environments, Monitoring) | MVP | Sprints 0–6 |
| EDU-9 | Privacy, Security & Legal Compliance | MVP (gate) | Sprints 1–7 |
| EDU-10 | Product Analytics & Instrumentation | MVP | Sprint 6 |
| EDU-11 | Practice Mode & Weak-Topic Targeting | Post-MVP | v1.1 |
| EDU-12 | Content Operations Console | Post-MVP | v1.2 |

---

### EDU-1 — Foundations & Developer Tooling
- **Objective:** A working repository, local environment, CI pipeline and deployment path that both developers can use on day one.
- **Business value:** Nothing ships without it, and it is the highest-density teaching material in the project — Dev B learns the professional toolchain before touching product code.
- **Class:** MVP · **Success:** a new machine goes from clone to running app in under 20 minutes following the README alone.

### EDU-2 — Content Domain Model & Question Bank
- **Objective:** Model subjects, the syllabus topic taxonomy, books/editions/volumes/chapters, questions with versioning, and full source traceability.
- **Business value:** The data model is the hardest thing to change later; every analytics and legal capability depends on getting traceability and the topic/chapter separation right.
- **Class:** MVP · **Success:** a question can be traced to book, edition, part, chapter, page and original number, and to a canonical syllabus topic independent of any book.

### EDU-3 — Content Ingestion & Verification Pipeline
- **Objective:** Move questions from source material into published, verified content — spreadsheet template, validating importer, automated quality checks, human review, publication gate.
- **Business value:** Content is the critical path and the product's credibility. A single wrong answer key destroys trust faster than any outage.
- **Class:** MVP · **Success:** 500 questions published, each reviewed by a second person, zero known incorrect keys.

### EDU-4 — Identity & Accounts
- **Objective:** Minimal-friction, minimal-data authentication with account deletion.
- **Business value:** Required to persist attempts and show progress; the least data collected, the smaller the compliance burden for minors.
- **Class:** MVP · **Success:** a pupil signs in from a phone in under 30 seconds and can delete everything in two taps.

### EDU-5 — Exam Generation Engine
- **Objective:** Blueprint-driven, seeded, stratified randomised exam generation with exposure control and deterministic relaxation.
- **Business value:** The core differentiator. Static PDFs already exist; this does not.
- **Class:** MVP · **Success:** 60-question exams generate in under a second from a 5,000-question pool, never repeat a question within an attempt, and record every relaxation applied.

### EDU-6 — Exam Taking Experience
- **Objective:** A mobile-first, resilient, exam-realistic interface: one question per screen, navigator, flagging, server-authoritative timer, autosave, resume.
- **Business value:** Completion rate is the MVP's primary success metric, and completion rate is mostly a function of this epic.
- **Class:** MVP · **Success:** ≥60% of started exams are completed; a dropped connection loses no answers.

### EDU-7 — Scoring, Results & Review
- **Objective:** Deterministic scoring, per-topic breakdown, full item-by-item review with source citation and explanations.
- **Business value:** This is the half of the loop that creates the "coach" experience and the reason to come back.
- **Class:** MVP · **Success:** a pupil can name their weakest topic after one exam without being told.

### EDU-8 — Platform Operations
- **Objective:** Staging and production environments, automated deployment, migrations, error tracking, uptime monitoring, backups with a tested restore.
- **Business value:** Protects the content asset and teaches operational responsibility — the discipline most self-taught developers lack.
- **Class:** MVP · **Success:** a restore drill completes successfully and is documented.

### EDU-9 — Privacy, Security & Legal Compliance
- **Objective:** Data minimisation, secure authentication and authorisation, privacy notice, account deletion, and — critically — resolution of content licensing before publication.
- **Business value:** **This epic can stop the project.** Its legal spikes must start in Sprint 1, not Sprint 6.
- **Class:** MVP (gate) · **Success:** written legal clearance for every published question and a privacy notice reviewed by counsel.

### EDU-10 — Product Analytics & Instrumentation
- **Objective:** Privacy-conscious, cookieless measurement of the funnel and the MVP success criteria.
- **Business value:** Without it you cannot tell whether the hypothesis was validated, which was the entire point of the MVP.
- **Class:** MVP · **Success:** the §5.4 exit criteria can be answered from a dashboard.

### EDU-11 — Practice Mode & Weak-Topic Targeting
- **Objective:** Untimed practice with immediate feedback, filtered by topic/chapter/difficulty, plus generation of sessions targeting a pupil's measured weaknesses.
- **Business value:** Delivers the full product promise and is the most likely driver of retention and willingness to pay.
- **Class:** Post-MVP · **Success:** measured improvement in exam-mode topic scores after targeted practice.

### EDU-12 — Content Operations Console
- **Objective:** A web console for editors: CRUD, review queue, bulk operations, issue triage.
- **Business value:** Removes the developer from the content loop, which is the constraint on scaling content.
- **Class:** Post-MVP · **Success:** a non-technical editor publishes a batch without a developer.

---

# 16. Initial Jira Backlog

Format: **Key — Title** · Type · Class · Component · Priority · Points · Sprint · Depends on.

## Sprint 0 — Foundations (target 8 SP; deliberately under-committed while calibrating)

**EDU-13 — Initialise monorepo with Next.js, TypeScript strict mode and Tailwind**
- Task · MVP · `infrastructure` · Highest · **3 SP** · Sprint 0 · deps: —
- *As a developer, I want a working project skeleton, so that we can build features rather than configuration.*
- **Description:** Create the `armexam` repo with the structure in §13.1. Next.js App Router, TypeScript `strict: true`, Tailwind, path aliases, ESLint + Prettier.
- **AC:**
  - Given a clean clone, when I run `pnpm install && pnpm dev`, then the app serves on `localhost:3000`.
  - `pnpm lint`, `pnpm typecheck`, `pnpm format:check` all pass on a fresh clone.
  - `tsc` runs in strict mode with no `any` suppressions in committed code.
  - README documents setup in under 20 minutes.

**EDU-14 — Docker Compose for local PostgreSQL and mail catcher**
- Task · MVP · `infrastructure` · Highest · **2 SP** · Sprint 0 · deps: EDU-13
- **AC:** `docker compose up -d` starts Postgres 16 and MailHog; connection string documented in `.env.example`; data persists across restarts; teardown documented.

**EDU-15 — Prisma setup with initial migration and seed script**
- Task · MVP · `infrastructure` · Highest · **3 SP** · Sprint 0 · deps: EDU-14
- **AC:** Prisma configured against local Postgres; a trivial first migration applies cleanly; `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:reset` scripts exist and are documented; migrations are committed.

**EDU-16 — CI pipeline: lint, typecheck, test, build**
- Task · MVP · `infrastructure` · Highest · **3 SP** · Sprint 0 · deps: EDU-13
- **AC:** `ci.yml` runs on every PR; jobs are lint, typecheck, test, build; a Postgres service container is available to tests; dependency caching is enabled; total runtime under 5 minutes; failing checks block merge.

**EDU-17 — Branch protection, PR template and commit linting**
- Task · MVP · `infrastructure` · High · **2 SP** · Sprint 0 · deps: EDU-16
- **AC:** `main` requires a PR, one approval, passing checks, up-to-date branch, linear history; PR template from §13.4 in place; commitlint enforces Conventional Commits with a Jira key via a Husky hook and a CI title check.

**EDU-18 — Deploy a "hello world" to STAGING via Vercel and Neon**
- Task · MVP · `infrastructure` · High · **3 SP** · Sprint 0 · deps: EDU-15, EDU-16
- **AC:** `staging.<domain>` serves the app; pushes to `main` deploy automatically; Neon staging branch connected; migrations run as part of deploy; secrets are in Vercel/GitHub secrets, never in the repo; a health endpoint returns 200 with DB connectivity.

**EDU-19 — [SPIKE] Copyright and licensing status of Armenian exam content**
- Task (`spike`, `legal-blocker`) · MVP · `docs` · **Highest** · **5 SP** · Sprint 0 · deps: —
- **Description:** Time-boxed to 10 hours. Investigate rights in ATC-published past papers, commercial շտեմարան volumes, publisher and ATC licensing routes, site terms of use, and the commercial-vs-educational distinction. Identify and contact qualified Armenian IP counsel.
- **AC:** A Confluence page answers R1–R5 or documents exactly why each remains open; a recommended MVP content source is named; a lawyer is identified with an engagement cost; a go/no-go recommendation is recorded.
- **Note:** *Highest priority in the entire backlog. Everything downstream is speculative until this closes.*

**EDU-20 — [SPIKE] Official exam structure, syllabus taxonomy and scoring rules**
- Task (`spike`) · MVP · `docs` · Highest · **5 SP** · Sprint 0 · deps: —
- **Description:** Time-boxed to 8 hours. Establish R6–R11: question counts, durations, section structure, scoring including any negative marking, published syllabus topics per subject, exam calendar, and whether the exam is now computer-based.
- **AC:** Confluence page per subject; a machine-readable topic taxonomy for the chosen MVP subject (CSV); a default `scoring_config`; each item cited to a source or explicitly marked unverified.

## Sprint 1 — Domain model, identity, content skeleton (target 12 SP)

**EDU-21 — Implement core content schema: subjects, topics, books, editions, volumes, chapters**
- Story · MVP · `content-pipeline` · Highest · **5 SP** · Sprint 1 · deps: EDU-15, EDU-20
- *As a content editor, I want questions traceable to their exact source and to a canonical syllabus topic, so that citation and cross-book analytics both work.*
- **AC:** Migration creates all entities from §8.3 with the constraints in §12.2; the topic tree is self-referencing and supports at least 3 levels; `BookEdition.licence_status` exists and defaults to `UNKNOWN`; seed script loads the MVP subject and its full topic taxonomy from EDU-20; an ERD is generated into `docs/`.

**EDU-22 — Implement question, question-version and answer-option schema**
- Story · MVP · `content-pipeline` · Highest · **5 SP** · Sprint 1 · deps: EDU-21
- **AC:** `questions`/`question_versions`/`answer_options` created per §12.1; the status enum includes `RETIRED`; an update trigger makes `question_versions` immutable; the partial pool index exists; `content_hash` is unique-indexed; the `QuestionTypeRegistry` exists in code with `SINGLE_CHOICE` registered and a Zod payload schema.

**EDU-23 — Email magic-link authentication**
- Story · MVP · `identity` · Highest · **5 SP** · Sprint 1 · deps: EDU-18
- *As a pupil, I want to sign in with just my email, so that I don't have to invent and remember another password.*
- **AC:** Auth.js configured with the email provider and Resend; a pupil enters an email, receives a link, and is signed in; links expire in 15 minutes and are single-use; sessions are httpOnly, secure, sameSite; sign-out works; rate-limited to 5 requests per email per hour; **no personal data beyond email is collected**.

**EDU-24 — CSV importer CLI with schema validation (dry-run)**
- Story · MVP · `content-pipeline` · High · **5 SP** · Sprint 1 · deps: EDU-22
- *As a content editor, I want my spreadsheet checked before anything is imported, so that I fix mistakes in one pass instead of discovering them later.*
- **AC:** `pnpm content:import <file> --dry-run` validates every column per §10.4; errors report row number, column and reason; the batch fails atomically on any error; the spreadsheet template is committed to `docs/`; unit tests cover each validation rule with a fixture.

**EDU-25 — ADR-001 through ADR-004 written and merged**
- Task · MVP · `docs` · High · **2 SP** · Sprint 1 · deps: EDU-13
- **AC:** ADRs 001–004 (see §18) exist in `docs/adr/` in the standard format, are linked from Confluence, and were reviewed in a PR.

**EDU-26 — [SPIKE] Privacy obligations for a service used by minors**
- Task (`spike`, `privacy`, `legal-blocker`) · MVP · `docs` · High · **3 SP** · Sprint 1 · deps: —
- **AC:** Confluence page addressing R12–R14: age of digital consent in Armenia, parental-consent requirements, whether GDPR applies given EU hosting and EU-established operators, DPA requirements per vendor; open questions listed for counsel; a data inventory (what we collect, why, how long) started.

## Sprint 2 — Exam generation and the first vertical slice (target 13 SP)

**EDU-27 — Exam template and blueprint rule schema plus seed**
- Story · MVP · `exam-engine` · Highest · **3 SP** · Sprint 2 · deps: EDU-22, EDU-20
- **AC:** `exam_templates` and `exam_blueprint_rules` created; `scoring_config` stored as JSONB and validated by Zod; one seeded template for the MVP subject using the values from EDU-20; the template is marked as an approximation where official rules are unverified.

**EDU-28 — Pure exam generator: seeded stratified selection**
- Story · MVP · `exam-engine` · Highest · **8 SP** · Sprint 2 · deps: EDU-27
- *As a pupil, I want each exam to be a different realistic selection of questions, so that practising doesn't degenerate into memorising one paper.*
- **AC:** `generate(pool, rules, exposure, seed)` is a **pure function** with no database or clock access; the same seed and inputs always produce identical output; blueprint counts per topic and difficulty are respected when the pool allows; no question and no `duplicate_of` sibling appears twice; presentation order and option order are seeded shuffles; `order_locked` questions keep option order; unit tests cover ≥90% of this module including the empty-pool and single-question-pool edge cases.

**EDU-29 — Relaxation ladder for insufficient pools**
- Story · MVP · `exam-engine` · High · **5 SP** · Sprint 2 · deps: EDU-28
- **AC:** The ladder in §9.4 is applied in order; each relaxation is recorded in `generation_notes` with the rule affected and the step applied; generation refuses with a typed error only at step 6; unit tests cover each rung; a test proves a 20-question exam can still be generated from a 25-question pool.

**EDU-30 — Persist a generated attempt with presented snapshots**
- Story · MVP · `exam-engine` · Highest · **5 SP** · Sprint 2 · deps: EDU-28
- **AC:** `POST /api/exams` creates `ExamAttempt` plus `ExamAttemptItem` rows in one transaction; each item stores `question_version_id`, `presented_snapshot` and `option_order`; `seed` and `generator_version` are stored; `user_id` may be null; database uniqueness prevents duplicate ordinals or questions; integration test against a real Postgres.

**EDU-31 — Import 50 real questions end-to-end (first content batch)**
- Task · MVP · `content-pipeline` · High · **3 SP** · Sprint 2 · deps: EDU-24, EDU-19
- **AC:** 50 questions from a legally cleared source are transcribed, imported, and reach `DRAFT`; the batch is recorded in `ingestion_batches`; time per question is measured and recorded — **this number drives every content estimate in the plan**.

## Sprint 3 — Taking the exam (target 13 SP)

**EDU-32 — Start attempt endpoint with server-authoritative deadline**
- Story · MVP · `exam-engine` · Highest · **3 SP** · Sprint 3 · deps: EDU-30
- **AC:** `POST /api/attempts/:id/start` sets `started_at`/`deadline_at` server-side and moves status to `IN_PROGRESS`; the response contains items **without any correctness data** (explicit test asserting the correct answer is absent from the payload); starting twice is idempotent; a non-owner receives 403.

**EDU-33 — Exam runner UI: one question per screen, mobile-first**
- Story · MVP · `frontend` · Highest · **8 SP** · Sprint 3 · deps: EDU-32
- *As a pupil, I want to answer questions comfortably on my phone, so that I can practise anywhere.*
- **AC:** One question per screen at 375px; next/previous navigation; a question navigator showing answered/unanswered/flagged; flag-for-review toggle; selected option is visually unambiguous; countdown timer visible and re-synced from server responses; all strings via i18n in Armenian; keyboard navigable; axe reports no critical violations.

**EDU-34 — Idempotent answer saving with offline resilience**
- Story · MVP · `exam-engine` · Highest · **5 SP** · Sprint 3 · deps: EDU-33
- *As a pupil on a bus, I want my answers kept even when my connection drops, so that I don't lose an hour of work.*
- **AC:** `PUT /api/attempts/:id/items/:ordinal` upserts on the primary key; saving the same answer twice is a no-op; failed requests queue client-side and flush on reconnect with a visible unsaved indicator; answers after `deadline_at` + 30s grace are rejected with 409; reloading the page restores full state including flags and remaining time; E2E test simulates offline and reconnect.

## Sprint 4 — Results, review, internal alpha (target 13 SP)

**EDU-35 — Pure scoring function with configurable rules**
- Story · MVP · `exam-engine` · Highest · **5 SP** · Sprint 4 · deps: EDU-34
- **AC:** `score(items, answers, config)` is pure; supports points per question, optional negative marking, and an unanswered penalty; distinguishes unanswered from incorrect in the output; `scoring_version` recorded on the result; unit tests cover all-correct, all-wrong, all-blank, partial, and negative-marking-enabled cases.

**EDU-36 — Submit attempt and persist result with topic breakdown**
- Story · MVP · `exam-engine` · Highest · **5 SP** · Sprint 4 · deps: EDU-35
- **AC:** `POST /submit` scores and writes `AttemptResult` plus `TopicScore` rows in one transaction; a second submit returns the existing result without rescoring; submitting an expired attempt scores what was answered; a nightly job auto-submits attempts past their deadline; integration tests cover all three paths.

**EDU-37 — Results screen with score and per-topic breakdown**
- Story · MVP · `frontend` · Highest · **5 SP** · Sprint 4 · deps: EDU-36
- *As a pupil, I want to see immediately where I lost points, so that I know what to study next.*
- **AC:** Score, percentage, and correct/incorrect/unanswered counts shown; per-topic breakdown sorted weakest-first; the three weakest topics are visually emphasised; clear entry point to the review screen; mobile-first; Armenian strings.

**EDU-38 — Attempt review screen with source citation**
- Story · MVP · `frontend` · Highest · **5 SP** · Sprint 4 · deps: EDU-36
- **AC:** Every question rendered from `presented_snapshot` in the presented option order; the pupil's answer and the correct answer are both marked; explanation shown when present; **source citation shown for every question** (book, edition, part, chapter, page, original number); if the correct answer changed after scoring, a notice is displayed; filter to "incorrect only".

**EDU-39 — Attempt history list**
- Story · MVP · `frontend` · High · **3 SP** · Sprint 4 · deps: EDU-36
- **AC:** Past attempts listed newest-first with date, subject, score and duration; each links to its result and review; paginated with a cursor; empty state invites a first exam.

**EDU-40 — Sentry error tracking and uptime monitoring**
- Task · MVP · `infrastructure` · High · **3 SP** · Sprint 4 · deps: EDU-18
- **AC:** Sentry captures server and client errors on staging and production with release tagging and source maps; **PII scrubbing is configured and verified** (no email addresses or answers in error payloads); an uptime monitor checks the health endpoint every 5 minutes and alerts by email.

## Sprint 5 — Content volume and verification (target 13 SP)

**EDU-41 — Automated content quality checks in the importer**
- Story · MVP · `content-pipeline` · High · **5 SP** · Sprint 5 · deps: EDU-24
- **AC:** Duplicate detection by `content_hash` and trigram similarity; option sanity checks; answer-distribution skew warning; positional-reference detection setting `order_locked`; Armenian encoding validation; length outlier detection; each check unit-tested; the report is human-readable.

**EDU-42 — Content review UI with a two-person approval rule**
- Story · MVP · `content-pipeline` · High · **5 SP** · Sprint 5 · deps: EDU-41
- *As a reviewer, I want to check each question against the source and record my decision, so that no unverified content ever reaches a pupil.*
- **AC:** Editors see a `NEEDS_REVIEW` queue; each question shows stem, options, marked correct answer, explanation and full source reference; approve/reject with a mandatory reason on reject; a `ReviewRecord` is written; **the importer of a batch cannot approve their own questions** — enforced server-side and covered by a test; access restricted to the `EDITOR` role.

**EDU-43 — Publish command gated on verification and licence status**
- Story · MVP · `content-pipeline` · Highest · **3 SP** · Sprint 5 · deps: EDU-42
- **AC:** `pnpm content:publish --batch <id>` publishes only questions with status `VERIFIED` **and** an edition `licence_status` of `CLEARED` or `LICENSED`; anything else is skipped with an explicit reason; a summary is printed; **a test asserts that no code path can set `PUBLISHED` other than this command**; the action is logged with actor and timestamp.

**EDU-44 — Pupil-reported content issues**
- Story · MVP · `content-pipeline` · Medium · **3 SP** · Sprint 5 · deps: EDU-38
- *As a pupil, I want to report a question that looks wrong, so that the platform stays trustworthy.*
- **AC:** A report control on the review screen with a type and free-text description; creates a `ContentIssue`; reported questions are down-weighted in generation; issues appear in the editor queue; rate-limited per user.

**EDU-45 — Reach 300 verified questions**
- Task · MVP · `content-ops` · Highest · **5 SP** · Sprint 5 · deps: EDU-43
- **AC:** ≥300 questions published; every one reviewed by a second person; topic distribution covers the blueprint so no rule is starved; the actual per-question time cost is recorded and the private-beta estimate updated accordingly.

## Sprint 6 — Privacy, analytics, hardening (target 13 SP)

**EDU-46 — Account deletion**
- Story · MVP · `identity` · Highest · **5 SP** · Sprint 6 · deps: EDU-23
- *As a pupil, I want to delete my account and data, so that I stay in control of my information.*
- **AC:** Settings offers deletion with typed confirmation; email, sessions and auth records are irreversibly removed; attempts are anonymised (`user_id` nulled) or deleted per the EDU-26 decision, with no re-identifying link; confirmation email sent; the account cannot sign in afterwards; integration test asserts no residual personal data across all tables.

**EDU-47 — Authorisation guards on every attempt endpoint**
- Story · MVP · `identity` · Highest · **3 SP** · Sprint 6 · deps: EDU-32
- **AC:** Every attempt route verifies ownership; a signed-in user cannot read or modify another user's attempt (403, and the test asserts a 403 rather than a 404 leak of existence); editor and admin routes require the correct role; **a parameterised test iterates over all attempt endpoints** so a new endpoint cannot silently skip the guard.

**EDU-48 — Privacy notice and terms, Armenian and English**
- Task · MVP · `docs`, `privacy` · High · **3 SP** · Sprint 6 · deps: EDU-26
- **AC:** Both documents published and linked from sign-up and footer; describe exactly what is collected, why, retention, and how to delete; written in language a 16-year-old can read; **flagged for legal review before public beta**.

**EDU-49 — Privacy-conscious analytics instrumentation**
- Story · MVP · `analytics` · High · **5 SP** · Sprint 6 · deps: EDU-36
- **AC:** Cookieless analytics installed; the §23 event list is emitted; no personal identifiers or free text in any event; a dashboard answers all six MVP exit criteria; analytics failure never blocks a user action; documented in the privacy notice.

**EDU-50 — Rate limiting on authentication and write endpoints**
- Task · MVP · `identity`, `security` · High · **3 SP** · Sprint 6 · deps: EDU-23
- **AC:** Magic-link requests limited per email and per IP; exam creation limited per user per hour; answer saves limited generously enough not to affect real use; issue reports limited; limits return 429 with `Retry-After`; configurable without a deploy.

## Sprint 7 — Private beta readiness (target 13 SP)

**EDU-51 — Backup and restore drill**
- Task · MVP · `infrastructure` · Highest · **3 SP** · Sprint 7 · deps: EDU-18
- **AC:** Weekly `pg_dump` to independent storage automated; a **restore into a scratch database is performed and verified**; RPO/RTO documented; the runbook is in `docs/runbooks/` and was followed by the person who did not write it.

**EDU-52 — Load test for 300 concurrent exam-takers**
- Task · MVP · `infrastructure` · High · **5 SP** · Sprint 7 · deps: EDU-45
- **AC:** A scripted load test simulates 300 concurrent attempts; p95 API latency under 300ms and exam generation under 1s; database connection limits verified against the Neon plan; results and any tuning recorded in Confluence.

**EDU-53 — Onboarding flow and empty states**
- Story · MVP · `frontend` · High · **5 SP** · Sprint 7 · deps: EDU-39
- *As a first-time visitor, I want to understand what this is and start an exam within a minute, so that I don't leave confused.*
- **AC:** Landing page explains the product in Armenian in under 50 words; a primary "start a mock exam" call to action; exam rules shown before starting; every empty state has a next action; a first-time user reaches question 1 in ≤3 taps.

**EDU-54 — Incident runbook and status communication**
- Task · MVP · `infrastructure` · Medium · **2 SP** · Sprint 7 · deps: EDU-40
- **AC:** Runbook covers severity levels, first response, rollback, and pupil communication (especially for an incident during an in-progress exam); a rollback has been practised on staging.

**EDU-55 — Recruit and onboard 30 private-beta pupils**
- Task · MVP · `content-ops` · Highest · **5 SP** · Sprint 7 · deps: EDU-53
- **AC:** 30 pupils recruited via school/tutor/AUA-alumni channels; each has consent handled per EDU-26; a feedback channel exists; a structured feedback form covers the §5.4 criteria.

## Post-MVP (backlog, not yet sprinted)

**EDU-56 — Practice mode: untimed sessions with immediate feedback** · Story · Post-MVP · `exam-engine` · **8 SP**
**EDU-57 — Topic and chapter filters for practice** · Story · Post-MVP · `frontend` · **5 SP**
**EDU-58 — Weak-topic targeted session generation** · Story · Post-MVP · `exam-engine` · **5 SP**
**EDU-59 — Progress dashboard with score trend over time** · Story · Post-MVP · `analytics` · **8 SP**
**EDU-60 — KaTeX rendering for mathematical notation** · Story · Post-MVP · `frontend` · **5 SP**
**EDU-61 — Image and diagram support with R2 storage** · Story · Post-MVP · `content-pipeline` · **8 SP**
**EDU-62 — Add Mathematics as a second subject** · Epic-sized · Post-MVP · `content-ops` · **13 SP → split**
**EDU-63 — Empirical difficulty from response data (item statistics)** · Story · Post-MVP · `analytics` · **5 SP**
**EDU-64 — AI-assisted PDF extraction with mandatory human review** · Story · Post-MVP · `content-pipeline` · **13 SP → split**
**EDU-65 — Content operations console** · Epic-sized · Post-MVP · `content-pipeline` · **13 SP → split**

## Example bugs

**EDU-70 — Timer continues counting after the attempt is submitted**
- Bug · `exam-engine` · **High** · 2 SP
- **Steps:** Start an exam → answer 3 questions → submit → observe the header on the results screen.
- **Expected:** Timer stops and disappears on submission. **Actual:** Countdown keeps running and eventually shows a negative value.
- **Impact:** Confusing, and it implies the exam is still open.

**EDU-71 — Option order differs between the exam screen and the review screen**
- Bug · `exam-engine` · **Highest** · 3 SP
- **Steps:** Take an exam → note that the correct answer was in position B → submit → open review.
- **Expected:** Review shows options in exactly the order presented during the exam. **Actual:** Review renders options in database order, so "you chose B" points at a different option.
- **Root cause:** Review reads `answer_options` directly instead of `presented_snapshot` + `option_order`.
- **Impact:** **Critical trust bug — pupils are told they answered incorrectly when they did not.**

**EDU-72 — Armenian text renders as question marks in imported questions**
- Bug · `content-pipeline` · High · 3 SP
- **Steps:** Import a CSV saved from Excel in a non-UTF-8 encoding.
- **Expected:** Import rejects the file with a clear encoding error. **Actual:** Import succeeds and stores mojibake.
- **Fix direction:** Add the Unicode-range validation from EDU-41 and reject the batch.

**EDU-73 — Two questions with identical text appear in the same exam**
- Bug · `exam-engine` · High · 3 SP
- **Steps:** Generate an exam after importing both the 2025 and 2026 editions of the same book.
- **Expected:** Duplicate-linked questions never co-occur. **Actual:** Both appear because `duplicate_of` was never populated for cross-edition matches.

**EDU-74 — Session lost when the phone browser is backgrounded for 30 minutes**
- Bug · `identity` · Medium · 3 SP
- **Steps:** Start an exam on iOS Safari → switch apps for 30 minutes → return.
- **Expected:** Exam resumes with correct remaining time. **Actual:** User is signed out and loses their place.

**EDU-75 — The correct answer is present in the network response before submission**
- Bug · `exam-engine` · **Highest** · 2 SP · `security`
- **Steps:** Open dev tools → start an exam → inspect the `/start` response.
- **Expected:** No correctness data in the payload. **Actual:** `isCorrect` is serialised on every option.
- **Impact:** Trivially cheatable; invalidates every score. Add a serialisation-layer test that fails if the field is ever present.

---

# 17. Confluence Structure

**Space:** `EDU` — *Armenian Exam Prep Platform*

```
Home  (dashboard: current sprint goal, links to board, staging, prod, on-call notes)
│
├── 📦 Product
│   ├── Product Vision
│   ├── MVP Scope & Success Criteria
│   ├── MVP vs Post-MVP vs Future (living classification table)
│   ├── Personas
│   ├── User Journeys
│   ├── Functional Requirements
│   ├── Non-Functional Requirements
│   ├── Roadmap & Release Plan
│   └── Metrics & North Star
│
├── 🔧 Engineering
│   ├── Architecture Overview
│   ├── Local Development Setup            → mirrors README, links to it (never duplicates)
│   ├── Repository Guide
│   ├── Coding Standards
│   ├── API Standards
│   ├── Database Model                      → generated ERD + design rationale
│   ├── Exam Engine Specification           ← the most-read engineering page
│   ├── Content Pipeline Specification
│   ├── Testing Strategy
│   ├── CI/CD
│   ├── Environments
│   ├── Security
│   └── Performance Budget
│
├── 📐 Architecture Decision Records
│   └── index page linking to docs/adr/ in GitHub (source of truth is Git)
│
├── 🔍 Product Research
│   ├── Armenian Exam Rules                 ← output of EDU-20
│   ├── Syllabus & Topic Taxonomy
│   ├── Book & Publisher Research
│   ├── Copyright & Licensing               ← output of EDU-19, LEGAL-BLOCKER
│   ├── Privacy & Minors Research           ← output of EDU-26
│   ├── Competitor Research                 (test.am, testprof.am, Khan Academy Armenia, tutors)
│   └── User Interviews
│
├── 🚀 Operations
│   ├── Deployment Guide
│   ├── Monitoring & Alerting
│   ├── Incident Management
│   ├── Release Process
│   ├── Runbooks (index → docs/runbooks/)
│   └── Content Operations Handbook          ← how an editor actually does the job
│
├── 👥 Team
│   ├── Definition of Ready
│   ├── Definition of Done
│   ├── Git Workflow
│   ├── Pull Request Guidelines
│   ├── Code Review Guidelines
│   ├── Sprint Process
│   ├── Estimation Guide
│   ├── Retrospectives  (one child page per sprint)
│   └── Learning Log     ← Dev B's running notes; genuinely useful, see below
│
└── 📅 Meeting Notes
    ├── Sprint Planning (per sprint)
    ├── Refinement (per week)
    └── Sprint Reviews (per sprint)
```

**Three pages that are not standard and are worth having:**

- **Exam Engine Specification** — the one place where generation, relaxation, scoring, timing and reproducibility semantics are described in prose. When this logic is debugged in six months, nobody will reconstruct the reasoning from the code.
- **Content Operations Handbook** — written for a non-developer. This is what lets you hand content work to a paid student without a developer in the loop, which is the constraint on your critical path.
- **Learning Log** — Dev B writes a few lines after each sprint: what was learned, what remains confusing. This makes the teaching objective *measurable*, gives retrospectives real material, and is the artifact that turns "I worked on a side project" into a demonstrable body of professional practice.

**Anti-bloat rules:** every page has an owner and a last-reviewed date. A page unreviewed for 90 days is either updated or archived. Documentation duplicated between Confluence and Git is a bug — Confluence links, Git holds.

---

# 18. Initial ADRs

ADRs live in `docs/adr/NNN-title.md`, use the format from the architecture skill (Context / Decision / Options / Trade-offs / Consequences / Action items), and are reviewed in a PR.

| ADR | Title | When | Key question |
|---|---|---|---|
| **001** | ADRs in Git, indexed from Confluence | Sprint 1 | Where does architectural truth live, and how does it stay current? |
| **002** | Next.js full-stack over a separate backend service, with an enforced module/repository layering | Sprint 1 | One deployable vs. architectural guardrails — and how we get both |
| **003** | PostgreSQL as the single datastore | Sprint 1 | Do JSONB payloads, full-text search and trigram similarity remove the need for anything else? (Yes.) |
| **004** | Prisma over Drizzle or raw SQL | Sprint 1 | Migration ergonomics and generated types vs. SQL control |
| **005** | Single-table questions with a type discriminator and JSONB payload | Sprint 1 | Extensible question types without a migration per type |
| **006** | Separate curricular topics from bibliographic chapters | Sprint 1 | The decision that makes cross-book analytics possible |
| **007** | Immutable question versions and attempt snapshots | Sprint 2 | How historical attempts survive content corrections |
| **008** | Attempt rows, not seed replay, as the reproducibility mechanism | Sprint 2 | What "reproducible exam" actually guarantees |
| **009** | Server-authoritative timing with a grace window | Sprint 3 | Trust boundary between client and server |
| **010** | Magic-link authentication and minimal PII | Sprint 1 | Least data collected, given users are minors |
| **011** | Monorepo, trunk-based development, squash merges | Sprint 0 | Why not GitFlow |
| **012** | Vercel + Neon for MVP hosting, and the exit path | Sprint 0 | Free-tier speed vs. lock-in; what migration would cost |
| **013** | Spreadsheet-plus-importer instead of an admin console for MVP | Sprint 1 | Deferring an entire application |
| **014** | Cookieless analytics, no third-party trackers | Sprint 6 | Measurement vs. minors' privacy |
| **015** | Armenian-first i18n from day one | Sprint 1 | Cost of retrofitting vs. cost of carrying it early |
| **016** | Scoring as a pure, versioned function | Sprint 4 | Testability and the ability to rescore historical attempts |
| **017** | No AI in the publication path without human verification | Sprint 1 | A policy decision recorded as architecture, so it cannot be quietly eroded later |

ADR-017 deserves emphasis: writing it *before* anyone builds AI ingestion means the constraint exists as a reviewed decision rather than as someone's remembered preference under deadline pressure.

---

# 19. Development Workflow

## 19.1 Lifecycle of a feature

```mermaid
flowchart TD
    A[Product need / research finding] --> B[Dev A writes an Epic]
    B --> C[Story drafted with user story + AC]
    C --> D[Refinement: both devs, DoR check, estimate together]
    D -->|DoR met| E[Ready for Development]
    D -->|gaps| C
    E --> F[Sprint Planning: pulled into the sprint]
    F --> G[Dev creates branch feature/EDU-nnn-slug]
    G --> H[Draft PR opened on day one]
    H --> I[Implementation + tests]
    I --> J[CI green + preview deploy]
    J --> K[Ready for review]
    K --> L[Code review within 1 working day]
    L -->|changes| I
    L -->|approved| M[Squash merge to main]
    M --> N[Auto-deploy to STAGING + migrations]
    N --> O[Verify on staging by the OTHER person]
    O -->|fails| I
    O -->|passes| P[Ticket -> Done]
    P --> Q[Release: tag + manual promote to PRODUCTION]
    Q --> R[Smoke test on production]
```

## 19.2 Who does what

| Activity | Dev A (PO / Tech Lead / Reviewer) | Dev B (Software Engineer) |
|---|---|---|
| Product decisions, prioritisation | **Owns** | Challenges, contributes |
| Epic and story writing | **Owns** initially | Writes 1–2 stories/sprint from Sprint 3, reviewed by A |
| Estimation | Facilitates | **Equal voice** — divergence is the signal |
| Architecture and ADRs | **Owns** | Reads every ADR; authors one from Sprint 5 |
| Implementation | ~40% of tickets | **~60% of tickets** |
| Code review | Reviews all of B's work | **Reviews all of A's work** — non-negotiable |
| Staging verification | Verifies B's tickets | Verifies A's tickets |
| Content pipeline & legal | **Owns** | Supports transcription |
| Infrastructure & releases | **Owns** initially | Shadows, then owns from Sprint 5 |
| Incident response | **Owns** initially | Shadows, then primary from Sprint 6 |

## 19.3 The handover schedule (the teaching objective, made concrete)

A mentoring arrangement without a written handover plan tends to remain permanent. This one has dates:

| Sprint | Dev B takes over | Dev A's new role there |
|---|---|---|
| 0–2 | Implementation from well-specified tickets | Specifies in detail, reviews closely |
| 3 | Writing their own AC for at least 2 tickets | Reviews the AC, not just the code |
| 4 | Running a deployment to production, supervised | Watches, does not touch |
| 5 | Owning the release process; authoring an ADR | Reviews the ADR as a peer |
| 6 | Primary incident responder; reviewing A's PRs critically | Escalation only |
| 7 | Facilitating retrospective and planning | Participant |

**A rule for Dev A, and it is the hardest one:** when Dev B is stuck, ask a question before giving the answer. If they are still stuck after 30 minutes, pair on it. Solving it for them is faster this sprint and slower every sprint after.

**A rule for Dev B:** time-box being stuck at 45 minutes, then ask — with what you tried and what you expected. Asking is not failure; asking without having tried is.

## 19.4 Working agreements

- Working hours are asynchronous. **Nothing requires a synchronous response outside the two scheduled meetings.**
- Reviews within one working day. If you cannot, say so in the PR — silence is the killer.
- If you will be absent for more than three days, say so at planning. Sprint capacity is adjusted, not quietly missed.
- A red `main` is the only true emergency. Whoever notices, fixes or reverts. Revert first, understand second.
- Missing a sprint goal is information, not failure. Missing it silently is a process defect worth a retro item.

---

# 20. Testing Strategy

## 20.1 Pyramid and targets

```
             /\
            /  \    E2E (Playwright) — 8-12 tests
           /----\   The critical journeys only
          /      \  Integration + API (Vitest + real Postgres) — 40-60
         /--------\ Endpoints, repositories, transactions
        /          \ Unit (Vitest) — 200+
       /____________\ Pure logic: generator, scoring, validators
```

| Layer | Tool | Scope | Target | Runtime |
|---|---|---|---|---|
| Unit | Vitest | Pure functions: generator, relaxation ladder, scoring, Zod schemas, importer validators, hashing | **≥90% on `exam-engine` and `content-pipeline`**; ~60% overall | < 20 s |
| Component | Vitest + Testing Library | Exam runner, navigator, timer, results, review | Key interactions | < 40 s |
| Integration / API | Vitest + Postgres container | Route handlers, repositories, transactions, constraints, authorisation | Every endpoint, happy + auth-failure + validation-failure | < 2 min |
| Database | Vitest | Migrations apply and roll back; the immutability trigger; unique constraints actually reject | Every non-trivial constraint | < 30 s |
| E2E | Playwright | Full journeys against a preview deploy | 8–12 scenarios | < 5 min |
| Accessibility | axe-core in Playwright | Exam flow | Zero critical violations | included |
| Load | k6 or Artillery | 300 concurrent attempts | Once before public beta, then per major release | manual |

## 20.2 Coverage targets are deliberately uneven

A blanket "80% coverage" rule produces tests for React prop-passing and no tests for the scoring function. Instead:

- **Exam engine and content pipeline: ≥90%, enforced in CI.** These are the parts where a silent bug produces a wrong score or a wrong answer key — the two failures that destroy a study product.
- **Everything else: no enforced threshold**, but the DoD requires tests for new logic and a failing-then-passing test for every bug fix.

## 20.3 The E2E set (kept deliberately small)

1. Sign up via magic link → land on dashboard.
2. Start exam → answer all → submit → see score.
3. Start exam → answer 3 → reload page → state and timer restored.
4. Start exam → go offline → answer → come back online → answer persisted.
5. Submit → review → correct/incorrect marking and source citation match what was presented.
6. Let the timer expire → attempt auto-submits and scores what was answered.
7. Attempt to open another user's attempt → 403.
8. Inspect the start-attempt payload → **no correctness data present**.
9. Report a content issue → it appears in the editor queue.
10. Delete account → sign-in fails and data is gone.

Test 8 is unusual as an E2E test and it earns its place: it is a security invariant that a refactor can silently break, and no unit test covers the serialisation boundary.

## 20.4 What blocks a pull request

**Blocking:** ESLint errors · Prettier violations · `tsc` errors · any failing unit, component, integration or database test · build failure · coverage below threshold on the two protected modules · new high/critical CodeQL or `pnpm audit` finding · E2E failure on the preview deployment · missing Jira key in the PR title.

**Non-blocking (warn):** coverage dip elsewhere · bundle-size increase under 10% · new TODO comments · flaky-test retry succeeded.

**Flaky tests:** quarantined within 24 hours with a ticket, not left to erode trust in the suite. A suite that is ignored is worse than no suite, because it costs time *and* provides no signal.

## 20.5 Test data

- Factory functions, not fixture files — `makeQuestion({ topic, difficulty })`.
- A deterministic seeded pool for generator tests, so failures are reproducible.
- **No real pupil data in any environment other than production.** Staging is seeded with synthetic accounts.
- Content fixtures include genuine Armenian text so encoding bugs surface in CI rather than in production.

---

# 21. CI/CD & Environments

## 21.1 How many environments do you actually need?

The brief lists LOCAL, DEV, STAGING, PRODUCTION. **Three, not four.**

| Env | Verdict | Reasoning |
|---|---|---|
| **LOCAL** | **Yes** | Docker Postgres + hot reload |
| **PREVIEW** (per PR) | **Yes** — this replaces DEV | Vercel gives an ephemeral deployment per PR with its own Neon database branch, free. It is strictly better than a shared DEV environment: no contention, no stale state, and reviewing a real URL is a large part of the teaching value |
| **DEV** (shared, persistent) | **No** | With preview deploys it has no distinct job. A permanently-broken shared DEV is a classic small-team time sink |
| **STAGING** | **Yes** | The one place where `main` is verified against production-like data and real migrations before promotion. The DoD depends on it |
| **PRODUCTION** | **Yes** | |

## 21.2 Environment configuration

| | LOCAL | PREVIEW | STAGING | PRODUCTION |
|---|---|---|---|---|
| Host | localhost | Vercel preview | Vercel | Vercel |
| Database | Docker Postgres | Neon branch (ephemeral) | Neon `staging` branch | Neon primary |
| Data | Seeded synthetic | Seeded synthetic | Seeded synthetic + anonymised sample | **Real** |
| Migrations | Manual | Auto on deploy | Auto on merge to main | **Manual approval in the deploy** |
| Email | MailHog | MailHog-equivalent sink | Sink (no real mail) | Resend |
| Analytics | Disabled | Disabled | Disabled | Enabled |
| Sentry | Disabled | Disabled | Enabled | Enabled |
| Robots | — | `noindex` | **`noindex`** | Indexed |
| Access | — | Link only | Password-protected | Public |

Two details that cause real incidents if missed: staging must not send real email (a test run mailing 300 pupils is a memorable way to learn this), and staging must be `noindex` and password-protected so it never competes with production in search results or leaks unreleased content.

## 21.3 Promotion and release

```
feature branch → PR → CI + preview → review → merge to main
       → auto-deploy STAGING (migrations auto-applied)
       → verify tickets on staging (by the non-implementer)
       → when the release scope is Done: tag v0.x.y
       → manual "Promote to Production" workflow (requires approval)
       → migrations applied → deploy → smoke test → announce
```

**Release cadence:** at the end of each sprint during MVP; more frequently once real users exist and confidence is higher. Small, frequent releases are safer, and delayed batched releases are how small teams end up afraid to deploy.

**Rollback:** Vercel instant rollback to the previous deployment. **The important asymmetry to teach here: application rollback is instant, database rollback is not.** That is why expand/contract migrations are mandatory — every migration must leave the previous application version able to run. This single constraint is what makes fearless deployment possible, and it is one of the most valuable things Dev B can learn from this project.

**Feature flags:** simple environment-variable or database-backed booleans. No vendor. Enough to merge incomplete work safely, which is what keeps branches short-lived.

## 21.4 Monitoring and alerting (proportionate)

| Signal | Tool | Alert |
|---|---|---|
| Uptime | Better Stack / UptimeRobot free | Email + push after 2 failed checks |
| Errors | Sentry | Immediate on a new issue type; digest otherwise |
| Error rate spike | Sentry | >10 errors in 5 minutes |
| Performance | Vercel Analytics | Weekly review, no alert |
| DB capacity | Neon dashboard | Weekly review; alert at 80% of plan |
| Failed exam submissions | Custom metric | **Immediate — this is the one that means a pupil lost their work** |
| Backup job | GitHub Actions | Alert on failure |

Deliberately absent: dashboards nobody reads, alerts that fire during exam season and get muted, and any paid observability platform. **Alert only on things you would get out of bed for.** Everything else is a weekly review item.

**Incident severity:**

| Sev | Example | Response |
|---|---|---|
| **SEV1** | Site down; exams cannot be submitted; data loss | Immediate, both devs, rollback first |
| **SEV2** | A core flow broken for some users; wrong scores | Same day |
| **SEV3** | Degraded but usable; a wrong answer key | Next working day |
| **SEV4** | Cosmetic | Next sprint |

Every SEV1 and SEV2 gets a **blameless postmortem** in Confluence within three days: timeline, impact, root cause, and — the only part that matters — the action items, which become tickets.

---

# 22. Security & Privacy

**Framing:** your users are minors preparing for a high-stakes exam. That combination raises the stakes on two axes at once — legal exposure from children's data, and the psychological weight of performance data about a teenager's academic ability. Treat both as design constraints, not compliance paperwork.

**Nothing in this section is legal advice.** Items marked **[LEGAL]** require qualified counsel in Armenia and, if EU-established or EU-hosted, in the EU.

## 22.1 Data minimisation — the primary control

The cheapest way to protect data is not to hold it. The MVP collects:

| Collected | Why | Alternative rejected |
|---|---|---|
| Email address | Authentication and account recovery | Username-only — no recovery path, and no way to reach a user about a wrong score |
| Locale | UI language | Browser header only — doesn't persist |
| Exam attempts, answers, scores | The product itself | — |
| Optional self-declared target subjects and exam year | Personalisation | Required — no reason to force it |

**Deliberately not collected, and each was considered:**
- **Name** — never needed. Greet by nothing, or let the pupil set a display nickname later.
- **Date of birth / age** — tempting, because consent rules depend on age. But collecting a birth date from every user in order to determine whether you need consent from some users is a poor trade. **[LEGAL: confirm whether an age gate is required and, if so, the least-data form it can take — e.g. a yes/no "are you 16 or older" rather than a stored date.]**
- **School, class, city, phone number** — not needed for any MVP feature.
- **Precise IP retention** — needed transiently for rate limiting; not stored long-term.
- **Third-party ad or social trackers** — none, ever. Not on the marketing pages either.

**Rule:** adding any new personal-data field requires a note in the privacy register with a justification, and it is a DoD item on the ticket. Fields accumulate silently otherwise.

## 22.2 Authentication and authorisation

- **Magic-link email sign-in** — no password to be reused, phished, or stored. If credentials are added later: Argon2id, minimum 12 characters, breach-list check, never a composition rule.
- Session cookies: `httpOnly`, `secure`, `sameSite=lax`, rotated on sign-in, reasonable expiry with sliding renewal. (Note the mobile reality behind EDU-74 — an aggressive session timeout means a pupil loses an exam.)
- Magic links: single-use, 15-minute expiry, invalidated on use, rate-limited per email and per IP.
- **Authorisation checked on every request at the server**, never inferred from the UI. Ownership verified on every attempt route. Role checks on editor/admin routes.
- **A parameterised test that iterates over every attempt endpoint asserting a 403 for a non-owner** (EDU-47). Adding an endpoint without a guard should fail CI.
- No admin panel exposed publicly in the MVP — the content CLI runs from a developer machine, so there is no admin authentication surface to attack.

## 22.3 Application security

| Risk | Control |
|---|---|
| Injection | Prisma parameterises; no raw SQL with interpolation; `$queryRaw` requires reviewer sign-off |
| XSS | React escaping; question stems are **plain text or a strict sanitised subset**, never raw HTML from an import |
| CSRF | SameSite cookies + Auth.js CSRF tokens |
| IDOR | Ownership checks + UUIDs, not sequential IDs |
| Answer leakage | Correctness stripped at serialisation; explicit test (EDU-75) |
| Rate limiting | Auth, exam creation, answer saves, issue reports |
| Dependency vulnerabilities | Dependabot + `pnpm audit` + CodeQL in CI |
| Secret leakage | GitHub secret scanning + push protection; secrets only in Vercel/GitHub secret stores; `.env` git-ignored; **rotation procedure documented** |
| Supply chain | Lockfile committed; `pnpm install --frozen-lockfile` in CI; grouped Dependabot PRs reviewed, not auto-merged |

## 22.4 Logging and observability privacy

This is where privacy leaks in practice, because logging is added under debugging pressure:

- **Never log:** email addresses, magic-link tokens, session cookies, answer content, or individual scores.
- **Do log:** user *IDs*, attempt IDs, event names, durations, error types.
- Sentry PII scrubbing configured and **verified with a deliberate test error** containing a fake email (EDU-40). Configured-but-unverified scrubbing is a common and costly assumption.
- Log retention 30 days.
- No full request bodies in error reports for exam endpoints.

## 22.5 Children's data — specific concerns **[LEGAL]**

1. **Age of digital consent in Armenia** and whether parental consent is required — R12.
2. **Which regime applies** — RA Law on Protection of Personal Data, GDPR (if EU-established or targeting EU users), or both — R13.
3. **Parental consent mechanism** if required — a genuinely hard UX problem; verifiable consent is not the same as a checkbox.
4. **Parental access rights** vs. the pupil's own privacy interest — if a parent can see scores, the pupil must know. Design this deliberately or not at all.
5. **Profiling** — weak-topic analysis is profiling of a minor's academic performance. Assess whether it requires a specific legal basis; keep it strictly in service of the pupil, never sold, shared, or used for advertising.
6. **Marketing to minors** — no behavioural advertising, no data sharing with third parties. This should be a stated public commitment, not just an internal policy.
7. **Retention** — how long are attempts kept after abandonment? Recommend automatic deletion after 24 months of inactivity, with notice.
8. **Data subject rights** — access, rectification, erasure, portability. Erasure is built in the MVP (EDU-46); export is Post-MVP but should be technically easy given the model.
9. **Sub-processors** — Vercel, Neon, Resend, Sentry, the analytics provider. Each needs a DPA and a listing in the privacy notice. **[LEGAL]**
10. **Cross-border transfer** — Armenian pupils' data stored in the EU. Assess the legal basis in both directions. **[LEGAL]**
11. **Breach notification** — know the required timelines *before* you need them; put them in the incident runbook.

## 22.6 Backups and retention

- Neon PITR + weekly independent `pg_dump`, encrypted at rest.
- **Deletion must propagate to backups within the backup retention window** — document this honestly in the privacy notice rather than claiming instant erasure everywhere. **[LEGAL: confirm this framing is acceptable.]**
- Backup restore drill before private beta (EDU-51), repeated every 6 months.

## 22.7 A non-legal duty of care

One design decision worth making explicitly: **no public leaderboards, no streak-shaming, no comparative ranking against other pupils.** These are standard engagement mechanics and they are a poor fit for anxious 17-year-olds facing a life-determining exam. Progress should be framed against the pupil's own past performance only. This costs some engagement and is the right call; write it down so it does not get quietly reversed during a growth push.

---

# 23. Analytics

## 23.1 Principles

1. **Every event must map to a decision you would actually make.** If no plausible result changes anything, don't collect it.
2. **No third-party trackers, no advertising pixels, no cross-site identifiers.** Cookieless, self-hostable analytics only.
3. **Aggregate over individual.** Product analytics answers "do pupils finish exams", not "what did user X do on Tuesday".
4. **No free text, no answer content, no email addresses** in any event payload.
5. **Analytics failure must never block a user action** — fire-and-forget, never awaited in a critical path.

## 23.2 Event taxonomy (MVP)

| Event | Properties | Question it answers |
|---|---|---|
| `signup_started` | method | Funnel entry |
| `signup_completed` | method | Registration conversion |
| `exam_started` | subject, template, question_count | Activation |
| `exam_submitted` | duration_bucket, answered_count, unanswered_count | **Completion rate — the primary MVP metric** |
| `exam_abandoned` | last_ordinal, elapsed_bucket | **Where pupils give up** — the single most actionable event |
| `result_viewed` | — | Do they look at feedback? |
| `review_opened` | filter (all / incorrect only) | Do they engage with the learning half? |
| `review_question_expanded` | had_explanation | **Do explanations matter enough to invest in?** |
| `issue_reported` | issue_type | Content quality signal |
| `session_returned` | days_since_last_bucket | Retention |
| `account_deleted` | — | Churn signal worth watching |

Note the deliberate bucketing: `duration_bucket` rather than exact seconds, `days_since_last_bucket` rather than a timestamp. Buckets answer the question and are far less identifying.

## 23.3 Core metrics

| Metric | Definition | MVP target |
|---|---|---|
| **North star: weekly completed exams per active pupil** | completed exams ÷ WAU | ≥1.5 |
| Registrations | new accounts/week | 30 in private beta |
| WAU | distinct pupils with ≥1 session | — |
| Activation rate | signups completing ≥1 exam | ≥70% |
| **Exam completion rate** | submitted ÷ started | **≥60%** |
| **7-day return rate** | second session within 7 days | **≥30%** |
| Median questions per session | — | — |
| Practice vs exam split | Post-MVP | — |
| Abandonment point | median ordinal at abandonment | Diagnostic |
| Content issue rate | reports per 1,000 presentations | <2 |
| Score improvement | attempt 3 vs attempt 1, same subject | Directional only |

**On score improvement:** it is the most seductive metric here and the least trustworthy. Improvement across attempts confounds real learning with familiarity, selection effects (only motivated pupils reach attempt 3), and item easiness. Report it, do not build claims on it, and do not put it in marketing until you have a defensible methodology.

## 23.4 Deliberately not collected

Scroll depth · mouse movement · session recordings · time on individual questions at user level (aggregate only, for item statistics) · device fingerprints · referrer chains beyond a coarse source · anything about *which* answers a specific identifiable pupil got wrong, outside the product feature that shows it to them.

---

# 24. Sprint Ceremonies

Total scheduled meeting time: **~2.5 hours per fortnight per person**, roughly 6% of capacity. Anything more, for two people, is theatre.

### Sprint Planning
- **Purpose:** agree one sprint goal and pull the work that serves it.
- **When:** first Monday of the sprint. **Duration:** 45 minutes, hard stop.
- **Attendees:** both.
- **Agenda:** review last sprint's velocity (5) → state the sprint goal in one sentence (5) → pull tickets from Ready until capacity (20) → confirm every ticket meets DoR (10) → declare capacity changes: holidays, work crunches, exams (5).
- **Output:** a named sprint with a written goal, committed tickets, and a stated capacity.
- **Rule:** a sprint goal that cannot be stated in one sentence means the sprint has no focus. Fix the sentence, not the sentence's length.

### Daily Standup — **asynchronous, written**
- **Purpose:** surface blockers within a day.
- **When:** posted by each person before they stop work. **Duration:** 3 minutes to write.
- **Format:** three lines — done since last / doing next / blocked by.
- **Output:** blockers visible within 24 hours.
- **Reasoning:** a synchronous daily call for two people working 2 hours a day in different rhythms costs more than it returns. Written standups also create a searchable record, which is worth more than the conversation for a project this size. **Escalate to a call the moment the same blocker appears twice.**

### Backlog Refinement
- **Purpose:** get tickets to Ready before planning needs them.
- **When:** weekly, mid-week. **Duration:** 30 minutes.
- **Agenda:** clarify AC on the top 5–8 backlog items → estimate together → split anything over 8 points → mark DoR-met items Ready.
- **Output:** at least 1.5 sprints of Ready work in the backlog.
- **Why this one is non-negotiable:** the most common failure mode for a two-person side project is arriving at planning with nothing specified and burning the planning session on analysis. Keeping a buffer of Ready work is what lets someone with a free evening actually start something.

### Code Review — a continuous ceremony
- **Purpose:** quality, shared ownership, and the main teaching channel.
- **When:** continuous; **within one working day** of a PR being marked ready.
- **Output:** approval or specific, actionable comments.
- Both directions. Conventional prefixes (`blocking:`, `suggestion:`, `question:`, `nit:`, `praise:`). Anything longer than three round-trips becomes a 15-minute call.

### Sprint Review — **demo on staging**
- **Purpose:** see the increment working in a real environment.
- **When:** last Friday of the sprint. **Duration:** 30 minutes.
- **Agenda:** demo each completed ticket **on staging, not localhost** (15) → discuss what was not completed and why (10) → adjust the roadmap (5).
- **Output:** an accepted increment; carried-over items explicitly re-planned rather than silently rolled.
- From Sprint 4 onward, invite one real pupil or teacher to a review. Fifteen minutes of watching a real user is worth more than any amount of internal opinion.

### Retrospective
- **Purpose:** improve how the team works.
- **When:** last Friday, immediately after review. **Duration:** 30 minutes.
- **Format:** what went well / what didn't / **one** improvement to try next sprint.
- **Output:** exactly one action item, with an owner, tracked as a ticket.
- **Rules:** one action, not five — five actions means zero actions. Blameless. Track whether the last retro's action actually happened; a retrospective whose actions never land teaches Dev B that retrospectives are decorative, which is the opposite of the intent.
- Every second retro, spend 10 minutes on the **Learning Log**: what did Dev B learn, what is still opaque, what should change about how work is handed over.

### Not held
No separate sprint kickoff, no design review meeting (asynchronous in tickets), no architecture board (that's what ADRs are), no daily synchronous call.

---

# 25. Risk Register

Probability and Impact are Low / Medium / High. Ordered by severity.

| # | Risk | Prob | Impact | Mitigation | Owner |
|---|---|---|---|---|---|
| **R1** | **Copyright: reproducing book questions is not legally permissible** | **High** | **Critical** | Start the legal spike (EDU-19) **in Sprint 0**, before any bulk ingestion. Build MVP on published past papers + originally authored questions. `licence_status` gates publication in code. Take-down query ready. Engage Armenian IP counsel early | Dev A |
| **R2** | **Content volume is the critical path and is underestimated** | **High** | **High** | Measure actual per-question cost in Sprint 2 (EDU-31) and re-plan from real data. MVP target 300–500, not thousands. Budget for a paid transcriber. Design content work to be delegable | Dev A |
| **R3** | **Wrong answer keys in published content** | **High** | **High** | Mandatory second-person verification; importer cannot publish; answer-distribution skew checks; pupil reporting from MVP; rescore-and-notify when a key is corrected | Dev A |
| **R4** | **Side-project velocity collapses (day-job crunch, life, motivation)** | **High** | **High** | Small vertical slices that always leave `main` shippable; a Ready buffer so a free evening is productive; explicit capacity declaration at planning; permission to run a half-capacity sprint rather than a fake one | Both |
| **R5** | **Exam rules are wrong, so simulations mistrain pupils** | **Medium** | **High** | EDU-20 spike; every rule is configuration, not code; the UI states that scoring approximates the official exam; re-verify before each exam season | Dev A |
| **R6** | **The market is too small to sustain a business** | **Medium** | **High** | Accept it explicitly — this is a strong portfolio and teaching project regardless. Model the grades 5–11 expansion in the schema now (`Subject.program`, `grade_level`) so the pivot is content work, not a migration | Dev A |
| **R7** | **Scope creep — six subjects, practice mode, and a teacher portal before launch** | **High** | **Medium** | The MVP table in §6 is a contract. Anything new goes to the backlog labelled `post-mvp`, never into the current sprint. Review scope at every retro | Dev A |
| **R8** | **Armenian language handling: encoding, fonts, collation, search** | **Medium** | **Medium** | Armenian text in test fixtures from day one so CI catches it; UTF-8 validation in the importer; ICU collation on sorted columns; test on real Android and iOS devices | Dev B |
| **R9** | **Mathematical notation is far harder than expected** | **Medium** | **High** *(if maths is in MVP)* | **Reduced to Low impact by choosing a text-only MVP subject.** When maths arrives: KaTeX for rendering, and treat formula transcription as a separate, separately-estimated content workstream | Dev A |
| **R10** | **Randomisation feels repetitive because the pool is too small** | **Medium** | **Medium** | Exposure weighting; relaxation ladder; minimum 300 questions before beta; monitor repeat-presentation rate as a metric | Dev B |
| **R11** | **Privacy/legal exposure from minors' data** | **Medium** | **High** | Minimal collection; EDU-26 spike; privacy notice reviewed by counsel; no third-party trackers; deletion in MVP; PII scrubbing verified | Dev A |
| **R12** | **The data model needs breaking changes after real content arrives** | **Medium** | **Medium** | Versioned questions and attempt snapshots isolate history from schema change; expand/contract migrations; the topic/chapter separation removes the most likely breaking change | Dev A |
| **R13** | **Pupils don't actually want this** | **Medium** | **Critical** | Talk to 10 pupils *before* Sprint 3, not after MVP. Private beta with 30 real pupils is the gate to further investment. Kill criteria defined in §5.4 | Dev A |
| **R14** | **Reviewer bottleneck — Dev A becomes the constraint on everything** | **Medium** | **Medium** | One-working-day review SLA; Dev B reviews Dev A's code; the handover schedule in §19.3 with dates | Both |
| **R15** | **Infrastructure cost rises unexpectedly** | **Low** | **Medium** | Free tiers with usage alerts at 80%; a costed migration path in ADR-012; realistically <$50/month at MVP scale | Dev A |
| **R16** | **Vendor lock-in or free-tier withdrawal (Vercel/Neon)** | **Low** | **Medium** | Standard Next.js and Postgres — no proprietary primitives; weekly independent dumps; ADR-012 documents the exit path | Dev A |
| **R17** | **Seasonal demand means a launch lands in a trough** | **Medium** | **Medium** | Time private beta to the pre-exam ramp; plan around the December and June phases; use the trough for content build-up | Dev A |
| **R18** | **A cheating or content-scraping vector damages credibility** | **Low** | **Medium** | Correctness never leaves the server pre-submission; rate limiting; accept that a determined scraper is out of scope for a self-study product |Dev B |
| **R19** | **Knowledge concentration — one developer holds all context** | **Medium** | **Medium** | ADRs, runbooks, the handover schedule, bidirectional review, and Dev B running a real deployment by Sprint 4 | Both |
| **R20** | **A competitor (e.g. an existing testing platform) ships this first** | **Low** | **Medium** | Speed matters less than content rights and quality here; differentiate on the engine and the feedback loop, not on having questions | Dev A |

**The three that actually decide the project:** R1 (legal), R2 (content throughput), R13 (demand). Everything else is manageable engineering. Note that none of the three is an engineering risk — which is precisely why the plan front-loads spikes and user conversations rather than code.

---

# 26. Delivery Estimate

## 26.1 Capacity model

- 2 developers × ~2 productive hours × 5 weekdays = **~20 person-hours/week**.
- Subtract ~15% for ceremonies, review turnaround, and context-switching → **~17 effective hours/week**.
- At the 1 SP ≈ 2–3 hours anchor: **~6–8 SP/week, ~13 SP per two-week sprint** once calibrated.
- **Sprint 0 should be planned at 8 SP.** New teams always overcommit their first sprint, and starting with a completed sprint is worth more than starting with an ambitious one.
- Assume 1 lost week per 8 for illness, travel, and day-job crunch. This is in the "realistic" column, not the pessimistic one.

## 26.2 Milestones

| Milestone | Definition of reaching it | Optimistic | **Realistic** | Pessimistic |
|---|---|---|---|---|
| **M0 — Architecture & setup** | Repo, CI, staging deploy, ADRs 001–004, both spikes started | 1.5 wk | **2.5 wk** | 4 wk |
| **M1 — First vertical slice** | One real question stored, one exam generated, one attempt persisted, visible on staging | 3 wk | **5 wk** | 7 wk |
| **M2 — Internal alpha** | Full loop: sign in → exam → submit → score → review; 100 questions; only the two devs use it | 7 wk | **10 wk** | 14 wk |
| **M3 — MVP feature-complete** | Everything in §5.2; 300 verified questions; privacy, analytics, deletion, monitoring done | 11 wk | **15 wk** | 22 wk |
| **M4 — Private beta** | 30 real pupils; 500 verified questions; **legal clearance obtained**; backup drill passed; load tested | 14 wk | **19 wk** | 28 wk |
| **M5 — Public beta** | Open registration; onboarding polished; support and takedown process live; feedback from M4 incorporated | 18 wk | **26 wk** | 38 wk |

**These are not precise.** The realistic column is roughly a 50% confidence estimate; the pessimistic column is roughly 85%. Anyone quoting a single date from this table is misusing it.

**What makes the difference between columns is mostly not engineering:**
- Optimistic assumes legal clearance in under 4 weeks, ~2.5 min/question content throughput, and no lost weeks.
- Realistic assumes 6–10 weeks for legal, ~4 min/question, one lost week per eight.
- Pessimistic assumes licensing negotiation drags or fails and questions must be originally authored (which roughly triples content cost), plus significant day-job disruption.

## 26.3 Critical path

```mermaid
gantt
    title Critical path to private beta (realistic scenario, weeks)
    dateFormat X
    axisFormat W%d
    section Legal (blocking)
    Copyright spike (EDU-19)          :crit, 0, 3
    Engage counsel + clearance        :crit, 3, 8
    section Content (blocking)
    Topic taxonomy (EDU-20)           :crit, 0, 2
    First 50 questions measured       :crit, 4, 2
    Scale to 300 verified             :crit, 10, 4
    Scale to 500 verified             :crit, 14, 4
    section Engineering
    Foundations                       :0, 3
    Domain model + auth               :3, 2
    Exam engine                       :5, 3
    Take + score + review             :8, 4
    Privacy, analytics, hardening     :12, 3
    Beta readiness                    :15, 3
    section Gates
    Legal clearance gate              :milestone, crit, 11, 0
    Private beta launch               :milestone, crit, 19, 0
```

**The critical path runs through legal clearance and content verification, not through code.** Engineering finishes the MVP around week 15–16; private beta waits for 500 verified questions and written clearance.

**What this means practically:**
1. **Start EDU-19 and EDU-20 on Day 1.** They are the longest-lead items and neither requires any code.
2. **Content transcription should start as soon as one legally safe source is identified** — before the importer exists, into the spreadsheet template. The spreadsheet is the interface precisely so this can happen in parallel.
3. **Budget money before time.** If legal clearance and a paid transcriber together cost, say, $1,500–3,000, that likely buys back 6–10 weeks of calendar. For a side project with 20 hours a week, that is the highest-leverage spend available.
4. Engineering has genuine slack in weeks 12–19. Use it for Post-MVP work (practice mode) or reduce hours — do not use it to expand MVP scope.

## 26.4 Post-MVP horizon (rough, low confidence)

| | Optimistic | Realistic |
|---|---|---|
| Practice mode (v1.1) | +3 wk | +5 wk |
| Second subject with KaTeX (v1.2) | +5 wk | +9 wk |
| Progress dashboard | +2 wk | +4 wk |
| Content console | +3 wk | +6 wk |
| AI-assisted ingestion | +4 wk | +8 wk |

Do not plan beyond M4 in detail. Whatever the 30 private-beta pupils say will reorder this list, and planning it now is wasted effort.

---

# 27. First 30 Working Days — Daily Plan

**How to read this.** Each day assumes ~2 hours per person, and each day names work for **both** developers because they largely work in parallel. Days are units of *sequence*, not of calendar — Day 7 might happen on a Wednesday two weeks in. **Slack is built in on Days 10, 20 and 30**; if you are behind, absorb it there rather than compressing everything.

**A rule for the whole 30 days:** if a day's work is not finished, the next day starts by finishing it. Do not carry three half-done things forward. This is the habit that most distinguishes a professional team from a hobby project.

---

## Sprint 0 — Foundations (Days 1–10)
**Sprint goal:** *A repository, a pipeline, and a deployed staging environment, plus both blocking research spikes underway.*

### Day 1 — Product discovery and requirements
- **Objective:** Agree what you are building and, more importantly, what you are not.
- **Tickets:** EDU-19, EDU-20 (created and started)
- **Dev A:** Walk through this document together. Decide the MVP subject. Confirm or reject the MVP cut in §5.2. Record every disagreement as an open question, not a silent compromise.
- **Dev B:** Take notes and write the *Product Vision* and *MVP Scope* pages in Confluence from the discussion. Writing it is how you find out what you didn't understand.
- **Deliverable:** Two Confluence pages; a written MVP scope both people have agreed to; the MVP subject chosen.
- **Dev B learns:** What a scoped MVP looks like, and that "what we are not building" is the harder and more valuable half.
- **Success:** You can both state the MVP in three sentences without looking.

### Day 2 — Jira and Confluence setup
- **Objective:** A working operating system for the project.
- **Dev A:** Create the `EDU` Jira project. Configure the §14.3 workflow, issue types, components, labels, priorities, and the five versions. Create the 12 epics.
- **Dev B:** Build the Confluence tree from §17. Write the *Definition of Ready* and *Definition of Done* pages, in your own words, from §14.6–14.7.
- **Deliverable:** Jira project with 12 epics and a configured board; Confluence skeleton; DoR and DoD published.
- **Dev B learns:** Issue hierarchy, why workflow statuses exist, and what DoR/DoD are *for* — they exist to prevent specific failures, not for tidiness.
- **Success:** You can create a ticket, move it through every status, and explain each transition rule.

### Day 3 — Architecture decisions
- **Objective:** Decide the stack deliberately, and record why.
- **Tickets:** EDU-25
- **Dev A:** Walk Dev B through the trade-off tables in §11.3 and the domain-model decisions in §8.1. Do not just announce the conclusions — argue the alternatives.
- **Dev B:** Draft **ADR-002** (Next.js full-stack + layering) and **ADR-004** (Prisma) in the standard format, in `docs/adr/`.
- **Deliverable:** ADR-001 through ADR-004 drafted.
- **Dev B learns:** That architecture is a set of *trade-offs recorded with reasoning*, not a list of technologies someone likes.
- **Success:** Dev B can argue the case *against* the chosen option for each ADR.

### Day 4 — Repository and tooling
- **Objective:** Code exists.
- **Tickets:** EDU-13
- **Dev B (implements):** Initialise the repo, Next.js App Router, TypeScript strict, Tailwind, ESLint, Prettier, the §13.1 folder structure, and a README.
- **Dev A:** Review the PR carefully — this is the first one, so set the standard now, including the `praise:` comments. Meanwhile, send the first outreach email for EDU-19 (counsel) and EDU-20 (ATC/syllabus sources).
- **Deliverable:** Merged PR; `pnpm dev` runs.
- **Dev B learns:** Branch → commit convention → PR → review → squash merge, end to end, on a small change.
- **Success:** A fresh clone runs in under 20 minutes following only the README.

### Day 5 — Local database and ORM
- **Objective:** Postgres in Docker with migrations working.
- **Tickets:** EDU-14, EDU-15
- **Dev B:** `docker-compose.yml` with Postgres 16 and MailHog; Prisma configured; a trivial first migration; `db:migrate`, `db:seed`, `db:reset` scripts.
- **Dev A:** Review; verify the migration applies cleanly from an empty database on your own machine (this is the check that catches "works on mine").
- **Deliverable:** Local database running; first migration committed.
- **Dev B learns:** Why migrations are versioned files in Git rather than hand-run SQL, and why "it works locally" is not evidence.
- **Success:** `pnpm db:reset && pnpm db:migrate && pnpm db:seed` works from scratch on both machines.

### Day 6 — CI pipeline
- **Objective:** Every PR is checked automatically.
- **Tickets:** EDU-16
- **Dev A (implements):** `ci.yml` with lint, typecheck, test, build, a Postgres service container, and dependency caching. Add one deliberately trivial test so the test job is real.
- **Dev B:** **Review Dev A's PR.** Ask about anything unclear — that questioning is the point of the exercise, not a formality.
- **Deliverable:** Green CI on every PR, under 5 minutes.
- **Dev B learns:** What CI actually does, why it must be fast, and that reviewing more senior code is a legitimate and expected activity.
- **Success:** A PR with a lint error is blocked from merging.

### Day 7 — Branch protection, PR template, commit linting
- **Objective:** The process becomes automatic rather than remembered.
- **Tickets:** EDU-17
- **Dev B:** Configure branch protection; add the PR template; set up Husky + commitlint; add the Jira-key check on PR titles.
- **Dev A:** Review; deliberately try to push directly to `main` and to open a PR with a bad commit message, and confirm both are rejected.
- **Deliverable:** Protected `main`; enforced conventions.
- **Dev B learns:** That good process is automated, not policed; and that testing a control by trying to break it is how you know it works.
- **Success:** Direct push to `main` fails; a non-conventional commit message fails.

### Day 8 — First deployment to staging
- **Objective:** Something is live.
- **Tickets:** EDU-18
- **Dev A:** Vercel project, Neon staging branch, environment variables and secrets, automatic deploy on merge to `main`, migrations in the deploy step.
- **Dev B:** Add a `/api/health` endpoint returning 200 plus database connectivity; write the *Environments* Confluence page from §21.2.
- **Deliverable:** `staging.<domain>` live and password-protected, `noindex`, deploying automatically.
- **Dev B learns:** The path from merge to a running environment; where secrets live and, crucially, where they must never live.
- **Success:** Merging a PR results in a visible change on staging without anyone doing anything.

### Day 9 — Research spikes
- **Objective:** Advance the two items that gate everything.
- **Tickets:** EDU-19, EDU-20
- **Dev A:** Copyright research — sources, publishers, ATC licensing route, site terms. Contact at least two IP lawyers with a scoped question and a request for a fee estimate.
- **Dev B:** Exam structure and syllabus research — question counts, durations, scoring, and the official topic taxonomy for the MVP subject, as a CSV.
- **Deliverable:** Two Confluence pages with findings and explicitly-marked open questions; a topic taxonomy CSV.
- **Dev B learns:** That research producing a documented "we still don't know, and here's who can tell us" is a legitimate and valuable sprint output.
- **Success:** The topic taxonomy is complete enough to seed the database.

### Day 10 — Sprint 0 review, retrospective, slack
- **Objective:** Close the sprint properly, and start the habit.
- **Dev A:** Facilitate the review — demo the CI pipeline and staging deploy. Then the retrospective.
- **Dev B:** Write the retro page and the first *Learning Log* entry. Absorb any spillover from Days 4–9 here.
- **Deliverable:** Retro notes with **exactly one** action item, as a ticket. Sprint 0 closed in Jira.
- **Dev B learns:** How a sprint ends; that velocity is measured, not asserted.
- **Success:** Sprint 0 shows a real (probably small) velocity number to plan Sprint 1 against.

---

## Sprint 1 — Domain model, identity, ingestion skeleton (Days 11–20)
**Sprint goal:** *A question can be imported, stored with full traceability, and a pupil can sign in.*

### Day 11 — Sprint 1 planning
- **Objective:** Plan against real capacity for the first time.
- **Both:** Review Sprint 0 velocity. State the sprint goal in one sentence. Refine and estimate EDU-21 through EDU-26 **together**. Check DoR on each.
- **Deliverable:** Sprint 1 committed with a written goal.
- **Dev B learns:** Estimation, and that a divergence between two estimates means the ticket is under-specified.
- **Success:** Every committed ticket has AC that both people read the same way.

### Day 12 — Content schema, part 1
- **Tickets:** EDU-21 · **Dev B implements, Dev A pairs for the first hour.**
- Subjects, topics (self-referencing tree), books, editions, volumes, chapters. `licence_status` on `BookEdition`.
- **Dev A:** Chase legal responses; begin transcribing questions into the spreadsheet template *by hand* — before the importer exists — to measure real cost.
- **Dev B learns:** Modelling a hierarchy in a relational database; why `licence_status` is a column and not a spreadsheet note.
- **Success:** Migration applies; the topic taxonomy from Day 9 seeds successfully.

### Day 13 — Content schema, part 2
- **Tickets:** EDU-21 (complete)
- **Dev B:** `SourceRef`, seed script, generated ERD into `docs/`. Open the PR.
- **Dev A:** Review, focusing on the topic/chapter separation — make Dev B explain *why* they are separate. If they cannot, the design has not landed.
- **Success:** A seeded question traces to book → edition → part → chapter → page → number, and independently to a topic.

### Day 14 — Question and version schema
- **Tickets:** EDU-22 · **Dev A implements** (this is the subtlest schema in the system)
- Questions, immutable `question_versions` with an update-rejecting trigger, answer options, the pool partial index, the `QuestionTypeRegistry` with `SINGLE_CHOICE` and its Zod schema.
- **Dev B:** Review. Write a test proving the immutability trigger actually rejects an `UPDATE`.
- **Dev B learns:** Database-enforced invariants, and why some rules belong in the database rather than the application.
- **Success:** An attempt to update a `question_version` fails at the database level, proven by a test.

### Day 15 — ADRs merged; identity begins
- **Tickets:** EDU-25 (close), EDU-23 (start)
- **Dev B:** Finalise ADRs 001–006 and merge; write the *Database Model* Confluence page.
- **Dev A:** Begin Auth.js magic-link configuration and the Resend integration.
- **Success:** ADRs merged and linked from Confluence; a magic-link email arrives in MailHog locally.

### Day 16 — Authentication
- **Tickets:** EDU-23 · **Dev A implements, Dev B reviews**
- Magic link end to end: request → email → callback → session. Single-use, 15-minute expiry, rate limiting. Sign-out.
- **Dev B:** Review with a specific brief: *find a way to reuse a magic link*. Write the test for whatever you find.
- **Dev B learns:** Session security fundamentals, and adversarial review as a discipline.
- **Success:** Sign-in works on staging from a real phone; a reused link is rejected.

### Day 17 — CSV importer skeleton
- **Tickets:** EDU-24 · **Dev B implements**
- CLI entry point, CSV parsing, Zod row schema, `--dry-run`, error reporting with row and column.
- **Dev A:** Deliver the real spreadsheet template and a genuine 20-row sample, including deliberately broken rows.
- **Dev B learns:** Building a tool for a human user who is not a developer; that good error messages are a feature.
- **Success:** A broken CSV produces errors an editor could act on without asking a developer.

### Day 18 — Importer validation rules
- **Tickets:** EDU-24 (complete)
- **Dev B:** All §10.4 validations, atomic batch failure, `IngestionBatch` recording, unit tests per rule.
- **Dev A:** Review; run the importer against your hand-transcribed rows and file bugs as a *user* of the tool, not as its reviewer.
- **Success:** 20 real questions import to `DRAFT`; every deliberately broken row is caught with a clear message.

### Day 19 — Privacy spike and buffer
- **Tickets:** EDU-26
- **Dev A:** Privacy research for minors — R12–R14; start the data inventory.
- **Dev B:** Absorb spillover. If none, write the *Local Development Setup* page and have Dev A follow it verbatim on a clean machine.
- **Dev B learns:** That documentation is validated by someone else executing it, not by the author rereading it.
- **Success:** Dev A sets up from scratch following only Dev B's page, and every friction point becomes a doc fix.

### Day 20 — Sprint 1 review, retro, slack
- **Both:** Demo on staging: sign in, and show imported questions in the database. Retro. Learning Log.
- **Success:** Sprint goal met or, if not, the reason is written down and acted on rather than absorbed.

---

## Sprint 2 — The exam engine and the first vertical slice (Days 21–30)
**Sprint goal:** *A real exam is generated from real questions and persisted, verifiable on staging.*

### Day 21 — Sprint 2 planning; templates
- **Both:** Plan. Refine EDU-27 through EDU-31.
- **Dev B:** Implement EDU-27 — `exam_templates`, `exam_blueprint_rules`, Zod-validated `scoring_config`, one seeded template using the EDU-20 findings.
- **Success:** A template exists that reflects real (or explicitly-flagged-as-approximate) exam parameters.

### Day 22 — Generator, part 1: pure selection
- **Tickets:** EDU-28 · **Pair for the full session.** This is the most important code in the product and the highest-value teaching hour in the plan.
- Signature, seeded PRNG, stratified sampling by topic and difficulty, no-duplicates guarantee.
- **Dev B learns:** What a pure function is *for* — testability, determinism, and the absence of hidden state — by writing one that matters.
- **Success:** Given a fixed seed and pool, output is byte-identical across runs.

### Day 23 — Generator, part 2: weighting
- **Tickets:** EDU-28 · **Dev B implements, Dev A reviews**
- Exposure weighting (`w_recency`, `w_exposure`, `w_quality`), option shuffling, `order_locked` handling.
- **Success:** A pupil who has seen 40 of 50 questions still gets a mostly-unseen exam.

### Day 24 — Generator tests
- **Tickets:** EDU-28 (complete)
- **Dev B:** Unit tests to ≥90%: empty pool, single-question pool, pool smaller than the blueprint, all-same-topic pool, seed stability.
- **Dev A:** Review the *tests*, not just the implementation. Ask: which of these would fail if the generator were subtly wrong?
- **Dev B learns:** Edge-case thinking, and that tests are reviewed as seriously as code.
- **Success:** Coverage gate passes in CI; a deliberately introduced off-by-one is caught by an existing test.

### Day 25 — Relaxation ladder
- **Tickets:** EDU-29 · **Dev B implements**
- The six-rung ladder, `generation_notes` recording, a typed error only at rung 6.
- **Success:** A 20-question exam generates from a 25-question pool, and the notes explain exactly what was relaxed.

### Day 26 — Persisting an attempt
- **Tickets:** EDU-30 · **Dev A implements** (transaction boundaries and snapshotting)
- `POST /api/exams`, transactional insert of attempt plus items, `presented_snapshot`, `option_order`, seed and generator version.
- **Dev B:** Review; write the integration test against a real Postgres, including a partial-failure case.
- **Dev B learns:** Transactions, and why a snapshot is stored even though the data is "already in the database".
- **Success:** An attempt persists atomically; killing the process mid-insert leaves no partial attempt.

### Day 27 — Attempt persistence complete; constraints
- **Tickets:** EDU-30 (complete)
- **Dev B:** Add and test the `UNIQUE (attempt_id, question_id)` and `(attempt_id, ordinal)` constraints; prove they reject violations.
- **Dev A:** Continue content transcription; prepare the 50-question batch.
- **Success:** The database refuses to store a duplicate question within one attempt, even if the generator has a bug.

### Day 28 — First real content batch
- **Tickets:** EDU-31 · **Dev A leads, Dev B supports**
- Import 50 legally cleared questions end to end. **Measure and record minutes per question.** Update the content estimate in Confluence with the real number.
- **Dev B learns:** That an estimate is revised against measurement, not defended.
- **Success:** 50 real questions in `DRAFT`; a real throughput figure exists and the M4 date is adjusted accordingly.

### Day 29 — Integration and staging verification
- **Both:** Generate a real exam from the 50 real questions on **staging**. Fix whatever is broken. Verify the attempt renders sensibly from its snapshot.
- **Deliverable:** A screenshot or recording of a real generated exam. This is the first genuinely motivating artifact of the project — share it.
- **Success:** Two different generation runs produce visibly different, valid exams from real content.

### Day 30 — Sprint 2 review, retro, and the 30-day checkpoint
- **Both:** Demo the vertical slice on staging. Retrospective. Learning Log entry.
- **Then, the checkpoint — answer these honestly:**
  1. What is our actual velocity, and how does it compare to the 13 SP assumption?
  2. What is the real minutes-per-question, and what does M4 look like with that number?
  3. Where is EDU-19 (legal)? If there is still no answer, is that a schedule risk or a project risk?
  4. Is the MVP scope in §5.2 still right, or has something we learned changed it?
  5. Is the teaching objective on track — is Dev B writing their own AC yet?
- **Deliverable:** An updated roadmap with revised dates, and a written note on any scope change.
- **Success:** The plan for Sprints 3+ is based on measured reality rather than on this document's assumptions.

---

# 28. Post-Day-30 Sprint Plan

From here, plan at sprint level. Each sprint has one goal; the tickets are from §16 and will be re-estimated against real velocity.

### Sprint 3 (Days 31–40) — *A pupil can take an exam on a phone*
- **Tickets:** EDU-32, EDU-33, EDU-34
- **Focus:** Dev B owns the exam runner UI (the largest frontend piece); Dev A owns the timing and save semantics.
- **Milestone:** M1 complete — a real end-to-end slice.
- **Watch for:** EDU-33 is 8 points and frontend work reliably expands. If it slips, cut the question navigator, not autosave.
- **Handover:** Dev B writes their own AC for at least two tickets this sprint.

### Sprint 4 (Days 41–50) — *A pupil gets a score and can review their answers* → **Internal alpha (v0.1.0-alpha)**
- **Tickets:** EDU-35, EDU-36, EDU-37, EDU-38, EDU-39, EDU-40
- **Focus:** Dev A owns scoring (pure function, heavy tests); Dev B owns results and review screens.
- **Milestone:** M2 — the full loop works. Both developers use it as real users for a week.
- **Handover:** **Dev B runs a production deployment, supervised.**
- **Also:** talk to 10 real pupils this sprint. Show them the alpha. Do this even if it feels early — especially if it feels early.

### Sprint 5 (Days 51–60) — *Content scales and quality is enforced*
- **Tickets:** EDU-41, EDU-42, EDU-43, EDU-44, EDU-45
- **Focus:** the content pipeline becomes something a non-developer can operate.
- **Milestone:** 300 verified questions.
- **Handover:** Dev B owns the release process and authors an ADR.
- **Decision point:** if minutes-per-question makes 500 questions implausible, this is where you hire a transcriber or reduce the private-beta content target — decide explicitly, don't drift.

### Sprint 6 (Days 61–70) — *Safe, private, and measurable* → **MVP feature-complete (v0.2.0-alpha)**
- **Tickets:** EDU-46, EDU-47, EDU-48, EDU-49, EDU-50
- **Focus:** privacy, authorisation, analytics, rate limiting.
- **Milestone:** M3 — everything in §5.2 exists.
- **Handover:** Dev B becomes primary incident responder.
- **Gate:** privacy notice sent for legal review. **Do not schedule private beta until EDU-19 has closed.**

### Sprint 7 (Days 71–80) — *Ready for real pupils* → **Private beta (v1.0.0-beta)**
- **Tickets:** EDU-51, EDU-52, EDU-53, EDU-54, EDU-55
- **Focus:** backup drill, load test, onboarding, incident runbook, recruitment.
- **Milestone:** M4 — 30 real pupils using it.
- **Handover:** Dev B facilitates planning and retrospective.
- **Gate:** all six §5.4 criteria measurable; legal clearance in hand.

### Sprint 8 (Days 81–90) — *Listen and fix*
- **No new features.** Fix what the beta surfaced. Interview at least 10 of the 30 pupils individually.
- **Output:** a written decision — continue, pivot, or stop — against the §5.4 criteria.
- **This sprint is the most likely to be skipped and the most important not to skip.** A team that ships a beta and immediately starts building practice mode has learned nothing from the beta.

### Sprint 9+ — *Post-MVP, reordered by what the beta taught you*
The default order is practice mode (EDU-56–58) → progress dashboard (EDU-59) → second subject with KaTeX (EDU-60, EDU-62) → content console (EDU-65). **Expect the beta to reorder this**, and treat any plan made now for Sprint 9 as a placeholder rather than a commitment.

---

# 29. Questions for Founders

Ordered by how much the answer changes the design. The first six can change whether the project proceeds at all.

## Blocking — legal and content feasibility

1. **Do you have any existing relationship with the ATC, a publisher such as Զանգակ, or an author of these books?** A single warm introduction could compress the licensing path from months to weeks and is the highest-leverage asset you might already hold.
2. **What is your budget, in money, for legal advice and content transcription?** If it is more than roughly zero, the plan changes materially — money buys back calendar weeks faster than anything else available to you.
3. **Are you willing to launch using only published past exam papers plus originally authored questions**, if licensing the շտեմարան books proves slow or impossible? Answering "no" makes the whole project contingent on a negotiation you do not control.
4. **Is this intended to become a revenue business, or is it primarily a portfolio and teaching project that would be nice to monetise?** Given a market of roughly 10–20k pupils per cohort, this changes what "success" means, how much you should invest, and whether the grades 5–11 expansion should be planned from the start rather than kept as an option.
5. **Where will the company be established, and where will the data live?** This determines whether GDPR applies alongside Armenian law and therefore the shape of the entire privacy workstream.
6. **Are either of you personally comfortable being the accountable party for minors' personal data?** If not, that is a reason to reconsider requiring accounts at all — an anonymous, local-storage-only practice tool is a genuinely different and much lighter product.

## Materially changes MVP and architecture

7. **Which single subject should the MVP launch with?** My recommendation is a text-only subject (Armenian History or Armenian Language) to defer LaTeX and diagrams. If you believe Mathematics is the only subject pupils would actually pay for, say so — it adds roughly two sprints and changes the risk profile, and that may still be the right call.
8. **How closely must the simulation match the real exam to be credible?** If pupils will reject anything that isn't exact, EDU-20 becomes a blocker rather than a spike, and approximate scoring is not acceptable at launch.
9. **Is the entrance exam currently paper-based or computer-based?** A computer-based exam makes "exam-realistic" a much more specific and demanding UI requirement.
10. **Should a pupil be able to start an exam before creating an account?** My recommendation is yes, with the account required at submission. It is cheap to build if decided now and awkward to retrofit.
11. **How important is offline use?** If a meaningful share of your users have unreliable connectivity, a PWA with offline exam-taking moves from Post-MVP toward MVP, and that is a significant architectural commitment.
12. **Do you want explanations to be mandatory for every published question?** Mandatory explanations roughly double transcription cost per question, and they may be the single biggest differentiator from free PDF archives. This is a real trade and I do not think there is an obvious answer.

## Changes the data model or exam engine

13. **Should practice and exam results be visible to a pupil in one combined progress view, or kept strictly separate?** Combining them is friendlier and statistically misleading; separating them is honest and more confusing. It affects the analytics model.
14. **Do you want to support more than one exam blueprint per subject at launch** (e.g. a full mock plus a short 20-question warm-up)? Cheap now, moderately awkward later.
15. **How should a pupil's history be treated when a question's correct answer is later corrected** — silently leave old scores, rescore automatically, or notify and offer a rescore? I have recommended notify-and-offer, but it is a product-values question, not a technical one.
16. **Do you anticipate needing question types beyond single-choice within the first year?** If matching or numeric-entry questions are certain, the registry design should be exercised with a second type early rather than discovered later.

## Changes schedule and process

17. **Realistically, how many hours per week will each of you sustain over six months, including bad weeks?** The estimates assume ~10 hours per person. If the honest answer is 5, every date roughly doubles and it is far better to know that now.
18. **Are there fixed dates you are working toward** — an exam season, a grant deadline, a demo? The plan currently has no external deadline, and if one exists it changes prioritisation immediately.
19. **How firm is the teaching objective relative to the shipping objective?** They conflict occasionally: pairing and letting Dev B struggle productively costs velocity. Knowing which wins in a given week prevents a lot of quiet friction.
20. **What would make you decide to stop?** Write the kill criteria down now, while you are unattached to the outcome. §5.4 proposes some; you should own them. A side project without stopping conditions tends to end in slow attrition and resentment rather than a clean decision.

## Worth answering, but safely deferrable

21. **What is the product called, and is the domain available?** Needed before public beta, not before Sprint 0.
22. **Do you want a teacher/tutor offering eventually?** It affects long-range modelling but nothing in the MVP.
23. **Should the diaspora be a target audience?** Affects i18n priority and content emphasis, not architecture.
24. **What is the support model once real pupils use it** — who answers an email at 22:00 the night before an exam? Needed by M4, not before.
25. **Who owns the intellectual property between the two of you, and what happens if one of you stops?** Uncomfortable, deferrable by a few weeks, and considerably more uncomfortable if left until it matters.

---

*End of design document. No application code has been written, by design.*

**Immediate next actions, in order:**
1. Answer questions 1–6.
2. Create EDU-19 and EDU-20 and start them today — they are the longest-lead items and neither requires a line of code.
3. Book Day 1.
