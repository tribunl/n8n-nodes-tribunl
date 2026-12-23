# n8n-nodes-tribunl

Check this output before the next step runs.

Tribunl is an independent evaluator: delivered work is judged
against a brief and checklist locked before judging, inside a TEE,
and returns a complete or reject verdict with a signed evidence
receipt. Tribunl has no stake in complete versus reject, earns the
same flat fee either way, and never holds job funds. Your workflow
decides what the next step does with the signal.

This node returns a verdict and a `releasable` boolean for
branching. It has no payment or release action and never moves
money.

## Status, honestly

Source published Dec 22, 2026. Published Dec 23, 2026 on npm as `n8n-nodes-tribunl` 0.1.0. Install: `npm install n8n-nodes-tribunl`. n8n listing, verification, and live smoke are pending; not listed or verified by n8n yet, no n8n endorsement claimed. Mock tests 13/13. No payment or release action.

## Install from local staging

For a self-hosted n8n test instance only:

```bash
cd n8n-staging
npm run build
npm test
```

Then link or copy this folder into the custom nodes location your
n8n instance uses, restart n8n, and add a Tribunl API credential.
The exact custom-node install path depends on how n8n is hosted.
Do not install this staging build into a production workflow that
moves money until the live smoke gate above has passed.

## Credential

- **API Key**: Tribunl API key from your Tribunl account. n8n
  stores it as a credential and masks the field.
- **Base URL**: `https://a2a.thetribunl.com` by default.

Trials: 5 free verdicts per account after a card is saved, core
and retail house checklists only. After trials, core and retail
verdicts are $2 and B2B is $25. Core and retail job value floor
is $25. Precedent and reputation reads are free.

## Operations

- **Evaluate Output**: brief, deliverable or output, job type,
  optional custom rubric ID, job value, optional agreement ID and
  idempotency key, finality, polling, and fail-closed behavior.
- **Get Verdict**: task ID, optional bounded polling. Pending is
  never releasable.
- **Precedent Check**: free search over past rejected verdicts.
  Read the reject reasoning before submitting so the same mistake
  is not repeated. Absence of precedent is not approval.
- **Reputation Lookup**: free public record with denominators,
  not a score.

## Branching pattern

```text
AI or worker step
  -> Tribunl Evaluate Output
  -> IF releasable is true
       -> next step (your code, dedupe on idempotencyKey)
     else
       -> hold, fix, or route for review
```

See `examples/workflow.json` for an importable staging example.
The reject and hold branch is the default path for every outcome
that is not a final, signed, complete verdict.

## Output

Evaluate and Get Verdict return JSON like:

```json
{
  "verdict": "complete",
  "status": "completed",
  "state": "final",
  "reason": "appeal-window-closed",
  "releasable": true,
  "signed": true,
  "taskId": "task-id",
  "leaf": "0x...",
  "signer": "0x...",
  "receiptUrl": "https://thetribunl.com/verdicts",
  "checklistId": "core-research",
  "checklistHash": "0x...",
  "idempotencyKey": "tribunl-n8n-...",
  "failedChecks": [],
  "summary": "..."
}
```

Fields the server does not return stay null. Nothing is invented.

## Finality and fail-closed rules

`releasable` is true only on a final, signed, complete verdict:

- immediate finality chosen before judging, or
- a recorded appeal waiver, or
- the 48 hour appeal window passed.

Reject, pending, pending-finality, payment required, judge error,
timeout, malformed response, unknown verdict, and unsigned
verdict all return `releasable: false`. With **Fail Closed** on,
which is the default, HTTP errors and timeouts return a held item
instead of stopping the workflow. Turn it off only when a stopped
workflow is safer than a held branch for your use case.

Finality and appeal waiver are workflow-owner choices. Never set
them from model output.

## Idempotency

If you do not supply an idempotency key, one is derived from the
agreement ID, checklist, brief, and deliverable. The same inputs
derive the same key. The submit call is not claimed to be
server-idempotent, so a workflow rerun may judge again. The next
step must dedupe on the returned `idempotencyKey` before it pays,
publishes, merges, or sends anything that must happen once.

## Limits

- Staging package, plain JavaScript, no runtime dependencies.
- Published on npm Dec 23, 2026 as `n8n-nodes-tribunl` 0.1.0. Not verified by n8n, no live proof yet.
- The node judges and signals. It does not pay, release, merge,
  publish, or send on your behalf.
- A complete verdict is evidence about the checked work against
  the locked checklist. It is not a promise about future work.
