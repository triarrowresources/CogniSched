// Study assistant: a floating ✦ button that opens a chat with a free AI tutor, on every page. During a focus session
// it knows which task you're on (unless you switch that off), your timer keeps running, and any answer can be saved
// to that task's scratchpad. The conversation stays in this browser tab; the CogniSched server never stores it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, apiStream } from '../api.js';
import Icon from '../components/Icon.jsx';
import { useApp } from '../lib/appContext.js';
import { ASSISTANT_EVENT, NOTES_EVENT, notesKey } from './events.js';
import Markdown from './Markdown.jsx';
import { toPlainText } from './markdown.js';
import { suggestions } from './prompts.js';

const STORE = 'cognisched.assistant.chat';
const MAX_INPUT = 2000;
const HISTORY = 12;                                                  // messages sent along for context
const KEEP = 40;                                                     // messages kept in this tab
const NOTES_LIMIT = 5000;                                            // the scratchpad's own limit
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const shortModel = model => (model || '').split('/').pop();

function loadChat() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) || '[]');
    if (!Array.isArray(saved)) return [];
    return saved
      .filter(m => m && typeof m.id === 'string' && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map(m => (m.status === 'pending' || m.status === 'streaming'
        ? { ...m, status: m.content ? 'stopped' : 'error', error: m.content ? undefined : 'This answer was interrupted.' } : m));
  } catch {
    return [];
  }
}

const headButton = 'relative z-10 grid size-9 shrink-0 place-items-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white';
const actionButton = 'flex items-center gap-1 rounded-full px-2 py-1 transition-colors hover:bg-[#e9f0f6] hover:text-ink';

function Message({ message, canSave, flash, onCopy, onSave, onRetry }) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end pl-10">
        <p className="rounded-[20px] rounded-br-[6px] bg-navy-700 px-4 py-2.5 text-[14px] leading-6 break-words whitespace-pre-wrap text-white shadow-[0_10px_22px_-16px_rgba(11,27,43,.9)]">{message.content}</p>
      </div>
    );
  }
  const waiting = message.status === 'pending' && !message.content;
  const finished = (message.status === 'done' || message.status === 'stopped') && message.content;
  return (
    <div className="flex items-start gap-2.5 pr-1">
      <span className="assistant-avatar mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-white"><Icon name="spark" className="size-3.5" /></span>
      <div className="min-w-0 flex-1">
        {message.status === 'error' && !message.content ? (
          <div role="alert" className="rounded-[18px] rounded-tl-[6px] border border-[#f0dfba] bg-[#fbf1dd] px-4 py-3 text-[13px] leading-5 text-[#7a5416]">
            <p>{message.error || 'Something went wrong.'}</p>
            {message.code !== 'assistant_off' && <button type="button" onClick={() => onRetry(message.id)} className="mt-2 font-semibold underline underline-offset-2">Try again</button>}
          </div>
        ) : (
          <div className="rounded-[18px] rounded-tl-[6px] border border-line bg-white px-4 py-3 text-[14px] leading-6 break-words text-[#21384c] shadow-[0_1px_2px_rgba(22,50,74,.05)]">
            {waiting
              ? <span className="typing-dots" role="img" aria-label="The assistant is thinking"><span /><span /><span /></span>
              : <Markdown text={message.content} streaming={message.status === 'streaming'} />}
            {message.status === 'stopped' && <p className="mt-2 text-[11.5px] text-muted">You stopped this answer.</p>}
            {message.truncated && <p className="mt-2 text-[11.5px] text-muted">The answer was cut short. Ask “continue” for the rest.</p>}
            {message.status === 'error' && message.content && (
              <p className="mt-2 text-[11.5px] text-[#a3382a]">{message.error} <button type="button" onClick={() => onRetry(message.id)} className="font-semibold underline">Try again</button></p>
            )}
          </div>
        )}
        {finished && (
          <div className="mt-1.5 flex flex-wrap items-center gap-0.5 pl-1 text-[11.5px] text-muted">
            <button type="button" onClick={() => onCopy(message)} className={actionButton}><Icon name="copy" className="size-3.5" />Copy</button>
            {canSave && <button type="button" onClick={() => onSave(message)} className={actionButton}><Icon name="note" className="size-3.5" />Save to notes</button>}
            {flash?.id === message.id && <span role="status" className="ml-1 flex items-center gap-1 font-medium text-sky-600"><Icon name="check" className="size-3.5" />{flash.text}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

function Welcome({ name, focusing, chips, onPick }) {
  return (
    <div className="flex min-h-full flex-col justify-center py-2">
      <div className="text-center">
        <span className="assistant-avatar assistant-halo mx-auto grid size-14 place-items-center rounded-[18px] text-white"><Icon name="spark" className="size-7" /></span>
        <h3 className="mt-4 text-[19px] leading-snug font-normal tracking-[-.015em] text-ink">{name ? `Hi ${name}. ` : ''}What's on your mind?</h3>
        <p className="mx-auto mt-1.5 max-w-[30ch] text-[13px] leading-5 text-muted">
          {focusing ? 'Ask a quick question. Your timer keeps running.' : 'Ask about a topic, a plan, or how to get started.'}
        </p>
      </div>
      <div className="mt-6 grid grid-cols-2 gap-2">
        {chips.map(chip => (
          <button key={chip.label} type="button" onClick={() => onPick(chip)}
            className="rounded-2xl border border-line bg-white p-3 text-left transition-all duration-300 hover:-translate-y-0.5 hover:border-sky-200 hover:shadow-[0_12px_26px_-18px_rgba(16,124,174,.7)]">
            <span className="text-lg leading-none" aria-hidden="true">{chip.icon}</span>
            <span className="mt-2 block text-[12.5px] leading-4 font-medium text-ink">{chip.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function NotSetUp({ status }) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-2 text-center">
      <span className="grid size-14 place-items-center rounded-[18px] bg-[#fbf1dd] text-[#8a611a]"><Icon name="spark" className="size-7" /></span>
      <h3 className="mt-4 text-[17px] font-normal tracking-[-.01em] text-ink">The assistant isn't switched on yet</h3>
      <p className="mt-2 max-w-[34ch] text-[13px] leading-5 text-muted">
        {status?.error || 'It needs a free AI key on the CogniSched server. Whoever runs the server can add one in about two minutes, no credit card needed (START_HERE.md, section 6B).'}
      </p>
    </div>
  );
}

export default function Assistant() {
  const { user, setUser, active, toast } = useApp();
  const enabled = user.app_settings?.assistant !== false;
  const share = user.app_settings?.assistant_context !== false;
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(null);
  const [messages, setMessages] = useState(loadChat);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const [model, setModel] = useState('');
  const [flash, setFlash] = useState(null);
  const [announce, setAnnounce] = useState('');
  const controller = useRef(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const stick = useRef(true);
  const flashTimer = useRef(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const openRef = useRef(open);
  openRef.current = open;
  const ready = Boolean(status?.enabled);
  const task = active?.task || null;

  useEffect(() => {                                                // keep finished conversations in this tab
    if (busy) return;
    try { sessionStorage.setItem(STORE, JSON.stringify(messages.slice(-KEEP))); } catch { /* private mode */ }
  }, [messages, busy]);
  useEffect(() => () => { controller.current?.abort(); clearTimeout(flashTimer.current); }, []);

  const loadStatus = useCallback(() => {
    api('/api/assistant/status')
      .then(result => { setStatus(result); setModel(current => current || result.model || ''); })
      .catch(failure => setStatus({ enabled: false, error: failure.message }));
  }, []);
  useEffect(() => { if (open && !status) loadStatus(); }, [open, status, loadStatus]);
  useEffect(() => { if (open) setUnseen(false); }, [open]);

  const update = useCallback((id, change) => {
    setMessages(list => list.map(m => (m.id === id ? { ...m, ...(typeof change === 'function' ? change(m) : change) } : m)));
  }, []);

  const send = useCallback(async raw => {
    const question = String(raw ?? '').trim().slice(0, MAX_INPUT);
    if (!question || controller.current) return;
    const asked = { id: newId(), role: 'user', content: question };
    const answer = { id: newId(), role: 'assistant', content: '', status: 'pending' };
    const history = [...messagesRef.current.filter(m => m.content && m.status !== 'error'), asked]
      .slice(-HISTORY).map(({ role, content }) => ({ role, content }));
    stick.current = true;
    setMessages(list => [...list, asked, answer].slice(-KEEP));
    setInput('');
    setBusy(true);
    const abort = new AbortController();
    controller.current = abort;
    let text = '';
    try {
      await apiStream('/api/assistant/chat', { messages: history }, {
        signal: abort.signal,
        onEvent: event => {
          if (event.type === 'meta' && event.model) setModel(event.model);
          else if (event.type === 'delta') { text += event.text; update(answer.id, m => ({ content: m.content + event.text, status: 'streaming' })); }
          else if (event.type === 'error') update(answer.id, { status: 'error', error: event.message });
          else if (event.type === 'done') update(answer.id, m => ({ status: m.status === 'error' ? 'error' : 'done', truncated: Boolean(event.truncated) }));
        },
      });
      update(answer.id, m => (m.status === 'pending' || m.status === 'streaming' ? { status: 'done' } : {}));
      if (text) setAnnounce(`The assistant answered: ${toPlainText(text).slice(0, 400)}`);
    } catch (failure) {
      if (failure?.name === 'AbortError') {
        update(answer.id, m => (m.content ? { status: 'stopped' } : { status: 'error', error: 'Stopped before an answer arrived.' }));
      } else {
        update(answer.id, { status: 'error', error: failure.message, code: failure.data?.code });
        if (failure.data?.code === 'assistant_off') setStatus({ enabled: false });
      }
    } finally {
      controller.current = null;
      setBusy(false);
      if (!openRef.current) setUnseen(true);
    }
  }, [update]);

  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {                                                // other parts of the app can open the assistant
    const onOpen = event => {
      const { prompt = '', send: now = false } = event.detail || {};
      setOpen(true);
      if (prompt && now) setTimeout(() => sendRef.current(prompt), 0);
      else if (prompt) {
        setInput(prompt);
        setTimeout(() => { const area = inputRef.current; area?.focus(); area?.setSelectionRange(prompt.length, prompt.length); }, 80);
      }
    };
    window.addEventListener(ASSISTANT_EVENT, onOpen);
    return () => window.removeEventListener(ASSISTANT_EVENT, onOpen);
  }, []);

  useEffect(() => {                                                // focus the box; Esc closes; lock the page on phones
    if (!open) return undefined;
    const focusTimer = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80);
    const onKey = event => { if (event.key === 'Escape' && !document.querySelector('[aria-modal="true"]')) setOpen(false); };
    document.addEventListener('keydown', onKey);
    const phone = window.matchMedia('(max-width: 767px)').matches;
    const previous = document.body.style.overflow;
    if (phone) document.body.style.overflow = 'hidden';
    return () => { clearTimeout(focusTimer); document.removeEventListener('keydown', onKey); if (phone) document.body.style.overflow = previous; };
  }, [open]);

  useLayoutEffect(() => { if (open) stick.current = true; }, [open]);   // reopening jumps to the newest message
  useLayoutEffect(() => {                                          // follow the answer while it streams in
    const list = listRef.current;
    if (list && stick.current) list.scrollTop = list.scrollHeight;
  }, [messages, open, status]);
  useLayoutEffect(() => {                                          // the question box grows with the text
    const area = inputRef.current;
    if (!area) return;
    area.style.height = 'auto';
    area.style.height = `${Math.min(area.scrollHeight, 140)}px`;
  }, [input, open]);

  const showFlash = (id, text) => {
    setFlash({ id, text });
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 2200);
  };
  const stop = () => controller.current?.abort();
  const newChat = () => {
    stop();
    setMessages([]);
    setInput('');
    try { sessionStorage.removeItem(STORE); } catch { /* private mode */ }
    inputRef.current?.focus();
  };
  const retry = id => {
    const list = messagesRef.current;
    const index = list.findIndex(m => m.id === id);
    const question = list.slice(0, index).reverse().find(m => m.role === 'user');
    if (!question || controller.current) return;
    setMessages(current => current.filter(m => m.id !== id && m.id !== question.id));
    setTimeout(() => sendRef.current(question.content), 0);
  };
  const copy = async message => {
    try { await navigator.clipboard.writeText(toPlainText(message.content)); showFlash(message.id, 'Copied'); }
    catch { showFlash(message.id, "Couldn't copy here"); }
  };
  const saveToNotes = message => {
    const key = notesKey(active?.task_id);
    const addition = `✦ Study assistant\n${toPlainText(message.content)}`;
    let current = '';
    try { current = localStorage.getItem(key) || ''; } catch { /* storage blocked */ }
    if (current.includes(addition)) { showFlash(message.id, 'Already in your notes'); return; }
    const combined = current.trim() ? `${current.trimEnd()}\n\n${addition}` : addition;
    if (combined.length > NOTES_LIMIT) { showFlash(message.id, 'Your scratchpad is full'); return; }
    try { localStorage.setItem(key, combined); } catch { showFlash(message.id, 'This browser blocks saving'); return; }
    window.dispatchEvent(new CustomEvent(NOTES_EVENT, { detail: { key, text: addition } }));
    showFlash(message.id, 'Saved to your scratchpad');
  };
  const toggleShare = async () => {
    try {
      const result = await api('/api/me', { method: 'PATCH', body: { app_settings: { assistant_context: !share } } });
      setUser(result.user);
    } catch (failure) { toast(failure.message, 'error'); }
  };
  const pick = chip => {
    if (!chip.fill) { send(chip.prompt); return; }
    setInput(chip.prompt);
    setTimeout(() => { const area = inputRef.current; area?.focus(); area?.setSelectionRange(chip.prompt.length, chip.prompt.length); }, 0);
  };
  const onScroll = () => {
    const list = listRef.current;
    stick.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
  };

  if (!enabled) return null;
  const focusing = active?.state === 'active';
  const name = (user.display_name || '').trim().split(/\s+/)[0];
  const statusLine = !status ? 'Connecting…' : ready ? `Free AI · ${status.provider}${model ? ` · ${shortModel(model)}` : ''}` : 'Not switched on yet';

  return createPortal(
    <>
      {open && (
        <section id="assistant-panel" role="dialog" aria-labelledby="assistant-title"
          className="assistant-panel fixed inset-0 z-[45] flex flex-col overflow-hidden bg-paper text-ink md:inset-auto md:right-6 md:bottom-24 md:h-[min(680px,calc(100dvh-8rem))] md:max-h-[calc(100vh-8rem)] md:w-[408px] md:rounded-[22px] md:border md:border-white/60 md:shadow-[0_40px_90px_-30px_rgba(2,12,22,.9),0_14px_32px_-20px_rgba(2,12,22,.7)]">
          <header className="assistant-head relative shrink-0 px-4 pt-[max(.9rem,env(safe-area-inset-top))] pb-3.5 text-white md:px-5 md:pt-4">
            <div className="relative z-10 flex items-center gap-3">
              <span className="assistant-avatar grid size-10 shrink-0 place-items-center rounded-full text-white"><Icon name="spark" className="size-5" /></span>
              <div className="min-w-0 flex-1">
                <h2 id="assistant-title" className="text-[15px] leading-5 font-semibold tracking-[-.01em]">Study assistant</h2>
                <p className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-sky-100/75">
                  <span className={`size-1.5 shrink-0 rounded-full ${ready ? 'bg-[#7ee2b0] shadow-[0_0_0_3px_rgba(126,226,176,.18)]' : 'bg-white/35'}`} />
                  <span className="truncate">{statusLine}</span>
                </p>
              </div>
              {messages.length > 0 && <button type="button" onClick={newChat} className={headButton} title="New chat" aria-label="Start a new chat"><Icon name="compose" className="size-[18px]" /></button>}
              <button type="button" onClick={() => setOpen(false)} className={headButton} aria-label="Close the study assistant"><Icon name="close" className="size-[18px]" /></button>
            </div>
          </header>

          {ready && task && (
            <div className="flex shrink-0 items-center gap-2.5 border-b border-line bg-white px-4 py-2.5 text-[12px] md:px-5">
              <span className={`grid size-6 shrink-0 place-items-center rounded-md ${share ? 'bg-sky-100 text-sky-600' : 'bg-[#eef2f5] text-muted'}`}><Icon name={share ? 'focus' : 'lock'} className="size-3.5" /></span>
              <p className="min-w-0 flex-1 truncate text-muted">{share ? <>Helping with <span className="font-medium text-ink">{task.title}</span></> : 'Your task stays private'}</p>
              <button type="button" role="switch" aria-checked={share} onClick={toggleShare} title="Tell the assistant which task you're on"
                className="flex shrink-0 items-center gap-1.5 rounded-full border border-line px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:border-sky-300 hover:text-ink">
                <span className={`relative h-3.5 w-6 rounded-full transition-colors ${share ? 'bg-sky-500' : 'bg-[#cfd8e0]'}`}>
                  <span className={`absolute top-0.5 size-2.5 rounded-full bg-white shadow transition-all ${share ? 'left-[11px]' : 'left-0.5'}`} />
                </span>
                Share task
              </button>
            </div>
          )}

          <div ref={listRef} onScroll={onScroll} aria-busy={busy} className="assistant-scroll min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-5">
            {!status ? (
              <div className="grid h-full place-items-center"><span className="typing-dots" role="img" aria-label="Connecting"><span /><span /><span /></span></div>
            ) : !ready ? <NotSetUp status={status} />
              : messages.length === 0 ? <Welcome name={name} focusing={focusing} chips={suggestions(share ? task : null)} onPick={pick} />
                : (
                  <div className="space-y-5">
                    {messages.map(message => (
                      <Message key={message.id} message={message} canSave={Boolean(active)} flash={flash}
                        onCopy={copy} onSave={saveToNotes} onRetry={retry} />
                    ))}
                  </div>
                )}
          </div>

          <form onSubmit={event => { event.preventDefault(); send(input); }}
            className="shrink-0 border-t border-line bg-white px-3 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))] md:px-4">
            <div className="flex items-end gap-2 rounded-[22px] border border-[#d5dee6] bg-paper py-1.5 pr-1.5 pl-4 transition-shadow focus-within:border-sky-400 focus-within:bg-white focus-within:shadow-[0_0_0_4px_rgba(16,124,174,.12)]">
              <label htmlFor="assistant-input" className="sr-only">Your question</label>
              <textarea id="assistant-input" ref={inputRef} rows={1} value={input} maxLength={MAX_INPUT} disabled={!ready}
                onChange={event => setInput(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(input); } }}
                placeholder={!ready ? 'The assistant is not switched on yet' : focusing ? 'Ask about your task…' : 'Ask anything about your studies…'}
                className="max-h-[140px] min-h-6 flex-1 resize-none bg-transparent py-1.5 text-[14px] leading-6 text-ink placeholder:text-[#93a4b3] focus:outline-none focus-visible:outline-none disabled:cursor-not-allowed" />
              {busy ? (
                <button type="button" onClick={stop} aria-label="Stop the answer"
                  className="grid size-9 shrink-0 place-items-center rounded-full bg-navy-800 text-white transition-colors hover:bg-navy-700"><Icon name="stop" className="size-4" /></button>
              ) : (
                <button type="submit" disabled={!ready || !input.trim()} aria-label="Send your question"
                  className="grid size-9 shrink-0 place-items-center rounded-full bg-sky-500 text-white transition-colors enabled:hover:bg-sky-600 disabled:bg-[#d7e1e9]"><Icon name="arrow-up" className="size-[18px]" /></button>
              )}
            </div>
            <p className="mt-2 flex items-center justify-between gap-3 px-1 text-[10.5px] leading-4 text-muted">
              <span>AI can make mistakes. It never sees your camera.</span>
              {input.length > MAX_INPUT - 300 && <span className="tabular">{input.length}/{MAX_INPUT}</span>}
            </p>
          </form>
        </section>
      )}

      <button type="button" onClick={() => setOpen(current => !current)} aria-expanded={open} aria-controls="assistant-panel"
        aria-label={open ? 'Close the study assistant' : 'Ask the study assistant'}
        className={`assistant-fab fixed right-4 bottom-[calc(6rem_+_var(--tabbar-inset))] z-40 grid size-14 place-items-center rounded-full text-white md:right-6 md:bottom-6 ${open ? 'is-open max-md:hidden' : ''}`}>
        <Icon name={open ? 'close' : 'spark'} className="size-6" />
        {!open && (busy || unseen) && <span className={`absolute top-0.5 right-0.5 size-3 rounded-full ring-2 ring-[#0b1b2b] ${busy ? 'animate-pulse bg-[#7ee2b0]' : 'bg-[#7ee2b0]'}`} aria-hidden="true" />}
        {!open && <span className="assistant-fab-label" aria-hidden="true">{unseen ? 'New answer' : 'Ask AI'}</span>}
      </button>
      <p className="sr-only" aria-live="polite">{announce}</p>
    </>,
    document.body,
  );
}
