/**
 * The reviewer's CLI — the second pair of eyes.
 *
 *   pnpm review queue                            # what is waiting, oldest first, minus your own
 *   pnpm review checklist                        # the checks, in full
 *   pnpm review show LX-MATH-000001              # the item, the checklist, the automated findings
 *   pnpm review approve LX-MATH-000001 --checklist-confirmed
 *   pnpm review reject  LX-MATH-000001 --reason cued_by_option_length --comment "..."
 *   pnpm review history LX-MATH-000001
 *   pnpm review reasons --since 2026-08-01       # what we keep getting wrong
 *   pnpm review key-balance --subject MATH       # which label is correct too often
 *
 * `--reviewer <email>`, or LEARNIX_USER_EMAIL in .env. The database refuses a
 * review by the item's own author, so there is nothing to remember here.
 */

import { PrismaClient, type ItemRejectionReason } from '@prisma/client'
import {
  approve,
  AuthoringError,
  CHECKLIST_VERSION,
  findItem,
  keyBalance,
  preflight,
  reject,
  rejectionReasons,
  renderChecklist,
  renderFindings,
  renderHistory,
  renderItem,
  renderQueue,
  renderReasonCounts,
  REJECTION_REASONS,
  reviewQueue,
  storedAsPreflight,
} from '../src/authoring/index.js'
import { actor, parseFlags, run } from './cli.js'

const USAGE = `usage: pnpm review <command>

  queue [--subject CODE] [--reviewer EMAIL]
  checklist
  show <REF>
  approve <REF> --checklist-confirmed [--comment TEXT] [--reviewer EMAIL]
  reject <REF> --reason CODE[,CODE...] --comment TEXT [--reviewer EMAIL]
  history <REF>
  reasons [--subject CODE] [--since YYYY-MM-DD]
  key-balance [--subject CODE]

reason codes: ${REJECTION_REASONS.join(', ')}`

function parseReasons(raw: string[]): ItemRejectionReason[] {
  const unknown = raw.filter((r) => !REJECTION_REASONS.includes(r as ItemRejectionReason))
  if (unknown.length > 0) {
    throw new AuthoringError([
      `not a reason code: ${unknown.join(', ')}`,
      `valid codes: ${REJECTION_REASONS.join(', ')}`,
    ])
  }
  return raw as ItemRejectionReason[]
}

async function main(): Promise<void> {
  const flags = parseFlags(process.argv.slice(2))
  const [command, ...rest] = flags.positional

  if (!command || command === 'help') {
    console.log(USAGE)
    return
  }

  if (command === 'checklist') {
    console.log(renderChecklist())
    return
  }

  const prisma = new PrismaClient()
  try {
    switch (command) {
      case 'queue': {
        const entries = await reviewQueue(prisma, {
          reviewerEmail: flags.get('reviewer') ?? process.env['LEARNIX_USER_EMAIL'],
          subject: flags.get('subject')?.toUpperCase(),
        })
        console.log(renderQueue(entries))
        return
      }

      case 'show': {
        const ref = rest[0]
        if (!ref) throw AuthoringError.of('usage: pnpm review show <REF>')
        const item = await findItem(prisma, ref)
        console.log(renderItem(item))
        console.log('\nautomated findings:')
        console.log(renderFindings(preflight(storedAsPreflight(item))))
        console.log('\nreview history:')
        console.log(renderHistory(item))
        console.log('')
        console.log(renderChecklist())
        return
      }

      case 'history': {
        const ref = rest[0]
        if (!ref) throw AuthoringError.of('usage: pnpm review history <REF>')
        console.log(renderHistory(await findItem(prisma, ref)))
        return
      }

      case 'approve': {
        const ref = rest[0]
        if (!ref) throw AuthoringError.of('usage: pnpm review approve <REF> --checklist-confirmed')
        if (!flags.bool('checklist-confirmed')) {
          // Not security — the database is that. This is the last moment at
          // which showing somebody the checklist costs nothing.
          console.log(renderChecklist())
          throw AuthoringError.of(
            `Work through the checklist against ${ref} (\`pnpm review show ${ref}\`), then approve with --checklist-confirmed. The decision is recorded against checklist version ${CHECKLIST_VERSION}.`,
          )
        }
        await approve(prisma, {
          publicRef: ref,
          reviewerEmail: actor(flags, 'reviewer'),
          comment: flags.get('comment'),
        })
        console.log(`${ref}  approved`)
        return
      }

      case 'reject': {
        const ref = rest[0]
        if (!ref) throw AuthoringError.of('usage: pnpm review reject <REF> --reason CODE --comment TEXT')
        const reasons = parseReasons(flags.list('reason'))
        const comment = flags.get('comment')
        if (!comment) {
          throw AuthoringError.of(
            '--comment is required on a rejection. The reason code says what kind of wrong; only the comment says what to change.',
          )
        }
        await reject(prisma, {
          publicRef: ref,
          reviewerEmail: actor(flags, 'reviewer'),
          reasons,
          comment,
        })
        console.log(`${ref}  draft (rejected: ${reasons.join(', ')})`)
        console.log(`The author sees your comment in \`pnpm item show ${ref}\`.`)
        return
      }

      case 'reasons': {
        const since = flags.get('since')
        if (since && Number.isNaN(Date.parse(since))) {
          throw AuthoringError.of(`--since ${since} is not a date; use YYYY-MM-DD`)
        }
        const counts = await rejectionReasons(prisma, {
          subject: flags.get('subject')?.toUpperCase(),
          since: since ? new Date(since) : undefined,
        })
        console.log(renderReasonCounts(counts))
        console.log(
          '\n  The top row is the next thing to fix in how we write items, not in this item.',
        )
        return
      }

      case 'key-balance': {
        const rows = await keyBalance(prisma, { subject: flags.get('subject')?.toUpperCase() })
        if (rows.length === 0) {
          console.log('  (no reviewable mcq items yet)')
          return
        }
        for (const row of rows) {
          console.log(`  ${row.subjectCode.padEnd(14)}${row.label.padEnd(6)}${row.itemCount}`)
        }
        console.log('\n  A label that is correct far more often than the others is guessable.')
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
