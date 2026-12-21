import { useRef, useState } from 'react';
import {
  Bot,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { api, ApiError } from '../api';
import type { AskMessage } from '../types';

interface Props {
  matchId: string;
  token: string | null;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Who took the most wickets?',
  'What is the current run rate?',
  'How many sixes have been hit?',
  'What is the weather tomorrow?',
];

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

export function AskPanel({ matchId, token }: Props) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [readAloud, setReadAloud] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const [messages, setMessages] = useState<AskMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Ask me anything about this live match! Every answer is grounded strictly in stored ball-by-ball stats — I will never invent a number, and I will refuse out-of-scope questions.',
      grounded: true,
      source: 'guardrail',
      timestamp: new Date().toISOString(),
    },
  ]);

  const speak = (text: string) => {
    if (!readAloud || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.05;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore synthesis errors
    }
  };

  const ask = async (rawQ: string) => {
    const clean = rawQ.trim();
    if (!clean || busy) return;

    const userMsg: AskMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: clean,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setQuestion('');
    setBusy(true);
    setVoiceNotice(null);

    try {
      const res = await api.askMatch(matchId, clean, token);
      const reply: AskMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: res.answer,
        grounded: res.grounded,
        refused: res.refused,
        source: res.source,
        sources: res.sources,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, reply]);
      speak(res.answer);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to answer right now.';
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: msg,
          grounded: false,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const toggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceNotice('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }

    setVoiceNotice(null);
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    recognitionRef.current = rec;

    let finalTranscript = '';
    rec.onresult = (event) => {
      let combined = '';
      for (let i = 0; i < event.results.length; i++) {
        combined += event.results[i][0].transcript;
      }
      finalTranscript = combined;
      setQuestion(combined);
    };
    rec.onerror = (e) => {
      setVoiceNotice(`Voice error: ${e.error}. Please type your question instead.`);
      setListening(false);
    };
    rec.onend = () => {
      setListening(false);
      if (finalTranscript.trim()) {
        ask(finalTranscript.trim());
      }
    };

    try {
      rec.start();
      setListening(true);
    } catch {
      setVoiceNotice('Could not access microphone.');
      setListening(false);
    }
  };

  return (
    <div className="flex flex-col h-[500px] sm:h-[540px] rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-sky-400" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Ask the Match · AI
          </h3>
        </div>
        <button
          type="button"
          onClick={() => setReadAloud((v) => !v)}
          aria-pressed={readAloud}
          title={readAloud ? 'Disable voice readout' : 'Read answers aloud'}
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition ${
            readAloud
              ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
              : 'border-slate-700 bg-slate-800/60 text-slate-400 hover:text-slate-200'
          }`}
        >
          {readAloud ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
          Voice
        </button>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3" aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
            <div
              className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed ${
                m.role === 'user'
                  ? 'rounded-tr-sm bg-sky-500/20 border border-sky-400/35 text-sky-50'
                  : m.refused
                    ? 'rounded-tl-sm bg-amber-500/10 border border-amber-500/30 text-amber-100'
                    : 'rounded-tl-sm bg-slate-800/80 border border-slate-700/70 text-slate-100'
              }`}
            >
              <p>{m.text}</p>
              {m.role === 'assistant' && m.grounded !== undefined && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                  {m.refused ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-amber-300 font-semibold">
                      <ShieldOff className="h-2.5 w-2.5" /> Guardrail Refusal
                    </span>
                  ) : m.grounded ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-300 font-semibold">
                      <ShieldCheck className="h-2.5 w-2.5" /> Verified Match Data
                    </span>
                  ) : null}
                  {m.source && m.source !== 'guardrail' && (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-900 px-2 py-0.5 text-slate-400">
                      <Sparkles className="h-2.5 w-2.5 text-sky-400" />
                      {m.source === 'local_grounded' ? 'DB Engine' : m.source}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && (
          <div className="flex items-center gap-2 text-xs text-slate-400 px-1">
            <span className="h-2 w-2 rounded-full bg-sky-400 animate-pulse" />
            Checking stored ball-by-ball records...
          </div>
        )}
      </div>

      {/* Suggestion Chips */}
      <div className="px-3 pb-2 flex gap-1.5 overflow-x-auto no-scrollbar">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={busy}
            onClick={() => ask(s)}
            className="shrink-0 rounded-full border border-slate-700/80 bg-slate-800/60 px-2.5 py-1 text-[11px] text-slate-300 hover:border-sky-400/50 hover:text-white transition"
          >
            {s}
          </button>
        ))}
      </div>

      {voiceNotice && (
        <div className="mx-3 mb-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          {voiceNotice}
        </div>
      )}

      {/* Input with Voice Mic (Bonus B3) */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
        className="border-t border-slate-800 p-3 bg-slate-950/50 flex items-center gap-2"
      >
        <button
          type="button"
          onClick={toggleVoice}
          aria-label={listening ? 'Stop voice input' : 'Ask by voice'}
          title={listening ? 'Listening... click to stop' : 'Voice Ask the Match'}
          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
            listening
              ? 'border-rose-400 bg-rose-500/25 text-rose-200 animate-pulse'
              : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-sky-400/50 hover:text-sky-300'
          }`}
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={listening ? 'Listening...' : 'Ask about scores, stats, wickets...'}
          aria-label="Ask the match question"
          className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-500"
        />
        <button
          type="submit"
          disabled={busy || !question.trim()}
          aria-label="Submit question"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500 text-slate-950 hover:bg-sky-400 transition disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
