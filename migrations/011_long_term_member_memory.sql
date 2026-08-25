-- Long-term per-member memory uses the existing conversation_messages table so the bot
-- can remember exactly who said what without copying raw Discord text into a second store.
-- This cross-channel index keeps per-member recall efficient as history grows.
CREATE INDEX IF NOT EXISTS idx_conversation_member_longterm
  ON conversation_messages(guild_id,user_id,created_at DESC)
  WHERE is_bot=FALSE;

CREATE INDEX IF NOT EXISTS idx_conversation_bot_target_longterm
  ON conversation_messages(guild_id,reply_to_user_id,created_at DESC)
  WHERE is_bot=TRUE AND reply_to_user_id IS NOT NULL;
