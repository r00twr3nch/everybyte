# everybyte

**Press Enter. See every byte that happens next.**

[![ci](https://github.com/r00twr3nch/everybyte/actions/workflows/ci.yml/badge.svg)](https://github.com/r00twr3nch/everybyte/actions/workflows/ci.yml)

[![The player: Enter is pressed, a ribbon cable lights up one layer at a time, and the recorded bytes of each step are explained](docs/images/everybyte.gif)](https://r00twr3nch.github.io/everybyte/)

*What happens after you type an address and press Enter?* It is the classic interview question, and the answer is usually a diagram. This one is a recording.

everybyte loads a real page with a DNS, TLS 1.3 and HTTP client written from scratch, keeps every byte, and plays the trip back one step at a time: from the eight bytes a keyboard sends for Enter to a small browser engine painting the page. Point at any byte and it tells you what it is for.

**[Open the player](https://r00twr3nch.github.io/everybyte/)**, or load any site you like from your own terminal. You need Node 22 or newer, and there is nothing else to install:

```sh
npx github:r00twr3nch/everybyte example.com          # the story, in your terminal
npx github:r00twr3nch/everybyte example.com --open   # the same trip, in the player
```

[Türkçesi burada](README.tr.md)

## Four things to try

**Break the encryption.** On the step *Finally, the question* you can flip one bit of the recorded request. Your browser then refuses to decrypt any of it, because that is what the tag at the end of every record is for.

**Check a certificate yourself.** *Who are you?* follows the chain from the site to a root certificate and verifies each signature in your tab.

**Open the recording in Wireshark.** The `.pcapng` download has the session keys inside, so it opens already decrypted.

**Settle an argument.** Point the command at something that is down and it says which layer gave up:

```
   TCP
  │     5.3 ms  The trip ended here
  │             The machine answered, but nothing on it is listening on port
  │             443.

  It wasn’t DNS.
```

## The trip

| Layer | What you see | Code |
| --- | --- | --- |
| Keyboard | The report a USB keyboard sends when Enter goes down | [`hid.js`](src/core/hid.js) |
| Address | What you typed, what the browser filled in, and which layer gets which piece | [`url.js`](src/core/url.js) |
| DNS | The question, the answer, and the two byte trick that shortens names | [`dns.js`](src/core/dns.js) |
| TCP | The three packets that open a connection, and how far away the server can be at most | [`ip.js`](src/core/ip.js) |
| TLS | A secret that is never sent, every key that grows out of it, the certificate chain, the proof | [`tls.js`](src/core/tls.js) [`keys.js`](src/core/keys.js) [`x509.js`](src/core/x509.js) [`client.js`](src/core/client.js) |
| HTTP | The request before and after encryption, the headers, the compressed page | [`http.js`](src/core/http.js) |
| Page | Text to tree, tree to boxes, boxes to pixels | [`html.js`](src/core/html.js) [`css.js`](src/core/css.js) [`layout.js`](src/core/layout.js) |

No framework, no build step, no runtime dependencies. The browser loads the same files Node does, so what you read in this repository is what runs.

## What is recorded, and what is not

Every packet in the player carries one of two labels.

**Recorded bytes** crossed the network, or came out of decrypting bytes that did. That covers the DNS messages, every TLS record and all of the HTTP.

**Rebuilt bytes** are kept from ordinary programs by the operating system: the IP and TCP headers, and the keyboard's report. everybyte rebuilds them from the real addresses, ports, sizes and times, and computes the checksums.

The recordings on the front page are made by [a GitHub Actions job](.github/workflows/record.yml) and committed by it, so you can compare them with its log. AES, SHA-2, elliptic curves and RSA come from the platform's WebCrypto. The key schedule, the records, the handshake and the certificate parsing are written here.

## How it is checked

- Every field of every recording needs a sentence about it, in both languages, or the tests fail.
- CI walks through all the steps in Chromium, Firefox and WebKit, on a desktop and on a phone.
- [A survey](.github/workflows/survey.yml) loads 46 well-known addresses from a GitHub runner. On 24 December 2026, 42 of them told the whole story. The other four said why they could not: three stop at TLS 1.2, and one does not exist.
- The key schedule is tested against the vectors of RFC 8448 and NIST, and the handshake against OpenSSL.

## Use the parts

```sh
npm install github:r00twr3nch/everybyte
```

```js
import { writeFileSync } from 'node:fs';
import { tell, toPcapng } from 'everybyte';
import { capture } from 'everybyte/capture';

const trace = await capture('example.com');
const story = await tell(trace);

for (const step of story.steps) console.log(step.until, step.layer, step.id);
writeFileSync('example.pcapng', toPcapng(trace));
```

[How it fits together](docs/ARCHITECTURE.md) and [what is in a trace](docs/TRACE-FORMAT.md) explain the rest.

## What it does not do

- **TLS 1.3 only.** A server that stops at 1.2 gets a clear message and no story.
- **HTTP/1.1 only.** Browsers mostly speak HTTP/2 and 3 today. Those are on the [roadmap](ROADMAP.md).
- **One request.** A real browser goes on to fetch styles, scripts and images. everybyte lists them and stops.
- **A 1996 browser engine.** Blocks, inline text, tables and a real CSS cascade, but no flexbox, no grid and no scripts. Modern pages look plain in it.
- **Not for production.** It is written to be read. See [SECURITY.md](SECURITY.md).

## Join in

The most useful thing you can send is a better sentence. Every explanation lives in [`src/web/content`](src/web/content), and a new language is one file. [CONTRIBUTING.md](CONTRIBUTING.md) has the details.

```sh
git clone https://github.com/r00twr3nch/everybyte && cd everybyte
npm start      # the player, on your machine
npm test       # no install needed
```

## Thanks

To [alex/what-happens-when](https://github.com/alex/what-happens-when), which has been answering this question in prose for years, and to [The Illustrated TLS 1.3 Connection](https://tls13.xargs.org), which showed that a handshake is worth reading byte by byte.

[MIT](LICENSE). The typeface is [Recursive](https://github.com/arrowtype/recursive), under the [SIL Open Font License](src/web/fonts/OFL.txt).
