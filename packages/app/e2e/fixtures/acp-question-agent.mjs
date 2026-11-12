#!/usr/bin/env node
// Local ACP peer that answers every prompt by asking one question with three choices, then
// replies SELECTED_<CHOICE>. It stands in for an ACP agent's question tool in the browser specs.
import readline from "node:readline";

const QUESTION = "Which option should I choose?";
const CHOICES = ["Alpha", "Beta", "Gamma"];
const MODES = {
  currentModeId: "default",
  availableModes: [{ id: "default", name: "Default" }],
};

const pendingQuestions = new Map();
let nextQuestion = 0;

function write(message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
}

function askQuestion(sessionId, promptId) {
  nextQuestion += 1;
  const toolCall = {
    toolCallId: `question-${nextQuestion}`,
    title: "AskUserQuestion",
    status: "pending",
    content: [{ type: "content", content: { type: "text", text: QUESTION } }],
  };
  const id = `question-request-${nextQuestion}`;
  pendingQuestions.set(id, { sessionId, promptId, toolCallId: toolCall.toolCallId });
  write({
    method: "session/update",
    params: { sessionId, update: { sessionUpdate: "tool_call", ...toolCall } },
  });
  write({
    id,
    method: "session/request_permission",
    params: {
      sessionId,
      toolCall,
      options: [
        ...CHOICES.map((name) => ({ optionId: name.toLowerCase(), name, kind: "allow_once" })),
        { optionId: "skip", name: "Skip", kind: "reject_once" },
      ],
    },
  });
}

function finishQuestion(id, outcome) {
  const question = pendingQuestions.get(id);
  if (!question) return;
  pendingQuestions.delete(id);
  const { sessionId, promptId, toolCallId } = question;
  const selected = outcome?.outcome === "selected" ? outcome.optionId : null;
  write({
    method: "session/update",
    params: {
      sessionId,
      update: { sessionUpdate: "tool_call_update", toolCallId, status: "completed" },
    },
  });
  if (selected && selected !== "skip") {
    write({
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: `SELECTED_${selected.toUpperCase()}` },
        },
      },
    });
  }
  write({ id: promptId, result: { stopReason: selected ? "end_turn" : "cancelled" } });
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === undefined) {
    finishQuestion(message.id, message.result?.outcome);
    return;
  }
  if (message.id === undefined) return;
  switch (message.method) {
    case "initialize":
      write({
        id: message.id,
        result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] },
      });
      return;
    case "session/new":
      write({
        id: message.id,
        result: { sessionId: `question-session-${process.pid}`, modes: MODES },
      });
      return;
    case "session/prompt":
      askQuestion(message.params.sessionId, message.id);
      return;
    default:
      write({ id: message.id, result: {} });
  }
});
