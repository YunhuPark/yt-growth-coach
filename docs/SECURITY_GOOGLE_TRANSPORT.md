# Google credential transport boundary

The shared Google helper sends API keys in `X-Goog-Api-Key` and OAuth access
tokens in `Authorization`. Reserved key/access-token query parameters are
removed from caller URLs and ignored in query options. Google documents the
key/header mapping in its [system parameters](https://docs.cloud.google.com/apis/docs/system-parameters).

Before reading stored tokens or attempting refresh, API GET URLs must use one
of the existing exact HTTPS origins: `www.googleapis.com` or
`youtubeanalytics.googleapis.com`, without URL userinfo or nonstandard ports.
The token endpoint remains the fixed `https://oauth2.googleapis.com/token`.

Both token POSTs and API GETs use manual redirect handling. All non-success
statuses, including redirects, fail without consuming the response body.
Network and JSON parsing exceptions become fixed messages. Errors retain the
HTTP status and reconnect classification without provider bodies, raw exception
text, API keys, access/refresh tokens or client-secret echoes.

OAuth scopes, refresh and permitted API-key fallback remain unchanged. A denied
or expired sign-in still prompts reconnect, and allowed public reads can still
use the existing configured API key. Existing tokens and keys are not migrated,
rotated or revoked by this patch. Provider error details are intentionally no
longer included in browser-facing errors.

Tests use synthetic credentials and mocked fetch only. They verify request
construction, error boundaries and existing auth behavior without real Google
calls or quota use. This does not prove live credentials are valid, erase old
URL logs, impose a global quota, or add successful-response size/time limits.
