# 0119 · Report host traffic and recurring errors through the process log

21 December 2026 · Codex · **Option C confirmed by Swayam on 24 December 2026** · 4.11, plan §B11 and §B12

Summarise traffic, response times and failed requests every minute. Group recurring
errors and exclude customers' personal details from logs. Plan for automatic alerts
at deployment. The alert destination and long-term log retention remain open.

Keep one stream of JSON lines on standard output for the seed process. Run the shared
privacy redactor on the entire line, reserve the timestamp, level and event, and accept
only codes, counts and operational identifiers from callers. Suppress framework text
and stacks. Log a framework error or warning as an occurrence. The first-admin one-time
secret handoff stays separate from logging.

Every minute and on orderly shutdown, report host.metrics with elapsed windowMs,
active requests, finished responses by status class, disconnected requests, totalMs
and longestMs for completed requests, errors and alarms. Health probes count. A request
counts in its completion interval. Count finish followed by close only once. Track each
5xx as http.failed with the numeric status. A BFF error followed by a 500 is two error
signals for one failed response.

Group repeated errors and alarms into host.issue lines with count and firstAt and lastAt
for the interval. Use fixed groups and a catch-all. Keep individual diagnostic events
immediate. No request details, identifiers or exception strings as grouping keys. No
network exporter, public endpoint or new credential. The last incomplete window can be
lost on a crash. Metrics reset on restart. Select durable log retention and an alert
destination at deployment. The admin business views are separate tasks 4.12–4.14.
