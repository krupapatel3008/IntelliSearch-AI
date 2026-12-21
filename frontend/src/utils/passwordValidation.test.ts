import { describe, expect, it } from 'vitest'

import { isRegistrationPasswordValid } from './passwordValidation'

describe('registration password policy', () => {
  it('requires 12 characters while allowing uppercase-only passwords', () => {
    expect(isRegistrationPasswordValid('ABCDEFG1!XY')).toBe(false)
    expect(isRegistrationPasswordValid('ABCDEFGH1!XY')).toBe(true)
  })
})
