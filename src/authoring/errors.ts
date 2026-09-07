/**
 * One error type for everything the workflow refuses, carrying a list of
 * problems rather than the first one.
 *
 * The importer established the pattern and the reason holds here too: an author
 * fixing an item wants every problem in one pass, not a conversation.
 */

export class AuthoringError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.length === 1 ? problems[0]! : `\n  - ${problems.join('\n  - ')}`)
    this.name = 'AuthoringError'
  }

  static of(problem: string): AuthoringError {
    return new AuthoringError([problem])
  }
}
