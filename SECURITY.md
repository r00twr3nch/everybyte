# Security

## Please do not use this TLS client for anything that matters

It was written to be read. It does check the certificate chain, the host name, the dates, the handshake signature and the server's Finished message, and it refuses to continue when one of them is wrong. It does not check revocation, certificate transparency, key usage or name constraints. It does not resume sessions, update keys or retry with another group. Nobody has audited it.

## What a recording gives away

A trace contains the secrets of that one connection, on purpose: the player needs them to decrypt it again. They are worthless for any other connection, but whoever has the file can read everything in it. It also contains your local network address, the address of your DNS server, and whatever the site sent you, cookies included.

everybyte sends no credentials and no cookies of its own. It introduces itself as `everybyte/0.1`. It has no telemetry. The player looks up names that have no recording through Cloudflare's DNS over HTTPS service, and only after you ask for one.

## Reporting a problem

Open a private report from the repository's **Security** tab. If you cannot find the button, open an issue that says only that you would like to report something privately.

Things we would like to hear about:

- a page or a trace that makes the player run code it brought along
- a certificate or a handshake that should have been refused and was not
- a way to make `everybyte serve` reachable from another machine, or serve files outside this repository
