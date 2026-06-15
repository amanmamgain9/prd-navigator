# Dunning Notifications

Dunning notifications inform customers when a payment attempt fails. This document is linked from the [Billing Platform PRD](../main.md).

## Email Schedule

- Send the first email immediately after the first failed payment.
- Send reminder emails after each scheduled retry failure.
- Send a final email when recovery attempts are exhausted.

## Constraints

- Emails must include the invoice number.
- Emails must not expose raw processor error codes.
