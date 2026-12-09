# Slack Integration

The Slack integration posts automation results and alerts to your Slack channels. Connect it from Settings, then Integrations, then Slack. You need permission to install apps in your Slack workspace; if your Slack admin restricts app installs, ask them to approve Flowboard first.

## Setting up notifications

After connecting, choose a default channel for automation failure alerts. Individual automations can override the channel and choose which events to post: run succeeded, run failed, or approval needed. Messages include the automation name, result summary, and a link back to the run.

## Disconnecting Slack

Disconnect from Settings, then Integrations, then Slack, then Disconnect. Disconnecting stops all notifications immediately and removes the stored Slack token. Historical messages already posted to Slack are not deleted.
