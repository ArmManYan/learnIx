/**
 * LX-6 — the student exam UI.
 *
 * A thin client. It renders what the server sends and posts what the pupil
 * does; it holds no answer key, computes no score, and owns no clock.
 *
 * Three properties are worth reading the code for, because they are the ones
 * the ticket is actually about:
 *
 *  1. **Every answer and flag hits the server as it happens.** There is no
 *     submit-time batch. `state.answers` exists only to render the current
 *     screen without a refetch; the server's copy is the truth, and a reload at
 *     any moment restores from it. Killing the tab loses nothing.
 *
 *  2. **The countdown is the server's.** `syncClock` anchors to the server's
 *     `remainingSeconds`; the local interval only interpolates between
 *     anchors, and re-anchors on load, on resume, every 60s, and after any tick
 *     gap that suggests we were suspended. The wall clock is never read.
 *
 *  3. **The answer key does not exist here until submission.** No pre-
 *     submission response carries one — the server enforces that — and the
 *     results screen fetches `/review` only after the submit call has come back
 *     accepted. Nothing is shown optimistically.
 */

import {
  formatRemaining,
  hasExpired,
  monotonicNow,
  needsResync,
  remainingSecondsAt,
  syncClock,
} from './countdown.js'

// ---------------------------------------------------------------------------

const $ = (id) => document.getElementById(id)
const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

const state = {
  ref: null,
  attempt: null,
  index: 0,
  /** ordinal -> { response, flagged }. A render cache, never the source of truth. */
  answers: new Map(),
  clock: null,
  ticker: null,
  lastTick: undefined,
  submitting: false,
}

const announce = (message) => {
  $('live').textContent = message
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

async function api(method, path, body) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(payload.error ?? `${method} ${path} failed (${response.status})`)
  return payload
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

function show(view) {
  for (const id of ['view-start', 'view-exam', 'view-results']) {
    $(id).hidden = id !== view
  }
  window.scrollTo(0, 0)
}

// ---------------------------------------------------------------------------
// Clock
// ---------------------------------------------------------------------------

function applyClock(reading) {
  state.clock = syncClock(reading)
  paintClock()
}

function paintClock() {
  if (!state.clock) return
  const seconds = remainingSecondsAt(state.clock)
  $('clock-time').textContent = formatRemaining(seconds)

  const node = $('clock')
  node.classList.toggle('clock--warn', seconds <= 300 && seconds > 60)
  node.classList.toggle('clock--danger', seconds <= 60)
}

function startTicking() {
  stopTicking()
  state.ticker = setInterval(async () => {
    const now = monotonicNow()
    paintClock()

    // Re-anchor on the interval, and immediately if the gap since the last tick
    // says we were not running (a locked phone, a throttled background tab).
    if (state.clock && needsResync(state.clock, now, state.lastTick)) {
      state.lastTick = now
      await resync()
      return
    }
    state.lastTick = now

    if (state.clock && hasExpired(state.clock) && !state.submitting) {
      // The server decides; this only stops the pupil typing into a dead paper.
      await submit({ becauseExpired: true })
    }
  }, 1000)
}

function stopTicking() {
  if (state.ticker) clearInterval(state.ticker)
  state.ticker = null
}

/** Ask the server for the truth, and reset the display to match it. */
async function resync() {
  try {
    const view = await api('GET', `/attempts/${state.ref}`)
    if (view.status === 'submitted') {
      stopTicking()
      await showResults()
      return
    }
    state.attempt = view
    cacheAnswers(view)
    applyClock(view)
  } catch {
    // A failed re-sync must not stop the clock: the previous anchor is still
    // the best information we have, and it is monotonic, so it stays honest.
  }
}

// ---------------------------------------------------------------------------
// Exam
// ---------------------------------------------------------------------------

function cacheAnswers(view) {
  state.answers.clear()
  for (const item of view.items) {
    if (item.answer) {
      state.answers.set(item.ordinal, {
        response: item.answer.response ?? null,
        flagged: item.answer.flagged ?? false,
      })
    }
  }
}

const currentItem = () => state.attempt?.items[state.index]

/** Has this question been given an answer? Blank text does not count. */
function isAnswered(ordinal) {
  const entry = state.answers.get(ordinal)
  const response = entry?.response
  if (!response) return false
  if (typeof response.label === 'string' && response.label.trim() !== '') return true
  if (typeof response.text === 'string' && response.text.trim() !== '') return true
  if (Array.isArray(response.parts)) {
    return response.parts.some((p) => (p.label ?? p.text ?? '').toString().trim() !== '')
  }
  return false
}

const isFlagged = (ordinal) => state.answers.get(ordinal)?.flagged === true

function renderQuestion() {
  const item = currentItem()
  if (!item) return

  const root = $('question')
  root.replaceChildren()

  const meta = el('div', 'q__meta')
  meta.append(el('span', 'q__n', `Հարց ${item.ordinal} / ${state.attempt.items.length}`))
  meta.append(el('span', 'q__topic', item.topicCode))
  if (isFlagged(item.ordinal)) meta.append(el('span', 'q__flagged', '⚑ նշված'))
  root.append(meta)

  root.append(el('p', 'q__stem', item.stem))

  if (item.format === 'mcq') {
    root.append(renderOptions(`q${item.ordinal}`, item.options, currentLabel(item.ordinal), (label) => {
      // Re-render: the selected option's styling has to change.
      setResponse(item.ordinal, { label }, true)
    }))
  } else if (item.format === 'short_answer') {
    root.append(renderTextInput(currentText(item.ordinal), (text) => {
      // Never re-render on typing: it would destroy the input mid-word and
      // take the caret and the on-screen keyboard with it.
      setResponse(item.ordinal, { text }, false)
    }))
  } else if (item.format === 'extended') {
    for (const part of item.parts ?? []) {
      const block = el('div', 'part')
      block.append(el('p', 'part__stem', `(${part.ordinal}) ${part.stem}`))
      if (part.format === 'mcq') {
        // A radio group per claim. One shared name would make selecting an
        // answer in claim 2 silently clear claim 1.
        block.append(renderOptions(
          `q${item.ordinal}p${part.ordinal}`,
          part.options,
          currentPartLabel(item.ordinal, part.ordinal),
          (label) => setPartResponse(item.ordinal, part.ordinal, { label }, true),
        ))
      } else {
        block.append(renderTextInput(currentPartText(item.ordinal, part.ordinal), (text) => {
          setPartResponse(item.ordinal, part.ordinal, { text }, false)
        }))
      }
      root.append(block)
    }
  }

  root.append(el('p', 'saved', ''))

  $('btn-flag').setAttribute('aria-pressed', String(isFlagged(item.ordinal)))
  $('btn-prev').disabled = state.index === 0
  $('btn-next').disabled = state.index === state.attempt.items.length - 1
  paintProgress()
}

function renderOptions(groupName, options, selected, onPick) {
  const list = el('ul', 'options')
  for (const option of options ?? []) {
    const row = el('li')
    const label = el('label', 'option')
    label.dataset.selected = String(option.label === selected)

    const input = document.createElement('input')
    input.type = 'radio'
    input.name = groupName
    input.checked = option.label === selected
    input.addEventListener('change', () => onPick(option.label))

    label.append(input, el('span', 'option__label', option.label), el('span', 'option__body', option.body))
    row.append(label)
    list.append(row)
  }
  return list
}

function renderTextInput(value, onInput) {
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'answer-input'
  input.value = value ?? ''
  input.autocomplete = 'off'
  input.autocapitalize = 'none'
  input.spellcheck = false
  input.placeholder = 'Ձեր պատասխանը'
  // Save on every pause in typing, and again on blur, so a pupil who types an
  // answer and locks the phone without leaving the field still has it saved.
  let timer
  input.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(() => onInput(input.value), 400)
  })
  input.addEventListener('blur', () => {
    clearTimeout(timer)
    onInput(input.value)
  })
  return input
}

const currentLabel = (ordinal) => state.answers.get(ordinal)?.response?.label
const currentText = (ordinal) => state.answers.get(ordinal)?.response?.text
const currentPartLabel = (ordinal, part) =>
  state.answers.get(ordinal)?.response?.parts?.find((p) => p.ordinal === part)?.label
const currentPartText = (ordinal, part) =>
  state.answers.get(ordinal)?.response?.parts?.find((p) => p.ordinal === part)?.text

// ---------------------------------------------------------------------------
// Writes — each one goes to the server immediately
// ---------------------------------------------------------------------------

function setResponse(ordinal, response, rerender) {
  const entry = state.answers.get(ordinal) ?? { response: null, flagged: false }
  entry.response = { ...response }
  state.answers.set(ordinal, entry)
  if (rerender) renderQuestion()
  else paintProgress()
  void save(ordinal)
}

function setPartResponse(ordinal, partOrdinal, patch, rerender) {
  const entry = state.answers.get(ordinal) ?? { response: null, flagged: false }
  const parts = [...(entry.response?.parts ?? [])]
  const index = parts.findIndex((p) => p.ordinal === partOrdinal)
  const merged = { ordinal: partOrdinal, ...(index >= 0 ? parts[index] : {}), ...patch }
  if (index >= 0) parts[index] = merged
  else parts.push(merged)
  entry.response = { parts }
  state.answers.set(ordinal, entry)
  if (rerender) renderQuestion()
  else paintProgress()
  void save(ordinal)
}

async function toggleFlag() {
  const item = currentItem()
  if (!item) return
  const entry = state.answers.get(item.ordinal) ?? { response: null, flagged: false }
  entry.flagged = !entry.flagged
  state.answers.set(item.ordinal, entry)
  renderQuestion()
  announce(entry.flagged ? `Հարց ${item.ordinal} նշված է` : `Հարց ${item.ordinal} այլևս նշված չէ`)
  await save(item.ordinal)
}

/** One PUT per action. The server is the store; this never batches. */
async function save(ordinal) {
  const entry = state.answers.get(ordinal)
  if (!entry) return
  const note = document.querySelector('.saved')
  try {
    const saved = await api('PUT', `/attempts/${state.ref}/answers/${ordinal}`, {
      response: entry.response,
      flagged: entry.flagged,
    })
    // The save response carries a fresh remainingSeconds, so answering a
    // question re-anchors the clock for free.
    if (saved.remainingSeconds !== undefined) {
      applyClock({ remainingSeconds: saved.remainingSeconds, deadlineAt: state.attempt?.deadlineAt, serverTime: saved.savedAt })
    }
    if (note) note.textContent = 'Պահպանված է'
    setTimeout(() => { if (note) note.textContent = '' }, 1200)
    paintProgress()
  } catch (error) {
    if (note) note.textContent = ''
    announce(error.message)
    // A refused write usually means the deadline passed. Ask the server what
    // is true rather than guessing from here.
    await resync()
  }
}

// ---------------------------------------------------------------------------
// Navigation and the status overview
// ---------------------------------------------------------------------------

function goTo(index) {
  if (!state.attempt) return
  state.index = Math.max(0, Math.min(index, state.attempt.items.length - 1))
  renderQuestion()
  window.scrollTo(0, 0)
}

function paintProgress() {
  if (!state.attempt) return
  const total = state.attempt.items.length
  const answered = state.attempt.items.filter((i) => isAnswered(i.ordinal)).length
  $('progress-label').textContent = `${answered}/${total}`
  $('progress-fill').style.width = `${total === 0 ? 0 : (answered / total) * 100}%`
}

function renderGrid() {
  const grid = $('grid')
  grid.replaceChildren()

  for (const [index, item] of state.attempt.items.entries()) {
    const cell = el('button', 'grid__cell', String(item.ordinal))
    cell.type = 'button'
    cell.dataset.answered = String(isAnswered(item.ordinal))
    cell.dataset.flagged = String(isFlagged(item.ordinal))
    cell.dataset.current = String(index === state.index)

    const bits = [isAnswered(item.ordinal) ? 'պատասխանված' : 'բաց թողնված']
    if (isFlagged(item.ordinal)) bits.push('նշված')
    cell.setAttribute('aria-label', `Հարց ${item.ordinal}, ${bits.join(', ')}`)

    cell.addEventListener('click', () => {
      goTo(index)
      closeGrid()
    })
    grid.append(cell)
  }

  const flagged = state.attempt.items.filter((i) => isFlagged(i.ordinal)).length
  const blank = state.attempt.items.filter((i) => !isAnswered(i.ordinal)).length
  const warnings = []
  if (blank > 0) warnings.push(`${blank} հարց առանց պատասխանի`)
  if (flagged > 0) warnings.push(`${flagged} նշված հարց`)
  $('submit-warn').textContent = warnings.length > 0 ? warnings.join(' · ') : ''
}

function openGrid() {
  renderGrid()
  $('grid-sheet').hidden = false
  $('grid-backdrop').hidden = false
  $('btn-grid').setAttribute('aria-expanded', 'true')
  $('btn-grid-close').focus()
}

function closeGrid() {
  $('grid-sheet').hidden = true
  $('grid-backdrop').hidden = true
  $('btn-grid').setAttribute('aria-expanded', 'false')
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

async function startExam() {
  const minutes = Number(new URLSearchParams(location.search).get('minutes'))
  $('btn-start').disabled = true
  try {
    const created = await api('POST', '/attempts', minutes > 0 ? { minutes } : {})
    state.ref = created.ref
    sessionStorage.setItem('lx.attempt', created.ref)

    const view = await api('POST', `/attempts/${created.ref}/start`)
    state.attempt = view
    state.index = 0
    cacheAnswers(view)
    applyClock(view)
    show('view-exam')
    renderQuestion()
    startTicking()
  } catch (error) {
    alert(error.message)
  } finally {
    $('btn-start').disabled = false
  }
}

async function submit({ becauseExpired = false } = {}) {
  if (state.submitting || !state.attempt) return
  if (!becauseExpired) {
    const blank = state.attempt.items.filter((i) => !isAnswered(i.ordinal)).length
    const message = blank > 0
      ? `${blank} հարց մնացել է առանց պատասխանի։ Ավարտե՞լ։`
      : 'Ավարտե՞լ քննությունը։'
    if (!confirm(message)) return
  }

  state.submitting = true
  stopTicking()
  try {
    // The key is not fetched until this call has come back accepted.
    await api('POST', `/attempts/${state.ref}/submission`)
    closeGrid()
    await showResults()
  } catch (error) {
    alert(error.message)
    state.submitting = false
    startTicking()
  }
}

async function showResults() {
  const review = await api('GET', `/attempts/${state.ref}/review`)
  renderResults(review)
  show('view-results')
  state.submitting = false
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

function renderResults(review) {
  const result = review.result

  $('score-raw').textContent = String(result.rawPoints)
  $('score-max').textContent = ` / ${result.maxPoints}`

  // The scaled score is shown only with its caveat attached. LX-2 names a
  // conversion table per subject and none was supplied, so a bare "17 / 20"
  // would be telling a pupil an ATC score we do not know.
  $('score-scaled').textContent =
    result.scaleBasis === 'official_conversion_table'
      ? `Պաշտոնական սանդղակով՝ ${result.scaledScore} / 20`
      : `≈ ${result.scaledScore} / 20 — մոտավոր գնահատական։ ATC-ի պաշտոնական փոխարկման աղյուսակը դեռ առկա չէ։`

  $('tally-correct').textContent = String(result.correctCount)
  $('tally-wrong').textContent = String(result.incorrectCount)
  $('tally-skipped').textContent = String(result.unansweredCount)

  renderTopics(result.topics)
  renderReview(review.items)
}

/**
 * Per-topic breakdown.
 *
 * The denominator is every question the paper placed under that topic,
 * answered or not — blueprint coverage, not attempt completeness. Dividing by
 * what the pupil attempted would show someone who reached one question of six
 * and got it right as "100% on this topic", which is the opposite of revision
 * feedback. See docs/lx6-student-ui.md.
 */
function renderTopics(topics) {
  const root = $('topics')
  root.replaceChildren()

  // Weakest first: the point of this screen is what to revise, and a student
  // scanning on a phone reads the top two rows.
  const ordered = [...topics].sort(
    (a, b) => a.correctCount / a.questionCount - b.correctCount / b.questionCount,
  )

  for (const topic of ordered) {
    const wrong = topic.answeredCount - topic.correctCount
    const skipped = topic.questionCount - topic.answeredCount
    const pct = (n) => (topic.questionCount === 0 ? 0 : (n / topic.questionCount) * 100)

    const card = el('div', 'topic')

    const head = el('div', 'topic__head')
    const name = el('div', 'topic__name', prettyTopic(topic.topicCode))
    name.append(el('span', 'topic__code', topic.topicCode))
    head.append(name)
    head.append(el('div', 'topic__score', `${topic.correctCount}/${topic.questionCount}`))
    card.append(head)

    // A stacked bar rather than a table: three numbers in a row at 320px either
    // scroll sideways or shrink past legibility. This reflows to any width.
    const meter = el('div', 'meter')
    meter.setAttribute('role', 'img')
    meter.setAttribute(
      'aria-label',
      `${topic.correctCount} ճիշտ, ${wrong} սխալ, ${skipped} բաց թողնված, ընդամենը ${topic.questionCount}`,
    )
    for (const [kind, value] of [['correct', topic.correctCount], ['wrong', wrong], ['skipped', skipped]]) {
      if (value <= 0) continue
      const seg = el('div', `meter__seg meter__seg--${kind}`)
      seg.style.width = `${pct(value)}%`
      meter.append(seg)
    }
    card.append(meter)

    const legend = el('div', 'topic__legend')
    legend.append(el('span', null, `✓ ${topic.correctCount} ճիշտ`))
    if (wrong > 0) legend.append(el('span', null, `✕ ${wrong} սխալ`))
    if (skipped > 0) legend.append(el('span', null, `○ ${skipped} բաց թողնված`))
    card.append(legend)

    root.append(card)
  }
}

/** `ENG_GRAM_TENSE` -> `Gram · Tense`, until the taxonomy names are wired in. */
function prettyTopic(code) {
  const parts = code.split('_').slice(1)
  if (parts.length === 0) return code
  return parts.map((p) => p.charAt(0) + p.slice(1).toLowerCase()).join(' · ')
}

/**
 * Per-item review. Three states, never two: a skipped question is not filed
 * with the ones the pupil attempted and got wrong.
 */
function renderReview(items) {
  const root = $('review')
  root.replaceChildren()

  for (const item of items) {
    const kind = !item.answered ? 'skipped' : item.correct ? 'correct' : 'wrong'
    const label = { correct: 'Ճիշտ', wrong: 'Սխալ', skipped: 'Բաց թողնված' }[kind]
    const mark = { correct: '✓', wrong: '✕', skipped: '○' }[kind]

    const details = el('details', `rev rev--${kind}`)
    const summary = el('summary', 'rev__summary')
    summary.append(el('span', 'rev__mark', mark))
    summary.append(el('span', 'rev__n', String(item.ordinal)))
    summary.append(el('span', 'rev__state', label))
    summary.append(el('span', 'rev__caret', '▾'))
    details.append(summary)

    const body = el('div', 'rev__body')
    body.append(el('p', 'rev__stem', item.stem))

    if (item.format === 'extended') {
      for (const part of item.parts ?? []) {
        body.append(el('p', 'part__stem', `(${part.ordinal}) ${part.stem}`))
        body.append(answerRow('Ձեր պատասխանը', partGiven(item, part.ordinal), kind))
        body.append(answerRow('Ճիշտը', part.correctLabel ?? (part.acceptedAnswers ?? []).join(' / '), 'correct'))
      }
    } else {
      body.append(answerRow('Ձեր պատասխանը', given(item), kind))
      body.append(answerRow('Ճիշտը', item.correctLabel ?? (item.acceptedAnswers ?? []).join(' / '), 'correct'))
    }

    if (item.explanation) body.append(el('div', 'rev__why', item.explanation))
    details.append(body)
    root.append(details)
  }
}

function answerRow(key, value, kind) {
  const row = el('div', 'rev__row')
  row.append(el('span', 'rev__key', key))
  row.append(el('span', `rev__val rev__val--${kind}`, value && value !== '' ? value : '— չպատասխանված —'))
  return row
}

const given = (item) => item.answer?.response?.label ?? item.answer?.response?.text ?? ''
const partGiven = (item, ordinal) => {
  const part = item.answer?.response?.parts?.find((p) => p.ordinal === ordinal)
  return part?.label ?? part?.text ?? ''
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

$('btn-start').addEventListener('click', startExam)
$('btn-prev').addEventListener('click', () => goTo(state.index - 1))
$('btn-next').addEventListener('click', () => goTo(state.index + 1))
$('btn-flag').addEventListener('click', toggleFlag)
$('btn-grid').addEventListener('click', () => ($('grid-sheet').hidden ? openGrid() : closeGrid()))
$('btn-grid-close').addEventListener('click', closeGrid)
$('grid-backdrop').addEventListener('click', closeGrid)
$('btn-submit').addEventListener('click', () => submit())
$('btn-again').addEventListener('click', () => {
  sessionStorage.removeItem('lx.attempt')
  location.href = location.pathname + location.search
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeGrid()
})

// Coming back to a backgrounded tab: ask the server what is true before
// trusting anything on screen.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.ref && !state.submitting) void resync()
})

const minutes = Number(new URLSearchParams(location.search).get('minutes'))
$('start-count').textContent = '12 հարց'
$('start-duration').textContent = `${minutes > 0 ? minutes : 180} րոպե`

// Resume: the reference is the only thing kept client-side, and everything
// else — the paper, the answers, the remaining time — comes from the server.
const saved = sessionStorage.getItem('lx.attempt')
if (saved) {
  state.ref = saved
  api('GET', `/attempts/${saved}`)
    .then(async (view) => {
      if (view.status === 'submitted') {
        await showResults()
        return
      }
      if (view.status !== 'in_progress') return
      state.attempt = view
      cacheAnswers(view)
      applyClock(view)
      show('view-exam')
      renderQuestion()
      startTicking()
    })
    .catch(() => sessionStorage.removeItem('lx.attempt'))
}
