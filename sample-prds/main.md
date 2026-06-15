# Billing Platform PRD

The billing platform coordinates invoices, payment attempts, dunning notices, and account status. Payment recovery is described in [Payment Recovery](./payment-recovery.md), while notification timing lives in [Dunning Notifications](./notifications/dunning.md#email-schedule).

## Goals

- Reduce failed-payment churn.
- Keep retry and notification behavior auditable.
- Give support enough context to explain account status.

## Requirements

1. The system must retry failed card payments according to the linked recovery policy.
2. The system must send notices according to the linked notification schedule.
3. Support notes must reference the active invoice and last failed payment reason.

## Open Questions

- Should annual accounts receive a longer grace period?
- Which payment processor errors should block future retries?
