import test from "node:test";
import assert from "node:assert/strict";
import {
  hasSendTool,
  isControlOnlyResponse,
  latestAssistantText,
  parsePromptBody,
  responseText,
} from "../../../src/integrations/opencode/response.js";

test("parses a normal JSON assistant response", () => {
  const parsed = parsePromptBody(
    JSON.stringify({ parts: [{ type: "text", text: "Hello" }] }),
  );

  assert.equal(parsed.kind, "json");
  assert.equal(responseText(parsed.payload), "Hello");
});

test("classifies an empty successful response", () => {
  const parsed = parsePromptBody("  \n");

  assert.deepEqual(parsed, { kind: "empty", payload: null });
  assert.equal(responseText(parsed.payload), "");
});

test("classifies a non-JSON successful response", () => {
  const parsed = parsePromptBody("<!doctype html><title>error</title>");

  assert.deepEqual(parsed, { kind: "non-json", payload: null });
  assert.equal(responseText(parsed.payload), "");
});

test("recognizes reasoning-only control responses", () => {
  const parsed = parsePromptBody(
    JSON.stringify({ parts: [{ type: "reasoning", text: "internal" }] }),
  );

  assert.equal(parsed.kind, "json");
  assert.equal(isControlOnlyResponse(parsed.payload), true);
  assert.equal(responseText(parsed.payload), "");
});

test("recognizes a send tool in a session message", () => {
  const messages = [
    {
      info: { role: "assistant" },
      parts: [{ type: "tool", tool: "whatsapp_MessageSendText" }],
    },
  ];

  assert.equal(hasSendTool(messages), true);
});

test("v2: recognizes a send wrapped inside an execute tool", () => {
  const messages = [
    {
      type: "assistant",
      content: [
        {
          type: "tool",
          id: "toolu_1",
          name: "execute",
          state: {
            status: "completed",
            input: {
              code: 'return await tools.whatsapp.MessageSendText({sessionId: "abc", chatId: "1@c.us", text: "hi"});',
            },
          },
        },
      ],
    },
  ];

  assert.equal(hasSendTool(messages), true);
});

test("v2: does not treat search queries mentioning whatsapp as sends", () => {
  const messages = [
    {
      type: "assistant",
      content: [
        {
          type: "tool",
          id: "toolu_1",
          name: "execute",
          state: {
            status: "completed",
            input: {
              code: 'search({query: "whatsapp send text", namespace: "whatsapp"});',
            },
          },
        },
        {
          type: "tool",
          id: "toolu_2",
          name: "shell",
          state: { status: "completed", input: { command: "date -u" } },
        },
        {
          type: "tool",
          id: "toolu_3",
          name: "execute",
          state: {
            status: "completed",
            input: {
              code: 'return await tools.whatsapp.MessageList({sessionId: "abc"});',
            },
          },
        },
      ],
    },
  ];

  assert.equal(hasSendTool(messages), false);
});

test("recovers the latest assistant text but ignores user text", () => {
  const messages = [
    {
      info: { role: "user" },
      parts: [{ type: "text", text: "incoming message" }],
    },
    {
      info: { role: "assistant" },
      parts: [{ type: "reasoning", text: "internal" }],
    },
    {
      info: { role: "assistant" },
      parts: [{ type: "text", text: "reply" }],
    },
  ];

  assert.equal(latestAssistantText(messages), "reply");
});

test("parses an SSE response with a final message", () => {
  const parsed = parsePromptBody(
    [
      "event: message",
      'data: {"type":"message","parts":[{"type":"text","text":"first"}]}',
      "",
      'data: {"type":"message","parts":[{"type":"text","text":"final"}]}',
      "data: [DONE]",
    ].join("\n"),
  );

  assert.equal(parsed.kind, "sse");
  assert.equal(responseText(parsed.payload), "final");
});

// opencode v2: flat messages, role in `type`, assistant parts under `content`,
// tool name under `name` — shapes captured from a live server.
const v2Messages = [
  { id: "msg_1", type: "user", text: "incoming message" },
  {
    id: "msg_2",
    type: "assistant",
    agent: "build",
    model: "anthropic/claude-sonnet-4-5",
    finish: "stop",
    time: { created: 1770000000000, completed: 1770000005000 },
    content: [
      { type: "reasoning", text: "internal plan" },
      {
        type: "tool",
        id: "toolu_1",
        name: "whatsapp_MessageSendText",
        state: {
          status: "completed",
          input: { chatId: "123@c.us", text: "reply" },
        },
      },
      { type: "text", text: "reply" },
    ],
  },
];

test("v2: skips the user message and reads assistant content", () => {
  assert.equal(latestAssistantText(v2Messages), "reply");
  assert.equal(hasSendTool(v2Messages), true);
  assert.equal(hasSendTool([v2Messages[0]]), false);
});

test("v2: reasoning-only assistant response is control-only", () => {
  const messages = [
    { id: "msg_1", type: "user", text: "hi" },
    {
      id: "msg_2",
      type: "assistant",
      content: [{ type: "reasoning", text: "thinking" }],
    },
  ];

  assert.equal(latestAssistantText(messages), "");
  assert.equal(isControlOnlyResponse(messages[1]), true);
});
