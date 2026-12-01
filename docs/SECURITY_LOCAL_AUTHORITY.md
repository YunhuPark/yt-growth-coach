# Local full-mode request boundary

Full mode is a single-user local application without multiuser authentication.
Both `npm run dev` and `npm start` bind to `127.0.0.1`. Docker keeps its internal
listener for forwarding; publish its host port as `127.0.0.1:3000:3000` as documented.

The shared Proxy rejects API and channel-dashboard requests unless the URL
authority and any Host header use `localhost`, `127.0.0.1` or `[::1]` on the same
port. Next synthesizes the Proxy URL from its listener hostname, so the exact
Docker listener `0.0.0.0` is accepted internally only with a mandatory loopback
Host on that same port; writes compare Origin with that validated local Host.
An attacker-owned hostname is rejected even when Origin and Sec-Fetch-Site
claim the request is same-origin. Forwarded host headers do not grant trust.
This closes the DNS-rebinding authority gap for both reads and writes. Existing
write-origin checks also compare the scheme and port; loopback name aliases
remain supported on the same port.

The public demo still refuses API requests before this local-only check and
redirects its channel dashboard. Public static demo screens remain available.
Local reverse proxies using custom hostnames need a separately authenticated
deployment design; custom hostnames are deliberately not allow-listed here.

Host validation is not authentication: direct clients can forge Host. Do not
expose full mode on a LAN or public interface or override the loopback listener
as a substitute for authentication. This change does not add remote access,
protect other local processes, revoke provider tokens or alter automation jobs.
