# Payment Recovery

Payment recovery defines how failed invoice payments are retried after the first failure. It is owned by the billing team and referenced by the [Billing Platform PRD](./main.md).

## Retry Policy

- Retry after 1 day, 3 days, and 7 days.
- Stop retrying after a hard decline.
- Pause retries while an account has an open support escalation.

## Acceptance Criteria

- Retry attempts are visible in the account timeline.
- Failed retries include the processor response code.
- The final failure creates a support-visible account flag.
