# Connect your tools

## Local profiles

Start with `node cli.mjs check codex` on a machine with a signed-in Codex CLI. On Windows set binary to the native executable. For Claude run `npm install --no-save --package-lock=false @anthropic-ai/claude-agent-sdk` in the checkout and authenticate Claude Code as the same OS user. Use `node cli.mjs check claude`. The SDK usage method is experimental. To reuse an installed SDK, set USAGE_SDK_ANCHOR to an absolute package.json from which Node can resolve it.

Optional private file `~/.quotapilot/config.json`. Set QUOTAPILOT_HOME to use a separate directory per profile. Replace example paths or omit unused settings.

```json
{
  "policy": {"reserve": 10, "warn": 20},
  "rates": {"example-model": [2, 0.1, 2.5, 5, 10]},
  "codex": {
    "account": "team-a",
    "binary": "C:/Tools/codex.exe",
    "sources": [
      {"actor":"dev-a","machine":"desktop","root":"D:/logs/codex/sessions"},
      {"actor":"dev-b","machine":"builder","root":"D:/mounted/builder/sessions"}
    ],
    "labels": {"replace-with-session-or-project-hash":"migration"}
  },
  "claude": {
    "account": "personal",
    "policy": {"reserve": 15, "warn": 25},
    "binary": "/usr/local/bin/claude"
  }
}
```

Source labels are self-declared. Keep accounts separate. Use read-only mounts only for transcripts you are authorized to inspect. Default roots are $CODEX_HOME/sessions and $CLAUDE_CONFIG_DIR/projects under ~/.codex and ~/.claude respectively. Add archived sessions as another source if needed. Set useLogLimits to false inside a provider to disable historical Codex samples. A session label wins over a project label.

For remote machines run the CLI where the provider is logged in. Use SSH with your own host alias, for example `ssh builder 'cd /opt/quotapilot && node cli.mjs report codex --json'`. For a controller mount the checkout read-only, set HOME to the CLI user's home and run `node cli.mjs install claude` there. Keep the profile writable. Login files stay on their original host.

An optional provider adapter accepts a trusted command, args and env. Alternatively providerFile points at a private JSON file with a providers array like the HAPI example below. Run only trusted configurations. Custom commands print one JSON object with status ok and windows containing id, usedPercent, durationMinutes (300 or 10080) and resetsAt (ISO UTC). Use codex:primary or codex:secondary for Codex, five_hour or seven_day for Claude. Output is capped at 64 KiB with a 30-second timeout.

## Agent hooks

After `node cli.mjs install`, merge the following into the existing hook configuration. Replace the absolute path and use claude for Claude Code. Review and trust the command in your client.

```json
{
  "hooks": {
    "SessionStart": [{
      "hooks": [{
        "type":"command",
        "command":"node /opt/quotapilot/cli.mjs hook codex",
        "timeout":60
      }]
    }]
  }
}
```

See [Codex hooks](https://developers.openai.com/codex/hooks/) for user hooks.json and [Claude hooks](https://code.claude.com/docs/en/hooks) for settings.json. Test the command in a shell, then start a new session. The response includes additionalContext and a user message. The hook ignores transcript input. The agent should relay warnings even if the client hides system messages. During a long task use the installed skill to check every 15 minutes. A hook alone does not enforce a limit. Remove the entry and the quotapilot directories under your skill roots to uninstall.

## HAPI

For a Node frontend proxy with a local HAPI hub, add the following before the existing fallback route. Keep the hub port fixed in the server configuration.

```js
import {createUsageRoutes} from './lib/server.mjs'
const usage = createUsageRoutes({hubPort: 3006})
// Inside the existing async request handler
if (await usage(req, res)) return
```

Create a private ~/.quotapilot/hapi.json under the proxy user. Bind each entry to an actual machine ID returned by your authenticated hub. A binding controls visibility. It does not execute remotely by itself.

```json
{"providers":[
  {"id":"codex","label":"Desktop","machineId":"YOUR_MACHINE_ID","command":"node","args":["/opt/quotapilot/lib/codex-worker.mjs"]},
  {"id":"claude","label":"Builder","machineId":"YOUR_OTHER_ID","command":"ssh","args":["-o","BatchMode=yes","builder","node /opt/quotapilot/lib/claude-worker.mjs"]}
]}
```

In an authenticated view call `const {renderLimits} = await import('/quotapilot/menu.js')` then `await renderLimits(container, authenticatedFetch)` with a DOM node and the app's fetch wrapper. Restart your proxy. Verify unauthenticated GET /api/extensions/usage is denied, an unrelated user sees no providers and the intended caller sees only their machines. The proxy checks /api/machines first and caches results per caller for 30 seconds.

## Telegram

Create a bot with [BotFather](https://core.telegram.org/bots/features#botfather), open its chat, send /start and obtain the intended chat ID from your bot's update handler. Supply QUOTAPILOT_BOT_TOKEN and QUOTAPILOT_CHAT_ID through your scheduler's secret manager. Keep them out of source, logs and command arguments. Run `node cli.mjs check codex --notify` or `node cli.mjs check claude --notify` every 15 minutes while active using cron or Task Scheduler. Use a single sender per profile. No webhook or polling conflict with an existing bot.

Only non-continue transitions send a [sendMessage](https://core.telegram.org/bots/api#sendmessage) summary with windows, resets and guidance. Repeated state is suppressed until the decision, reason or reset changes. Check exit status and delivery. A normal balance sends nothing. Remove the schedule and unset credentials to disable.
