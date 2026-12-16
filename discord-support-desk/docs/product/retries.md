# Retries and duplicate deliveries

This page describes the retry policy for the fictional Relay Finch SDK.

| Receiver result | What Relay Finch does |
| --- | --- |
| Any `2xx` | Marks the delivery complete |
| `429` with a whole-number `Retry-After` from 1 to 300 seconds | Waits that many seconds, then retries if an attempt remains |
| Other `429`, `5xx`, or request timeout | Uses the default retry delay |
| Any other HTTP response | Ends the delivery as failed |

Finch allows four attempts including the original request. Default delays before attempts 2, 3 and 4 are 10, 30 and 90 seconds, measured after the preceding failure. A `Retry-After` HTTP date uses the default delay.

Finch preserves `X-Relay-Finch-Delivery` across retries and increments `X-Relay-Finch-Attempt`. The receiver should use the delivery ID as its deduplication key. A timeout can trigger another attempt after the receiver has already processed the event.

## Reproduce a rate-limit retry

For the sample ID `rf_delivery_demo`, have the receiver answer attempt 1 with `429` and `Retry-After: 15`. Have it answer all later requests with `204`. Expect one request labeled attempt 2, eligible to send 15 seconds after the `429`, and no later attempts. Both requests should carry the same delivery ID.

If the receiver sees attempt 2 twice, capture both arrival times and response codes. A repeated attempt number after a successful response conflicts with the retry policy. Include the synthetic delivery ID and attempt numbers in the report so a maintainer can distinguish it from a normal retry.
