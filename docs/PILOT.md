# Retention pilot (shadow only)

Enable one partner namespace per deployment with `MAND_PILOT_TENANT` (1–64 ASCII letters, numbers, underscores, or hyphens) and a dedicated `MAND_PILOT_KEY` (32+ characters, different from demo keys). Set `MAND_PILOT_BUDGET_IRR` if the default of 10 million IRR is unsuitable. Configure these through your deployment secret settings and serve over HTTPS. Both tenant and key must be empty to disable the pilot. Use a separate deployment and database per partner; the request cannot select a tenant. The single pilot key grants both ingestion and read access. Do not put real names, phone numbers, or emails into identifiers. Public demo routes remain fixture-only.

## Event contract

`POST /api/pilot/events` requires `Authorization: Bearer …` and `Content-Type: application/json`. Send one event per request, up to 4 KiB:

```json
{"id":"evt_42","customerId":"partner_ref_17","type":"consent","occurredAt":1796112000,"data":{"channel":"push","allowed":true,"dnd":false}}
```

Use stable, pseudonymous identifiers and Unix seconds (not milliseconds). The example timestamp is illustrative; future events are rejected. The allowed payloads are:

| Type | `data` |
|---|---|
| `purchase`, `refund` | `orderValue` and `margin`, both nonnegative integer IRR; refund margin is subtracted. Emit one event per actual transaction or refund. |
| `consent` | `channel: "push"`, `allowed: boolean`, `dnd: boolean` |
| `contact` | `{}`; actual outbound contact from your other systems, counted toward the shared cap |
| `winback_requested` | `{}`; enrolls once in the fixed win-back experiment |

New events return `201`. Exact retries return `200` with `duplicate: true`; reusing the event ID with changed contents returns `409`. `GET /api/pilot/customers/:id` returns a recent event timeline and rolling 365-day RFM inputs and scores. `GET /api/pilot/report` powers the **پایلوت** tab and lists the latest 25 enrollments, with outcomes and reasons. Both GETs require the pilot key.

## Run and interpret the pilot

1. Import an eligible customer's purchase history and explicit Push consent, then emit `winback_requested`. The server assigns treatment or holdout independently at 50/50 and persists that assignment. The fixed cohort allows 500 enrollments per namespace; re-enrollment and cohort reset are not exposed.
2. Treatment schedules one Push follow-up for two days later. A purchase since enrollment cancels it. The scheduler checks explicit consent, DND, a shared rolling cap of two contacts per seven days, and quiet hours (21:00–08:00 Iran standard time). Quiet hours defer reevaluation; missing consent fails closed. Keep partner contact and consent feeds current. This workflow has no live adapter.
3. For eligible customers due in a tick, the allocator uses a fixed synthetic uplift scenario multiplied by historical average contribution margin, minus assumed incentive and delivery cost. It chooses at most one positive-net offer per customer within the persistent shared budget; the fallback is no action. The greedy ranking is compared in replay against a value-per-cost baseline on the same batch and starting budget. This is not a globally optimal allocation or a causal backtest. A `would_send` log debits modeled budget only.
4. After 14 days, the intention-to-treat report compares observed purchase margin less refunds per assigned customer in completed windows, including customers with no purchase. It gives an approximate 95% interval only when both mature arms have at least 30 customers and nonzero combined variance. Events received late can revise past results. Shadow sends are not exposures: **incremental profit remains unmeasured**. Modeled spend and net value are separate from observed outcomes.

Use test events first. Partner integration, a live exposure study, key rotation procedures, monitoring, retention/deletion policy, and a deployment review are prerequisites to production use.
