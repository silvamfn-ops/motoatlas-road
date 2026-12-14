import React, { useState, useEffect } from 'react';
import {
  getSupabaseClient,
  getSupabaseConfig,
  saveSupabaseConfig,
  clearSupabaseConfig,
  applyMagicLinkIfPresent,
} from './lib/supabase';
import RoadCockpit from './components/RoadCockpit';

const APP_VERSION = '2.14.0';

applyMagicLinkIfPresent();

function MotoAtlasRoadLogo({ size = 38 }) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#12263D" stroke="#d6ba82" strokeWidth="2.2" />
      <path d="M14 46V18h7l11 17 11-17h7v28h-6V29L32 46 20 29v17h-6z" fill="#e8eef5" />
      <circle cx="50" cy="44" r="4.5" fill="#10b981" />
    </svg>
  );
}

export default function App() {
  const [config, setConfig] = useState(() => getSupabaseConfig());
  const [urlInput, setUrlInput] = useState(() => getSupabaseConfig().url);
  const [keyInput, setKeyInput] = useState(() => getSupabaseConfig().key);
  const supabase = getSupabaseClient();

  const [session, setSession] = useState(null);
  const [loadingAuth, setLoadingAuth] = useState(Boolean(supabase));
  const [authMode, setAuthMode] = useState('login');
  const [email, setEmail] = useState(() => localStorage.getItem('ma_road_prefill_email') || '');
  const [password, setPassword] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authFeedback, setAuthFeedback] = useState(null);

  const [themeMode, setThemeMode] = useState(() => localStorage.getItem('ma_road_theme') || 'dark');
  const [trips, setTrips] = useState([]);
  const [selectedTripId, setSelectedTripId] = useState(() => localStorage.getItem('ma_road_selected_trip') || '');
  const [stages, setStages] = useState([]);
  const [loadingData, setLoadingData] = useState(false);
  const [toastMsg, setToastMsg] = useState('');

  function showToast(text) {
    setToastMsg(text);
    setTimeout(() => setToastMsg(''), 3200);
  }

  useEffect(() => {
    localStorage.setItem('ma_road_theme', themeMode);
    const root = document.documentElement;
    const metaTheme = document.getElementById('metaThemeColor');
    root.setAttribute('data-theme', themeMode);
    if (metaTheme) {
      metaTheme.setAttribute('content', themeMode === 'dark' ? '#0d1520' : '#ffffff');
    }
  }, [themeMode]);

  function toggleTheme() {
    const next = themeMode === 'dark' ? 'light' : 'dark';
    setThemeMode(next);
    showToast(next === 'dark' ? 'Modo Noturno (Cockpit)' : 'Modo Claro (Dia)');
  }

  useEffect(() => {
    if (!supabase) {
      setLoadingAuth(false);
      return;
    }
    supabase.auth.getSession().then(({ data: { session: current } }) => {
      setSession(current);
      setLoadingAuth(false);
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
    });
    return () => subscription.unsubscribe();
  }, [config.url, config.key]);

  useEffect(() => {
    if (session && supabase) {
      loadTrips();
    }
  }, [session, config.url, config.key]);

  useEffect(() => {
    if (selectedTripId) {
      localStorage.setItem('ma_road_selected_trip', selectedTripId);
      if (session && supabase) {
        loadStages(selectedTripId);
      }
    }
  }, [selectedTripId, session]);

  async function loadTrips() {
    if (!supabase) return;
    const { data, error } = await supabase
      .from('trips')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Erro ao carregar viagens:', error);
      return;
    }
    if (data) {
      setTrips(data);
      if (data.length > 0 && (!selectedTripId || !data.some((t) => t.id === selectedTripId))) {
        setSelectedTripId(data[0].id);
      } else if (data.length === 0) {
        setSelectedTripId('');
      }
    }
  }

  async function loadStages(tripId) {
    if (!supabase || !tripId) return;
    setLoadingData(true);
    try {
      const { data, error } = await supabase
        .from('stages')
        .select('*')
        .eq('trip_id', tripId)
        .order('day_number', { ascending: true });
      if (error) throw error;
      setStages(data || []);
    } catch (err) {
      console.error('Erro ao carregar etapas:', err);
      setStages([]);
    } finally {
      setLoadingData(false);
    }
  }

  function handleSaveApiConfig(e) {
    e.preventDefault();
    if (!urlInput.trim().startsWith('http')) {
      return alert('O URL do Supabase tem de começar por https://');
    }
    saveSupabaseConfig(urlInput, keyInput);
    setConfig(getSupabaseConfig());
  }

  function handleResetApiConfig() {
    clearSupabaseConfig();
    setUrlInput('');
    setKeyInput('');
    setConfig(getSupabaseConfig());
    setSession(null);
  }

  async function handleLogin(e) {
    e.preventDefault();
    setAuthSubmitting(true);
    setAuthFeedback(null);
    try {
      const cleanEmail = email.trim().toLowerCase();
      if (authMode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (error) throw error;
      } else if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
        });
        if (error) throw error;
        if (!data?.session) {
          setAuthFeedback({
            type: 'success',
            text: 'Conta ativada! Verifica o teu email se for pedida confirmação.',
          });
          setAuthMode('login');
        }
      }
    } catch (err) {
      setAuthFeedback({
        type: 'error',
        text: err.message === 'Invalid login credentials' ? 'Email ou palavra-passe incorretos.' : err.message,
      });
    } finally {
      setAuthSubmitting(false);
    }
  }

  if (!supabase) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5">
        <form onSubmit={handleSaveApiConfig} className="df-card p-6 w-full max-w-md space-y-4">
          <div className="flex items-center gap-3">
            <MotoAtlasRoadLogo size={42} />
            <div>
              <h1 className="text-xl font-extrabold tracking-tight m-0">
                MotoAtlas<span style={{ color: '#10b981' }}>Road</span>
              </h1>
              <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
                Cockpit de Navegação & Etapas
              </p>
            </div>
          </div>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
            Abre o Link de Convite enviado pelo organizador ou introduz o URL e a chave pública do projeto Supabase.
          </p>
          <div>
            <label className="block text-xs font-semibold mb-1">Supabase Project URL</label>
            <input
              type="url"
              required
              placeholder="https://xxxxxx.supabase.co"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              className="df-input w-full px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Supabase Anon Public Key</label>
            <input
              type="text"
              required
              placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6..."
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              className="df-input w-full px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
          <button
            type="submit"
            className="w-full py-2.5 rounded-xl text-sm font-bold text-white shadow"
            style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
          >
            Ligar ao MotoAtlas
          </button>
        </form>
      </div>
    );
  }

  if (loadingAuth) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3">
        <MotoAtlasRoadLogo size={54} />
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          A ligar ao cockpit...
        </p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5">
        <form onSubmit={handleLogin} className="df-card p-6 w-full max-w-md space-y-4">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-3">
              <MotoAtlasRoadLogo size={40} />
              <div>
                <h1 className="text-xl font-extrabold tracking-tight m-0">
                  MotoAtlas<span style={{ color: '#10b981' }}>Road</span>
                </h1>
                <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
                  Acesso do Piloto & Comitiva
                </p>
              </div>
            </div>
            {!config.isFromEnv && (
              <button
                type="button"
                onClick={handleResetApiConfig}
                className="text-xs underline"
                style={{ color: 'var(--muted)' }}
              >
                API
              </button>
            )}
          </div>

          <div
            className="grid grid-cols-2 p-1 rounded-xl border text-xs font-bold"
            style={{ background: 'var(--surface-2)', borderColor: 'var(--line)' }}
          >
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setAuthFeedback(null);
              }}
              className={`py-1.5 rounded-lg transition ${authMode === 'login' ? 'text-white' : ''}`}
              style={authMode === 'login' ? { background: 'var(--accent)' } : { color: 'var(--muted)' }}
            >
              Entrar
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('signup');
                setAuthFeedback(null);
              }}
              className={`py-1.5 rounded-lg transition ${authMode === 'signup' ? 'text-white' : ''}`}
              style={authMode === 'signup' ? { background: 'var(--accent)' } : { color: 'var(--muted)' }}
            >
              Primeiro Acesso
            </button>
          </div>

          {authFeedback && (
            <div
              className="p-3 rounded-xl text-xs font-medium border"
              style={
                authFeedback.type === 'success'
                  ? { background: 'rgba(16,185,129,0.12)', borderColor: 'var(--good)', color: 'var(--good)' }
                  : { background: 'rgba(239,68,68,0.12)', borderColor: 'var(--red)', color: 'var(--red)' }
              }
            >
              {authFeedback.text}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold mb-1">Email</label>
            <input
              type="email"
              required
              autoComplete="email"
              placeholder="piloto@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="df-input w-full px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Palavra-passe</label>
            <input
              type="password"
              required
              minLength={6}
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="df-input w-full px-3.5 py-2.5 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={authSubmitting}
            className="w-full py-2.5 rounded-xl text-sm font-bold text-white shadow disabled:opacity-50"
            style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
          >
            {authSubmitting
              ? 'A entrar...'
              : authMode === 'login'
              ? 'Abrir MotoAtlas Road'
              : 'Criar Conta'}
          </button>
        </form>
      </div>
    );
  }

  const selectedTrip = trips.find((t) => t.id === selectedTripId) || null;
  const totalKm = Math.round(
    stages.reduce((acc, s) => acc + (Number(s.estimated_distance_km) || 0), 0) * 10
  ) / 10;

  return (
    <div className="min-h-screen flex flex-col pb-8">
      <header className="df2-header sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="df2-brandmark">
              <MotoAtlasRoadLogo size={36} />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold tracking-tight leading-none text-white truncate">
                MotoAtlas<span style={{ color: '#10b981' }}>Road</span>
              </h1>
              <p className="text-[11px] truncate mt-1 m-0" style={{ color: '#d6e2ee' }}>
                {selectedTrip ? `${selectedTrip.title} · ${stages.length} etapas (${totalKm} km)` : 'Cockpit de Estrada'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {trips.length > 0 && (
              <select
                value={selectedTripId}
                onChange={(e) => setSelectedTripId(e.target.value)}
                aria-label="Selecionar viagem"
                className="px-2.5 h-8 rounded-xl text-xs font-bold bg-white/10 text-white border border-white/20 max-w-[160px] sm:max-w-[230px]"
              >
                {trips.map((t) => (
                  <option key={t.id} value={t.id} className="text-slate-900">
                    {t.title}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              className="df2-header-btn w-8 h-8 flex items-center justify-center text-sm"
              title="Alternar tema Escuro / Claro"
            >
              {themeMode === 'dark' ? '🌙' : '☀️'}
            </button>

            <button
              type="button"
              onClick={() => supabase.auth.signOut()}
              className="df2-header-btn px-2.5 h-8 flex items-center gap-1 text-xs font-semibold"
              title={`Terminar sessão (${session.user.email})`}
            >
              <span>Sair</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-5 pt-4 flex-1">
        {loadingData ? (
          <div className="df-card p-10 text-center text-xs" style={{ color: 'var(--muted)' }}>
            A sincronizar etapas e imagens de capa...
          </div>
        ) : !selectedTrip ? (
          <div className="df-card p-10 text-center space-y-2">
            <p className="text-sm font-semibold m-0">Nenhuma viagem disponível</p>
            <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
              Cria uma viagem no MotoAtlas Studio ou pede ao organizador o link de convite.
            </p>
          </div>
        ) : (
          <RoadCockpit
            trip={selectedTrip}
            stages={stages}
            onRefresh={() => {
              loadStages(selectedTrip.id);
              showToast('Etapas sincronizadas com o Studio!');
            }}
          />
        )}
      </main>

      {toastMsg && (
        <div
          role="status"
          className="df2-toast fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 text-xs font-semibold"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
