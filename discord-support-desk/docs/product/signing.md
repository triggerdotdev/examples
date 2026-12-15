# Verify Relay Finch deliveries

This page describes the signature contract for the fictional Relay Finch SDK.

| Request header | Value |
| --- | --- |
| `X-Relay-Finch-Delivery` | One delivery ID, shared by every attempt for that delivery |
| `X-Relay-Finch-Timestamp` | Time this attempt was signed, in Unix seconds |
| `X-Relay-Finch-Signature` | Lowercase hexadecimal HMAC-SHA256 digest |

The digest covers the UTF-8 prefix `<timestamp>.<delivery-id>.` followed by the unmodified request body bytes. Use the signing secret assigned to the receiver and compare digests in constant time.

Check the timestamp before parsing JSON. Accept timestamps within five minutes of the receiver's clock. Finch signs each retry again with a fresh timestamp. Reject a missing or invalid signature with `401` before recording or processing the event.

If a valid test request starts failing after a middleware change, check whether the middleware parses and reserializes JSON before verification. Even a whitespace change alters the digest. See the [receiver setup](getting-started.md) for the processing order.
