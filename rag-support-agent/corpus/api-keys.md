# API Keys

API keys let your own scripts and integrations call the Flowboard API. Each key belongs to one workspace and has scopes that limit what it can do: read-only keys can fetch data, while read-write keys can also create and update automations. API access is available on Team and Business plans.

## Creating and rotating keys

Workspace owners and admins create keys from Settings, then Developers, then API Keys. The full key is shown only once at creation; store it in a secrets manager, never in source code. To rotate a key, create a new key, update your integration, then revoke the old key. Revoked keys stop working immediately.

## Key security

Treat API keys like passwords. If a key leaks, revoke it immediately and create a replacement. Keys do not expire automatically, but we recommend rotating them every 90 days. API requests are rate limited to 600 requests per minute per workspace; responses include rate-limit headers so your client can back off politely.
