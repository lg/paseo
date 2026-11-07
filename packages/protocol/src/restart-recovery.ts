/** Sent to agents the daemon resumes after a restart, unless the host sets its own prompt. */
export const DEFAULT_RESUME_PROMPT =
  "The Paseo daemon restarted. That ended this session and any background commands, monitors or " +
  "subagents you had running. Look at what you were doing. If continuing makes sense, restart " +
  "what was stopped and carry on. If it doesn't make sense, say so and stop. If you're unsure, or " +
  "redoing the work could cause side effects, ask the user what to do.";
