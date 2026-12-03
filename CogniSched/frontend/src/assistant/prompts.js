// Starter questions shown in an empty chat. With a running session (and task sharing on) they name the task.
export function suggestions(task) {
  if (task?.title) {
    const t = `“${task.title}”`;
    return [
      { icon: '💡', label: 'Explain it simply', prompt: `Explain the key ideas I need for ${t} in simple terms.` },
      { icon: '🧠', label: 'Quiz me', prompt: `Quiz me on ${t}: ask me 3 short questions, one at a time, and wait for my answer each time.` },
      { icon: '🪜', label: 'Break it into steps', prompt: `Break ${t} into small steps I can start right now.` },
      { icon: '🧗', label: "I'm stuck", prompt: `I'm stuck on ${t}. Ask me what I've tried so far, then help me find one small next step.` },
    ];
  }
  return [
    { icon: '💡', label: 'Explain a concept', prompt: 'Explain this in simple terms: ', fill: true },
    { icon: '🧠', label: 'Quiz me on a topic', prompt: 'Quiz me on ', fill: true },
    { icon: '🗓️', label: 'Plan my session', prompt: 'Help me plan a 50-minute study session with short breaks. Ask me what I need to study first.' },
    { icon: '🚀', label: 'Help me start', prompt: "I keep putting off studying. Help me take one small first step right now." },
  ];
}
