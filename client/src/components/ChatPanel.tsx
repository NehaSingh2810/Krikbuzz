import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { api, ApiError } from '../api';
import type { ChatMessage, User } from '../types';

interface Props {
  matchId: string;
  messages: ChatMessage[];
  user: User | null;
  token: string | null;
  onOpenAuth: () => void;
}

export function ChatPanel({ matchId, messages, user, token, onOpenAuth }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{ kind: 'mod' | 'rate' | 'err'; text: string } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !token) {
      onOpenAuth();
      return;
    }
    const clean = text.trim();
    if (!clean) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      await api.sendChat(matchId, clean, token);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setErrorBanner({
            kind: 'mod',
            text: err.message || 'Blocked by AI moderation. Keep fan chat respectful.',
          });
        } else if (err.status === 429) {
          setErrorBanner({
            kind: 'rate',
            text: err.message || 'Slow down! Limit is 5 messages per 10 seconds.',
          });
        } else {
          setErrorBanner({ kind: 'err', text: err.message });
        }
      } else {
        setErrorBanner({ kind: 'err', text: 'Could not send message.' });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col h-[480px] sm:h-[520px] rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-400" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Live Fan Chat
          </h3>
        </div>
        <span className="text-[10px] font-medium text-slate-400">
          AI Moderated · 5 msgs / 10s
        </span>
      </div>

      {/* Messages */}
      <div
        className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5"
        role="log"
        aria-live="polite"
        aria-label="Live fan chat messages"
      >
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <MessageSquare className="h-8 w-8 text-slate-700 mb-2" />
            <p className="text-sm font-medium text-slate-300">No chat messages yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Cheer for your team! Abuse is automatically blocked by AI moderation.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMe = user?.id === msg.userId;
            return (
              <div key={msg.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                <div className="flex items-center gap-1.5 mb-0.5 px-1">
                  <span className="text-[11px] font-semibold text-slate-300">{msg.userName}</span>
                  {msg.userRole === 'admin' && (
                    <span className="rounded bg-amber-500/20 px-1 py-0 text-[9px] font-bold uppercase text-amber-300">
                      Admin
                    </span>
                  )}
                  <span className="text-[10px] text-slate-500 tabular-nums">
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <div
                  className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs sm:text-sm break-words ${
                    isMe
                      ? 'rounded-tr-sm bg-emerald-500/20 border border-emerald-500/35 text-emerald-50'
                      : 'rounded-tl-sm bg-slate-800/80 border border-slate-700/70 text-slate-100'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Moderation / Rate limit alert */}
      {errorBanner && (
        <div
          role="alert"
          className={`mx-3 mb-2 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
            errorBanner.kind === 'mod'
              ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
              : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
          }`}
        >
          {errorBanner.kind === 'mod' ? (
            <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          )}
          <span>{errorBanner.text}</span>
        </div>
      )}

      {/* Composer */}
      <form onSubmit={send} className="border-t border-slate-800 p-3 bg-slate-950/50">
        {user ? (
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={400}
              placeholder="React to that ball..."
              aria-label="Chat message"
              className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500"
            />
            <button
              type="submit"
              disabled={busy || !text.trim()}
              aria-label="Send chat message"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 hover:bg-emerald-400 transition disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="w-full rounded-xl border border-emerald-500/40 bg-emerald-500/10 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
          >
            Sign in to join the live fan chat
          </button>
        )}
      </form>
    </div>
  );
}
