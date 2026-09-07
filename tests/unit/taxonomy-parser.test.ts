import { describe, expect, it } from 'vitest'
import { TaxonomyError, parseTaxonomy, topologicalOrder } from '../../scripts/import-taxonomy.js'

const HEADER = 'code,parent_code,armenian_name\n'

function problemsOf(csv: string): string[] {
  try {
    parseTaxonomy(HEADER + csv, 'test.csv')
  } catch (error) {
    if (error instanceof TaxonomyError) return error.problems
    throw error
  }
  return []
}

describe('parseTaxonomy', () => {
  it('accepts a well-formed two-level taxonomy', () => {
    const rows = parseTaxonomy(
      HEADER + 'MATH_EQ,,"Հավասարումներ"\nMATH_EQ_LIN,MATH_EQ,"Գծային"\n',
      'test.csv',
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]?.parent_code).toBe('')
    expect(rows[1]?.parent_code).toBe('MATH_EQ')
  })

  it('preserves Armenian text unmangled', () => {
    const rows = parseTaxonomy(HEADER + 'A_B,,"Կետադրություն"\n', 'test.csv')
    expect(rows[0]?.armenian_name).toBe('Կետադրություն')
  })

  it('rejects a code that is not an ltree-compatible label', () => {
    expect(problemsOf('math-eq,,"x"\n')).toContainEqual(
      expect.stringContaining('must match ^[A-Z0-9_]+$'),
    )
  })

  it('rejects an empty display name', () => {
    expect(problemsOf('MATH_EQ,,""\n')).toContainEqual(expect.stringContaining('must not be empty'))
  })

  it('reports the line number of a bad row', () => {
    const problems = problemsOf('MATH_EQ,,"ok"\nbad code,,"x"\n')
    expect(problems[0]).toMatch(/test\.csv:3/)
  })

  it('rejects duplicate codes', () => {
    expect(problemsOf('A,,"x"\nA,,"y"\n')).toContainEqual(expect.stringContaining('duplicate code A'))
  })

  it('rejects a parent that is not in the file', () => {
    expect(problemsOf('A,MISSING,"x"\n')).toContainEqual(
      expect.stringContaining('names parent MISSING'),
    )
  })

  it('rejects a self-parent', () => {
    expect(problemsOf('A,A,"x"\n')).toContainEqual(expect.stringContaining('is its own parent'))
  })

  it('rejects a cycle', () => {
    expect(problemsOf('A,B,"x"\nB,A,"y"\n')).toContainEqual(expect.stringContaining('cycle'))
  })

  it('reports every problem at once rather than stopping at the first', () => {
    expect(problemsOf('bad code,,"x"\nA,,""\nB,MISSING,"y"\n').length).toBeGreaterThanOrEqual(3)
  })
})

describe('topologicalOrder', () => {
  it('places every parent before its children', () => {
    const rows = parseTaxonomy(
      HEADER +
        'A_C,A_B,"grandchild"\n' +
        'A_B,A,"child"\n' +
        'A,,"root"\n',
      'test.csv',
    )
    const ordered = topologicalOrder(rows).map((r) => r.code)
    expect(ordered.indexOf('A')).toBeLessThan(ordered.indexOf('A_B'))
    expect(ordered.indexOf('A_B')).toBeLessThan(ordered.indexOf('A_C'))
  })

  it('returns every row exactly once', () => {
    const rows = parseTaxonomy(HEADER + 'A,,"1"\nB,A,"2"\nC,A,"3"\n', 'test.csv')
    expect(topologicalOrder(rows)).toHaveLength(3)
  })
})
