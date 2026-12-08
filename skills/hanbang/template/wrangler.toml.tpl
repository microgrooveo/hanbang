name = "__WORKER_NAME__"
main = "src/worker.js"
compatibility_date = "2026-11-01"
workers_dev = true

[[d1_databases]]
binding = "DB"
database_name = "__WORKER_NAME__-db"
database_id = "__DB_ID__"

#SELF_START  Lets each AI in an "everyone" round run in its own short invocation (free-plan limits).
[[services]]
binding = "SELF"
service = "__WORKER_NAME__"
#SELF_END

[vars]
# Model IDs change often. If a model call fails, check the provider's model list and edit here, then re-run deploy.sh.
CLAUDE_MODEL = "__CLAUDE_MODEL__"
GEMINI_MODEL = "__GEMINI_MODEL__"
OPENAI_MODEL = "__OPENAI_MODEL__"
CONTEXT_N = "30"            # how many recent messages each AI sees
MAX_AI_REPLIES_PER_HOUR = "60"  # per group, protects your API bill
KEEP_DAYS = "30"            # messages older than this are deleted
FEEDBACK_URL = "https://github.com/microgrooveo/hanbang/issues/new"  # where /feedback links to

# Bangi, the free AI that needs no key: Workers AI in your own account (free daily allowance).
[ai]
binding = "AI"

# Run next to the database when that is faster (every message reads and writes it several times).
[placement]
mode = "smart"

[triggers]
crons = ["17 3 * * *"]      # daily cleanup of old messages

# AI calls refused for their location (e.g. Gemini in some countries) are retried from this small
# Durable Object in western North America. Everything else runs near the user.
[[durable_objects.bindings]]
name = "EGRESS"
class_name = "AiEgress"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["AiEgress"]
