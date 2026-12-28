export type AgentEventType = 'status' | 'text' | 'thinking' | 'tool' | 'tool_result' | 'log' | 'error' | 'result';

export interface AgentEvent {
  type: AgentEventType;
  content: string;
  ok?: boolean;
}
