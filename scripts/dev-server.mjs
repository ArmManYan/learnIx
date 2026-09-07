/**
 * LX-6 — a zero-dependency preview server for the student exam UI.
 *
 * ============================================================================
 * WHAT THIS IS, AND WHAT IT IS NOT
 * ============================================================================
 *
 * This exists so the UI can be opened in a browser and tested TODAY, on a
 * machine with nothing installed but Node. It uses only built-in modules, so
 * there is no `npm install`, no bundler, no Postgres and no Docker.
 *
 * It is **not** the production backend. The production backend is
 * `src/attempt/*` (LX-5) behind Next.js route handlers, which do not exist yet
 * — see docs/lx6-student-ui.md for why.
 *
 * What is REAL here:
 *   - the questions. Loaded from data/items/ENG/*.json, the actual authored
 *     bank: real stems, real Armenian option labels, real answer keys.
 *   - the HTTP contract. Every endpoint's URL, request and response shape is
 *     the one the real route handlers will implement, so the browser client
 *     swaps over without a rewrite.
 *   - the guarantees the UI is supposed to be tested against: the answer key is
 *     absent from every pre-submission response, the deadline is computed and
 *     enforced server-side, answers persist per-keystroke-save, and submission
 *     is idempotent.
 *   - the scoring rules, mirroring src/attempt/scoring.ts.
 *
 * What is FAKE here, and must not be mistaken for working:
 *   - **storage is a Map in memory.** Restart the process and every attempt is
 *     gone. The real engine persists to Postgres.
 *   - **there is no identity.** Every request is the same anonymous student.
 *     The real system needs sessions and per-attempt ownership checks, which
 *     LX-5 flagged as an open vulnerability.
 *   - **the on-disk bank is treated as approved.** It is not: all 240 items are
 *     drafts that have never been through LX-3 review. The real engine refuses
 *     to put a draft in a paper, and that refusal is a feature. This server
 *     bypasses it purely so there is something to render.
 *   - **item selection is not the LX-5 generator.** It is a deterministic slice
 *     for a stable demo, not the seeded-random, recency-avoiding selection.
 *
 * Run:  node scripts/dev-server.mjs
 * Then: http://localhost:3000
 *
 * Options:  PORT=4000 node scripts/dev-server.mjs
 *           http://localhost:3000/?minutes=2   short clock, to test expiry
 */

import { createServer } from 'node:http'
import { readFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const WEB = path.join(ROOT, 'web')
const BANK = path.join(ROOT, 'data', 'items', 'ENG')
const PORT = Number(process.env.PORT ?? 3000)

const SCORING_VERSION = 'lx5.1-demo'
const DEFAULT_DURATION_MINUTES = 180

// ---------------------------------------------------------------------------
// The demo paper
//
// Twelve questions rather than the real paper's eighty: enough to exercise
// every format, several topics and a meaningful per-topic breakdown, few enough
// that a person testing the UI can finish one.
// ---------------------------------------------------------------------------

/** file -> how many of its items to take. Chosen for format and topic spread. */
const DEMO_PAPER = [
  { file: 's1-gram-tense.json', take: 2 },
  { file: 's1-vocab-syn.json', take: 2 },
  { file: 's1-read-main.json', take: 1 },
  { file: 's1-usage-prep.json', take: 1 },
  { file: 's1-vocab-conf.json', take: 1 },
  { file: 's2-gram-mod.json', take: 2 },
  { file: 's2-usage-cloze.json', take: 1 },
  { file: 's3-read-inf.json', take: 1 },
  { file: 's3-vocab-syn.json', take: 1 },
]

let bankCache = null

async function loadBank() {
  if (bankCache) return bankCache
  if (!existsSync(BANK)) {
    throw new Error(`the ENG item bank is missing at ${BANK}`)
  }
  const files = await readdir(BANK)
  const byFile = new Map()
  for (const file of files.filter((f) => f.endsWith('.json'))) {
    const parsed = JSON.parse(await readFile(path.join(BANK, file), 'utf8'))
    byFile.set(file, Array.isArray(parsed) ? parsed : [parsed])
  }
  bankCache = byFile
  return byFile
}

/**
 * Split one authored item into the two halves the real schema keeps in separate
 * columns: what the pupil may see, and what only the server may see.
 *
 * This is the whole answer-key boundary in miniature. `presented` is built by
 * copying named fields, never by deleting fields from the source — so a new
 * field on an item cannot leak by being forgotten about.
 */
function splitItem(raw, ordinal, sectionOrdinal) {
  const presented = {
    itemRef: `DEMO-${String(ordinal).padStart(3, '0')}`,
    format: raw.format,
    stem: raw.stem,
    pointValue: raw.pointValue,
    topicCode: raw.topic,
  }
  const answerKey = { format: raw.format, explanation: raw.explanation ?? null }

  if (raw.format === 'mcq') {
    presented.options = shuffle(raw.options).map((o) => ({ label: o.label, body: o.body }))
    answerKey.correctLabel = raw.options.find((o) => o.isCorrect)?.label
  }

  if (raw.format === 'short_answer') {
    answerKey.acceptedAnswers = (raw.acceptedAnswers ?? []).map((a) => ({
      value: a.value,
      matchMode: a.matchMode ?? 'normalized',
      numericTolerance: a.numericTolerance ?? null,
    }))
  }

  if (raw.format === 'extended') {
    presented.parts = (raw.parts ?? []).map((part, index) => {
      const view = {
        ordinal: index + 1,
        format: part.format,
        stem: part.stem,
        pointValue: part.pointValue,
        topicCode: part.topic ?? raw.topic,
      }
      if (part.format === 'mcq') {
        view.options = shuffle(part.options ?? []).map((o) => ({ label: o.label, body: o.body }))
      }
      return view
    })
    answerKey.parts = (raw.parts ?? []).map((part, index) => ({
      ordinal: index + 1,
      format: part.format,
      pointValue: part.pointValue,
      topicCode: part.topic ?? raw.topic,
      correctLabel: part.format === 'mcq' ? part.options?.find((o) => o.isCorrect)?.label : undefined,
      acceptedAnswers:
        part.format === 'short_answer'
          ? (part.acceptedAnswers ?? []).map((a) => ({
              value: a.value,
              matchMode: a.matchMode ?? 'normalized',
              numericTolerance: a.numericTolerance ?? null,
            }))
          : undefined,
      explanation: part.explanation ?? null,
    }))
  }

  return {
    ordinal,
    sectionOrdinal,
    topicCode: raw.topic,
    pointValue: raw.pointValue,
    presented,
    answerKey,
  }
}

function shuffle(input) {
  const out = [...(input ?? [])]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

async function buildPaper() {
  const bank = await loadBank()
  const items = []
  let ordinal = 1
  for (const spec of DEMO_PAPER) {
    const pool = bank.get(spec.file) ?? []
    const section = spec.file.startsWith('s1') ? 1 : spec.file.startsWith('s2') ? 2 : 3
    for (const raw of pool.slice(0, spec.take)) {
      items.push(splitItem(raw, ordinal, section))
      ordinal += 1
    }
  }
  if (items.length === 0) throw new Error('no items could be loaded from the bank')
  return items
}

// ---------------------------------------------------------------------------
// Attempt store — in memory, see the header
// ---------------------------------------------------------------------------

const attempts = new Map()
let nextRef = 1

const refFor = () => `LX-A-${String(nextRef++).padStart(6, '0')}`

/** Seconds left, computed here and never accepted from the client. */
function remainingSeconds(attempt) {
  if (!attempt.deadlineAt) return null
  return Math.max(0, Math.ceil((attempt.deadlineAt.getTime() - Date.now()) / 1000))
}

/** The pre-submission representation. Carries no key, at any depth. */
function attemptView(attempt) {
  return {
    ref: attempt.ref,
    status: attempt.status,
    blueprintCode: attempt.blueprintCode,
    subjectCode: 'ENG',
    durationMinutes: attempt.durationMinutes,
    startedAt: attempt.startedAt,
    deadlineAt: attempt.deadlineAt,
    remainingSeconds: remainingSeconds(attempt),
    serverTime: new Date(),
    // The paper is withheld until the clock starts, exactly as LX-5 does it: a
    // pupil must not be able to read the questions while the clock is stopped.
    items:
      attempt.status === 'generated'
        ? []
        : attempt.items.map((item) => {
            const answer = attempt.answers.get(item.ordinal)
            return {
              ordinal: item.ordinal,
              sectionOrdinal: item.sectionOrdinal,
              ...item.presented,
              answer: answer ? { response: answer.response, flagged: answer.flagged, answeredAt: answer.answeredAt } : undefined,
            }
          }),
  }
}

// ---------------------------------------------------------------------------
// Scoring — mirrors src/attempt/scoring.ts. The canonical rules live there.
// ---------------------------------------------------------------------------

const normalize = (v) => String(v).trim().replace(/\s+/g, ' ').toLocaleLowerCase()

function matchesAccepted(response, accepted) {
  if (accepted.matchMode === 'exact') return String(response).trim() === accepted.value.trim()
  if (accepted.matchMode === 'numeric') {
    const got = Number(String(response).trim().replace(',', '.'))
    const want = Number(accepted.value.trim().replace(',', '.'))
    if (!Number.isFinite(got) || !Number.isFinite(want)) return false
    return Math.abs(got - want) <= (accepted.numericTolerance ?? 0)
  }
  return normalize(response) === normalize(accepted.value)
}

const answeredText = (r) => (r && typeof r.text === 'string' ? r.text.trim() : '')
const answeredLabel = (r) => (r && typeof r.label === 'string' ? r.label.trim() : '')

/**
 * One question -> one or more scored rows. An `extended` task produces one row
 * per claim, each against the claim's own topic, so the breakdown is per claim.
 */
function scoreItem(item, response) {
  const key = item.answerKey

  if (key.format === 'extended') {
    const given = new Map((response?.parts ?? []).map((p) => [p.ordinal, p]))
    return (key.parts ?? []).map((part) => {
      const got = given.get(part.ordinal)
      const answered = !!got && (answeredLabel(got) !== '' || answeredText(got) !== '')
      let correct = false
      if (answered && part.format === 'mcq') correct = answeredLabel(got) === String(part.correctLabel ?? '').trim()
      else if (answered) correct = (part.acceptedAnswers ?? []).some((a) => matchesAccepted(answeredText(got), a))
      return {
        ordinal: item.ordinal,
        topicCode: part.topicCode,
        pointValue: part.pointValue,
        pointsAwarded: correct ? part.pointValue : 0,
        answered,
        correct,
      }
    })
  }

  let answered = false
  let correct = false
  if (key.format === 'mcq') {
    answered = answeredLabel(response) !== ''
    correct = answered && answeredLabel(response) === String(key.correctLabel ?? '').trim()
  } else {
    answered = answeredText(response) !== ''
    correct = answered && (key.acceptedAnswers ?? []).some((a) => matchesAccepted(answeredText(response), a))
  }

  return [
    {
      ordinal: item.ordinal,
      topicCode: item.topicCode,
      pointValue: item.pointValue,
      pointsAwarded: correct ? item.pointValue : 0,
      answered,
      correct,
    },
  ]
}

const round2 = (n) => Math.round(n * 100) / 100

function scoreAttempt(attempt) {
  const rows = attempt.items.flatMap((item) => scoreItem(item, attempt.answers.get(item.ordinal)?.response))

  const rawPoints = round2(rows.reduce((t, r) => t + r.pointsAwarded, 0))
  const maxPoints = round2(rows.reduce((t, r) => t + r.pointValue, 0))

  const topics = new Map()
  for (const row of rows) {
    const t = topics.get(row.topicCode) ?? {
      topicCode: row.topicCode,
      rawPoints: 0,
      maxPoints: 0,
      correctCount: 0,
      answeredCount: 0,
      // The denominator is blueprint coverage, not attempt completeness — a
      // skipped question still counts against its topic. docs/lx6-student-ui.md.
      questionCount: 0,
    }
    t.rawPoints += row.pointsAwarded
    t.maxPoints += row.pointValue
    t.correctCount += row.correct ? 1 : 0
    t.answeredCount += row.answered ? 1 : 0
    t.questionCount += 1
    topics.set(row.topicCode, t)
  }
  for (const t of topics.values()) {
    t.rawPoints = round2(t.rawPoints)
    t.maxPoints = round2(t.maxPoints)
  }

  return {
    ref: attempt.ref,
    status: 'submitted',
    submittedAt: attempt.submittedAt,
    submissionReason: attempt.submissionReason,
    rawPoints,
    maxPoints,
    // A linear stand-in on the blueprint's bounds. LX-2 names a conversion
    // table per subject (ATC_ENG_LANG_CONVERSION_V1) and none was supplied, so
    // this is NOT the ATC's mapping and the UI must label it.
    scaledScore: maxPoints > 0 ? round2((rawPoints / maxPoints) * 20) : 0,
    scaleBasis: 'linear_approximation',
    correctCount: rows.filter((r) => r.correct).length,
    incorrectCount: rows.filter((r) => !r.correct && r.answered).length,
    unansweredCount: rows.filter((r) => !r.answered).length,
    scoringVersion: SCORING_VERSION,
    topics: [...topics.values()].sort((a, b) => a.topicCode.localeCompare(b.topicCode)),
    rows,
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

const json = (res, status, body) => {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(payload)
}

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (chunk) => {
      data += chunk
      if (data.length > 1e6) reject(new Error('body too large'))
    })
    req.on('end', () => {
      if (data === '') return resolve({})
      try {
        resolve(JSON.parse(data))
      } catch {
        reject(new Error('body is not valid JSON'))
      }
    })
    req.on('error', reject)
  })

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

async function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '')
  const file = path.join(WEB, rel)
  // Refuse anything that escapes web/, so a crafted path cannot read the repo.
  if (!file.startsWith(WEB)) {
    res.writeHead(403).end('forbidden')
    return
  }
  try {
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found')
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`)
  const segments = url.pathname.split('/').filter(Boolean)

  if (segments[0] !== 'api') return serveStatic(res, url.pathname)

  try {
    // POST /api/attempts  -> generate
    if (req.method === 'POST' && segments.length === 2 && segments[1] === 'attempts') {
      const body = await readBody(req)
      const minutes = Number(body.minutes) > 0 ? Number(body.minutes) : DEFAULT_DURATION_MINUTES
      const attempt = {
        ref: refFor(),
        status: 'generated',
        blueprintCode: 'DEMO_ENG_PREVIEW',
        durationMinutes: minutes,
        items: await buildPaper(),
        answers: new Map(),
        startedAt: null,
        deadlineAt: null,
        submittedAt: null,
        submissionReason: null,
        result: null,
      }
      attempts.set(attempt.ref, attempt)
      return json(res, 201, {
        ref: attempt.ref,
        status: attempt.status,
        blueprintCode: attempt.blueprintCode,
        subjectCode: 'ENG',
        durationMinutes: attempt.durationMinutes,
        itemCount: attempt.items.length,
        totalPointValue: attempt.items.reduce((t, i) => t + i.pointValue, 0),
      })
    }

    const ref = segments[2]
    const attempt = ref ? attempts.get(ref) : undefined
    if (segments[1] === 'attempts' && ref && !attempt) {
      return json(res, 404, { error: `no attempt ${ref}` })
    }

    // POST /api/attempts/:ref/start
    if (req.method === 'POST' && segments[3] === 'start' && attempt) {
      if (attempt.status !== 'generated') {
        return json(res, 409, { error: `attempt ${ref} is ${attempt.status} and cannot be started` })
      }
      attempt.status = 'in_progress'
      attempt.startedAt = new Date()
      attempt.deadlineAt = new Date(attempt.startedAt.getTime() + attempt.durationMinutes * 60_000)
      return json(res, 200, attemptView(attempt))
    }

    // GET /api/attempts/:ref  -> resume
    if (req.method === 'GET' && segments.length === 3 && attempt) {
      return json(res, 200, attemptView(attempt))
    }

    // PUT /api/attempts/:ref/answers/:ordinal
    if (req.method === 'PUT' && segments[3] === 'answers' && attempt) {
      const ordinal = Number(segments[4])
      const item = attempt.items.find((i) => i.ordinal === ordinal)
      if (!item) return json(res, 404, { error: `no question ${segments[4]}` })
      if (attempt.status !== 'in_progress') {
        return json(res, 409, { error: `attempt ${ref} is ${attempt.status}; answers are not accepted` })
      }
      // The deadline is checked here, server-side, at the moment of the write.
      if (remainingSeconds(attempt) <= 0) {
        return json(res, 409, { error: 'the deadline has passed; this answer was not saved' })
      }
      const body = await readBody(req)
      const previous = attempt.answers.get(ordinal)
      attempt.answers.set(ordinal, {
        response: body.response ?? previous?.response ?? null,
        flagged: typeof body.flagged === 'boolean' ? body.flagged : (previous?.flagged ?? false),
        answeredAt: new Date(),
      })
      return json(res, 200, {
        ordinal,
        savedAt: new Date(),
        remainingSeconds: remainingSeconds(attempt),
      })
    }

    // POST /api/attempts/:ref/submission
    if (req.method === 'POST' && segments[3] === 'submission' && attempt) {
      if (attempt.status === 'submitted') {
        // Idempotent: a second submit returns the stored score, never a rescore.
        return json(res, 200, { ...attempt.result, rows: undefined, alreadySubmitted: true })
      }
      if (attempt.status !== 'in_progress') {
        return json(res, 409, { error: `attempt ${ref} is ${attempt.status}` })
      }
      attempt.status = 'submitted'
      attempt.submittedAt = new Date()
      attempt.submissionReason = remainingSeconds(attempt) <= 0 ? 'expiry' : 'student'
      attempt.result = scoreAttempt(attempt)
      return json(res, 200, { ...attempt.result, rows: undefined, alreadySubmitted: false })
    }

    // GET /api/attempts/:ref/review  -> the ONLY key-bearing response
    if (req.method === 'GET' && segments[3] === 'review' && attempt) {
      if (attempt.status !== 'submitted') {
        return json(res, 409, {
          error: `attempt ${ref} is ${attempt.status}. The review shows the answers, so it is only available once submitted.`,
        })
      }
      const marks = new Map()
      for (const row of attempt.result.rows) {
        const running = marks.get(row.ordinal) ?? { correct: true, answered: false, points: 0 }
        running.correct = running.correct && row.correct
        running.answered = running.answered || row.answered
        running.points += row.pointsAwarded
        marks.set(row.ordinal, running)
      }

      return json(res, 200, {
        ref: attempt.ref,
        result: { ...attempt.result, rows: undefined },
        items: attempt.items.map((item) => {
          const answer = attempt.answers.get(item.ordinal)
          const mark = marks.get(item.ordinal)
          return {
            ordinal: item.ordinal,
            sectionOrdinal: item.sectionOrdinal,
            ...item.presented,
            answer: answer ? { response: answer.response, flagged: answer.flagged } : undefined,
            correct: mark?.correct ?? false,
            answered: mark?.answered ?? false,
            pointsAwarded: mark?.points ?? 0,
            correctLabel: item.answerKey.correctLabel,
            acceptedAnswers: item.answerKey.acceptedAnswers?.map((a) => a.value),
            explanation: item.answerKey.explanation,
            parts: item.presented.parts?.map((part) => {
              const key = item.answerKey.parts?.find((k) => k.ordinal === part.ordinal)
              return {
                ...part,
                correctLabel: key?.correctLabel,
                acceptedAnswers: key?.acceptedAnswers?.map((a) => a.value),
                explanation: key?.explanation ?? null,
              }
            }),
          }
        }),
      })
    }

    return json(res, 404, { error: `no route for ${req.method} ${url.pathname}` })
  } catch (error) {
    return json(res, 500, { error: error instanceof Error ? error.message : String(error) })
  }
})

server.listen(PORT, () => {
  const line = '='.repeat(66)
  console.log(`\n${line}`)
  console.log('  LearnIx — student exam UI preview')
  console.log(line)
  console.log(`\n  Open:  http://localhost:${PORT}\n`)
  console.log('  Short clock, to watch the countdown expire:')
  console.log(`         http://localhost:${PORT}/?minutes=2\n`)
  console.log('  Questions come from the real ENG bank on disk.')
  console.log('  Storage is in memory — restarting loses every attempt.')
  console.log('  This is a UI preview, NOT the production backend.')
  console.log('  See docs/lx6-student-ui.md.\n')
})
