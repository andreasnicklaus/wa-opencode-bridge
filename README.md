# wa-opencode-bridge

[![Build](https://github.com/andreasnicklaus/wa-opencode-bridge/actions/workflows/docker-build.yml/badge.svg)](https://github.com/andreasnicklaus/wa-opencode-bridge/actions/workflows/docker-build.yml)
[![Node](https://img.shields.io/badge/Node.js-26.14.0-339933?logo=nodedotjs&logoColor=white)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A tiny HTTP bridge that connects WhatsApp to [opencode](https://opencode.ai) running in server mode — so your agent is reachable from the phone in your pocket, not just a terminal tab. Incoming WhatsApp messages arrive via an OpenWA webhook, are handed to a fresh one-shot opencode session, and the agent's reply is delivered back as a WhatsApp text message using its own WhatsApp MCP tools.

**Status:** actively developed by a single maintainer; no tagged releases yet, so pull `ghcr.io/andreasnicklaus/wa-opencode-bridge:latest` or pin a `sha-` tag. [MIT licensed](LICENSE).

Every open PR also publishes `ghcr.io/andreasnicklaus/wa-opencode-bridge:pr-<N>` and `:<branch-name>` images, so a branch can be tested without merging.

## Why this over the alternative?

If you just want to poke opencode occasionally, its own web UI or TUI is less to run — this exists so the agent is reachable from the phone already in your pocket, by anyone you put on the allowlist. OpenWA's built-in bot replies with canned rules; this hands the message to a real agent that can call tools, read context, and decide. And n8n or Make can relay a webhook to any HTTP endpoint, but they'd still need you to build the session lifecycle, the dedup, the per-sender cap, and the cleanup — this repo is that part, and only that part (2 dependencies, `express` + `undici`).

## Quick start

Two ways to run it: **Docker** (steps 1–4 below, the usual choice for a server) or **from source** (`npm ci`, see [Run it from source](#run-it-from-source)). Both need the two upstreams first.

1. **Set up the two upstreams**
   - **OpenWA** — a WhatsApp gateway with the REST API and MCP enabled. You need the base URL (e.g. `https://openwa.example.com`) and an API key. Media forwarding uses OpenWA's inline and stored-message media support.
   - **opencode server** — run `opencode serve` so `http://host:4096` responds. If you protect it with Basic auth, set the password on the server and put the same value in the bridge's `OPENCODE_SERVER_PASSWORD` (username defaults to `opencode`) — a mismatch surfaces only as a `401` on every request. The bridge uses the v2 API: `POST /api/session`, `POST /api/session/<id>/prompt` + `POST /api/experimental/session/<id>/wait`, `GET /api/session/<id>/message`, and `DELETE /api/session/<id>`.

2. **Write a production `docker-compose.yml`**

   A `compose.yaml` for production deployment pulls the published image from the GitHub Container Registry, wires the env vars, and persists state in a volume:

   ```yaml
   services:
     wa-opencode-bridge:
       image: ghcr.io/andreasnicklaus/wa-opencode-bridge:latest
       restart: unless-stopped
       ports:
         - "3210:3210"
       environment:
         OPENWA_BASE_URL: "https://openwa.example.com"
         OPENWA_API_KEY: "${OPENWA_API_KEY}"
         OPENWA_SESSION_ID: "${OPENWA_SESSION_ID}"
         OPENCODE_BASE_URL: "http://opencode.example.com:4096"
         OPENCODE_SERVER_USERNAME: "${OPENCODE_SERVER_USERNAME:-opencode}"
         OPENCODE_SERVER_PASSWORD: "${OPENCODE_SERVER_PASSWORD}"
         ALLOWED_SENDERS: "${ALLOWED_SENDERS}"
         STILL_WORKING_AFTER_MS: "60000"
       volumes:
         - wa-opencode-bridge-data:/data

   volumes:
     wa-opencode-bridge-data:
   ```

   Fill in the required values in a `.env` file next to it (or inline), then start it:

   ```bash
   docker compose up -d
   ```

   > **`.env` is for substitution, not injection.** Compose reads `.env` only to fill in the variable references above — it does **not** pass the file's other variables into the container. Any variable the bridge needs must also appear under `environment:`, or it will be missing at runtime. If `OPENCODE_BASE_URL` points at a password-protected `opencode serve` but `OPENCODE_SERVER_PASSWORD` isn't wired here, every opencode call fails with an unexplained `401`.

   > **Set `ALLOWED_SENDERS` before exposing this publicly.** With it unset the bridge replies to *anyone* who messages the number.

   See [Configuration](#configuration) for the full list of variables.

3. **Point OpenWA's webhook at the bridge**

   Register `https://your-bridge.example.com/webhook/wa-message` as the incoming-message webhook for the session. The bridge acks with `200` immediately and processes the message asynchronously.

4. **Give the opencode agent WhatsApp MCP tools** — the bridge's prompt tells the agent to look up chat history and send replies via its WhatsApp MCP tools. Configure those (e.g. a remote MCP server in `opencode.json`); without them the agent can't deliver a reply.

Send a WhatsApp message to the session's number and the agent should reply.

## How it works

1. **Webhook** — OpenWA POSTs every incoming message to `/webhook/wa-message`. The bridge acks instantly, then works asynchronously.
2. **Dedup** — OpenWA delivers at-least-once, so messages are deduplicated by id within a 10-minute window.
3. **Guardrails** — a per-sender allowlist and a per-sender daily message cap are enforced before anything runs.
4. **One-shot session** — a fresh opencode session is created for the message (titled `wa:<chatId>:<timestamp>`) and the message text is submitted as a prompt. Prompts are asynchronous in the v2 API, so the bridge polls the wait endpoint until the agent loop is idle and only then reads the session's messages. No chatId→session mapping: if the agent needs prior context it pulls chat history itself via its WhatsApp MCP tools.
5. **Processing** — the bridge reacts with 👀, optionally sends a "Still working on it…" fallback if the agent runs long (when `STILL_WORKING_AFTER_MS` is set), and enforces a prompt timeout.
6. **Delivery** — the agent is instructed to reply by sending a WhatsApp text through its MCP send-text tool; that MCP call is the only real delivery. The bridge scans the session for a send-tool invocation as a sanity check.
7. **Safety net** — if the agent produced text but never invoked the send tool, the bridge sends the text itself so the user isn't left hanging.
8. **Cleanup** — the 👀 reaction is cleared and the throwaway session is deleted. The exchange is appended to `log.jsonl`.

For inbound media, images, video, and allowlisted documents are read from OpenWA's `media.data` webhook field and sent to OpenCode as inline file attachments. When OpenWA omits the inline blob, the bridge retrieves it from the stored-message media endpoint. Voice notes are sent to the local Speaches/faster-whisper service in the included Compose setup and included as labeled text. Media that cannot be forwarded is reported in the agent prompt; mixed messages continue with any usable content.

State is limited to the `DATA_DIR` (default `/data`): `usage.json` (per-day counters) and `log.jsonl` (a transcript of every exchange). Nothing is kept on the opencode server — sessions are deleted after each message unless `KEEP_SESSIONS` is set.

## Configuration

| Variable                   | Default               | Description                                                                                                                            |
| -------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `OPENWA_BASE_URL`          | _(required)_          | OpenWA base URL (e.g. `https://openwa.example.com`). The session URL is constructed from this + `OPENWA_SESSION_ID`.                   |
| `OPENWA_API_KEY`           | _(required)_          | Bearer token for the OpenWA REST API. Required for OpenWA calls, but not validated at startup — the server boots without it and then fails per request. |
| `OPENWA_SESSION_ID`        | _(required)_          | WhatsApp session UUID (e.g. `3ccddb36-ad0b-4901-83d4-4d09bd72fb97`). Used for all OpenWA API calls and injected into the agent prompt. |
| `OPENCODE_BASE_URL`        | _(required)_          | opencode server URL, e.g. `http://opencode:4096`.                                                                                      |
| `OPENCODE_AGENT`           | _(none)_              | Optional named agent/mode to use for the bot, e.g. `whatsapp-assistant`.                                                               |
| `OPENCODE_MODEL`           | _(none)_              | Optional model override in `provider/model` format (optional `#variant`), e.g. `opencode/beam-free`. Forces this model for bot sessions and overrides the opencode server/config default (and an agent's own model) when set. Use a value reported by `opencode models`. |
| `OPENCODE_SERVER_USERNAME` | `opencode`            | Basic-auth username for `opencode serve`.                                                                                              |
| `OPENCODE_SERVER_PASSWORD` | _(empty)_             | Basic-auth password; only sent when set.                                                                                               |
| `ALLOWED_SENDERS`          | _(empty = allow all)_ | Comma-separated phone numbers (no `+`), e.g. `4915112345678,491701234567`. `@lid` senders are resolved to their phone number before matching; a sender who isn't allowed (or whose phone can't be resolved) receives a "service unavailable" reply instead of being processed. |
| `MAX_MESSAGES_PER_DAY`     | `100`                 | Per-sender daily message cap.                                                                                                          |
| `PROMPT_TIMEOUT_MS`        | `300000`              | Max time to wait for the agent before erroring (default 5 min). Also sets the HTTP client (undici) headers/body timeout for OpenCode requests, so long jobs aren't cut off early. Any upstream proxy (e.g. Nginx Proxy Manager `proxy_read_timeout`) must be set to at least this value. |
| `STILL_WORKING_AFTER_MS`   | _(none)_              | If set, send a "Still working on it…" interim message after this many ms.                                                              |
| `DATA_DIR`                 | `/data`               | Directory for `log.jsonl` and `usage.json`.                                                                                            |
| `PORT`                     | `3210`                | Port the bridge listens on.                                                                                                           |
| `KEEP_SESSIONS`            | _(empty)_             | If set to any non-empty value, sessions are not deleted after each message (for debugging).                                            |

Media configuration is additionally controlled by `STT_URL`, `STT_MODEL` (default `whisper-1`), `MAX_MEDIA_BYTES` (default `20971520`), `MAX_MEDIA_AGGREGATE_BYTES` (default `52428800`), `MAX_MEDIA_ATTACHMENTS` (default `10`), `MEDIA_REQUEST_TIMEOUT_MS` (default `30000`), and `MEDIA_ALLOWED_MIME`. The included Compose setup points `STT_URL` at the local Speaches service and uses `Systran/faster-whisper-small`; the first startup downloads that model into the `speaches-hf-cache` volume. Audio is reported unavailable when `STT_URL` is unset.

Set `OPENWA_WEBHOOK_SECRET` to the same secret configured on the OpenWA webhook to verify its `X-OpenWA-Signature: sha256=<hex>` HMAC header. When unset, signature verification remains disabled for backward compatibility.

### Configure the OpenWA webhook secret

1. Open the OpenWA dashboard at `https://openwa.andreasnicklaus.de`.
2. Open **Webhooks** in the dashboard navigation.
3. Click **New Webhook**.
4. Select the WhatsApp session used by this bridge.
5. Set the webhook URL to:
   ```text
   https://<your-bridge-host>/webhook/wa-message
   ```
6. Select the `message.received` event.
7. In **Authentication**, click **Generate** next to **Secret**.
8. Click **Copy** immediately and save the value in the bridge's `.env` file:
   ```env
   OPENWA_WEBHOOK_SECRET=<paste-the-copied-secret>
   ```
9. Save the webhook in OpenWA, then restart the bridge so it loads the secret.

OpenWA does not return webhook secrets in its API responses. If you lose the generated value, edit the webhook, generate a new secret, copy it again, update the bridge `.env`, and restart the bridge. The bridge verifies the HMAC over the raw JSON body before acknowledging the webhook.

For the current OpenWA deployment, configure media delivery in OpenWA itself with `WEBHOOK_MEDIA_INLINE_MAX_BYTES` and `WEBHOOK_MAX_PAYLOAD_BYTES`. OpenWA defaults to a 1 MiB inline-media cap. Enable `CHAT_MEDIA_ARCHIVE_ENABLED=true` when the bridge must retrieve media that OpenWA omitted from the webhook; `CHAT_MEDIA_ARCHIVE_MAX_BYTES` controls the archive size cap.

The bridge itself exposes three routes: `POST /webhook/wa-message` (the OpenWA webhook), `GET /healthz` (liveness), and `GET /readyz` (checks it can reach both OpenWA and the opencode server, returning `503` otherwise — useful as a Docker healthcheck or reverse-proxy probe).

A ready-made `docker-compose.yml` is included for running from a checkout (`docker compose up -d` builds the image locally and bind-mounts `./data:/data`). It wires `OPENWA_SESSION_ID`, `OPENWA_API_KEY`, `ALLOWED_SENDERS`, and `OPENCODE_SERVER_PASSWORD` from your `.env`; the production example above uses the published GHCR image and a named volume instead. Either way, the `.env` note in Quick start applies: those variables must be listed under `environment:` to reach the container.

## Run it from source

```bash
npm ci
npm test        # 25 tests across 3 files: allowlist, response parsing, model parsing
node server.js  # or: npm start
```

Requires Node 26.14.0 (see `engines` in `package.json`). This runs the bridge on `localhost:3210` with the same env vars as the container — the [Configuration](#configuration) table applies unchanged.

## Debugging

To debug session behavior, set `KEEP_SESSIONS=1` in your `.env` or docker-compose environment. This prevents the bridge from deleting opencode sessions after each message, allowing you to inspect them on the opencode server.

## Attribution

This project uses [opencode](https://opencode.ai) as its agent backend and [OpenWA](https://github.com/open-wa/openwa) as the WhatsApp gateway.
