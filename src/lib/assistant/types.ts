// Wire shapes of the assistant protocol Content blocks
// are Anthropic MessageParam blocks; the client keeps them as plain objects and echoes them verbatim.

export type Block = { type: string; [k: string]: unknown }
export interface Msg { role: 'user' | 'assistant'; content: Block[] }

export interface ToolUse { type: 'tool_use'; id: string; name: string; input: Record<string, unknown>; [k: string]: unknown }
export interface ToolResult { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean; [k: string]: unknown }

export const isToolUse = (b: Block): b is Block & ToolUse => b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string'
export const isText = (b: Block): b is Block & { type: 'text'; text: string } => b.type === 'text' && typeof b.text === 'string'

/** The model a chat runs on (server/assistant.mjs TIERS): quick = Haiku, standard = Sonnet, best = Opus. */
export type Tier = 'quick' | 'standard' | 'best'
export interface TierInfo { id: Tier; label: string; model: string }

/** GET /api/assistant */
export interface Info {
  configured: boolean
  model?: string
  tier?: Tier // the default for new chats
  tiers?: TierInfo[] // the ones this user may pick
  role?: 'owner' | 'viewer'
  spent?: { today: number; total?: number }
  caps?: { day: number; total?: number }
}

/** The `done` event: one finished model call. */
export interface Done {
  content: Block[]
  stop_reason: string
  model?: string // the model that answered (a refusal fallback can differ from the tier's)
  cost?: number
  spent?: { today: number; total?: number }
}
