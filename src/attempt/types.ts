/**
 * The shapes that cross the boundary, and the one that does not.
 *
 * This file is layer 2 of the answer-key guarantee (design note §3). Layer 1 is
 * the `attempt_item_presentation` view, which physically lacks the key column;
 * layer 3 is the test that walks every pre-submission response. This layer is
 * the types: `AttemptItemView` has no field a key could live in, at any depth,
 * so adding one is a deliberate type change that shows up in a diff rather than
 * a property that quietly appears in a JSON body.
 *
 * The naming rule that makes that reviewable: anything called `*View` is
 * client-facing and carries no key. Anything called `*Key` is server-only and
 * is reachable from exactly two functions, both of which refuse an attempt that
 * is not `submitted`.
 */

export type ItemFormat = 'mcq' | 'short_answer' | 'extended'
export type PartFormat = 'mcq' | 'short_answer'
export type MatchMode = 'exact' | 'normalized' | 'numeric'
export type AttemptStatus = 'generated' | 'in_progress' | 'submitted' | 'abandoned'
/**
 * Whether `scaledScore` came from the ATC's published conversion table or from
 * our linear stand-in. Always the latter today — LX-2 names a table per subject
 * and never supplied one. See `scale()` in scoring.ts.
 */
export type ScaleBasis = 'linear_approximation' | 'official_conversion_table'
export type SubmissionReason = 'student' | 'expiry'
export type LateWritePolicy = 'reject' | 'accept_within_grace'

// ---------------------------------------------------------------------------
// What the pupil sees. Persisted as attempt_item.presented.
// ---------------------------------------------------------------------------

export interface PresentedOption {
  /** The option's identity. Correctness is never inferred from position. */
  label: string
  body: string
}

export interface PresentedPart {
  ordinal: number
  format: PartFormat
  stem: string
  pointValue: number
  topicCode: string
  options?: PresentedOption[] | undefined
}

export interface Presented {
  itemRef: string
  format: ItemFormat
  stem: string
  pointValue: number
  topicCode: string
  /** In presented order, which is shuffled per attempt and is not the authored order. */
  options?: PresentedOption[] | undefined
  parts?: PresentedPart[] | undefined
}

// ---------------------------------------------------------------------------
// The key. Persisted as attempt_item.answer_key. Never selected by a
// pre-submission read — see repository.ts.
// ---------------------------------------------------------------------------

export interface AcceptedAnswerKey {
  value: string
  matchMode: MatchMode
  numericTolerance: number | null
}

export interface PartKey {
  ordinal: number
  format: PartFormat
  pointValue: number
  /** Claims keep their own topic, so the per-topic breakdown works at claim level. */
  topicId: string
  correctLabel?: string | undefined
  acceptedAnswers?: AcceptedAnswerKey[] | undefined
  explanation: string | null
}

export interface AnswerKey {
  format: ItemFormat
  correctLabel?: string | undefined
  acceptedAnswers?: AcceptedAnswerKey[] | undefined
  explanation: string | null
  parts?: PartKey[] | undefined
}

// ---------------------------------------------------------------------------
// Responses. Canonical stored shape, so the database says what it holds rather
// than leaving a bare string whose meaning depends on the item's format.
// ---------------------------------------------------------------------------

export interface McqResponse {
  kind: 'mcq'
  /** The chosen option's label. Never its index. */
  label: string
}

export interface ShortAnswerResponse {
  kind: 'short_answer'
  text: string
}

export interface ExtendedResponse {
  kind: 'extended'
  parts: { ordinal: number; label?: string | undefined; text?: string | undefined }[]
}

export type AnswerResponse = McqResponse | ShortAnswerResponse | ExtendedResponse

// ---------------------------------------------------------------------------
// Client-facing views. No key at any depth.
// ---------------------------------------------------------------------------

export interface AttemptItemView {
  ordinal: number
  sectionOrdinal: number
  itemRef: string
  topicCode: string
  format: ItemFormat
  pointValue: number
  stem: string
  options?: PresentedOption[] | undefined
  parts?: PresentedPart[] | undefined
  /** The pupil's own saved response. Their answer, never whether it is right. */
  answer?: { response: AnswerResponse | null; flagged: boolean; answeredAt: Date } | undefined
}

export interface AttemptView {
  ref: string
  status: AttemptStatus
  blueprintCode: string
  subjectCode: string
  durationMinutes: number
  startedAt: Date | null
  deadlineAt: Date | null
  /** Computed in Postgres from deadline_at. No client value is ever accepted. */
  remainingSeconds: number | null
  /** Server clock at the moment of the read, so a caller can show a countdown. */
  serverTime: Date
  items: AttemptItemView[]
}

/**
 * The `generated` state: everything except the paper. Deliberately carries no
 * items — a pupil must not be able to read the questions while the clock is
 * stopped, so the items are not returned until `startAttempt`.
 */
export interface AttemptSummary {
  ref: string
  status: AttemptStatus
  blueprintCode: string
  subjectCode: string
  durationMinutes: number
  itemCount: number
  totalPointValue: number
  createdAt: Date
}

// ---------------------------------------------------------------------------
// Post-submission only.
// ---------------------------------------------------------------------------

export interface TopicScoreView {
  topicCode: string
  rawPoints: number
  maxPoints: number
  correctCount: number
  answeredCount: number
  questionCount: number
}

export interface AttemptResultView {
  ref: string
  status: 'submitted'
  submittedAt: Date
  submissionReason: SubmissionReason
  /** The headline figure. This one is real: it is the marks actually earned. */
  rawPoints: number
  maxPoints: number
  /**
   * On the blueprint's `final_scale_min`..`final_scale_max` (0–20 everywhere
   * today). **Read `scaleBasis` before displaying it.** LX-2 names a conversion
   * table per subject and the table was never supplied, so this is currently a
   * linear stand-in and must be labelled as one.
   */
  scaledScore: number
  scaleBasis: ScaleBasis
  correctCount: number
  incorrectCount: number
  unansweredCount: number
  scoringVersion: string
  topics: TopicScoreView[]
  /** True when this call found the attempt already scored and returned that. */
  alreadySubmitted: boolean
}

/** The review screen. The only view that carries correctness. */
export interface AttemptReviewItemView extends AttemptItemView {
  correct: boolean
  answered: boolean
  pointsAwarded: number
  correctLabel?: string | undefined
  acceptedAnswers?: string[] | undefined
  explanation: string | null
}

export interface AttemptReviewView {
  ref: string
  result: AttemptResultView
  items: AttemptReviewItemView[]
}
