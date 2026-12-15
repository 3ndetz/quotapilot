# How to read an estimate

## Three measurements

1. **Observed balance** comes from provider control requests. Check every 15 minutes while working. A cache entry lasts 120 seconds at most. A report or quote needs a recent check to show observed balance.
2. **API equivalent** multiplies usage categories by standard USD per million tokens. A subscription does not issue this amount as cash or credits.
3. **Estimated subscription consumption** divides predicted API cost by historical dollars per percentage point for the same provider, account alias, period and exact model. Run a quote for each applicable window. Respect whichever binds first.

For example, if isolated sessions used $30 of API-equivalent work across 6 weekly points, the fitted ratio is $5 per point. A $1 request projects 0.2 points. With 40% left and a 10-point reserve, that workload has about $150 of projected headroom. The full-window projection is $500. A five-hour window, model cap or parallel usage may bind first.

## Calibration

Codex session logs can include historical rate-limit snapshots. Claude uses observations recorded by repeated checks. Keep one subscription per profile and synchronize device clocks. Sort samples by observation time, combine consecutive flat readings, skip reset changes, increases and gaps over one hour. Attribute drops to priced records in the interval (start, end]. Mixed-model drops are split by API-equivalent cost and excluded from fitting. Empty or unpriced intervals add unexplained points. A fit requires three single-model intervals and five points in aggregate. The default horizon is seven rolling days. Set `--days 30` for more history if your plan and pricing stayed stable.

`attributedPoints` can span resets. It measures modeled attribution over the chosen range. Group filters apply after account calibration. External chats, invisible devices, delayed updates, rolling windows, integer rounding, changed tariffs and differing cache mixes can bias the ratio. A single observed model does not prove exclusivity. This is a heuristic without statistical confidence bounds. Verify actual balance after a batch. Do not extrapolate a guaranteed monthly dollar allowance from plan price.

## Token ledger

- Codex uses the latest usage record with the turn model. Session ID and cumulative token count identify repeated reports. Fresh input excludes cached reads and cache writes. Reasoning is a subset of output. Missing cumulative counts fall back to ordinal or timestamp.
- Claude assistant records use session and message IDs, with request ID or UUID fallback. Repeated streaming snapshots retain the largest output. Fresh input, cache reads and cache creation are separate. One-hour creation is subtracted from total creation to get short writes.
- `calls` counts deduplicated usage records. A resumed session may contain many calls. Child roles depend on log metadata. A copied transcript with changed IDs can double count. Malformed JSON increments `errors`. Missing usage and invalid counters are skipped. A zero in a field that the client omits does not establish zero usage. Unknown models increase `unpriced` and are excluded from `pricedUSD`.
- Reports scan JSONL files modified within the horizon and index each changed file. Delete the profile's index to rebuild after parser changes. UTC days are used for grouping. Labels are manual, so the parser need not inspect prompt text.

## Rate card

[rates.json](../rates.json) is a standard text pricing snapshot dated 2026-12-15. Each row gives fresh input, cache read, short write, long write and output, then optional input threshold, input multiplier and output multiplier. The default multipliers above a threshold are 2 and 1.5. Haiku 5.5 uses 5 and 5. Dated model suffixes can fall back to their base model. Override exact IDs in your local config. Historical reports reprice at the selected rates.

Codex writes default to short retention. Claude writes default to five minutes unless one-hour counts are present. Long context is approximated per record. Tool fees, fast modes, batch discounts, regional pricing, taxes and other modalities are excluded. Compare against billing records for invoicing.

Sources include [OpenAI pricing](https://developers.openai.com/api/docs/pricing/), [Astra context tiers](https://developers.openai.com/api/docs/models/gpt-6.3-astra), [Sol](https://developers.openai.com/api/docs/models/gpt-6.1-sol), [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing), [Haiku tiers](https://platform.claude.com/docs/en/models/haiku-5-5/overview), [OpenAI subscription limits](https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-usage-limits) and [Claude plans](https://support.claude.com/en/articles/11049762-choose-a-claude-plan).
