# Contributing

Thank you for being here. The best contributions to this project are small and precise.

## Fix a sentence

If an explanation is wrong, vague or boring, change it. They all live in two files, [`en.js`](src/web/content/en.js) and [`tr.js`](src/web/content/tr.js):

- `steps` holds the title and text of each step. `d` is what the recording says, so numbers come from there and never from your head.
- `fields` holds one note per kind of byte, keyed by the name the parser gives it. `fields['dns.ttl']` is the note under a TTL.

What we aim for:

- Say what a thing is for before you say what it is called.
- One or two short sentences. If it needs three, it is probably two notes.
- If it is history, be sure of it, or leave it out.
- Name the exception when there is one. "Almost always zero" beats "zero".

## Add a language

Copy `en.js` to `xx.js`, translate the values, and add it to `LANGUAGES` in [`app.js`](src/web/app.js) and to `--lang` in [`everybyte.js`](bin/everybyte.js). `npm test` tells you which keys are missing. `names` is optional: it renames what the parsers call things, and whatever you leave out stays in English.

## Report a site that fails

Run it from the terminal and paste what it prints:

```sh
npx github:r00twr3nch/everybyte the-site.example
```

If you attach a trace made with `--json`, know what is in it: your local network address, the address of your DNS server, and everything that site sent you.

## Change the code

```sh
npm start            # the player on localhost, straight from the source files
npm test             # needs nothing installed
npm ci && npm run typecheck
```

CI also walks through every step of every recording in three browsers, and loads a few dozen real sites. [`scripts/browsers.js`](scripts/browsers.js) and [`scripts/survey.js`](scripts/survey.js) do the same on your machine.

- **No runtime dependencies and no build step.** People come here to read the code, so the files in the repository are the files that run.
- `src/core` runs in browsers and in Node. It must not import `node:` anything. What needs a socket goes in `src/node`.
- Every byte a parser reads needs a field. [`test/helpers/covered.js`](test/helpers/covered.js) fails on the ones you forget.
- When a specification has test vectors, use them. The ones from RFC 8448 and NIST are already in [`test`](test).
- Never label rebuilt bytes as recorded. That distinction is the whole point.

Recordings in `traces/` come from the `record` workflow. Please don't commit your own.

## Commits

One change per commit, with a subject that says what it does: `feat(dns): show CNAME chains`, `fix(tls): accept an empty session id`.
