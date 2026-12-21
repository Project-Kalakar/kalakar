# 0117 · Security headers at the HTTP servers

21 December 2026 · Codex · **to be confirmed** · 4.06

Apply the gateway policy before parsing a request so a parser error, a missing route or
a health response has protection too. Suppress framework disclosure, prevent type sniffing
and framing, restrict referrers and device features, and give the API a restrictive default
content security policy. Preserve the specific policies on the two local stand-in pages.
Only an HTTPS request recognised by Express under the configured trust policy gets HSTS
for one year. Do not include subdomains or preload. Public TLS termination must set HSTS
on all sites when deployed. The development servers use plain HTTP.

Use the same basic safeguards on the three web servers. Block base URL changes, plugin
embeds and framing. Keep the shop's framework scripts working. Staff scripts and form
actions stay same-origin. Allow staff camera access on the same origin for the hub scanner.
Exercise the same two console servers as the images use in Playwright.
