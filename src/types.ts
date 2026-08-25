export type ChannelKind =
  | 'AI_WRITE'
  | 'TEAM_HELP'
  | 'ANNOUNCEMENT'
  | 'ENGAGEMENT'
  | 'SUCCESS'
  | 'GENERAL';

export type MemberType = 'COMMUNITY' | 'TEAM' | 'BOT';
export type KnowledgeAudience = 'PUBLIC'|'SOURCE_CHANNEL'|'TEAM_ONLY';

export interface KnowledgeEntry {
  id: string;
  public_number: number;
  guild_id: string;
  category: string;
  subject: string | null;
  fact_key: string | null;
  entity_key: string;
  entity_name: string | null;
  content: string;
  normalized_text: string;
  keywords: string[];
  authoritative: boolean;
  active: boolean;
  audience: KnowledgeAudience;
  visibility_channel_id:string|null;
  lifecycle_status:'active'|'expired'|'retracted';
  valid_from:Date|null;
  valid_until:Date|null;
  source_channel_id: string | null;
  source_message_id: string | null;
  source_user_id: string | null;
  source_role_ids: string[];
  source_is_owner: boolean;
  confidence: number;
  learned_at: Date;
  source_created_at?: Date | null;
}

export interface PendingTeamQuestion {
  id: string;
  guild_id: string;
  original_channel_id: string;
  original_message_id: string;
  original_user_id: string;
  question: string;
  team_channel_id: string;
  team_prompt_message_id: string | null;
  status: 'pending' | 'resolved' | 'cancelled';
  created_at?:Date;
}

export interface AIUsageRecord {
  guildId?: string;
  requestType: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
}
