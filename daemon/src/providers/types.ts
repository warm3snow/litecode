export type AgentEventType = 'status' | 'text' | 'thinking' | 'tool' | 'tool_result' | 'log' | 'error' | 'result';

export interface AgentEvent {
  type: AgentEventType;
  content: string;
  ok?: boolean;
  /** True when content is an incremental chunk that should be appended to the previous text. */
  delta?: boolean;
  /** Provider session identifier carried by init/result events. */
  session_id?: string;
}
