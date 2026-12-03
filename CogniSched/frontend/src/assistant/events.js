// Small browser events so any part of the app can open the study assistant or add text to a task's scratchpad.
export const ASSISTANT_EVENT = 'cognisched:assistant';
export const NOTES_EVENT = 'cognisched:notes';

/** Open the assistant, optionally with a question typed in (send: true asks it straight away). */
export function openAssistant(prompt = '', { send = false } = {}) {
  window.dispatchEvent(new CustomEvent(ASSISTANT_EVENT, { detail: { prompt, send } }));
}

/** The localStorage key of a task's session scratchpad (the same key the Focus page uses). */
export const notesKey = taskId => `cognisched.notes.${taskId || 'free'}`;
