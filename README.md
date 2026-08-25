# Twinkle AI Mod v1.2.2 — ACO Split

This release removes the ACO runtime from Shaky. The standalone **ACO Service** bot now owns all ACO requests, submissions, stage timing, private-key handling, owner controls, and settlements.

Historical ACO migrations/tables are intentionally left in place for rollback/data safety, but this release does not import the old ACO repository/service, register `/aco`, route ACO chat intents, run ACO scheduler jobs, expose ACO setup channels, or claim ACO capabilities.

## What remains

- Selective Discord replies and per-member conversation queues.
- Durable member memory and trusted official knowledge.
- Team escalation for unknown Twinkle/server facts.
- Spam-link moderation with strikes/kick safeguards.
- Welcome messages and quiet-channel proactive chat.
- Scheduled announcements/reminders and morning/evening greetings.
- Raid/engagement assistant.
- Community analytics and AI usage reporting.
- OpenSea/external context for ordinary NFT questions (not ACO operations).

## Deploy

Use the existing `.env.example` and Railway/Docker configuration. This service keeps the existing Shaky Discord application/token. Deploy the ACO Service as a different Railway service with a different Discord bot token.
