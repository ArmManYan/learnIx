/**
 * LX-3 — the authoring and review workflow.
 *
 * The path is: `pnpm item new` -> edit the file -> `pnpm item create` ->
 * `pnpm item submit` -> `pnpm review queue` -> `pnpm review approve|reject`.
 * docs/review-checklist.md is what the reviewer works through; README.md §
 * "Writing an item" is the short version.
 *
 * Nothing in this module is the enforcement layer. Every rule that matters —
 * provenance at creation, the transition graph, a reviewer who is not the
 * author, an approval that post-dates its submission — is a constraint or a
 * trigger in prisma/migrations/20260827090000_lx3_authoring_and_review. This is
 * the layer that makes following those rules the shortest path.
 */

export { CHECKLIST, CHECKLIST_VERSION, REJECTION_REASONS, checkForReason, renderChecklist } from './checklist.js'
export type { Check } from './checklist.js'
export { AuthoringError } from './errors.js'
export {
  DEFAULT_LABELS,
  itemTemplate,
  parseItemInput,
  resolvePart,
} from './input.js'
export type { AcceptedAnswerInput, ItemInput, OptionInput, PartInput } from './input.js'
export {
  createDraft,
  findItem,
  itemDetail,
  replaceDraft,
  retire,
  storedAsPreflight,
  submitForReview,
  withdraw,
} from './items.js'
export type { CreatedItem, ItemDetail, SubmitResult } from './items.js'
export { blocking, preflight, renderFindings } from './preflight.js'
export { renderHistory, renderItem, renderQueue, renderReasonCounts } from './render.js'
export type { Finding, PreflightItem, PreflightOption, Severity } from './preflight.js'
export { approve, keyBalance, reject, rejectionReasons, reviewQueue } from './review.js'
export type { Decision, KeyBalance, QueueEntry, ReasonCount, Rejection } from './review.js'
