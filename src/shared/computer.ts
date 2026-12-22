// Setup assistant: does this computer meet DDCC's minimum requirements?

/** ok: meets the recommendation · low: works, below the recommendation · todo: something to install · fail: below the minimum */
export type ComputerItemStatus = 'ok' | 'low' | 'todo' | 'fail'

export interface ComputerItem {
  key: string
  label: string
  /** what this computer has, in words */
  value: string
  minimum: string
  recommended: string
  status: ComputerItemStatus
  /** what to do about it, or why it matters */
  note: string
}

/** ready: everything fine · limited: works, some parts below the recommendation · setup: tools to install · notReady: below the minimum */
export type ComputerOverall = 'ready' | 'limited' | 'setup' | 'notReady'

export interface ComputerCheck {
  checkedAt: string
  computerName: string
  overall: ComputerOverall
  items: ComputerItem[]
}

export const COMPUTER_OVERALL_TEXT: Record<ComputerOverall, string> = {
  ready: 'This computer is ready for DDCC.',
  limited: 'DDCC works on this computer, but some parts are below the recommendation (it may be slow with several projects).',
  setup: 'This computer is suitable; some programs still need installing.',
  notReady: 'This computer is below DDCC\u2019s minimum requirements.'
}
