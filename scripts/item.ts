/**
 * The author's CLI.
 *
 *   pnpm item new MATH --out drafts/eq-01.json   # a blank page with the required fields in it
 *   pnpm item topics MATH --grep EQ              # the taxonomy codes to choose from
 *   pnpm item create drafts/eq-01.json           # validate and store as a draft
 *   pnpm item show LX-MATH-000001
 *   pnpm item submit LX-MATH-000001              # -> in_review, and into somebody else's queue
 *   pnpm item update LX-MATH-000001 drafts/eq-01.json   # after a rejection
 *   pnpm item withdraw LX-MATH-000001            # back to draft, from in_review or approved
 *   pnpm item retire LX-MATH-000001              # approved -> retired
 *   pnpm item list --subject MATH --status draft
 *
 * `--author <email>` on the writing commands, or LEARNIX_USER_EMAIL in .env.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { PrismaClient } from '@prisma/client'
import {
  AuthoringError,
  createDraft,
  findItem,
  itemTemplate,
  parseItemInput,
  renderFindings,
  renderHistory,
  renderItem,
  replaceDraft,
  retire,
  submitForReview,
  withdraw,
  type Finding,
  type ItemInput,
} from '../src/authoring/index.js'
import { actor, parseFlags, run } from './cli.js'

const USAGE = `usage: pnpm item <command>

  new <SUBJECT> [--format mcq|short_answer|extended] [--out FILE]
  topics <SUBJECT> [--grep TEXT]
  create <FILE> [--author EMAIL]        # FILE is one item, or an array of them
  update <REF> <FILE> [--author EMAIL]
  show <REF>
  submit <REF>...
  withdraw <REF>
  retire <REF>
  list [--subject CODE] [--status draft|in_review|approved|retired] [--author EMAIL]
  authors
  authors add <EMAIL> <DISPLAY NAME>`

const FORMATS = ['mcq', 'short_answer', 'extended'] as const
const STATUSES = ['draft', 'in_review', 'approved', 'retired'] as const

type Format = (typeof FORMATS)[number]
type Status = (typeof STATUSES)[number]

/**
 * One item, or a batch of them.
 *
 * A file holding a JSON array is how a bank of a couple of hundred items gets
 * loaded without a couple of hundred shell invocations. Every item in it is
 * validated exactly as a single-item file would be, and the whole file is
 * validated before anything is written — a batch with one bad item is refused
 * entire, so nobody has to work out how far it got.
 */
async function readItemFile(file: string): Promise<ItemInput[]> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    throw AuthoringError.of(`${file}: ${error instanceof Error ? error.message : String(error)}`)
  }

  if (!Array.isArray(parsed)) return [parseItemInput(parsed, file)]
  if (parsed.length === 0) throw AuthoringError.of(`${file}: the batch is empty`)

  const items: ItemInput[] = []
  const problems: string[] = []
  parsed.forEach((raw, index) => {
    try {
      items.push(parseItemInput(raw, `${file}[${index}]`))
    } catch (error) {
      if (!(error instanceof AuthoringError)) throw error
      problems.push(...error.problems)
    }
  })
  if (problems.length > 0) throw new AuthoringError(problems)
  return items
}

function reportFindings(findings: Finding[]): void {
  if (findings.length === 0) return
  console.log('\nautomated findings (docs/review-checklist.md does the rest):')
  console.log(renderFindings(findings))
}

async function main(): Promise<void> {
  const flags = parseFlags(process.argv.slice(2))
  const [command, ...rest] = flags.positional

  if (!command || command === 'help') {
    console.log(USAGE)
    return
  }

  // `new` and `topics` before the client so a blank page costs no connection.
  if (command === 'new') {
    const subject = rest[0]
    if (!subject) throw AuthoringError.of('usage: pnpm item new <SUBJECT> [--format ...] [--out FILE]')
    const format = (flags.get('format') ?? 'mcq') as Format
    if (!FORMATS.includes(format)) {
      throw AuthoringError.of(`--format must be one of ${FORMATS.join(', ')}`)
    }

    const json = `${JSON.stringify(itemTemplate(subject.toUpperCase(), format), null, 2)}\n`
    const out = flags.get('out')
    if (out) {
      await writeFile(out, json, 'utf8')
      console.log(`wrote ${out}`)
      console.log('Every <REQUIRED …> placeholder fails validation, sourceSpec included.')
      console.log(`Then: pnpm item create ${out}`)
    } else {
      process.stdout.write(json)
    }
    return
  }

  const prisma = new PrismaClient()
  try {
    switch (command) {
      case 'topics': {
        const subject = rest[0]
        if (!subject) throw AuthoringError.of('usage: pnpm item topics <SUBJECT> [--grep TEXT]')
        const grep = flags.get('grep')?.toLocaleLowerCase()
        const topics = await prisma.topic.findMany({
          where: { subject: { code: subject.toUpperCase() } },
          orderBy: [{ path: 'asc' }],
          select: { code: true, nameHy: true, depth: true },
        })
        if (topics.length === 0) {
          throw AuthoringError.of(
            `${subject.toUpperCase()} has no taxonomy. See docs/lx2-source-data-discrepancies.md — no items can be authored for it until the strand list arrives.`,
          )
        }
        for (const topic of topics) {
          if (grep && !`${topic.code} ${topic.nameHy}`.toLocaleLowerCase().includes(grep)) continue
          console.log(`${'  '.repeat(topic.depth)}${topic.code.padEnd(24 - topic.depth * 2)} ${topic.nameHy}`)
        }
        return
      }

      case 'create': {
        const file = rest[0]
        if (!file) throw AuthoringError.of('usage: pnpm item create <FILE> [--author EMAIL]')
        const inputs = await readItemFile(file)
        const author = actor(flags, 'author')
        const refs: string[] = []
        for (const input of inputs) {
          const created = await createDraft(prisma, input, author)
          console.log(`${created.publicRef}  draft`)
          reportFindings(created.findings)
          refs.push(created.publicRef)
        }
        console.log(`\nNext: pnpm item submit ${refs.join(' ')}`)
        return
      }

      case 'update': {
        const [ref, file] = rest
        if (!ref || !file) throw AuthoringError.of('usage: pnpm item update <REF> <FILE> [--author EMAIL]')
        const inputs = await readItemFile(file)
        if (inputs.length !== 1) {
          throw AuthoringError.of(
            `${file} holds ${inputs.length} items; update rewrites one item, so give it a file holding one`,
          )
        }
        const updated = await replaceDraft(prisma, ref, inputs[0]!, actor(flags, 'author'))
        console.log(`${updated.publicRef}  draft (rewritten)`)
        reportFindings(updated.findings)
        console.log(`\nNext: pnpm item submit ${updated.publicRef}`)
        return
      }

      case 'show': {
        const ref = rest[0]
        if (!ref) throw AuthoringError.of('usage: pnpm item show <REF>')
        const item = await findItem(prisma, ref)
        console.log(renderItem(item))
        console.log('\nreview history:')
        console.log(renderHistory(item))
        return
      }

      case 'submit': {
        if (rest.length === 0) throw AuthoringError.of('usage: pnpm item submit <REF>...')
        for (const ref of rest) {
          const result = await submitForReview(prisma, ref)
          console.log(`${result.publicRef}  in_review`)
          reportFindings(result.findings)
        }
        console.log(
          `\n${rest.length} item(s) are now in the queue for somebody who is not their author.`,
        )
        return
      }

      case 'withdraw': {
        const ref = rest[0]
        if (!ref) throw AuthoringError.of('usage: pnpm item withdraw <REF>')
        await withdraw(prisma, ref)
        console.log(`${ref}  draft`)
        console.log('Any earlier approval no longer counts; it will need reviewing again.')
        return
      }

      case 'retire': {
        const ref = rest[0]
        if (!ref) throw AuthoringError.of('usage: pnpm item retire <REF>')
        await retire(prisma, ref)
        console.log(`${ref}  retired`)
        return
      }

      case 'list': {
        const status = flags.get('status') as Status | undefined
        if (status && !STATUSES.includes(status)) {
          throw AuthoringError.of(`--status must be one of ${STATUSES.join(', ')}`)
        }
        const items = await prisma.item.findMany({
          where: {
            parentItemId: null,
            ...(status ? { status } : {}),
            ...(flags.get('subject') ? { subject: { code: flags.get('subject')!.toUpperCase() } } : {}),
            ...(flags.get('author') ? { author: { email: flags.get('author')! } } : {}),
          },
          orderBy: [{ subjectId: 'asc' }, { publicRef: 'asc' }],
          include: {
            subject: { select: { code: true } },
            topic: { select: { code: true } },
            author: { select: { displayName: true } },
          },
        })
        if (items.length === 0) {
          console.log('  (nothing matches)')
          return
        }
        for (const item of items) {
          console.log(
            `  ${item.publicRef.padEnd(18)}${item.status.padEnd(11)}${item.subject.code.padEnd(14)}${item.topic.code.padEnd(20)}${item.difficulty.padEnd(8)}${item.author.displayName}`,
          )
        }
        console.log(`\n  ${items.length} item(s)`)
        return
      }

      case 'authors': {
        // An item's author is a foreign key, so somebody has to exist before
        // anybody can write anything — and review needs at least two of them.
        const [sub, email, ...name] = rest
        if (sub === 'add') {
          if (!email || name.length === 0) {
            throw AuthoringError.of('usage: pnpm item authors add <EMAIL> <DISPLAY NAME>')
          }
          const author = await prisma.contentAuthor.upsert({
            where: { email },
            create: { email, displayName: name.join(' ') },
            update: { displayName: name.join(' '), isActive: true },
          })
          console.log(`${author.displayName} <${author.email}>`)
          return
        }
        if (sub) throw AuthoringError.of('usage: pnpm item authors [add <EMAIL> <DISPLAY NAME>]')

        const authors = await prisma.contentAuthor.findMany({ orderBy: { displayName: 'asc' } })
        for (const author of authors) {
          console.log(
            `  ${author.displayName.padEnd(28)}${author.email.padEnd(34)}${author.isActive ? '' : '(inactive)'}`,
          )
        }
        if (authors.length < 2) {
          console.log('\n  Review needs somebody who is not the author. Add a second person.')
        }
        return
      }

      default:
        throw AuthoringError.of(`unknown command ${command}\n\n${USAGE}`)
    }
  } finally {
    await prisma.$disconnect()
  }
}

run(main)
