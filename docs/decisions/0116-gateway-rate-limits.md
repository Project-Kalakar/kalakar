# 0116 · Gateway rate limits

21 December 2026 · Codex · **Option C confirmed by Swayam on 24 December 2026** · 4.05

Apply a general traffic limit and a stricter shared limit for authentication and gifting
enquiries. Tell visitors when they can retry and automatically allow requests as capacity
returns. Set the actual production limits before deployment.

Use a token bucket per network address in the single seed host, before any token verification
or BFF routing. Each bucket holds one minute of requests and refills continuously. Sign-in,
refresh, other authentication routes and gifting intake share a second budget. All requests
use the first budget, including rejected authentication requests. Health checks stay available.
429 responses give Retry-After in seconds, carry no address and cannot be cached.

Use Express's resolved IP under the existing trusted proxy configuration. Never read forwarded
headers directly. A process-local random key protects addresses in memory. Only a digest and
bucket counters are kept. Expire idle records after a minute on the next request. At capacity
refuse new addresses until there is room. No client can create a distinct key per path.
A restart resets these limits. Multiple replicas would need a shared limit at the edge.

Development and test use synthetic budgets. For production require explicit positive integers
for GATEWAY_REQUESTS_PER_MINUTE, GATEWAY_SENSITIVE_PER_MINUTE and GATEWAY_TRACKED_ADDRESSES.
Size these for actual traffic before deployment. Calls relayed by the shop server can share its
address. Keep that in the budget and apply per-visitor limits at the public reverse proxy too.
No trust is added to the shop's incoming headers. Keep account locks, step-up and approvals.
