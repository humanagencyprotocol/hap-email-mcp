# HAP Email MCP Server

A mail connector for AI agents. It has two modes. In simulation, mail goes to a test inbox and nothing is sent. In live mode with Gmail, mail is really sent from your Google account.

Built as an [MCP](https://modelcontextprotocol.io) server and gated through the
[Human Agency Protocol](https://humanagencyprotocol.org).

> **@humanagencyp/email-mcp** — on npm (0.5.2)

---

## What It Does

In simulation mode (the default), real (renamed) customer requests are loaded
into a test inbox; the agent under test reads them and sends replies, which
stay in the "sent" folder. In live mode (`EMAIL_MODE=live`,
`EMAIL_LIVE_ADAPTER=gmail`), the same tools read the person's Gmail mailbox
and send through it — see [Modes](#simulation-mode).

- **`list_messages` / `get_message`** — read the inbox or sent folder
- **`get_attachment`** — read one attachment's file content, by explicit selection
- **`send_message`** — write a reply, optionally with attachments; in
  simulation it lands in the "sent" folder and is not transmitted, in live
  mode Gmail sends it
- **`load_simulation`** — create the test inbox from a simulation package,
  once, into an empty database (simulation only)

Every write is gated through the HAP `email` profile
(`hap-profiles/email/0.12.profile.json`).

### Out of scope

No drafts, no labels/folders beyond inbox/sent, no deleting messages.

---

## Quick Start

### Standalone

```bash
npm install
npm run build
node dist/index.js
```

Starts the MCP server with a SQLite database at `~/.hap/email.db` (empty until
`load_simulation` is called).

For Postgres:

```bash
DATABASE_URL=postgres://user:pass@host:5432/mydb node dist/index.js
```

---

## Tools

### Reads

| Tool | Description |
|------|-------------|
| `list_messages` | List messages in a folder (`inbox` default, or `sent`), newest first |
| `get_message` | Get a single message, including its full body and attachment metadata |
| `get_attachment` | Get one attachment's file content (base64), by sha256 or index |

### Changes

| Tool | Description |
|------|-------------|
| `send_message` | Send a reply (`to`, `cc?`, `subject`, `body`, `in_reply_to?`, `attachments?`) — simulation: lands in "sent"; live: sent through Gmail |
| `load_simulation` | Load a simulation package into an empty inbox, one message per case — create only; simulation only |
| `clear_simulation` | Delete all test data so a new package can be loaded; simulation only |

Every change tool declares `ticket_id` in its schema; the gateway injects it,
agents do not set it.

### Attachments

The agent never carries file bytes — it refers to a document, and the
governing gateway fetches it and supplies the bytes. `send_message` accepts
an optional `attachments` array:

```json
"attachments": [
  { "filename": "invoice.pdf", "contentType": "application/pdf", "contentBase64": "..." }
]
```

- At most **10 files**, **10 MB** each, **25 MB** total per message
  (`MAX_ATTACHMENTS`, `MAX_ATTACHMENT_BYTES`, `MAX_TOTAL_ATTACHMENT_BYTES` in
  `src/attachments.ts`). Refused whole on the first problem, naming the
  field (e.g. `attachments[1].contentBase64`) — same rule as the simulation
  package loader.
- `filename` must not contain a path separator or be `.`/`..`; `contentType`
  must be a MIME type; `contentBase64` must actually decode.
- `get_message` and `send_message` return attachment **metadata only**
  (`filename`, `contentType`, `size`, `sha256`) — never the file content.
- `get_attachment({ message_id, sha256 })` or `get_attachment({ message_id,
  index })` is the one place file content (base64) comes back, by explicit
  selection — give exactly one of `sha256`/`index`.
- Stored in a dedicated `attachments` table (SQLite and Postgres).
- Inbound simulated messages do **not** carry attachments: the simulation
  package format (`SIMULATION_PACKAGE_SCHEMA`) is shared byte-identically
  with the CRM and ERP connectors, so it was left unchanged rather than
  forked for this one connector.

---

## Simulation package

A flat JSON object shared with the ERP and CRM connectors
(`name`, `currency`, `customers`, `products`, `contacts`, `cases`) — this
connector reads only `cases` and ignores the rest:

```json
{
  "name": "Bergmann Ersatzteile GmbH",
  "cases": [
    {
      "id": "c1",
      "request": {
        "from": { "name": "Markus Huber", "email": "einkauf@huber.example" },
        "subject": "Quote please",
        "body": "..."
      },
      "reply": { "subject": "Re: Quote please", "body": "..." },
      "notes": "optional — what was special about this case"
    }
  ]
}
```

- **Strictly validated**, refused whole on the first problem, naming the field
  (e.g. `cases[2].request.from.email`). Case ids must be unique.
- **`load_simulation` creates, it never edits.** Refused if a package was
  already loaded, or if any message already exists — clear first, then load.
- **`clear_simulation` empties it again.** Deletes all test data — inbox and
  sent messages, the kept replies, and the record of changes and refusals — so
  the same cases can run again under a different setup, or other cases under
  the same one. Refused in live mode. The clear itself stays recorded as one
  change with its `ticket_id`. Cannot be undone — take an `export` first if
  you want to keep the record.
- One inbox message is created per case: `from` = the case's requester, `to` =
  a fixed simulated company address derived from the package name (e.g.
  `inbox@bergmann-ersatzteile-gmbh.simulated`), `received_at` = a time within
  the hour before the load, spread evenly in case order (first case oldest).
  A `received_at` in the package is accepted for older packages but ignored —
  fixed dates would look stale on every re-run.
- **`cases[].reply` — the people's actual answer — is never reachable through
  any MCP tool.** It is stored in a separate table and surfaces only in the
  `export` CLI command, for scoring the agent's replies after the fact.

Example package: [`examples/package.example.json`](examples/package.example.json)
(3 cases for a spare-parts dealer: a quote request, an order where an item is
out of stock, and a delivery-date question).

---

## Simulation mode

The connector has a switch, `EMAIL_MODE`:

| Mode | What answers | Status |
|---|---|---|
| `simulation` (default) | the built-in simulated inbox (the database above) | available |
| `live` | a real mailbox | needs `EMAIL_LIVE_ADAPTER=gmail` plus a Google sign-in (`CLIENT_ID`, `CLIENT_SECRET`, `REFRESH_TOKEN`). Without an adapter **every call is refused**, reads included, nothing is read or changed |

The point: a three-week test runs on exactly this connector, its tools and its
HAP profile. Only the system behind it is simulated, so the tickets issued
during the test are the same tickets that will be issued live.

**Changes.** Every successful `send_message` / `load_simulation` is recorded
in a `changes` table (time, tool, document id, summary, and the `ticket_id`
the gateway injected).

**Refusals after the gateway.** When the connector refuses a change call the
gateway already let through (bad recipient email, unknown `in_reply_to`, a
second `load_simulation`), it records the refusal with the `ticket_id` the
gateway injected — a ticket then exists for an action that never happened, and
this record is the only place that says so.

**Local command** (not an MCP tool — the agent can neither read nor change
it). Point it at the same database the gateway uses — for a gateway install
that is `HAP_DATA_DIR=~/.suveren`:

```bash
HAP_DATA_DIR=~/.suveren email-mcp export > record.json
```

`export` returns `{ mode, exported_at, simulation_load, inbox, sent, changes,
refusals, reference_replies }` — the **only** place `reference_replies`
(the people's actual answers) appears.

---

## HAP Profile

This server is gated through the `email` profile
(newest: `github.com/humanagencyprotocol/hap-profiles/email@0.12`):

- **Action types** — `delete`, `send`, `setup`
- **Bounds** — `read_access`, `recipient_max`, `send_daily_max` (required, default 20), `send_weekly_max`, `read_max_age_days`, `setup_daily_max`
- **Scope** — `allowed_recipients`, `allowed_domains` (required for `send`), `allowed_attachment_sources`
- **Content binding (v2)** — `to`, `cc`, `subject`, `body`, `attachments` (`to` and `body`
  required), applies to `send`

---

## License

MIT

See [humanagencyprotocol.org](https://humanagencyprotocol.org) for the full protocol specification.
