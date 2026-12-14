import React, { useState, useEffect } from 'react';
import {
  applyMagicLinkIfPresent,
  getSupabaseConfig,
  saveSupabaseConfig,
  clearSupabaseConfig,
  getSupabaseClient,
} from './lib/supabase';
import {
  saveCachedTripsList,
  loadCachedTripsList,
  saveTripBundleOffline,
  loadTripBundleOffline,
  saveStageNavRoute,
  loadStageNavRoute,
} from './utils/offlineStore';
import { buildTurnByTurnRouteFromWaypoints, fetchSpeedCamerasAlongRoute } from './utils/turnByTurnEngine';
import CockpitNavView from './components/CockpitNavView';
import FreeRideModal from './components/FreeRideModal';
import OfflineMapsManagerModal from './components/OfflineMapsManagerModal';
import maplibregl from 'maplibre-gl';
import {
  inicializarProtocoloPMTiles,
  obterRegioesOfflineGuardadas,
} from './utils/offlineVectorMapService';
import { getSavedGeminiKey, saveGeminiKey, clearGeminiKey } from './utils/aiRoadCopilot';
import { prefetchCorridorTiles } from './utils/mapTilePrefetcher';

const APP_VERSION = '1.8.2';

applyMagicLinkIfPresent();

function MotoAtlasRoadLogo({ size = 34 }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className="block">
      <defs>
        <linearGradient id="rBg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#09121d" />
          <stop offset="100%" stopColor="#173653" />
        </linearGradient>
        <linearGradient id="rGold" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#f3dfae" />
          <stop offset="100%" stopColor="#b8934f" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="14" fill="url(#rBg)" />
      <path d="M21 50 L28 16 H36 L43 50 Z" fill="#1e293b" stroke="url(#rGold)" strokeWidth="2" />
      <path d="M32 20 V26 M32 31 V37 M32 42 V47" stroke="#f3dfae" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M32 9 L39 18 H25 Z" fill="#10b981" />
    </svg>
  );
}

export default function App() {
  const [config, setConfig] = useState(() => getSupabaseConfig());
  const [setupUrl, setSetupUrl] = useState(config.url || '');
  const [setupKey, setSetupKey] = useState(config.key || '');

  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncing, setSyncing] = useState(false);

  const [trips, setTrips] = useState(() => loadCachedTripsList());
  const [selectedTripId, setSelectedTripId] = useState(
    () => localStorage.getItem('ma_road_selected_trip') || ''
  );

  const [stages, setStages] = useState([]);
  const [waypointsByStage, setWaypointsByStage] = useState({});
  const [travelers, setTravelers] = useState([]);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [speedMarginKmh, setSpeedMarginKmh] = useState(() =>
    Number(localStorage.getItem('ma_road_speed_margin') || 3)
  );

  const [startingStageId, setStartingStageId] = useState(null);
  const [prefetchProgress, setPrefetchProgress] = useState({}); // { [stageId]: percent }
  const [activeNavStage, setActiveNavStage] = useState(null);
  const [activeNavRoute, setActiveNavRoute] = useState(null);
  const [showFreeRideModal, setShowFreeRideModal] = useState(false);
  const [showAiConfig, setShowAiConfig] = useState(false);
  const [showOfflineMapsModal, setShowOfflineMapsModal] = useState(false);
  const [offlineRegionsCount, setOfflineRegionsCount] = useState(
    () => obterRegioesOfflineGuardadas().length
  );

  useEffect(() => {
    inicializarProtocoloPMTiles(maplibregl).then((lista) => {
      setOfflineRegionsCount(lista.length);
    });
  }, []);
  const [geminiKeyInput, setGeminiKeyInput] = useState(() => getSavedGeminiKey());

  useEffect(() => {
    localStorage.setItem('ma_road_speed_margin', String(speedMarginKmh));
  }, [speedMarginKmh]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const supabase = getSupabaseClient();

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data?.session || null);
      setAuthLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, sess) => {
      setSession(sess);
    });
    return () => sub?.subscription?.unsubscribe();
  }, [config.url, config.key]);

  useEffect(() => {
    if (!session || !supabase) return;
    loadTripsForUser();
  }, [session, isOnline]);

  useEffect(() => {
    if (!selectedTripId) return;
    localStorage.setItem('ma_road_selected_trip', selectedTripId);
    const cached = loadTripBundleOffline(selectedTripId);
    if (cached) {
      setStages(cached.stages || []);
      setWaypointsByStage(cached.waypointsByStage || {});
      setTravelers(cached.travelers || []);
    }
    if (session && supabase && isOnline) {
      syncTripFromSupabase(selectedTripId);
    }
  }, [selectedTripId, session, isOnline]);

  async function loadTripsForUser() {
    if (!isOnline || !supabase) return;
    try {
      const userEmail = (session?.user?.email || '').toLowerCase().trim();
      const userId = session?.user?.id;

      const { data: ownedTrips } = await supabase
        .from('trips')
        .select('*')
        .eq('user_id', userId)
        .order('start_date', { ascending: true });

      let invitedTripIds = [];
      if (userEmail) {
        const { data: travRows } = await supabase
          .from('trip_travelers')
          .select('trip_id, road_access')
          .ilike('email', userEmail)
          .eq('road_access', true);
        invitedTripIds = (travRows || []).map((r) => r.trip_id).filter(Boolean);
      }

      let invitedTrips = [];
      if (invitedTripIds.length > 0) {
        const { data: invData } = await supabase
          .from('trips')
          .select('*')
          .in('id', invitedTripIds)
          .order('start_date', { ascending: true });
        invitedTrips = invData || [];
      }

      const map = new Map();
      [...(ownedTrips || []), ...invitedTrips].forEach((t) => map.set(t.id, t));
      const finalTrips = Array.from(map.values());

      setTrips(finalTrips);
      saveCachedTripsList(finalTrips);

      if (finalTrips.length > 0 && (!selectedTripId || !finalTrips.some((t) => t.id === selectedTripId))) {
        setSelectedTripId(finalTrips[0].id);
      }
    } catch (e) {
      console.warn('Falha ao carregar viagens:', e);
    }
  }

  async function syncTripFromSupabase(tripId) {
    if (!supabase || !tripId) return;
    setSyncing(true);
    try {
      const [stagesRes, travRes] = await Promise.all([
        supabase.from('stages').select('*').eq('trip_id', tripId).order('day_number', { ascending: true }),
        supabase.from('trip_travelers').select('*').eq('trip_id', tripId).order('created_at', { ascending: true }),
      ]);

      const stagesList = stagesRes.data || [];
      const travelersList = travRes.data || [];
      const stageIds = stagesList.map((s) => s.id);
      const wpMap = {};

      if (stageIds.length > 0) {
        const { data: wpsData } = await supabase
          .from('route_waypoints')
          .select('*')
          .in('stage_id', stageIds)
          .order('km_from_start', { ascending: true });

        (wpsData || []).forEach((w) => {
          if (!wpMap[w.stage_id]) wpMap[w.stage_id] = [];
          wpMap[w.stage_id].push(w);
        });
      }

      saveTripBundleOffline(tripId, {
        stages: stagesList,
        waypointsByStage: wpMap,
        travelers: travelersList,
      });
      setStages(stagesList);
      setWaypointsByStage(wpMap);
      setTravelers(travelersList);
    } finally {
      setSyncing(false);
    }
  }

  async function handlePrefetchStageOffline(stage) {
    if (!isOnline) {
      alert('Precisas de ligação Wi-Fi ou 4G/5G para pré-descarregar o mapa da etapa.');
      return;
    }
    const wps = waypointsByStage[stage.id] || [];
    if (wps.length < 2) return;
    setPrefetchProgress((prev) => ({ ...prev, [stage.id]: 5 }));
    try {
      const routeObj = await buildTurnByTurnRouteFromWaypoints(wps, stage);
      const speedCameras = await fetchSpeedCamerasAlongRoute(routeObj.polyline || []);
      const enrichedRouteObj = { ...routeObj, speedCameras };
      saveStageNavRoute(stage.id, enrichedRouteObj);
      setPrefetchProgress((prev) => ({ ...prev, [stage.id]: 20 }));

      await prefetchCorridorTiles(routeObj.polyline || [], (pct) => {
        const mapped = 20 + Math.round(pct * 0.8);
        setPrefetchProgress((prev) => ({ ...prev, [stage.id]: mapped }));
      });

      setPrefetchProgress((prev) => ({ ...prev, [stage.id]: 100 }));
      setTimeout(() => {
        setPrefetchProgress((prev) => {
          const next = { ...prev };
          delete next[stage.id];
          return next;
        });
      }, 2200);
    } catch (err) {
      setPrefetchProgress((prev) => {
        const next = { ...prev };
        delete next[stage.id];
        return next;
      });
      alert('Erro ao preparar etapa offline: ' + err.message);
    }
  }

  async function handleStartStage(stage) {
    const wps = waypointsByStage[stage.id] || [];
    setStartingStageId(stage.id);
    try {
      let routeObj = null;
      if (isOnline) {
        routeObj = await buildTurnByTurnRouteFromWaypoints(wps, stage);
        const speedCameras = await fetchSpeedCamerasAlongRoute(routeObj.polyline || []);
        routeObj = { ...routeObj, speedCameras };
        saveStageNavRoute(stage.id, routeObj);
        prefetchCorridorTiles(routeObj.polyline || []).catch(() => {});
      } else {
        routeObj = loadStageNavRoute(stage.id);
        if (!routeObj) {
          throw new Error('Sem ligação à internet e esta etapa ainda não foi descarregada previamente.');
        }
      }

      setActiveNavStage(stage);
      setActiveNavRoute(routeObj);
    } catch (err) {
      alert('Erro ao iniciar navegação: ' + err.message);
    } finally {
      setStartingStageId(null);
    }
  }

  async function handleLogin(e) {
    e.preventDefault();
    if (!supabase) return;
    setAuthBusy(true);
    setAuthError('');
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw error;
    } catch (err) {
      setAuthError(err.message || 'Falha ao iniciar sessão.');
    } finally {
      setAuthBusy(false);
    }
  }

  function handleSaveConfigSubmit(e) {
    e.preventDefault();
    if (!setupUrl.trim() || !setupKey.trim()) return;
    saveSupabaseConfig(setupUrl, setupKey);
    setConfig(getSupabaseConfig());
  }

  // Perfil do piloto atual para identificação no Pelotão em tempo real
  const userEmailLower = (session?.user?.email || '').toLowerCase().trim();
  const matchedTraveler = travelers.find(
    (t) => (t.email || '').toLowerCase().trim() === userEmailLower
  );
  const currentUserProfile = {
    id: session?.user?.id || userEmailLower || 'rider',
    email: session?.user?.email || '',
    displayName:
      matchedTraveler?.nickname ||
      matchedTraveler?.full_name ||
      (session?.user?.email ? session.user.email.split('@')[0] : 'Piloto'),
    bikeLabel: [matchedTraveler?.bike_model, matchedTraveler?.bike_plate]
      .filter(Boolean)
      .join(' · '),
  };

  if (activeNavStage && activeNavRoute) {
    return (
      <CockpitNavView
        tripId={selectedTripId}
        isOnline={isOnline}
        currentUserProfile={currentUserProfile}
        stage={activeNavStage}
        stageWaypoints={waypointsByStage[activeNavStage.id] || []}
        routeData={activeNavRoute}
        onUpdateRouteData={(newRoute) => setActiveNavRoute(newRoute)}
        voiceEnabled={voiceEnabled}
        onToggleVoice={() => setVoiceEnabled((v) => !v)}
        speedMarginKmh={speedMarginKmh}
        onExitNavigation={() => {
          setActiveNavStage(null);
          setActiveNavRoute(null);
        }}
      />
    );
  }

  if (!config.url || !config.key) {
    return (
      <div className="app-dvh-screen flex items-center justify-center p-4 sm:p-5 safe-x safe-y">
        <form onSubmit={handleSaveConfigSubmit} className="df-card p-6 w-full max-w-md space-y-4">
          <div className="flex items-center gap-3">
            <MotoAtlasRoadLogo size={42} />
            <div>
              <h1 className="text-lg font-extrabold m-0">MotoAtlas Road</h1>
              <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
                Ligação ao projeto Supabase da viagem
              </p>
            </div>
          </div>
          <input
            required
            placeholder="https://xxxxx.supabase.co"
            value={setupUrl}
            onChange={(e) => setSetupUrl(e.target.value)}
            className="df-input w-full px-3.5 py-2.5 text-sm"
          />
          <input
            required
            placeholder="Supabase Anon Public Key"
            value={setupKey}
            onChange={(e) => setSetupKey(e.target.value)}
            className="df-input w-full px-3.5 py-2.5 text-sm"
          />
          <button
            type="submit"
            className="w-full py-3 rounded-xl text-sm font-bold text-white shadow"
            style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
          >
            Guardar Ligação
          </button>
        </form>
      </div>
    );
  }

  if (authLoading) {
    return (
      <div className="app-dvh-screen flex items-center justify-center p-4 text-sm font-semibold">
        ⏳ A iniciar MotoAtlas Road...
      </div>
    );
  }

  if (!session) {
    return (
      <div className="app-dvh-screen flex items-center justify-center p-4 sm:p-5 safe-x safe-y">
        <form onSubmit={handleLogin} className="df-card p-6 w-full max-w-md space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <MotoAtlasRoadLogo size={42} />
              <div>
                <h1 className="text-lg font-extrabold m-0">MotoAtlas Road</h1>
                <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
                  Cockpit Turn-by-Turn &amp; Pelotão GPS
                </p>
              </div>
            </div>
            <span className="df2-version-badge">v{APP_VERSION}</span>
          </div>

          {authError && (
            <div
              className="p-3 rounded-xl text-xs font-semibold"
              style={{ background: 'rgba(229,115,115,0.15)', color: 'var(--red)' }}
            >
              {authError}
            </div>
          )}

          <input
            type="email"
            required
            placeholder="E-mail do piloto"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="df-input w-full px-3.5 py-3 text-sm"
          />
          <input
            type="password"
            required
            placeholder="Palavra-passe"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="df-input w-full px-3.5 py-3 text-sm"
          />

          <button
            type="submit"
            disabled={authBusy}
            className="w-full py-3 rounded-xl text-sm font-bold text-white shadow"
            style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
          >
            {authBusy ? '⏳ A entrar...' : 'Entrar no Cockpit'}
          </button>

          <button
            type="button"
            onClick={() => setShowFreeRideModal(true)}
            className="w-full py-3 rounded-xl text-sm font-extrabold text-white shadow flex items-center justify-center gap-2"
            style={{ background: 'linear-gradient(135deg, #059669, #047857)' }}
          >
            ⚡ Giro Livre Rápido (GPS → Morada)
          </button>

          {showFreeRideModal && (
            <FreeRideModal
              onClose={() => setShowFreeRideModal(false)}
              onStartFreeRide={(stageObj, routeObj) => {
                setShowFreeRideModal(false);
                setActiveNavStage(stageObj);
                setActiveNavRoute(routeObj);
              }}
            />
          )}

          {!config.isFromEnv && (
            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => {
                  clearSupabaseConfig();
                  setConfig(getSupabaseConfig());
                }}
                className="text-xs underline"
                style={{ color: 'var(--muted)' }}
              >
                Alterar servidor Supabase
              </button>
            </div>
          )}
        </form>
      </div>
    );
  }

  return (
    <div className="app-dvh-screen flex flex-col pb-8 safe-bottom">
      <header className="df2-header px-4 py-3.5 sticky top-0 z-30">
        <div className="max-w-lg sm:max-w-xl landscape:max-w-5xl mx-auto space-y-2.5 safe-x">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="df2-brandmark">
                <MotoAtlasRoadLogo size={32} />
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="font-extrabold text-sm text-white">MotoAtlas Road</span>
                  <span
                    className="px-2 py-0.5 rounded-full text-[10px] font-bold"
                    style={
                      isOnline
                        ? { background: 'rgba(102,187,154,0.2)', color: '#86efac' }
                        : { background: 'rgba(230,162,60,0.25)', color: '#fde68a' }
                    }
                  >
                    {isOnline ? '● Online' : '● Offline'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-300">
                  {currentUserProfile.displayName}
                  {currentUserProfile.bikeLabel ? ` · ${currentUserProfile.bikeLabel}` : ''}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!isOnline || syncing || !selectedTripId}
                onClick={() => syncTripFromSupabase(selectedTripId)}
                className="df2-header-btn px-2.5 py-1.5 rounded-xl text-xs font-bold disabled:opacity-45"
                title="Sincronizar etapas"
              >
                {syncing ? '⏳' : '🔄'}
              </button>
              <button
                type="button"
                onClick={() => supabase?.auth.signOut()}
                className="df2-header-btn px-2.5 py-1.5 rounded-xl text-xs font-bold"
              >
                Sair
              </button>
            </div>
          </div>

          {trips.length > 0 && (
            <select
              value={selectedTripId}
              onChange={(e) => setSelectedTripId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl text-xs font-bold bg-white/10 text-white border border-white/20 focus:outline-none"
            >
              {trips.map((t) => (
                <option key={t.id} value={t.id} className="text-slate-900">
                  🏍️ {t.title}
                </option>
              ))}
            </select>
          )}
        </div>
      </header>

      <main className="flex-1 px-4 pt-4 max-w-lg sm:max-w-xl landscape:max-w-5xl mx-auto w-full space-y-3.5 safe-x">
        <button
          type="button"
          onClick={() => setShowFreeRideModal(true)}
          className="w-full p-3.5 rounded-2xl text-left flex items-center justify-between gap-3 shadow-md transition active:scale-[0.99]"
          style={{
            background: 'linear-gradient(135deg, #11253c, #1e466e)',
            border: '1.5px solid rgba(214,186,130,0.45)',
          }}
        >
          <div>
            <div className="text-sm font-black text-white">
              ⚡ Giro Livre — Navegar para Morada ou Mapa
            </div>
            <div className="text-[11.5px] text-sky-200 mt-0.5">
              Usa o teu GPS atual como partida para qualquer destino fora do roteiro
            </div>
          </div>
          <span className="px-3 py-2 rounded-xl text-xs font-black bg-emerald-600 text-white shrink-0">
            🧭 Abrir
          </span>
        </button>

        <div className="df-card p-3.5 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold" style={{ color: 'var(--muted)' }}>
              Alerta excesso:
            </span>
            <select
              value={speedMarginKmh}
              onChange={(e) => setSpeedMarginKmh(Number(e.target.value))}
              className="df-input px-2 py-1 font-bold"
            >
              <option value={0}>Exacto (+0 km/h)</option>
              <option value={3}>+3 km/h</option>
              <option value={5}>+5 km/h</option>
              <option value={10}>+10 km/h</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowOfflineMapsModal(true)}
              className="df-input px-2.5 py-1.5 font-bold flex items-center gap-1"
              style={
                offlineRegionsCount > 0
                  ? { borderColor: '#10b981', color: '#34d399' }
                  : undefined
              }
              title="Carregar ou gerir ficheiros .pmtiles locais no iPhone"
            >
              <span>📦 Mapas Offline</span>
              {offlineRegionsCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-500 text-slate-950 font-black">
                  {offlineRegionsCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowAiConfig((v) => !v)}
              className="df-input px-2.5 py-1.5 font-bold"
              title="Configurar chave Gemini AI (opcional)"
            >
              🤖 {getSavedGeminiKey() ? 'IA Gemini ✓' : 'IA Clima'}
            </button>
            <button
              type="button"
              onClick={() => setVoiceEnabled((v) => !v)}
              className="df-input px-3 py-1.5 font-bold"
            >
              {voiceEnabled ? '🔊 Voz' : '🔇 Mudo'}
            </button>
          </div>
        </div>

        {showAiConfig && (
          <div className="df-card p-3.5 space-y-2 text-xs">
            <div className="font-extrabold">
              🤖 Copiloto IA · Chave Google Gemini (Opcional)
            </div>
            <p className="m-0" style={{ color: 'var(--muted)' }}>
              O clima, temperatura, vento e estado da via funcionam automaticamente sem chave. Se inserires uma chave gratuita do Google AI Studio, os avisos passam a ser sintetizados por IA e podes fazer perguntas em viagem.
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                value={geminiKeyInput}
                onChange={(e) => setGeminiKeyInput(e.target.value)}
                placeholder="AIzaSy..."
                className="df-input flex-1 px-3 py-2 text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  saveGeminiKey(geminiKeyInput);
                  setShowAiConfig(false);
                }}
                className="px-3 py-2 rounded-xl font-extrabold text-white"
                style={{ background: '#059669' }}
              >
                Guardar
              </button>
              {getSavedGeminiKey() && (
                <button
                  type="button"
                  onClick={() => {
                    clearGeminiKey();
                    setGeminiKeyInput('');
                  }}
                  className="px-2.5 py-2 rounded-xl font-bold bg-red-600/80 text-white"
                >
                  Limpar
                </button>
              )}
            </div>
          </div>
        )}

        {stages.length === 0 ? (
          <div className="df-card p-6 text-center space-y-2">
            <div className="text-2xl">🏍️</div>
            <h2 className="text-base font-bold m-0">Sem etapas disponíveis</h2>
            <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
              Cria etapas no MotoAtlas Studio ou confirma que o teu e-mail tem acesso ao <b>Road</b> na Comitiva.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {stages.map((st) => {
            const wps = waypointsByStage[st.id] || [];
            const realStopsCount = wps.filter((w) => !w.is_via_point).length;
            const hasOfflineCache = Boolean(loadStageNavRoute(st.id));
            const isStarting = startingStageId === st.id;

            return (
              <div key={st.id} className="df-card p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider" style={{ color: 'var(--gold)' }}>
                      <span>Dia {st.day_number}</span>
                      {st.stage_date && (
                        <span>
                          ·{' '}
                          {new Date(`${st.stage_date}T00:00:00`).toLocaleDateString('pt-PT', {
                            day: '2-digit',
                            month: 'short',
                          })}
                        </span>
                      )}
                      {hasOfflineCache && (
                        <span className="text-emerald-400">· ✓ Offline pronto</span>
                      )}
                    </div>
                    <h3 className="text-base font-bold m-0 mt-0.5">{st.title}</h3>
                    <div className="text-xs mt-1" style={{ color: 'var(--accent-bright)' }}>
                      {st.origin_name} → {st.destination_name}
                    </div>
                  </div>
                </div>

                <div
                  className="flex items-center justify-between text-xs px-3 py-2 rounded-xl"
                  style={{ background: 'var(--surface-2)' }}
                >
                  <span>
                    🛣️ <b>{st.estimated_distance_km || 0} km</b>
                  </span>
                  <span>
                    📍 <b>{realStopsCount}</b> paragens
                  </span>
                  <span>
                    ⏱️ ~{Math.floor((st.estimated_duration_minutes || 0) / 60)}h
                    {String((st.estimated_duration_minutes || 0) % 60).padStart(2, '0')}m
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isStarting || wps.length < 2}
                    onClick={() => handleStartStage(st)}
                    className="flex-1 py-3.5 rounded-2xl text-sm font-black text-white shadow-lg flex items-center justify-center gap-2 transition active:scale-[0.99] disabled:opacity-50"
                    style={{ background: 'linear-gradient(135deg, #059669, #047857)' }}
                  >
                    {isStarting
                      ? '⏳ A calcular...'
                      : '🧭 Iniciar Etapa'}
                  </button>
                  <button
                    type="button"
                    disabled={!isOnline || wps.length < 2 || prefetchProgress[st.id] != null}
                    onClick={() => handlePrefetchStageOffline(st)}
                    className="df-input px-3.5 py-3.5 rounded-2xl text-xs font-extrabold shrink-0 disabled:opacity-50"
                    title="Pré-descarregar curvas e blocos do mapa para zonas sem rede / túneis"
                  >
                    {prefetchProgress[st.id] != null
                      ? prefetchProgress[st.id] === 100
                        ? '✅ 100%'
                        : `📥 ${prefetchProgress[st.id]}%`
                      : hasOfflineCache
                      ? '🗺️ Atualizar Offline'
                      : '📥 Mapa Offline'}
                  </button>
                </div>
              </div>
            );
          })}
          </div>
        )}
      </main>

      {showFreeRideModal && (
        <FreeRideModal
          onClose={() => setShowFreeRideModal(false)}
          onStartFreeRide={(stageObj, routeObj) => {
            setShowFreeRideModal(false);
            setActiveNavStage(stageObj);
            setActiveNavRoute(routeObj);
          }}
        />
      )}

      {showOfflineMapsModal && (
        <OfflineMapsManagerModal
          onClose={() => setShowOfflineMapsModal(false)}
          onRegionsUpdated={(lista) => setOfflineRegionsCount(lista.length)}
        />
      )}
    </div>
  );
}
