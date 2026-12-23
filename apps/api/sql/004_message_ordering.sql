-- Guarantee deterministic chat message ordering inside single table `conversation_messages`
-- (role = 'user' | 'assistant'). Previously, Postgres NOW() gave both messages in one
-- transaction the exact same created_at, so id ASC sorted 'a_...' (assistant) before 'u_...' (user).

ALTER TABLE conversation_messages
  ADD COLUMN IF NOT EXISTS seq BIGSERIAL;

-- Backfill existing rows cleanly: chronological by created_at, and within identical timestamps
-- always place 'user' before 'assistant'.
WITH ordered AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      ORDER BY
        conversation_id ASC,
        created_at ASC,
        CASE WHEN role = 'user' THEN 0 ELSE 1 END ASC,
        id ASC
    ) AS new_seq
  FROM conversation_messages
)
UPDATE conversation_messages m
SET seq = ordered.new_seq
FROM ordered
WHERE m.id = ordered.id;

SELECT setval(
  pg_get_serial_sequence('conversation_messages', 'seq'),
  COALESCE((SELECT MAX(seq) FROM conversation_messages), 1),
  true
);

CREATE INDEX IF NOT EXISTS idx_conversation_messages_conv_seq
  ON conversation_messages(conversation_id, seq ASC);
