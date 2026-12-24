# How it fits together

There is one idea in here: **a page load is recorded once, and everything else is a way of looking at the recording.**

```mermaid
flowchart LR
  address([an address]) --> capture[src/node/capture.js]
  capture --> trace[(trace)]
  trace --> tell[src/core/story.js]
  tell --> story[story: 15 steps]
  story --> web[src/web: the player]
  story --> terminal[src/node/terminal.js]
  trace --> pcap[src/core/pcapng.js]
```

## Three folders

| Folder | Runs in | Holds |
| --- | --- | --- |
| [`src/core`](../src/core) | browsers and Node | parsers, the TLS client, the browser engine, the story |
| [`src/node`](../src/node) | Node | whatever needs a socket or a file: capturing, the terminal, the local server |
| [`src/web`](../src/web) | browsers | the player, and the words in every language |

## Bytes with names

Everything starts with the `Reader` in [`bytes.js`](../src/core/bytes.js). A parser asks it for bytes, and says what they are:

```js
r.u16('dns.type', 'Type', (v) => TYPES[v]);
```

That one line moves the cursor, returns the number and leaves a field behind: where it starts, where it ends, what it is called, and what it says. The hex view draws those fields, and looks up the note for `dns.type` in the language you are reading. A parser never contains an explanation, and an explanation never contains an offset.

Because fields are a by-product of parsing, they cannot drift away from the code. A test walks through whole stories and fails on any byte that belongs to no field, or to two.

## The TLS client

[`client.js`](../src/core/client.js) knows nothing about sockets. It gets a function to send a record and one to receive the next, which is why it can be tested against OpenSSL without a network, and why it would run on top of anything that carries bytes.

1. [`tls.js`](../src/core/tls.js) builds the ClientHello and parses every message.
2. [`keys.js`](../src/core/keys.js) mixes the shared secret and grows the key schedule out of it, through WebCrypto.
3. The client checks the server's signature and Finished message, sends its own, and hands back `write` and `read`.
4. [`trust.js`](../src/node/trust.js) walks the certificate chain up to a root that Node ships with.

`replay()` runs the same decryption on a recorded trace. The player calls it in your tab: a trace holds the encrypted records and the secrets, never the decrypted text.

## From a trace to a story

[`story.js`](../src/core/story.js) turns a trace into steps. A step has a layer, a start, an end, the packets involved and a handful of facts such as the round trip time. It has no sentences in it. Those come from [`content/en.js`](../src/web/content/en.js) or [`content/tr.js`](../src/web/content/tr.js), as functions that receive the facts.

Numbers in the text are therefore always numbers from the recording.

## The browser engine

[`html.js`](../src/core/html.js) makes a tree, [`css.js`](../src/core/css.js) decides which rules win, and [`layout.js`](../src/core/layout.js) gives every box a place and writes down what to draw. The result is a list of rectangles and words, which the player paints on a canvas one by one. It understands blocks, inline text, lists, tables and the cascade. It does not understand flexbox, grid, floats or scripts.

## The wires

The colours are those of a rainbow ribbon cable, in the order its wires come: brown, red, orange, yellow, green, blue, violet, grey. It is the same code that marks resistors. Each layer keeps its colour everywhere, in the terminal too.
