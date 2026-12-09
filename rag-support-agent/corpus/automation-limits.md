# Automation Run Limits and Rate Limits

Each plan includes a monthly automation run allowance: Starter includes 100 runs per month, Team includes 5,000 runs per month, and Business includes 50,000 runs per month. A run is one complete execution of an automation, whether it succeeds or fails. Manual test runs from the editor count toward the allowance at half rate.

## When you hit the limit

At 80 percent of your monthly allowance we email workspace owners and admins. At 100 percent, scheduled automations pause until the next cycle or until you upgrade. Paused automations are not deleted, and their schedules resume automatically when allowance is available again. Unused runs do not roll over to the next month.

## API rate limits

API requests are limited to 600 requests per minute per workspace. Webhook deliveries from Flowboard are not rate limited, but your receiving endpoint should handle bursts. If you need higher limits, Business plan workspaces can request a limit increase from support.
