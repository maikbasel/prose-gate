declare module 'claude-code' {
  interface PluginState {
    'prose-gate': {
      isOff: boolean
      blocks: number
    }
  }
}

export type ProseGateState = { isOff: boolean; blocks: number }
