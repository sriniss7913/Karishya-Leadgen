export type AppLogLevel = "INFO" | "WARN" | "ERROR";

export interface AppLogDTO {
  id: string;
  level: AppLogLevel;
  source: string;
  message: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface ApiProviderSummaryDTO {
  provider: string;
  label: string;
  configured: boolean;
  totalCalls: number;
  successCalls: number;
  errorCalls: number;
  tokensSent: number;
  tokensReceived: number;
  totalTokens: number;
  costUsd: number;
  unitsCount: number;
  avgDurationMs: number;
  lastUsedAt: string | null;
}

export interface ApiOperationBreakdownDTO {
  provider: string;
  operation: string;
  modelOrActor: string | null;
  totalCalls: number;
  successCalls: number;
  errorCalls: number;
  tokensSent: number;
  tokensReceived: number;
  totalTokens: number;
  costUsd: number;
  unitsCount: number;
  avgDurationMs: number;
}

export interface ApiUsageEventDTO {
  id: string;
  provider: string;
  operation: string;
  model_or_actor: string | null;
  status: "SUCCESS" | "ERROR";
  http_status: number | null;
  tokens_sent: number;
  tokens_received: number;
  total_tokens: number;
  cost_usd: number;
  units_count: number;
  duration_ms: number;
  error_message: string | null;
  search_run_id: string | null;
  created_at: string;
}

export interface ApiStatsResponseDTO {
  range: "24h" | "7d" | "30d" | "all";
  summary: {
    totalCalls: number;
    successCalls: number;
    errorCalls: number;
    successRate: number;
    tokensSent: number;
    tokensReceived: number;
    totalTokens: number;
    costUsd: number;
    avgDurationMs: number;
  };
  providers: ApiProviderSummaryDTO[];
  operations: ApiOperationBreakdownDTO[];
  recentEvents: ApiUsageEventDTO[];
}
