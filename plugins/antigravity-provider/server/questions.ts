import { randomUUID } from "node:crypto";
import type { JsonValue } from "@getpaseo/protocol/agent-types";
import type {
  ProviderConnection,
  ProviderEvent,
  ProviderInput,
  ProviderPermissionRequest,
  ProviderTimelineItem,
  ProviderToolCallDetail,
} from "@getpaseo/plugin/server/provider";
import { z } from "zod";
import { mapUpdateStepsToTodo } from "./steps.js";

const agyQuestionSchema = z.object({
  question: z.string().refine((value) => value.trim().length > 0),
  options: z.array(z.string().min(1)).optional().default([]),
  is_multi_select: z.boolean().optional(),
});

const agyAskQuestionInputSchema = z.object({
  questions: z.array(agyQuestionSchema).min(1),
});

const questionAnswersSchema = z.object({
  answers: z.record(z.string(), z.string()),
});

type AgyQuestion = z.infer<typeof agyQuestionSchema>;
type QuestionResolution = "dismissed" | readonly string[];
type ToolCallItem = Extract<ProviderTimelineItem, { type: "tool_call" }>;
type TimelineEvent = Extract<ProviderEvent, { type: "timeline.item" }>;
type PermissionInput = Extract<ProviderInput, { type: "session.permission" }>;

interface QuestionRecord {
  callId: string;
  permissionId: string;
  questions: readonly AgyQuestion[];
  fallbackText: string;
  resolution?: QuestionResolution;
}

interface SessionState {
  ready: boolean;
  candidate: QuestionRecord | null;
  pending: QuestionRecord | null;
  pendingFallbackText: string | null;
  recordsByCallId: Map<string, QuestionRecord>;
  seenCallIds: Set<string>;
  emittedStepsByCallId: Map<string, string>;
  internalPromptIds: Set<string>;
  internalInterrupts: Map<string, () => void>;
}

function createSessionState(): SessionState {
  return {
    ready: false,
    candidate: null,
    pending: null,
    pendingFallbackText: null,
    recordsByCallId: new Map(),
    seenCallIds: new Set(),
    emittedStepsByCallId: new Map(),
    internalPromptIds: new Set(),
    internalInterrupts: new Map(),
  };
}

/** Matches the plain-text bullet list `agy acp` emits alongside `ask_question`. */
export function formatAgyQuestionFallback(questions: readonly AgyQuestion[]): string {
  return questions
    .map((q) =>
      [q.question, ...q.options.map((opt, index) => `- [${index + 1}] ${opt}`)].join("\n"),
    )
    .join("\n\n");
}

function toPermissionRequest(
  callId: string,
  questions: readonly AgyQuestion[],
): ProviderPermissionRequest {
  return {
    id: `ask_question:${callId}`,
    name: "ask_question",
    kind: "question",
    title: "Question",
    input: {
      questions: questions.map((q, index) => ({
        id: String(index),
        header: `Question ${index + 1}`,
        question: q.question,
        options: q.options.map((label) => ({ label })),
        multiSelect: q.is_multi_select === true,
        allowOther: true,
      })),
    },
  };
}

function extractQuestionAnswers(
  questions: readonly AgyQuestion[],
  updatedInput: Record<string, JsonValue> | undefined,
): string[] {
  const parsed = questionAnswersSchema.safeParse(updatedInput);
  if (!parsed.success) {
    throw new Error("Question response requires answers");
  }
  const { answers } = parsed.data;
  return questions.map((q, index) => {
    const header = `Question ${index + 1}`;
    const answer = (answers[header] ?? answers[q.question])?.trim();
    if (!answer) {
      throw new Error(`Answer ${header} before submitting`);
    }
    return answer;
  });
}

function formatAnswerPrompt(questions: readonly AgyQuestion[], answers: readonly string[]): string {
  if (questions.length === 1) {
    return answers[0];
  }
  return questions.map((q, index) => `${index + 1}. ${q.question}\n${answers[index]}`).join("\n\n");
}

function formatToolDetail(
  questions: readonly AgyQuestion[],
  resolution?: QuestionResolution,
): ProviderToolCallDetail {
  const answers = Array.isArray(resolution) ? resolution : undefined;
  const body = questions
    .map((q, index) =>
      [q.question, answers ? answers[index] : q.options.join(", ")].filter(Boolean).join("\n"),
    )
    .join("\n\n");
  return {
    type: "plain_text",
    icon: "brain",
    text: resolution === "dismissed" ? `${body}\n\nDismissed` : body,
  };
}

function isPlainTextPrompt(input: Extract<ProviderInput, { type: "session.prompt" }>): boolean {
  return (
    input.prompt.input.type === "message" &&
    input.prompt.input.content.every((part) => part.type === "text")
  );
}

function getOrCreateQuestionRecord(
  state: SessionState,
  item: ToolCallItem,
): QuestionRecord | undefined {
  const existing = state.recordsByCallId.get(item.callId);
  if (existing) return existing;
  if (item.detail.type !== "unknown") return undefined;
  const parsed = agyAskQuestionInputSchema.safeParse(item.detail.input);
  if (!parsed.success) return undefined;
  const record: QuestionRecord = {
    callId: item.callId,
    permissionId: `ask_question:${item.callId}`,
    questions: parsed.data.questions,
    fallbackText: formatAgyQuestionFallback(parsed.data.questions),
  };
  state.recordsByCallId.set(item.callId, record);
  return record;
}

function rewriteQuestionToolItem(item: ToolCallItem, record: QuestionRecord): ToolCallItem {
  const detail = formatToolDetail(record.questions, record.resolution);
  if (record.resolution === "dismissed") {
    return { ...item, status: "canceled", error: null, detail };
  }
  return { ...item, detail };
}

function emitResolvedToolItem(
  emit: (event: ProviderEvent) => void,
  sessionId: string,
  record: QuestionRecord,
  status: "completed" | "canceled",
): void {
  emit({
    type: "timeline.item",
    sessionId,
    item: {
      type: "tool_call",
      id: record.callId,
      callId: record.callId,
      name: "ask_question",
      status,
      error: null,
      detail: formatToolDetail(record.questions, record.resolution),
    },
  });
  emit({
    type: "session.permission_resolved",
    sessionId,
    permissionId: record.permissionId,
  });
}

function promoteCandidateQuestion(
  sessionId: string,
  state: SessionState,
  emit: (event: ProviderEvent) => void,
): void {
  const record = state.candidate;
  if (!record) return;
  state.candidate = null;
  if (state.pending && state.pending.callId !== record.callId) {
    emit({
      type: "session.permission_resolved",
      sessionId,
      permissionId: state.pending.permissionId,
    });
  }
  state.pending = record;
  emit({
    type: "session.permission",
    sessionId,
    request: toPermissionRequest(record.callId, record.questions),
  });
}

function handleAskQuestionToolCall(
  event: TimelineEvent,
  item: ToolCallItem,
  state: SessionState,
  emit: (event: ProviderEvent) => void,
): void {
  const record = getOrCreateQuestionRecord(state, item);
  if (!record) {
    emit(event);
    return;
  }

  emit({ ...event, item: rewriteQuestionToolItem(item, record) });

  if (item.status === "running" && !state.seenCallIds.has(record.callId)) {
    state.seenCallIds.add(record.callId);
    // Defer emitting a synthetic question permission until the turn or replay finishes, so a
    // native ACP elicitation/create request from newer agy can claim the question first.
    state.candidate = record;
    state.pendingFallbackText = record.fallbackText;
    return;
  }

  if (!state.ready && item.status !== "running" && state.candidate?.callId === record.callId) {
    state.candidate = null;
    state.pendingFallbackText = null;
  }

  if (!state.ready && state.pending?.callId === record.callId && item.status !== "running") {
    const resolvedPermissionId = state.pending.permissionId;
    state.pending = null;
    state.pendingFallbackText = null;
    emit({
      type: "session.permission_resolved",
      sessionId: event.sessionId,
      permissionId: resolvedPermissionId,
    });
  }
}

function handleUpdateStepsToolCall(
  event: TimelineEvent,
  item: ToolCallItem,
  state: SessionState,
  emit: (event: ProviderEvent) => void,
): void {
  const todo = mapUpdateStepsToTodo(item);
  if (!todo) {
    if (item.status === "running" || state.emittedStepsByCallId.has(item.callId)) {
      return;
    }
    emit(event);
    return;
  }

  const signature = JSON.stringify(todo.items);
  if (state.emittedStepsByCallId.get(item.callId) === signature) {
    return;
  }
  state.emittedStepsByCallId.set(item.callId, signature);
  emit({ ...event, item: todo });
}

function handleTimelineEvent(options: {
  event: TimelineEvent;
  state: SessionState;
  supportsPermission: boolean;
  emit: (event: ProviderEvent) => void;
}): void {
  const { event, state, supportsPermission, emit } = options;
  const { item } = event;
  if (item.type === "tool_call" && item.name === "update_steps") {
    handleUpdateStepsToolCall(event, item, state, emit);
    return;
  }
  if (supportsPermission) {
    if (
      item.type === "user_message" &&
      item.clientMessageId &&
      state.internalPromptIds.has(item.clientMessageId)
    ) {
      return;
    }
    if (item.type === "assistant_message" && state.pendingFallbackText !== null) {
      const matchesFallback = item.text.trim() === state.pendingFallbackText;
      state.pendingFallbackText = null;
      if (matchesFallback) return;
    }
    if (item.type === "tool_call" && item.name === "ask_question") {
      handleAskQuestionToolCall(event, item, state, emit);
      return;
    }
  }
  emit(event);
}

/**
 * Translates Antigravity ACP's `update_steps` tool calls into canonical `todo` timeline items, and
 * bridges `ask_question` into Paseo's structured question permission flow when permissions are
 * supported.
 *
 * `agy acp` does not send `session/request_permission` for `ask_question`. Instead it leaves the
 * tool call open across `end_turn`, emits a plain-text bulleted fallback message, and consumes the
 * next `session/prompt` text as the answer (or cancels the question on `session/cancel`).
 */
export function wrapAntigravityConnection(inner: ProviderConnection): ProviderConnection {
  const supportsPermission = inner.capabilities.includes("permission");
  const listeners = new Set<(event: ProviderEvent) => void>();
  const sessions = new Map<string, SessionState>();

  const emit = (event: ProviderEvent): void => {
    for (const listener of listeners) {
      listener(event);
    }
  };

  const sessionState = (sessionId: string): SessionState => {
    let state = sessions.get(sessionId);
    if (!state) {
      state = createSessionState();
      sessions.set(sessionId, state);
    }
    return state;
  };

  const resolveInterrupt = (requestId: string): boolean => {
    for (const state of sessions.values()) {
      const done = state.internalInterrupts.get(requestId);
      if (done) {
        state.internalInterrupts.delete(requestId);
        done();
        return true;
      }
    }
    return false;
  };

  const cancelPendingInAgy = async (sessionId: string, state: SessionState): Promise<void> => {
    const requestId = `ask-cancel:${randomUUID()}`;
    let settled = false;
    let resolveAck!: () => void;
    const ack = new Promise<void>((resolve) => {
      resolveAck = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
    });
    state.internalInterrupts.set(requestId, resolveAck);
    try {
      await inner.send({ type: "session.interrupt", requestId, sessionId });
    } catch (error) {
      state.internalInterrupts.delete(requestId);
      resolveAck();
      throw error;
    }
    await ack;
  };

  const respondToPendingQuestion = async (
    input: PermissionInput,
    state: SessionState,
    pending: QuestionRecord,
  ): Promise<void> => {
    if (input.response.behavior === "allow") {
      const answers = extractQuestionAnswers(pending.questions, input.response.updatedInput);
      const answerPrompt = formatAnswerPrompt(pending.questions, answers);
      const clientMessageId = `ask-answer:${randomUUID()}`;
      state.pending = null;
      state.internalPromptIds.add(clientMessageId);
      try {
        await inner.send({
          type: "session.prompt",
          sessionId: input.sessionId,
          prompt: {
            clientMessageId,
            delivery: "auto",
            input: { type: "message", content: [{ type: "text", text: answerPrompt }] },
          },
        });
      } catch (error) {
        state.internalPromptIds.delete(clientMessageId);
        state.pending = pending;
        throw error;
      }
      pending.resolution = answers;
      emitResolvedToolItem(emit, input.sessionId, pending, "completed");
      return;
    }

    state.pending = null;
    const requestId = `ask-dismiss:${randomUUID()}`;
    state.internalInterrupts.set(requestId, () => undefined);
    try {
      await inner.send({ type: "session.interrupt", requestId, sessionId: input.sessionId });
    } catch (error) {
      state.internalInterrupts.delete(requestId);
      state.pending = pending;
      throw error;
    }
    pending.resolution = "dismissed";
    emitResolvedToolItem(emit, input.sessionId, pending, "canceled");
  };

  const handleIncomingEvent = (event: ProviderEvent): void => {
    if (event.type === "request.completed" || event.type === "request.failed") {
      if (!resolveInterrupt(event.requestId)) emit(event);
      return;
    }
    if (!("sessionId" in event)) {
      emit(event);
      return;
    }

    const state = sessionState(event.sessionId);

    if (event.type === "session.permission") {
      if (event.request.kind === "question") {
        state.candidate = null;
        state.pendingFallbackText = null;
      }
      emit(event);
      return;
    }
    if (event.type === "session.ready") {
      state.ready = true;
      promoteCandidateQuestion(event.sessionId, state, emit);
      emit(event);
      return;
    }
    if (event.type === "session.turn") {
      if (event.state === "completed") {
        promoteCandidateQuestion(event.sessionId, state, emit);
      }
      emit(event);
      return;
    }
    if (event.type === "session.closed" || event.type === "session.runtime_failed") {
      for (const done of state.internalInterrupts.values()) done();
      sessions.delete(event.sessionId);
      emit(event);
      return;
    }
    if (event.type === "session.prompt_result") {
      if (!state.internalPromptIds.delete(event.clientMessageId)) {
        emit(event);
        return;
      }
      if (event.result.type === "failed") {
        emit({
          type: "session.notice",
          sessionId: event.sessionId,
          notice: {
            id: `ask_question:error:${event.clientMessageId}`,
            severity: "error",
            title: "Failed to submit answer",
            description: event.result.error.message,
          },
        });
      }
      return;
    }
    if (event.type === "timeline.item") {
      handleTimelineEvent({ event, state, supportsPermission, emit });
      return;
    }
    emit(event);
  };

  const unsubscribeInner = inner.onEvent(handleIncomingEvent);

  return {
    version: inner.version,
    capabilities: inner.capabilities,
    async send(input) {
      if (input.type === "session.open") {
        sessions.set(input.sessionId, createSessionState());
        await inner.send(input);
        return;
      }
      if (input.type === "session.close") {
        const state = sessions.get(input.sessionId);
        if (state) {
          for (const done of state.internalInterrupts.values()) done();
          sessions.delete(input.sessionId);
        }
        await inner.send(input);
        return;
      }
      if (input.type === "session.interrupt") {
        const state = sessions.get(input.sessionId);
        if (state?.pending) {
          const pending = state.pending;
          state.pending = null;
          state.pendingFallbackText = null;
          pending.resolution = "dismissed";
          emitResolvedToolItem(emit, input.sessionId, pending, "canceled");
        }
        await inner.send(input);
        return;
      }
      if (input.type === "session.permission") {
        const state = sessions.get(input.sessionId);
        if (state?.pending && state.pending.permissionId === input.permissionId) {
          await respondToPendingQuestion(input, state, state.pending);
          return;
        }
        await inner.send(input);
        return;
      }
      if (input.type === "session.prompt") {
        const state = sessions.get(input.sessionId);
        if (state?.pending) {
          const pending = state.pending;
          state.pending = null;
          state.pendingFallbackText = null;
          if (!isPlainTextPrompt(input)) {
            pending.resolution = "dismissed";
            emitResolvedToolItem(emit, input.sessionId, pending, "canceled");
            await cancelPendingInAgy(input.sessionId, state);
          } else {
            emit({
              type: "session.permission_resolved",
              sessionId: input.sessionId,
              permissionId: pending.permissionId,
            });
          }
        }
        await inner.send(input);
        return;
      }
      await inner.send(input);
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async close() {
      for (const state of sessions.values()) {
        for (const done of state.internalInterrupts.values()) done();
      }
      sessions.clear();
      unsubscribeInner();
      listeners.clear();
      await inner.close();
    },
  };
}
