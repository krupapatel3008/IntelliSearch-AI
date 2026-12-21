export interface PasswordRequirement {
  id: 'length' | 'uppercase' | 'number' | 'special'
  label: string
  satisfied: boolean
}

export function getPasswordRequirements(password: string): PasswordRequirement[] {
  return [
    {
      id: 'length',
      label: 'At least 12 characters',
      satisfied: Array.from(password).length >= 12,
    },
    {
      id: 'uppercase',
      label: 'One uppercase letter',
      satisfied: /[A-Z]/.test(password),
    },
    {
      id: 'number',
      label: 'One number',
      satisfied: /[0-9]/.test(password),
    },
    {
      id: 'special',
      label: 'One special character',
      satisfied: /[^A-Za-z0-9]/.test(password),
    },
  ]
}

export function isRegistrationPasswordValid(password: string): boolean {
  return getPasswordRequirements(password).every((requirement) => requirement.satisfied)
}
