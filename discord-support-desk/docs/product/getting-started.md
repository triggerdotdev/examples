# Relay Finch quickstart

Relay Finch is a fictional webhook delivery SDK used in the Discord support demo. This guide describes its sample receiver and delivery contract.

## Set up a test receiver

1. Give the test receiver a route that accepts a `POST` with a JSON body. Keep the original body bytes for signature verification.
2. Verify the [delivery signature](signing.md). Then use the delivery ID to check whether the event has already been processed.
3. Record the event and its delivery ID together. Return HTTP `204` once the record is durable. Return `204` for a duplicate so Finch can mark the delivery complete.

Use a synthetic event such as `{"type":"report.ready","reportId":"report_demo"}`. The receiver can record the ID, attempt number, response code and arrival time to make a test repeatable. Leave signing secrets and signature headers out of the record.

## Check the first delivery

A successful first request carries `X-Relay-Finch-Attempt: 1`. The response ends the delivery when the receiver returns any `2xx` status. To test recovery, make the receiver return `429` on its first attempt and `204` on the next one. See [Retries and duplicate deliveries](retries.md) for expected timing.
