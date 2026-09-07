/**
 * Shared plumbing for the authoring CLIs. Deliberately tiny: flags, an error
 * printer, and the one thing worth building — turning a constraint-trigger
 * failure back into the sentence the migration actually raised.
 */

import { AuthoringError } from '../src/authoring/index.js'

export interface Flags {
  readonly positional: string[]
  get(name: string): string | undefined
  bool(name: string): boolean
  list(name: string): string[]
}

export function parseFlags(argv: string[]): Flags {
  const positional: string[] = []
  const values = new Map<string, string>()
  const booleans = new Set<string>()

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!
    if (!token.startsWith('--')) {
      positional.push(token)
      continue
    }
    const body = token.slice(2)
    const eq = body.indexOf('=')
    if (eq >= 0) {
      values.set(body.slice(0, eq), body.slice(eq + 1))
      continue
    }
    const next = argv[index + 1]
    if (next !== undefined && !next.startsWith('--')) {
      values.set(body, next)
      index += 1
    } else {
      booleans.add(body)
    }
  }

  return {
    positional,
    get: (name) => values.get(name),
    bool: (name) => booleans.has(name) || values.get(name) === 'true',
    list: (name) =>
      (values.get(name) ?? '')
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== ''),
  }
}

/**
 * Who is running the command. An email rather than a name because
 * `content_author.email` is the unique key, and one that a person cannot get
 * subtly wrong the way a display name can.
 */
export function actor(flags: Flags, name: 'author' | 'reviewer'): string {
  const email = flags.get(name) ?? process.env['LEARNIX_USER_EMAIL']
  if (!email) {
    throw AuthoringError.of(
      `--${name} <email> is required, or set LEARNIX_USER_EMAIL in your .env`,
    )
  }
  return email
}

/**
 * A trigger's RAISE EXCEPTION reaches Prisma wrapped in several layers of
 * driver noise. The sentence inside it was written for the person now reading
 * the terminal, so dig it out.
 */
export function explain(error: unknown): string {
  if (error instanceof AuthoringError) return error.message
  const raw = error instanceof Error ? error.message : String(error)
  const match = /message:\s*"([^"]+)"/.exec(raw)
  if (match?.[1]) return match[1]
  const constraint = /constraint\s+`?([a-z_]+)`?/i.exec(raw)
  if (constraint?.[1]) return `refused by the database constraint ${constraint[1]}\n${raw}`
  return raw
}

export function run(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(explain(error))
    process.exitCode = 1
  })
}
