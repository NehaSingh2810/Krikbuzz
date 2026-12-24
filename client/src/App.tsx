import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  Bot,
  ClipboardList,
  LogOut,
  MessageSquare,
  Radio,
  RefreshCw,
  Shield,
  Sparkles,
  Trophy,
  User as UserIcon,
  Volume2,
  VolumeX,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { api, clearStoredAuth, getStoredAuth, setStoredAuth } from './api';
import { useMatchSocket } from './hooks/useMatchSocket';
import { ScoreboardHero } from './components/ScoreboardHero';
import { BallFeed } from './components/BallFeed';
import { ScorecardPanel } from './components/ScorecardPanel';
import { PredictionsPanel } from './components/PredictionsPanel';
import { ChatPanel } from './components/ChatPanel';
import { AskPanel } from './components/AskPanel';
import { AuthModal } from './components/AuthModal';
import { playCricketChime, triggerWicketNotification } from './utils/sound';
import type { MatchInfo, User } from './types';

type PrimaryTab = 'feed' | 'scorecard' | 'predict' | 'chat' | 'ask';
type SideTab = 'predict' | 'chat' | 'ask';

export function App() {
  const [matches, setMatches] = useState<MatchInfo[]>([]);
  const [activeMatchId, setActiveMatchId] = useState<string>('demo');
  const [mobileTab, setMobileTab] = useState<PrimaryTab>('feed');
  const [desktopSideTab, setDesktopSideTab] = useState<SideTab>('predict');
  const [desktopMainTab, setDesktopMainTab] = useState<'feed' | 'scorecard'>('feed');

  const initialAuth = getStoredAuth();
  const [token, setToken] = useState<string | null>(initialAuth.token);
  const [user, setUser] = useState<User | null>(initialAuth.user);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [soundEnabled, setSoundEnabled] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(
    typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted'
  );
  const [scoringVersion, setScoringVersion] = useState(0);

  // Verify stored token on boot
  useEffect(() => {
    if (!token) return;
    api
      .me(token)
      .then((res) => {
        setUser(res.user);
        setStoredAuth(token, res.user);
      })
      .catch(() => {
        clearStoredAuth();
        setToken(null);
        setUser(null);
      });
  }, [token]);

  // Load match list
  useEffect(() => {
    api
      .listMatches()
      .then((res) => setMatches(res.matches))
      .catch(() => {});
  }, []);

  const handleAuthenticated = (nextToken: string, nextUser: User) => {
    setToken(nextToken);
    setUser(nextUser);
    setStoredAuth(nextToken, nextUser);
  };

  const handleLogout = () => {
    clearStoredAuth();
    setToken(null);
    setUser(null);
  };

  const urlBase64ToUint8Array = (base64String: string) => {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replaceAll('-', '+').replaceAll('_', '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  };

  const togglePushAlerts = async () => {
    if (!('Notification' in window)) return;
    if (pushEnabled) {
      setPushEnabled(false);
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        setPushEnabled(true);
        let subscribedViaPushManager = false;
        // Try true closed-tab VAPID PushManager subscription first
        if ('serviceWorker' in navigator && 'PushManager' in window) {
          try {
            const { publicKey } = await api.getPushPublicKey();
            const reg = await navigator.serviceWorker.ready;
            const existing = await reg.pushManager.getSubscription();
            const sub =
              existing ||
              (await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(publicKey),
              }));
            const subJson = sub.toJSON();
            if (subJson.endpoint) {
              await api.subscribePush(
                { endpoint: subJson.endpoint, keys: (subJson.keys as Record<string, string>) || {} },
                token
              );
              subscribedViaPushManager = true;
            }
          } catch {
            // Fall back gracefully to live in-tab Notification API marker below
          }
        }
        if (!subscribedViaPushManager) {
          api
            .subscribePush(
              { endpoint: `browser-local://${user?.id || 'guest'}-${Date.now()}` },
              token
            )
            .catch(() => {});
        }
        triggerWicketNotification(
          'Krikbuzz Live Alerts Active',
          subscribedViaPushManager
            ? 'Background wicket push alerts enabled — even if you close this tab!'
            : 'You will be notified the instant a wicket falls!'
        );
      }
    } catch {
      // Ignore permission denial
    }
  };

  const onWicket = useCallback(
    (ball: { dismissedBatter: string | null; batter: string; commentary: string }) => {
      if (soundEnabled) playCricketChime('wicket');
      if (pushEnabled) {
        triggerWicketNotification(
          `WICKET! ${ball.dismissedBatter || ball.batter}`,
          ball.commentary
        );
      }
    },
    [soundEnabled, pushEnabled]
  );

  const onSix = useCallback(() => {
    if (soundEnabled) playCricketChime('six');
  }, [soundEnabled]);

  const onFour = useCallback(() => {
    if (soundEnabled) playCricketChime('four');
  }, [soundEnabled]);

  const onScored = useCallback(() => {
    setScoringVersion((v) => v + 1);
  }, []);

  const live = useMatchSocket(activeMatchId, { onWicket, onSix, onFour, onScored });

  const connectionBadge = (() => {
    switch (live.connectionState) {
      case 'live':
        return {
          text: 'LIVE',
          cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
          dot: 'bg-emerald-400 animate-pulse',
        };
      case 'replaying':
        return {
          text: 'SYNCING',
          cls: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
          dot: 'bg-sky-400 animate-pulse',
        };
      case 'reconnecting':
        return {
          text: 'RECONNECTING',
          cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
          dot: 'bg-amber-400 animate-pulse',
        };
      case 'offline':
        return {
          text: 'OFFLINE',
          cls: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
          dot: 'bg-rose-400',
        };
      default:
        return {
          text: 'CONNECTING',
          cls: 'border-slate-700 bg-slate-800/80 text-slate-300',
          dot: 'bg-slate-400 animate-pulse',
        };
    }
  })();

  return (
    <div className="min-h-screen flex flex-col text-slate-100">
      {/* Top Broadcast Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070B14]/88 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 sm:px-5 h-14">
          {/* Brand + Live status */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-slate-950 shadow-lg shadow-emerald-500/20">
              <Zap className="h-4.5 w-4.5 stroke-[2.5]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm sm:text-base font-black tracking-tight text-white">
                  Krikbuzz<span className="text-emerald-400">Live</span>
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wider ${connectionBadge.cls}`}
                  title={`WebSocket state: ${live.connectionState} · Pub/Sub: ${live.pubsubMode}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${connectionBadge.dot}`} />
                  {connectionBadge.text}
                </span>
              </div>
            </div>
          </div>

          {/* Match selector (desktop) */}
          {matches.length > 1 && (
            <div className="hidden md:flex items-center gap-1 rounded-full border border-slate-800 bg-slate-900/70 p-0.5">
              {matches.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setActiveMatchId(m.id)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                    activeMatchId === m.id
                      ? 'bg-emerald-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m.shortTitle}
                </button>
              ))}
            </div>
          )}

          {/* Right Controls */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              aria-pressed={soundEnabled}
              title={soundEnabled ? 'Mute stadium chimes' : 'Enable stadium chimes'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition ${
                soundEnabled
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-white'
              }`}
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={togglePushAlerts}
              aria-pressed={pushEnabled}
              title={pushEnabled ? 'Wicket push alerts enabled' : 'Enable wicket push alerts'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition ${
                pushEnabled
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-white'
              }`}
            >
              {pushEnabled ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
            </button>

            {user ? (
              <div className="flex items-center gap-1.5 pl-1">
                <span className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/70 px-2.5 py-1 text-xs font-medium text-slate-200">
                  {user.role === 'admin' ? (
                    <Shield className="h-3.5 w-3.5 text-amber-400" />
                  ) : (
                    <UserIcon className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  <span className="max-w-[100px] truncate">{user.name}</span>
                  {user.role === 'admin' && (
                    <span className="rounded bg-amber-500/20 px-1 text-[9px] font-bold uppercase text-amber-300">
                      Admin
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Sign out"
                  title="Sign out"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 bg-slate-900/60 text-slate-400 hover:text-rose-300 hover:border-rose-500/30 transition"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-bold text-slate-950 hover:bg-emerald-400 transition"
              >
                Sign In
              </button>
            )}
          </div>
        </div>

        {/* Mobile Match Switcher */}
        {matches.length > 1 && (
          <div className="flex md:hidden items-center gap-1.5 px-3 pb-2 overflow-x-auto">
            {matches.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setActiveMatchId(m.id)}
                className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                  activeMatchId === m.id
                    ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400'
                }`}
              >
                {m.shortTitle}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Offline PWA Banner (Bonus B2) */}
      {live.connectionState === 'offline' && (
        <div
          role="status"
          className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-center text-xs text-amber-200 flex items-center justify-center gap-2"
        >
          <WifiOff className="h-3.5 w-3.5 shrink-0" />
          <span>
            You&apos;re offline — showing cached PWA scorecard
            {live.lastUpdatedOffline
              ? ` (saved ${new Date(live.lastUpdatedOffline).toLocaleTimeString()})`
              : ''}
            . Will replay missed balls automatically when back online.
          </span>
        </div>
      )}

      {/* Reconnecting Replay Banner */}
      {live.connectionState === 'reconnecting' && (
        <div className="border-b border-sky-500/30 bg-sky-500/10 px-4 py-1.5 text-center text-xs text-sky-200 flex items-center justify-center gap-2">
          <RefreshCw className="h-3 w-3 animate-spin" />
          <span>Connection lost — reconnecting and replaying missed deliveries...</span>
        </div>
      )}

      {/* Live Toast Notification */}
      {live.toast && (
        <div className="fixed bottom-20 lg:bottom-6 right-4 z-40 max-w-xs sm:max-w-sm animate-pop-in">
          <div
            role="status"
            className={`rounded-2xl border p-3.5 shadow-2xl backdrop-blur-md flex items-start gap-3 ${
              live.toast.kind === 'wicket'
                ? 'border-rose-500/50 bg-rose-950/90 text-rose-100'
                : live.toast.kind === 'six'
                  ? 'border-emerald-400/50 bg-emerald-950/90 text-emerald-100'
                  : live.toast.kind === 'scored'
                    ? 'border-amber-400/50 bg-amber-950/90 text-amber-100'
                    : 'border-sky-400/40 bg-slate-900/95 text-slate-100'
            }`}
          >
            <Sparkles className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold">{live.toast.title}</div>
              <div className="text-[11px] opacity-85 mt-0.5 line-clamp-2">{live.toast.body}</div>
            </div>
            <button
              type="button"
              onClick={live.dismissToast}
              aria-label="Dismiss notification"
              className="opacity-60 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-3 sm:px-5 py-4 pb-24 lg:pb-8">
        {live.loading && !live.scoreboard ? (
          <div className="space-y-4">
            <div className="h-56 rounded-2xl border border-slate-800 bg-slate-900/60 animate-pulse" />
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 h-80 rounded-2xl border border-slate-800 bg-slate-900/50 animate-pulse" />
              <div className="lg:col-span-5 h-80 rounded-2xl border border-slate-800 bg-slate-900/50 animate-pulse" />
            </div>
          </div>
        ) : live.scoreboard ? (
          <div className="space-y-4">
            {/* Hero Scoreboard */}
            <ScoreboardHero
              match={live.match}
              scoreboard={live.scoreboard}
              lastEventFlash={live.lastEventFlash}
            />

            {/* DESKTOP: 2-Column Broadcast Desk */}
            <div className="hidden lg:grid lg:grid-cols-12 gap-5 items-start">
              {/* Left Column: Feed / Scorecard */}
              <div className="lg:col-span-7 space-y-3">
                <div
                  className="inline-flex rounded-xl border border-slate-800 bg-slate-900/70 p-1"
                  role="tablist"
                  aria-label="Match view"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={desktopMainTab === 'feed'}
                    onClick={() => setDesktopMainTab('feed')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                      desktopMainTab === 'feed'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Radio className="h-3.5 w-3.5" /> Ball-by-Ball
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={desktopMainTab === 'scorecard'}
                    onClick={() => setDesktopMainTab('scorecard')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                      desktopMainTab === 'scorecard'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <ClipboardList className="h-3.5 w-3.5" /> Scorecard & Chart
                  </button>
                </div>

                {desktopMainTab === 'feed' ? (
                  <BallFeed
                    matchId={activeMatchId}
                    balls={live.balls}
                    summaries={live.summaries}
                    user={user}
                    token={token}
                    loading={live.loading}
                  />
                ) : (
                  <ScorecardPanel scoreboard={live.scoreboard} />
                )}
              </div>

              {/* Right Column: Predictions / Chat / Ask */}
              <div className="lg:col-span-5 sticky top-20 space-y-3">
                <div
                  className="grid grid-cols-3 rounded-xl border border-slate-800 bg-slate-900/70 p-1"
                  role="tablist"
                  aria-label="Interactive panels"
                >
                  {(
                    [
                      { id: 'predict', label: 'Predict', icon: Trophy },
                      { id: 'chat', label: 'Fan Chat', icon: MessageSquare },
                      { id: 'ask', label: 'Ask AI', icon: Bot },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={desktopSideTab === id}
                      onClick={() => setDesktopSideTab(id)}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                        desktopSideTab === id
                          ? 'bg-slate-700 text-white shadow'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </button>
                  ))}
                </div>

                {desktopSideTab === 'predict' && (
                  <PredictionsPanel
                    matchId={activeMatchId}
                    scoreboard={live.scoreboard}
                    leaderboard={live.leaderboard}
                    user={user}
                    token={token}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    scoringVersion={scoringVersion}
                  />
                )}
                {desktopSideTab === 'chat' && (
                  <ChatPanel
                    matchId={activeMatchId}
                    messages={live.chatMessages}
                    user={user}
                    token={token}
                    onOpenAuth={() => setAuthModalOpen(true)}
                  />
                )}
                {desktopSideTab === 'ask' && <AskPanel matchId={activeMatchId} token={token} />}
              </div>
            </div>

            {/* MOBILE: Single-Column Tabbed View */}
            <div className="lg:hidden">
              {mobileTab === 'feed' && (
                <BallFeed
                  matchId={activeMatchId}
                  balls={live.balls}
                  summaries={live.summaries}
                  user={user}
                  token={token}
                  loading={live.loading}
                />
              )}
              {mobileTab === 'scorecard' && <ScorecardPanel scoreboard={live.scoreboard} />}
              {mobileTab === 'predict' && (
                <PredictionsPanel
                  matchId={activeMatchId}
                  scoreboard={live.scoreboard}
                  leaderboard={live.leaderboard}
                  user={user}
                  token={token}
                  onOpenAuth={() => setAuthModalOpen(true)}
                  scoringVersion={scoringVersion}
                />
              )}
              {mobileTab === 'chat' && (
                <ChatPanel
                  matchId={activeMatchId}
                  messages={live.chatMessages}
                  user={user}
                  token={token}
                  onOpenAuth={() => setAuthModalOpen(true)}
                />
              )}
              {mobileTab === 'ask' && <AskPanel matchId={activeMatchId} token={token} />}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center">
            <p className="text-sm font-medium text-slate-200">Unable to load live match data.</p>
            <button
              type="button"
              onClick={live.forceReconnectReplay}
              className="mt-3 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950"
            >
              Retry Connection
            </button>
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Primary navigation"
        className="fixed bottom-0 inset-x-0 z-30 border-t border-slate-800/90 bg-[#070B14]/95 backdrop-blur-md lg:hidden"
      >
        <div className="grid grid-cols-5 h-16">
          {(
            [
              { id: 'feed', label: 'Live', icon: Radio },
              { id: 'scorecard', label: 'Card', icon: ClipboardList },
              { id: 'predict', label: 'Predict', icon: Trophy },
              { id: 'chat', label: 'Chat', icon: MessageSquare },
              { id: 'ask', label: 'Ask AI', icon: Bot },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = mobileTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setMobileTab(id)}
                className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold transition ${
                  active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-4.5 w-4.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Auth Modal */}
      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />
    </div>
  );
}
export default App;
