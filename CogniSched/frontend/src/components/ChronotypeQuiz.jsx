// Reduced Morningness-Eveningness Questionnaire (Adan & Almirall, 1991): 5 questions, score 4-25.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../lib/appContext.js';
import { Button, Modal } from './ui.jsx';

export default function ChronotypeQuiz({ onClose }) {
  const { setUser, toast } = useApp();
  const [quiz, setQuiz] = useState(null);
  const [answers, setAnswers] = useState([]);
  const [result, setResult] = useState(null);
  useEffect(() => { api('/api/chronotype').then(setQuiz).catch(e => toast(e.message, 'error')); }, [toast]);
  const submit = async () => {
    try { const r = await api('/api/chronotype', { method: 'POST', body: { answers } }); setUser(r.user); setResult(r); }
    catch (e) { toast(e.message, 'error'); }
  };
  return (
    <Modal title="Your body clock (chronotype)" onClose={onClose} wide>
      {!quiz ? <p className="text-sm text-muted">Loading…</p> : result ? (
        <div className="space-y-4 text-sm leading-6">
          <p className="text-4xl">{result.chronotype === 'morning' ? '🌅' : result.chronotype === 'evening' ? '🌙' : '🌤️'}</p>
          <p>{result.text}</p>
          <p className="text-xs text-muted">This only sets the starting guess. Your ratings and camera data take over after a few sessions.</p>
          <Button onClick={onClose}>Done</Button>
        </div>
      ) : (
        <div className="space-y-5">
          <p className="text-xs leading-6 text-muted">Five quick questions from the {quiz.source}. They help CogniSched guess your best study hours before it has your own data.</p>
          {quiz.questions.map((q, i) => (
            <fieldset key={q.question}>
              <legend className="text-sm font-medium">{i + 1}. {q.question}</legend>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {q.options.map((option, j) => (
                  <button key={option} type="button" aria-pressed={answers[i] === j} onClick={() => setAnswers(a => { const next = [...a]; next[i] = j; return next; })}
                    className={`rounded-lg border px-3 py-1.5 text-xs ${answers[i] === j ? 'border-navy-700 bg-navy-700 text-sky-100' : 'border-line bg-white'}`}>{option}</button>
                ))}
              </div>
            </fieldset>
          ))}
          <Button disabled={answers.filter(a => a !== undefined).length < 5} onClick={submit}>See my chronotype</Button>
        </div>
      )}
    </Modal>
  );
}
