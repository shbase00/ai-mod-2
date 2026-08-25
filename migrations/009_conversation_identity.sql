ALTER TABLE conversation_messages
  ADD COLUMN IF NOT EXISTS reply_to_message_id TEXT,
  ADD COLUMN IF NOT EXISTS reply_to_user_id TEXT;

CREATE INDEX IF NOT EXISTS idx_conversation_user_context
  ON conversation_messages(guild_id,channel_id,user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversation_reply_target
  ON conversation_messages(guild_id,channel_id,reply_to_user_id,created_at DESC)
  WHERE reply_to_user_id IS NOT NULL;
