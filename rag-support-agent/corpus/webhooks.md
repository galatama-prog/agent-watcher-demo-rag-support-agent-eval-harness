# Webhooks

Webhooks send an HTTPS POST to your server when events happen in Flowboard, such as an automation finishing or a form being submitted. Create webhooks from Settings, then Developers, then Webhooks. Each webhook subscribes to specific event types and has its own signing secret.

## Verifying webhook signatures

Every webhook request includes an X-Flowboard-Signature header containing an HMAC-SHA256 signature of the raw request body, computed with your signing secret. Verify the signature before trusting the payload, and compare signatures using a constant-time comparison. Reject requests whose signature does not match.

## Retries and delivery

Your endpoint should return a 2xx status within 10 seconds. If delivery fails or times out, we retry after 1 minute, 5 minutes, 30 minutes, and 2 hours. After the final failed retry, the delivery is marked failed and visible in the webhook delivery log for 30 days. Endpoints that fail for 7 consecutive days are paused automatically; fix the endpoint and re-enable the webhook from the settings page.
