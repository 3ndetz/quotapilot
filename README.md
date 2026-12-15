<div align="center">

<img src="docs/mark.svg" width="96" alt="QuotaPilot compass">

# QuotaPilot

**Know which sessions spent your quota. Plan the next run.**

[![Tests](https://github.com/3ndetz/quotapilot/actions/workflows/test.yml/badge.svg)](https://github.com/3ndetz/quotapilot/actions/workflows/test.yml)
[![Release](https://img.shields.io/github/v/release/3ndetz/quotapilot?color=12b899)](https://github.com/3ndetz/quotapilot/releases/latest)
![Node](https://img.shields.io/badge/Node.js-22.16%2B-4277dc)
[![License](https://img.shields.io/badge/license-MIT-586675)](LICENSE)

[Quick start](#quick-start) · [Machines & hooks](docs/setup.md) · [Accounting](docs/method.md) · [Русский](docs/ru.md)

</div>

QuotaPilot reads local **Codex** and **Claude Code** usage records. Compare projects, spot cache misses and estimate how much of a subscription window the next request could consume. The CLI works offline for token reports. Live checks use your existing CLI login.

## One workload, three models

Estimated standard API cost for 20,000 fresh input tokens, 120,000 cache hits and 4,000 output tokens in one request. Synthetic example.

| Model | Fresh | Cached | Output | Total |
| --- | ---: | ---: | ---: | ---: |
| GPT-6.3 Astra | $0.160 | $0.048 | $0.160 | **$0.368** |
| GPT-6.1 Terra | $0.020 | $0.006 | $0.020 | **$0.046** |
| Claude Opus 5.5 | $0.080 | $0.024 | $0.080 | **$0.184** |

Subscription estimates learn from changes in your own reported limits. A model with too little evidence gets a dollar estimate and an unknown percentage. [Rates and assumptions](docs/method.md)

## Quick start

**New in 1.1** · [Connect a Docker controller](docs/setup.md#choose-where-each-provider-runs) and [configure daily alerts](docs/setup.md#daily-controls). Run `node cli.mjs check codex --top 3` to see the daily plan, projected exhaustion and leading sessions.

Use Node.js 22.16 or newer. No runtime packages are required for reports or the Codex adapter.

```sh
git clone https://github.com/3ndetz/quotapilot.git
cd quotapilot
node --test
node cli.mjs report codex --days 7 --group day,model
node cli.mjs report claude --days 30 --group project,session,model
node cli.mjs check codex
node cli.mjs quote codex --model gpt-6.3-astra --fresh 20000 --read 120000 --out 4000
```

[Configure the Claude SDK or a Windows binary](docs/setup.md) before live checks. To install the skill for future sessions, run `node cli.mjs install`. Keep the checkout in place. The command writes only QuotaPilot skill files. Hooks and Telegram are opt-in.

## Investigate a spike

```sh
node cli.mjs report codex --group actor,machine,project,task --json
node cli.mjs report codex --model gpt-6.3-astra --group session,role
node cli.mjs project codex
node cli.mjs report claude --group day,role,model --period five_hour
node cli.mjs quote claude --model claude-opus-5-5 --read 80000 --write 5000 --out 2000
```

Use `project` from a working directory to get its local hash. Filter with `--project`, `--session`, `--task`, `--actor`, `--machine`, `--role`, `--model` or `--day`. Sessions can span groups, so use the unique count in `total`. A missing total means no matching records.

| Decision | Agent response |
| --- | --- |
| `continue` | Proceed and forecast the next large batch |
| `conserve` | Explain the constraint, reduce context and avoid redundant calls |
| `wait` | Save progress and wait for the binding reset plus one minute |
| `unavailable` | Report uncertainty and check access before expensive work |

## Privacy

The local index stores counters, model names, timestamps, role, hashed identifiers and quota samples. It excludes message content. Hashes are pseudonyms. Protect the index, configuration, labels and reports. The optional Telegram sender transmits quota summaries. HAPI receives only scoped provider summaries. No hosted QuotaPilot service is required.

[MIT](LICENSE) · [Agent instructions](skill/SKILL.md) · [HAPI and Telegram](docs/setup.md#hapi)
