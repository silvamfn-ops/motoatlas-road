import React, { useState, useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import {
  inicializarProtocoloPMTiles,
  construirEstiloVetorialMapLibre,
  isPMTilesOfflineAtivo,
  selecionarArquivoRegiaoParaPosicao,
} from '../utils/offlineVectorMapService';
import ManeuverGlyph from './ManeuverGlyph';
import { getSupabaseClient } from '../lib/supabase';
import { saveSharedParkedMotoPin } from '../utils/offlineStore';
import {
  getSavedGeminiKey,
  fetchLocalWeatherTelemetry,
  fetchRoadSurfaceAndWorks,
  buildSmartRoadAdvisory,
} from '../utils/aiRoadCopilot';
import {
  haversineMeters,
  formatManeuverDistance,
  formatRemainingKm,
  formatEtaTime,
  fetchLocalRoadSpeedLimit,
  minDistanceToPolylineMeters,
  buildTurnByTurnRouteFromWaypoints,
  fetchSpeedCamerasAlongRoute,
} from '../utils/turnByTurnEngine';

const RIDER_COLORS = [
  '#2563eb', // Azul
  '#d97706', // Âmbar / Dourado
  '#9333ea', // Roxo
  '#e11d48', // Carmim
  '#0891b2', // Ciano
  '#65a30d', // Lima
];

function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'MT';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function computeBearingDegrees(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function RadialSpeedArc({ speedKmh = 0, limitKmh = 50, isOver = false, isSunMode = false }) {
  const maxGauge = Math.max(140, limitKmh + 40);
  const ratio = Math.min(1, Math.max(0, speedKmh / maxGauge));
  const nearLimit = !isOver && speedKmh >= limitKmh - 5;
  const strokeColor = isOver ? '#ef4444' : nearLimit ? '#f59e0b' : '#10b981';
  const trackColor = isSunMode ? 'rgba(15, 23, 42, 0.14)' : 'rgba(148, 163, 184, 0.22)';

  // 240-degree arc SVG
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const arcFraction = 240 / 360;
  const totalArcLen = circumference * arcFraction;
  const activeArcLen = totalArcLen * ratio;

  return (
    <div className="relative w-28 h-24 landscape:w-24 landscape:h-20 flex items-center justify-center">
      <svg viewBox="0 0 110 100" className="w-full h-full overflow-visible">
        <defs>
          <filter id="hudSpeedGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <g transform="translate(55, 54) rotate(150)">
          <circle
            r={radius}
            cx="0"
            cy="0"
            fill="none"
            stroke={trackColor}
            strokeWidth="8"
            strokeDasharray={`${totalArcLen} ${circumference}`}
            strokeLinecap="round"
          />
          <circle
            r={radius}
            cx="0"
            cy="0"
            fill="none"
            stroke={strokeColor}
            strokeWidth="8"
            strokeDasharray={`${activeArcLen} ${circumference}`}
            strokeLinecap="round"
            filter="url(#hudSpeedGlow)"
            style={{ transition: 'stroke-dasharray 0.35s ease, stroke 0.3s ease' }}
          />
        </g>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pt-1">
        <div
          className="text-4xl landscape:text-3xl font-black tracking-tight leading-none"
          style={{
            color: isOver ? '#ef4444' : isSunMode ? '#0f172a' : '#ffffff',
            textShadow: isSunMode ? 'none' : `0 0 18px ${strokeColor}55`,
          }}
        >
          {speedKmh}
        </div>
        <div
          className="text-[10px] font-extrabold uppercase tracking-wider mt-0.5"
          style={{ color: isSunMode ? '#475569' : '#94a3b8' }}
        >
          km/h
        </div>
      </div>
    </div>
  );
}

export default function CockpitNavView({
  tripId,
  isOnline = true,
  groupNavEnabled = true,
  currentUserProfile,
  stage,
  stageWaypoints = [],
  routeData,
  onUpdateRouteData,
  onExitNavigation,
  voiceEnabled,
  onToggleVoice,
  speedMarginKmh = 3,
}) {
  const supabase = getSupabaseClient();
  const [viewMode, setViewMode] = useState('cockpit'); // 'cockpit' | 'map'
  const [fullscreenZone, setFullscreenZone] = useState('none'); // 'none' | 'tbt' | 'map'
  const [wazeFollowMode, setWazeFollowMode] = useState(true); // true = Waze Heading-Up 2.5D + look-ahead; false = North-Up 2D overview
  const [mapPerspectiveMode, setMapPerspectiveMode] = useState(() => localStorage.getItem('ma_road_map_perspective') || 'bird_view'); // 'bird_view' | 'carta_militar'
  const [showMapControlsDrawer, setShowMapControlsDrawer] = useState(false);
  const groupMarkersRef = useRef([]);
  const activePmtilesFileRef = useRef(null);
  const [cockpitTheme, setCockpitTheme] = useState(() => localStorage.getItem('ma_road_cockpit_theme') || 'hud'); // 'hud' | 'sun'
  const [mapHeadingDeg, setMapHeadingDeg] = useState(0);
  const lastTapTbtRef = useRef(0);
  const lastTapMapRef = useRef(0);
  const [gpsPos, setGpsPos] = useState(null);
  const [gpsError, setGpsError] = useState('');
  const [simMode, setSimMode] = useState(false);
  const [simStepIndex, setSimStepIndex] = useState(0);

  const [currentSpeedKmh, setCurrentSpeedKmh] = useState(0);
  const [roadSpeedLimit, setRoadSpeedLimit] = useState(null);
  const [currentStepIdx, setCurrentStepIdx] = useState(0);

  // Estado de Rede / Modo Túnel & Relógio de Frescura GPS (1s)
  const [isNetworkOnline, setIsNetworkOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Pelotão / Grupo em Tempo Real (Supabase Realtime Presence + Broadcast SOS/Parking)
  const [shareGroupLive, setShareGroupLive] = useState(true);
  const [groupRiders, setGroupRiders] = useState([]);
  const [realtimeStatus, setRealtimeStatus] = useState('connecting');

  // Alertas SOS / Avaria & Pino de Estacionamento Partilhado
  const [showSosModal, setShowSosModal] = useState(false);
  const [incomingSosAlert, setIncomingSosAlert] = useState(null);
  const [parkedConfirmToast, setParkedConfirmToast] = useState('');

  const lastSpokenStepIdRef = useRef('');
  const announcedCameraIdsRef = useRef(new Set());
  const [routeCameras, setRouteCameras] = useState(() =>
    Array.isArray(routeData?.speedCameras) ? routeData.speedCameras : []
  );
  const wakeLockRef = useRef(null);
  const mapElRef = useRef(null);
  const mapInstRef = useRef(null);
  const motoMarkerRef = useRef(null);
  const groupLayerRef = useRef(null);
  const channelRef = useRef(null);
  const lastBroadcastAtRef = useRef(0);
  const lastRerouteAtRef = useRef(0);
  const [rerouting, setRerouting] = useState(false);
  const [offRouteMeters, setOffRouteMeters] = useState(0);
  const [detourBannerDismissedAt, setDetourBannerDismissedAt] = useState(0);

  // Copiloto IA (Clima, Temperatura, Vento & Estado da Via)
  const [weatherData, setWeatherData] = useState(null);
  const [roadSurfaceData, setRoadSurfaceData] = useState(null);
  const [aiAdvisory, setAiAdvisory] = useState(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [showAiDrawer, setShowAiDrawer] = useState(false);
  const [aiQuestion, setAiQuestion] = useState('');
  const lastAiCheckAtRef = useRef(0);
  const lastSpokenAdvisoryRef = useRef('');

  const steps = routeData?.steps || [];
  const stopsProgress = routeData?.stopsProgress || [];
  const totalDist = routeData?.totalDistanceMeters || 0;
  const totalDur = routeData?.totalDurationSeconds || 0;

  const myKey = currentUserProfile?.id || currentUserProfile?.email || 'local-rider';
  const myDisplayName = currentUserProfile?.displayName || 'Piloto';
  const myBikeLabel = currentUserProfile?.bikeLabel || '';

  useEffect(() => {
    const onOn = () => setIsNetworkOnline(true);
    const onOff = () => setIsNetworkOnline(false);
    window.addEventListener('online', onOn);
    window.addEventListener('offline', onOff);
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => {
      window.removeEventListener('online', onOn);
      window.removeEventListener('offline', onOff);
      clearInterval(timer);
    };
  }, []);

  function handleToggleFullscreenTbt() {
    setFullscreenZone((prev) => (prev === 'tbt' ? 'none' : 'tbt'));
  }

  function handleToggleFullscreenMap() {
    if (viewMode !== 'map') {
      setViewMode('map');
      setFullscreenZone('map');
    } else {
      setFullscreenZone((prev) => (prev === 'map' ? 'none' : 'map'));
    }
  }

  function handleTouchTapTbt() {
    const now = Date.now();
    if (now - lastTapTbtRef.current < 320) {
      lastTapTbtRef.current = 0;
      handleToggleFullscreenTbt();
    } else {
      lastTapTbtRef.current = now;
    }
  }

  function handleTouchTapMap() {
    const now = Date.now();
    if (now - lastTapMapRef.current < 320) {
      lastTapMapRef.current = 0;
      handleToggleFullscreenMap();
    } else {
      lastTapMapRef.current = now;
    }
  }

  // Manter ecrã do iPhone sempre ligado durante a condução
  useEffect(() => {
    let active = true;
    async function requestWakeLock() {
      try {
        if ('wakeLock' in navigator && active) {
          wakeLockRef.current = await navigator.wakeLock.request('screen');
        }
      } catch {
        // Ignora se o navegador não permitir
      }
    }
    requestWakeLock();
    return () => {
      active = false;
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
      }
    };
  }, []);

  // Leitura contínua de GPS de alta precisão
  useEffect(() => {
    if (simMode) return;
    if (!navigator.geolocation) {
      setGpsError('Sensor GPS não disponível neste dispositivo.');
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsError('');
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        const rawSpeedMs = pos.coords.speed;
        const kmh =
          typeof rawSpeedMs === 'number' && !isNaN(rawSpeedMs) && rawSpeedMs >= 0
            ? Math.round(rawSpeedMs * 3.6)
            : 0;

        setGpsPos({
          lat,
          lon,
          heading: pos.coords.heading,
          accuracy: Math.round(pos.coords.accuracy || 0),
        });
        setCurrentSpeedKmh(kmh);
      },
      (err) => {
        setGpsError(err.message || 'Sem sinal GPS');
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1000,
        timeout: 10000,
      }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [simMode]);

  // Modo Simulador
  useEffect(() => {
    if (!simMode || steps.length === 0) return;
    const idx = Math.min(simStepIndex, steps.length - 1);
    const st = steps[idx];
    const nxt = steps[Math.min(idx + 1, steps.length - 1)];
    if (st) {
      const simBearing =
        nxt && (nxt.lat !== st.lat || nxt.lon !== st.lon)
          ? computeBearingDegrees(st.lat, st.lon, nxt.lat, nxt.lon)
          : 0;
      setGpsPos({ lat: st.lat, lon: st.lon, heading: simBearing, accuracy: 5 });
      setCurrentSpeedKmh(st.fallbackSpeedLimit === 120 ? 118 : 64);
    }
  }, [simMode, simStepIndex, steps]);

  // Subscrição ao Canal Supabase Realtime Presence do Pelotão (apenas se Navegação em Grupo ativa)
  useEffect(() => {
    if (!groupNavEnabled || !supabase || !tripId) {
      setRealtimeStatus('offline');
      setGroupRiders([]);
      return;
    }

    const channelName = `motoatlas-pelotao-${tripId}`;
    const channel = supabase.channel(channelName, {
      config: {
        presence: {
          key: myKey,
        },
      },
    });

    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState();
        const others = [];
        Object.entries(state).forEach(([presenceKey, metas]) => {
          if (presenceKey === myKey) return;
          const latest = Array.isArray(metas) && metas.length > 0 ? metas[metas.length - 1] : null;
          if (
            latest &&
            latest.sharing !== false &&
            typeof latest.lat === 'number' &&
            typeof latest.lon === 'number'
          ) {
            others.push({
              key: presenceKey,
              displayName: latest.displayName || 'Companheiro',
              bikeLabel: latest.bikeLabel || '',
              lat: latest.lat,
              lon: latest.lon,
              speedKmh: latest.speedKmh ?? 0,
              stageDay: latest.stageDay || null,
              updatedAt: latest.updatedAt || new Date().toISOString(),
            });
          }
        });
        setGroupRiders(others);
      })
      .on('broadcast', { event: 'sos_alert' }, ({ payload }) => {
        if (!payload || payload.senderKey === myKey) return;
        setIncomingSosAlert(payload);
        if (voiceEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(
            `Alerta do pelotão! ${payload.senderName} assinalou ${payload.reasonLabel}.`
          );
          utter.lang = 'pt-PT';
          utter.rate = 1.02;
          window.speechSynthesis.speak(utter);
        }
      })
      .on('broadcast', { event: 'moto_parked' }, ({ payload }) => {
        if (!payload || !tripId) return;
        saveSharedParkedMotoPin(tripId, payload.pin);
        if (payload.senderKey !== myKey) {
          setParkedConfirmToast(`🅿️ ${payload.senderName} marcou o estacionamento das motas!`);
          setTimeout(() => setParkedConfirmToast(''), 5000);
        }
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRealtimeStatus('connected');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setRealtimeStatus('offline');
        }
      });

    channelRef.current = channel;

    return () => {
      channel.untrack().catch(() => {});
      supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [groupNavEnabled, supabase, tripId, myKey]);

  // Publica a posição atual da mota no canal do pelotão
  useEffect(() => {
    const channel = channelRef.current;
    if (!channel || realtimeStatus !== 'connected') return;

    if (!groupNavEnabled || !shareGroupLive) {
      channel.untrack().catch(() => {});
      return;
    }

    if (!gpsPos || typeof gpsPos.lat !== 'number') return;

    const now = Date.now();
    if (now - lastBroadcastAtRef.current < 5500) return;
    lastBroadcastAtRef.current = now;

    channel
      .track({
        sharing: true,
        displayName: myDisplayName,
        bikeLabel: myBikeLabel,
        lat: gpsPos.lat,
        lon: gpsPos.lon,
        speedKmh: currentSpeedKmh,
        stageDay: stage?.day_number || null,
        updatedAt: new Date().toISOString(),
      })
      .catch(() => {});
  }, [gpsPos?.lat, gpsPos?.lon, currentSpeedKmh, groupNavEnabled, shareGroupLive, realtimeStatus, myDisplayName, myBikeLabel, stage?.day_number]);

  // Determina qual o passo Turn-by-Turn ativo com base na posição GPS
  useEffect(() => {
    if (!gpsPos || steps.length === 0) return;

    if (simMode) {
      setCurrentStepIdx(Math.min(simStepIndex, steps.length - 1));
      return;
    }

    let bestIdx = currentStepIdx;
    let bestDist = Infinity;
    const startSearch = Math.max(0, currentStepIdx - 1);
    const endSearch = Math.min(steps.length - 1, currentStepIdx + 8);

    for (let i = startSearch; i <= endSearch; i++) {
      const d = haversineMeters(gpsPos.lat, gpsPos.lon, steps[i].lat, steps[i].lon);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    if (bestDist < 28 && bestIdx + 1 < steps.length) {
      setCurrentStepIdx(bestIdx + 1);
    } else {
      setCurrentStepIdx(bestIdx);
    }
  }, [gpsPos, steps, simMode, simStepIndex]);


  async function handleRecalculatePlannedStageDetour(isManualTrigger = false) {
    if (!gpsPos || typeof gpsPos.lat !== 'number' || rerouting) return;
    if (!isNetworkOnline) {
      if (isManualTrigger) {
        alert('Sem ligação à internet para recalcular o desvio. Continua a seguir o traçado offline.');
      }
      return;
    }

    const orderedWps =
      Array.isArray(stageWaypoints) && stageWaypoints.length >= 2
        ? stageWaypoints
        : stopsProgress;

    if (!orderedWps || orderedWps.length < 2) return;

    let nextTargetIdx = orderedWps.length - 1;
    for (let i = 1; i < orderedWps.length; i++) {
      const wp = orderedWps[i];
      const distToWp = haversineMeters(gpsPos.lat, gpsPos.lon, Number(wp.latitude), Number(wp.longitude));
      const stopProg = stopsProgress.find((sp) => sp.id === wp.id);
      const isAheadByProgress = stopProg ? stopProg.cumulativeDistMeters > coveredMeters + 120 : true;
      if (distToWp > 120 && isAheadByProgress) {
        nextTargetIdx = i;
        break;
      }
    }

    const remainingWps = orderedWps.slice(nextTargetIdx);
    if (remainingWps.length === 0) return;

    const newWaypointChain = [
      {
        id: 'detour-current-gps',
        name: 'Posição Atual (Desvio)',
        latitude: gpsPos.lat,
        longitude: gpsPos.lon,
        is_via_point: false,
      },
      ...remainingWps,
    ];

    setRerouting(true);
    try {
      const newRoute = await buildTurnByTurnRouteFromWaypoints(newWaypointChain, stage);
      if (typeof onUpdateRouteData === 'function') {
        onUpdateRouteData(newRoute);
        setCurrentStepIdx(0);
        setOffRouteMeters(0);
        setDetourBannerDismissedAt(Date.now());
        if (voiceEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
          const targetName = remainingWps[0]?.name || 'próximo ponto';
          const utter = new SpeechSynthesisUtterance(
            `Desvio recalculado em direção a ${targetName}, mantendo o restante roteiro.`
          );
          utter.lang = 'pt-PT';
          utter.rate = 1.02;
          window.speechSynthesis.speak(utter);
        }
      }
    } catch (err) {
      if (isManualTrigger) {
        alert('Não foi possível calcular o desvio: ' + err.message);
      }
    } finally {
      setRerouting(false);
    }
  }

  // Recálculo automático em Giro Livre (> 65m) ou monitorização de desvio grave (> 350m) em Etapa Planeada
  useEffect(() => {
    if (!gpsPos || simMode || rerouting) {
      return;
    }
    const poly = routeData?.polyline || [];
    if (poly.length < 2) return;

    const offTrackMeters = Math.round(minDistanceToPolylineMeters(gpsPos.lat, gpsPos.lon, poly));
    setOffRouteMeters(offTrackMeters);

    const now = Date.now();
    if (stage?.isFreeRide && stage?.freeRideDestination) {
      if (offTrackMeters > 65 && now - lastRerouteAtRef.current > 12000) {
        lastRerouteAtRef.current = now;
        setRerouting(true);
        const dest = stage.freeRideDestination;
        buildTurnByTurnRouteFromWaypoints(
          [
            { id: 're-origin', name: 'Posição Atual', latitude: gpsPos.lat, longitude: gpsPos.lon },
            { id: 're-dest', name: dest.name, latitude: dest.lat, longitude: dest.lon },
          ],
          stage
        )
          .then((newRoute) => {
            if (typeof onUpdateRouteData === 'function') {
              onUpdateRouteData(newRoute);
              setCurrentStepIdx(0);
              setOffRouteMeters(0);
            }
          })
          .catch(() => {})
          .finally(() => setRerouting(false));
      }
    }
  }, [gpsPos?.lat, gpsPos?.lon, stage?.isFreeRide, simMode, routeData]);

  // Consulta o limite de velocidade da estrada atual
  useEffect(() => {
    if (!gpsPos) return;
    let cancelled = false;
    fetchLocalRoadSpeedLimit(gpsPos.lat, gpsPos.lon).then((osmLimit) => {
      if (!cancelled) {
        setRoadSpeedLimit(osmLimit);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [gpsPos?.lat, gpsPos?.lon]);

  const activeStep = steps[currentStepIdx] || steps[0] || null;
  const nextStep = steps[currentStepIdx + 1] || null;

  const distToManeuverMeters =
    gpsPos && activeStep
      ? Math.max(0, Math.round(haversineMeters(gpsPos.lat, gpsPos.lon, activeStep.lat, activeStep.lon)))
      : activeStep?.distance || 0;

  const coveredMeters = activeStep
    ? Math.max(0, Math.min(totalDist, activeStep.cumulativeDistEnd - distToManeuverMeters))
    : 0;
  const remainingTotalMeters = Math.max(0, totalDist - coveredMeters);
  const progressPercent =
    totalDist > 0 ? Math.min(100, Math.max(0, Math.round((coveredMeters / totalDist) * 100))) : 0;

  const avgSpeedMs = totalDur > 0 ? totalDist / totalDur : 18;
  const liveOrRouteSpeedMs = currentSpeedKmh >= 20 ? currentSpeedKmh / 3.6 : avgSpeedMs;
  const remainingTotalSeconds =
    liveOrRouteSpeedMs > 0 ? Math.round(remainingTotalMeters / liveOrRouteSpeedMs) : 0;
  const etaFinalStr = formatEtaTime(remainingTotalSeconds);

  const nextRealStop =
    stopsProgress.find(
      (st, idx) => idx > 0 && !st.is_via_point && st.cumulativeDistMeters > coveredMeters + 80
    ) ||
    stopsProgress[stopsProgress.length - 1] ||
    null;

  const distToNextStopMeters = nextRealStop
    ? Math.max(0, nextRealStop.cumulativeDistMeters - coveredMeters)
    : remainingTotalMeters;

  const secsToNextStop =
    liveOrRouteSpeedMs > 0 ? Math.round(distToNextStopMeters / liveOrRouteSpeedMs) : 0;
  const etaNextStopStr = formatEtaTime(secsToNextStop);


  useEffect(() => {
    if (Array.isArray(routeData?.speedCameras) && routeData.speedCameras.length > 0) {
      setRouteCameras(routeData.speedCameras);
      return;
    }
    const poly = routeData?.polyline || [];
    if (!isNetworkOnline || poly.length < 2) return;
    let cancelled = false;
    fetchSpeedCamerasAlongRoute(poly)
      .then((cams) => {
        if (!cancelled && Array.isArray(cams)) {
          setRouteCameras(cams);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [routeData, isNetworkOnline]);

  const effectiveSpeedLimit = roadSpeedLimit || activeStep?.fallbackSpeedLimit || 50;
  const isOverSpeedLimit = currentSpeedKmh > effectiveSpeedLimit + speedMarginKmh;

  const nearbyRadar = (() => {
    if (!gpsPos || typeof gpsPos.lat !== 'number' || !Array.isArray(routeCameras) || routeCameras.length === 0) {
      return null;
    }
    let closest = null;
    for (const cam of routeCameras) {
      const d = Math.round(haversineMeters(gpsPos.lat, gpsPos.lon, cam.lat, cam.lon));
      if (d <= 550 && (!closest || d < closest.distanceMeters)) {
        closest = { ...cam, distanceMeters: d };
      }
    }
    return closest;
  })();

  useEffect(() => {
    if (!nearbyRadar || !voiceEnabled) return;
    if (announcedCameraIdsRef.current.has(nearbyRadar.id)) return;
    announcedCameraIdsRef.current.add(nearbyRadar.id);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const distText = formatManeuverDistance(nearbyRadar.distanceMeters);
      const limitText = nearbyRadar.limitKmh ? `, limite ${nearbyRadar.limitKmh}` : '';
      const utter = new SpeechSynthesisUtterance(`Radar à frente a ${distText}${limitText}.`);
      utter.lang = 'pt-PT';
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
    }
  }, [nearbyRadar?.id, nearbyRadar?.distanceMeters, nearbyRadar?.limitKmh, voiceEnabled]);


  const ridersWithDistance = groupRiders
    .map((r, idx) => {
      const updatedMs = r.updatedAt ? new Date(r.updatedAt).getTime() : nowTick;
      const ageSec = Math.max(0, Math.round((nowTick - updatedMs) / 1000));
      const isStale = ageSec > 60;
      return {
        ...r,
        ageSec,
        isStale,
        freshnessText: ageSec < 60 ? `há ${ageSec}s` : `há ${Math.floor(ageSec / 60)}m`,
        color: isStale ? '#64748b' : RIDER_COLORS[idx % RIDER_COLORS.length],
        distanceMeters:
          gpsPos && typeof gpsPos.lat === 'number'
            ? Math.round(haversineMeters(gpsPos.lat, gpsPos.lon, r.lat, r.lon))
            : null,
      };
    })
    .sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0));

  const farthestRider =
    ridersWithDistance.length > 0 ? ridersWithDistance[ridersWithDistance.length - 1] : null;


  // Atualização periódica de Clima, Temperatura, Vento e Estado da Via (a cada 8 minutos)
  async function runCopilotEnvironmentScan(forceSpeak = false, customQuestion = '') {
    if (!gpsPos || typeof gpsPos.lat !== 'number' || aiLoading) return;
    setAiLoading(true);
    try {
      const [wRes, rRes] = await Promise.all([
        fetchLocalWeatherTelemetry(gpsPos.lat, gpsPos.lon).catch(() => weatherData),
        fetchRoadSurfaceAndWorks(gpsPos.lat, gpsPos.lon).catch(() => roadSurfaceData),
      ]);
      if (wRes) setWeatherData(wRes);
      if (rRes) setRoadSurfaceData(rRes);

      const adv = await buildSmartRoadAdvisory({
        weather: wRes || weatherData,
        roadInfo: rRes || roadSurfaceData,
        currentSpeedKmh,
        nextManeuverText: activeStep ? `${activeStep.shortAction} ${activeStep.roadName || ''}` : '',
        customUserQuestion: customQuestion,
        apiKey: getSavedGeminiKey(),
      });
      setAiAdvisory(adv);

      // Fala no capacete se for pedido pelo piloto ou se surgiu um alerta novo de risco médio/alto
      if (
        voiceEnabled &&
        adv?.summaryText &&
        typeof window !== 'undefined' &&
        'speechSynthesis' in window
      ) {
        const isImportantAlert = adv.riskLevel !== 'ok' && lastSpokenAdvisoryRef.current !== adv.summaryText;
        if (forceSpeak || isImportantAlert) {
          lastSpokenAdvisoryRef.current = adv.summaryText;
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(adv.summaryText);
          utter.lang = 'pt-PT';
          utter.rate = 1.02;
          window.speechSynthesis.speak(utter);
        }
      }
    } finally {
      setAiLoading(false);
    }
  }

  useEffect(() => {
    if (!gpsPos || typeof gpsPos.lat !== 'number') return;
    const now = Date.now();
    if (now - lastAiCheckAtRef.current < 480000) return; // 8 minutos
    lastAiCheckAtRef.current = now;
    runCopilotEnvironmentScan(false, '');
  }, [gpsPos?.lat, gpsPos?.lon]);

  // Anúncio por Voz PT-PT
  useEffect(() => {
    if (!voiceEnabled || !activeStep) return;
    if (lastSpokenStepIdRef.current === activeStep.id) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    lastSpokenStepIdRef.current = activeStep.id;
    window.speechSynthesis.cancel();
    const distPhrase =
      distToManeuverMeters > 40 ? `A ${rerouting ? '🔄 A recalcular...' : formatManeuverDistance(distToManeuverMeters)}, ` : '';
    const roadPhrase = activeStep.roadName ? ` para ${activeStep.roadName}` : '';
    const utter = new SpeechSynthesisUtterance(
      `${distPhrase}${activeStep.shortAction}${roadPhrase}.`
    );
    utter.lang = 'pt-PT';
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  }, [activeStep?.id, voiceEnabled]);

  // Atualiza rumo (heading) suavizado para orientação Waze Heading-Up
  useEffect(() => {
    if (!gpsPos) return;
    let targetHeading = null;
    if (typeof gpsPos.heading === 'number' && !isNaN(gpsPos.heading) && (currentSpeedKmh >= 6 || simMode)) {
      targetHeading = gpsPos.heading;
    } else if (activeStep && (activeStep.lat !== gpsPos.lat || activeStep.lon !== gpsPos.lon)) {
      targetHeading = computeBearingDegrees(gpsPos.lat, gpsPos.lon, activeStep.lat, activeStep.lon);
    }
    if (targetHeading != null && !isNaN(targetHeading)) {
      setMapHeadingDeg(Math.round(targetHeading));
    }
  }, [gpsPos?.lat, gpsPos?.lon, gpsPos?.heading, currentSpeedKmh, simMode, activeStep?.id]);

  // Persistência da perspetiva do mapa vetorial (Bird View 3D vs Carta Militar)
  useEffect(() => {
    localStorage.setItem('ma_road_map_perspective', mapPerspectiveMode);
  }, [mapPerspectiveMode]);

  // Inicialização do Mapa Vetorial MapLibre GL + PMTiles Offline + Carta Militar
  useEffect(() => {
    if (viewMode !== 'map' || !mapElRef.current) return;

    let cancelled = false;
    let resizeHandler = null;

    async function initVectorCockpitMap() {
      await inicializarProtocoloPMTiles(maplibregl);
      if (cancelled || !mapElRef.current) return;

      if (mapInstRef.current) {
        mapInstRef.current.remove();
        mapInstRef.current = null;
      }
      groupMarkersRef.current = [];

      const poly = routeData?.polyline || [];
      const initialLat = gpsPos?.lat ?? poly[0]?.[0] ?? 38.7223;
      const initialLon = gpsPos?.lon ?? poly[0]?.[1] ?? -9.1393;

      const usarOffline = isPMTilesOfflineAtivo();
      const arquivoRegiao = usarOffline
        ? selecionarArquivoRegiaoParaPosicao(initialLat, initialLon)
        : 'iberia.pmtiles';
      activePmtilesFileRef.current = arquivoRegiao;

      const isCartaMilitar = mapPerspectiveMode === 'carta_militar';
      const modoClaro = cockpitTheme === 'sun';
      const style = construirEstiloVetorialMapLibre(
        modoClaro,
        usarOffline,
        arquivoRegiao || 'iberia.pmtiles',
        !isCartaMilitar,
        isCartaMilitar ? 'carta_militar' : modoClaro ? 'dia' : 'noite',
        mapPerspectiveMode
      );

      const map = new maplibregl.Map({
        container: mapElRef.current,
        style,
        center: [initialLon, initialLat],
        zoom: 16,
        pitch: isCartaMilitar ? 0 : wazeFollowMode ? 52 : 0,
        bearing: wazeFollowMode ? mapHeadingDeg : 0,
        attributionControl: false,
        doubleClickZoom: false, // Reservado para duplo toque em ecrã inteiro
      });

      map.on('load', () => {
        if (cancelled) return;

        // Traçado luminoso da etapa (GeoJSON LineString em 3 camadas néon)
        if (poly.length >= 2) {
          const coordsLngLat = poly.map(([lat, lon]) => [lon, lat]);
          map.addSource('stage-route-src', {
            type: 'geojson',
            data: {
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: coordsLngLat,
              },
            },
          });

          map.addLayer({
            id: 'stage-route-glow',
            type: 'line',
            source: 'stage-route-src',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': isCartaMilitar ? '#b45309' : '#0284c7',
              'line-width': 15,
              'line-opacity': 0.3,
            },
          });

          map.addLayer({
            id: 'stage-route-mid',
            type: 'line',
            source: 'stage-route-src',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': isCartaMilitar ? '#ea580c' : '#0ea5e9',
              'line-width': 8,
              'line-opacity': 0.82,
            },
          });

          map.addLayer({
            id: 'stage-route-core',
            type: 'line',
            source: 'stage-route-src',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': isCartaMilitar ? '#fef08a' : '#67e8f9',
              'line-width': 3.5,
              'line-opacity': 0.98,
            },
          });
        }

        // Paragens numeradas do roteiro
        stopsProgress.forEach((st, idx) => {
          if (st.is_via_point) return;
          const pinEl = document.createElement('div');
          pinEl.innerHTML = `<div style="width:26px;height:26px;border-radius:999px;background:#1E466E;color:#fff;border:2px solid #fff;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;box-shadow:0 2px 6px rgba(0,0,0,0.45);">${idx + 1}</div>`;
          new maplibregl.Marker({ element: pinEl })
            .setLngLat([st.longitude, st.latitude])
            .setPopup(new maplibregl.Popup({ offset: 14 }).setHTML(`<b>${st.name}</b>`))
            .addTo(map);
        });

        // Cursor vetorial direcional da própria mota
        const motoEl = document.createElement('div');
        motoEl.innerHTML = `<div class="waze-nav-cursor" style="width:42px;height:42px;display:flex;align-items:center;justify-content:center;">
          <svg viewBox="0 0 48 48" width="42" height="42">
            <circle cx="24" cy="24" r="20" fill="rgba(16,185,129,0.24)" />
            <path d="M24 6 L39 39 L24 32 L9 39 Z" fill="#10b981" stroke="#ffffff" stroke-width="3" stroke-linejoin="round" />
          </svg>
        </div>`;

        motoMarkerRef.current = new maplibregl.Marker({
          element: motoEl,
          rotationAlignment: 'map',
          pitchAlignment: 'map',
        })
          .setLngLat([initialLon, initialLat])
          .setRotation(mapHeadingDeg)
          .addTo(map);
      });

      mapInstRef.current = map;

      resizeHandler = () => {
        setTimeout(() => {
          mapInstRef.current?.resize();
        }, 150);
      };
      window.addEventListener('resize', resizeHandler);
      window.addEventListener('orientationchange', resizeHandler);
      resizeHandler();
    }

    initVectorCockpitMap();

    return () => {
      cancelled = true;
      if (resizeHandler) {
        window.removeEventListener('resize', resizeHandler);
        window.removeEventListener('orientationchange', resizeHandler);
      }
      groupMarkersRef.current.forEach((m) => m.remove());
      groupMarkersRef.current = [];
      if (mapInstRef.current) {
        mapInstRef.current.remove();
        mapInstRef.current = null;
      }
      motoMarkerRef.current = null;
    };
  }, [viewMode, routeData, cockpitTheme, mapPerspectiveMode]);

  // Recalcula viewport WebGL sempre que entra ou sai de Ecrã Inteiro
  useEffect(() => {
    if (viewMode === 'map' && mapInstRef.current) {
      const t = setTimeout(() => {
        mapInstRef.current?.resize();
      }, 160);
      return () => clearTimeout(t);
    }
  }, [fullscreenZone, viewMode]);

  // Câmara nativa 2.5D MapLibre GL: pitch, bearing, zoom adaptativo e look-ahead
  useEffect(() => {
    if (viewMode !== 'map' || !mapInstRef.current || !gpsPos) return;
    const map = mapInstRef.current;

    if (motoMarkerRef.current) {
      motoMarkerRef.current.setLngLat([gpsPos.lon, gpsPos.lat]);
      if (typeof motoMarkerRef.current.setRotation === 'function') {
        motoMarkerRef.current.setRotation(mapHeadingDeg);
      }
    }

    const isCartaMilitar = mapPerspectiveMode === 'carta_militar';

    if (!wazeFollowMode) {
      map.easeTo({
        center: [gpsPos.lon, gpsPos.lat],
        bearing: 0,
        pitch: 0,
        duration: 450,
      });
      return;
    }

    let targetZoom = 16;
    if (currentSpeedKmh >= 105) targetZoom = 14.2;
    else if (currentSpeedKmh >= 75) targetZoom = 15.1;
    else if (currentSpeedKmh >= 40) targetZoom = 16;
    else targetZoom = 16.8;

    const lookAheadMeters = currentSpeedKmh >= 85 ? 360 : currentSpeedKmh >= 45 ? 210 : 110;
    const rad = (mapHeadingDeg * Math.PI) / 180;
    const dLat = (lookAheadMeters * Math.cos(rad)) / 111320;
    const dLon =
      (lookAheadMeters * Math.sin(rad)) /
      (111320 * Math.max(0.2, Math.cos((gpsPos.lat * Math.PI) / 180)));

    map.easeTo({
      center: [gpsPos.lon + dLon, gpsPos.lat + dLat],
      zoom: targetZoom,
      bearing: mapHeadingDeg,
      pitch: isCartaMilitar ? 0 : 52,
      duration: 550,
    });
  }, [gpsPos?.lat, gpsPos?.lon, currentSpeedKmh, mapHeadingDeg, wazeFollowMode, viewMode, mapPerspectiveMode]);

  // Marcadores do Pelotão em tempo real no mapa vetorial
  useEffect(() => {
    if (viewMode !== 'map' || !mapInstRef.current) return;
    const map = mapInstRef.current;

    groupMarkersRef.current.forEach((m) => m.remove());
    groupMarkersRef.current = [];

    if (!groupNavEnabled) return;

    ridersWithDistance.forEach((rider) => {
      const initials = getInitials(rider.displayName);
      const distLabel =
        rider.distanceMeters != null ? formatRemainingKm(rider.distanceMeters) : '';

      const riderEl = document.createElement('div');
      riderEl.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;opacity:${
        rider.isStale ? '0.68' : '1'
      };">
        <div style="width:32px;height:32px;border-radius:999px;background:${rider.color};color:#fff;border:${
        rider.isStale ? '2px dashed #fbbf24' : '2.5px solid #fff'
      };display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:900;box-shadow:0 3px 10px rgba(0,0,0,0.45);">${initials}</div>
        <div style="margin-top:2px;background:rgba(9,18,29,0.92);color:${
          rider.isStale ? '#fcd34d' : '#fff'
        };padding:1px 5px;border-radius:6px;font-size:9.5px;font-weight:800;white-space:nowrap;border:1px solid rgba(255,255,255,0.2);">${
        rider.displayName.split(' ')[0]
      } · ${rider.speedKmh}km/h · ${rider.freshnessText}</div>
      </div>`;

      const marker = new maplibregl.Marker({ element: riderEl })
        .setLngLat([rider.lon, rider.lat])
        .setPopup(
          new maplibregl.Popup({ offset: 16 }).setHTML(
            `<div style="font-size:12px;color:#0f172a;">
              <b>🏍️ ${rider.displayName}</b>
              ${rider.bikeLabel ? `<br/><span style="color:#475569;">${rider.bikeLabel}</span>` : ''}
              <br/>Velocidade: <b>${rider.speedKmh} km/h</b>
              <br/>Sinal GPS: <b style="color:${rider.isStale ? '#d97706' : '#059669'};">${rider.freshnessText}${
              rider.isStale ? ' (sem rede)' : ''
            }</b>
              ${distLabel ? `<br/>Distância a ti: <b>${distLabel}</b>` : ''}
            </div>`
          )
        )
        .addTo(map);

      groupMarkersRef.current.push(marker);
    });
  }, [ridersWithDistance, viewMode, groupNavEnabled]);

  async function handleSendSosBroadcast(reasonCode, reasonLabel) {
    setShowSosModal(false);
    const pos = gpsPos || (steps[0] ? { lat: steps[0].lat, lon: steps[0].lon } : null);
    if (!pos) {
      alert('Sem coordenadas GPS disponíveis para enviar o alerta.');
      return;
    }
    const payload = {
      id: `${Date.now()}`,
      senderKey: myKey,
      senderName: myDisplayName,
      bikeLabel: myBikeLabel,
      reasonCode,
      reasonLabel,
      lat: pos.lat,
      lon: pos.lon,
      sentAt: new Date().toISOString(),
    };
    if (channelRef.current && realtimeStatus === 'connected') {
      await channelRef.current.send({
        type: 'broadcast',
        event: 'sos_alert',
        payload,
      });
    }
    setParkedConfirmToast(`🆘 Alerta "${reasonLabel}" enviado ao pelotão!`);
    setTimeout(() => setParkedConfirmToast(''), 4500);
  }

  async function handleParkMotoAndShare() {
    const pos = gpsPos || (steps[steps.length - 1] ? { lat: steps[steps.length - 1].lat, lon: steps[steps.length - 1].lon } : null);
    if (!pos) {
      alert('Sem sinal GPS atual para marcar o estacionamento.');
      return;
    }
    const nowIso = new Date().toISOString();
    const pinObj = {
      label: stage?.destination_name
        ? `Motas Estacionadas — ${stage.destination_name}`
        : `Motas Estacionadas — ${stage?.title || 'Paragem'}`,
      latitude: Number(pos.lat),
      longitude: Number(pos.lon),
      accuracy: pos.accuracy ? Math.round(pos.accuracy) : null,
      note: `Marcado via MotoAtlas Road por ${myDisplayName}${myBikeLabel ? ` (${myBikeLabel})` : ''}`,
      photo: '',
      savedAt: nowIso,
      updatedBy: myDisplayName,
      sourceApp: 'road',
      stageId: stage?.id && !stage?.isFreeRide ? stage.id : null,
      isPlanned: false,
    };

    // 1. Cache local imediata
    if (tripId) {
      saveSharedParkedMotoPin(tripId, pinObj);
    }

    // 2. Persistência na tabela partilhada trip_parked_vehicles (sincroniza com MotoAtlas Tour v1.2.2+)
    let dbSynced = false;
    if (supabase && tripId && isOnline && isNetworkOnline) {
      try {
        const { error } = await supabase.from('trip_parked_vehicles').upsert(
          {
            trip_id: tripId,
            stage_id: pinObj.stageId,
            latitude: pinObj.latitude,
            longitude: pinObj.longitude,
            accuracy: pinObj.accuracy,
            label: pinObj.label,
            note: pinObj.note,
            photo_data: '',
            updated_by: myDisplayName,
            source_app: 'road',
            updated_at: nowIso,
          },
          { onConflict: 'trip_id' }
        );
        if (!error) {
          dbSynced = true;
        } else {
          console.warn('Erro ao gravar trip_parked_vehicles no Supabase:', error.message);
        }
      } catch (err) {
        console.warn('Falha de rede ao sincronizar mota estacionada:', err);
      }
    }

    // 3. Broadcast Realtime no canal do pelotão (para quem já tem o Road aberto)
    if (channelRef.current && realtimeStatus === 'connected') {
      await channelRef.current.send({
        type: 'broadcast',
        event: 'moto_parked',
        payload: {
          senderKey: myKey,
          senderName: myDisplayName,
          pin: pinObj,
        },
      });
    }

    setParkedConfirmToast(
      dbSynced
        ? '🅿️ Estacionamento gravado na nuvem e sincronizado com o MotoAtlas Tour!'
        : '🅿️ Posição da mota gravada localmente e enviada ao pelotão!'
    );
    setTimeout(() => setParkedConfirmToast(''), 4500);
  }

  function handleFitAllPeloton() {
    if (!mapInstRef.current) return;
    const pts = [];
    if (gpsPos && typeof gpsPos.lat === 'number') {
      pts.push([gpsPos.lon, gpsPos.lat]);
    }
    ridersWithDistance.forEach((r) => {
      pts.push([r.lon, r.lat]);
    });
    if (pts.length >= 2) {
      const bounds = pts.reduce(
        (b, coord) => b.extend(coord),
        new maplibregl.LngLatBounds(pts[0], pts[0])
      );
      mapInstRef.current.fitBounds(bounds, {
        padding: 60,
        maxZoom: 16,
        pitch: 0,
        bearing: 0,
        duration: 600,
      });
    } else if (pts.length === 1) {
      mapInstRef.current.easeTo({
        center: pts[0],
        zoom: 15,
        pitch: 0,
        bearing: 0,
        duration: 500,
      });
    }
  }

  useEffect(() => {
    localStorage.setItem('ma_road_cockpit_theme', cockpitTheme);
  }, [cockpitTheme]);

  const isSunMode = cockpitTheme === 'sun';
  const isFullscreenTbt = fullscreenZone === 'tbt';
  const isFullscreenMap = fullscreenZone === 'map' && viewMode === 'map';
  const isMapSplitLandscape = fullscreenZone === 'none' && viewMode === 'map';

  return (
    <div
      className={`fixed inset-0 z-50 cockpit-dvh-overlay flex flex-col ${
        isSunMode && !isFullscreenTbt ? 'cockpit-sun-mode' : ''
      } ${
        fullscreenZone === 'none'
          ? isMapSplitLandscape
            ? 'landscape-map-split-grid landscape:gap-2.5 landscape:p-2.5'
            : 'landscape:grid landscape:grid-cols-12 landscape:gap-2.5 landscape:p-2.5'
          : 'p-2'
      } select-none overflow-hidden`}
      style={{
        background: isFullscreenTbt
          ? '#000000'
          : isSunMode
          ? '#e2e8f0'
          : isMapSplitLandscape
          ? '#05070a'
          : 'radial-gradient(circle at 20% 10%, #10243e 0%, #070e18 65%, #040810 100%)',
        color: isSunMode && !isFullscreenTbt ? '#0f172a' : '#f8fafc',
      }}
    >
      {/* =====================================================================
          COLUNA ESQUERDA (38% em Mapa Pelotão | 7/12 em Velocímetro | 100% Ecrã Inteiro)
          Duplo toque/clique expande ou restaura o Modo Foco Ecrã Inteiro (#000000)
         ===================================================================== */}
      {!isFullscreenMap && (
      <div
        onDoubleClick={handleToggleFullscreenTbt}
        onTouchEnd={handleTouchTapTbt}
        title="Duplo toque para Modo Foco Ecrã Inteiro"
        className={`cockpit-touch-zone ${
          isFullscreenTbt
            ? 'flex-1 w-full h-full'
            : isMapSplitLandscape
            ? 'shrink-0 landscape:shrink h-full'
            : 'landscape:col-span-7 shrink-0 landscape:shrink'
        } flex flex-col justify-between min-h-0 cursor-pointer`}
      >
        {isFullscreenTbt ? (
          /* =====================================================================
              AJUSTE 3: MODO VELOCÍMETRO ECRÃ INTEIRO (FOCO TOTAL EM CONDUÇÃO)
              - Fundo 100% preto puro (#000000)
              - Apenas: 1) Indicação imediata gigante; 2) "A seguir"; 3) % concluído
              - Sem botões extra, sem velocímetro/clima/paragens; duplo toque regressa
             ===================================================================== */
          <div
            className="flex-1 w-full h-full flex flex-col justify-between p-4 sm:p-6"
            style={{ background: '#000000' }}
          >
            {/* 1. Indicação Imediata Gigante (Seta + Distância + Manobra/Rua) */}
            <div className="flex-1 flex items-center gap-5 sm:gap-8 min-h-0">
              {activeStep ? (
                <>
                  <div
                    className="w-24 h-24 xs:w-28 xs:h-28 sm:w-44 sm:h-44 rounded-3xl flex items-center justify-center shrink-0"
                    style={{ background: '#090d14', border: '2px solid #1e293b' }}
                  >
                    <ManeuverGlyph
                      iconKind={activeStep.iconKind}
                      exitNumber={activeStep.exitNumber}
                      size={128}
                      color="#ffffff"
                    />
                  </div>

                  <div className="min-w-0 flex-1 flex flex-col justify-center">
                    <div className="text-4xl xs:text-6xl sm:text-8xl font-black tracking-tight text-emerald-400 leading-none">
                      {rerouting ? '🔄 ...' : formatManeuverDistance(distToManeuverMeters)}
                    </div>
                    <div className="text-xl xs:text-3xl sm:text-5xl font-black text-white leading-tight mt-2 line-clamp-2">
                      {activeStep.shortAction}
                    </div>
                    {activeStep.roadName && (
                      <div className="text-xl sm:text-2xl font-bold text-sky-300 truncate mt-1.5">
                        {activeStep.roadName}
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="text-2xl font-bold text-slate-300">A calcular manobras...</div>
              )}
            </div>

            {/* 2. Próxima Indicação ("A seguir") */}
            {nextStep && (
              <div
                className="px-5 py-3.5 rounded-2xl flex items-center justify-between gap-4 my-3 shrink-0"
                style={{ background: '#0a0f17', border: '1.5px solid #1e293b' }}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <span className="text-base sm:text-lg font-black uppercase tracking-wider text-slate-400 shrink-0">
                    A seguir:
                  </span>
                  <ManeuverGlyph
                    iconKind={nextStep.iconKind}
                    exitNumber={nextStep.exitNumber}
                    size={38}
                    color="#f8fafc"
                  />
                  <span className="text-xl sm:text-2xl font-extrabold text-white truncate">
                    {nextStep.shortAction}
                    {nextStep.roadName ? ` (${nextStep.roadName})` : ''}
                  </span>
                </div>
                <span className="text-xl sm:text-2xl font-mono font-black text-amber-300 shrink-0">
                  +{formatManeuverDistance(activeStep?.distance || 0)}
                </span>
              </div>
            )}

            {/* 3. Percentagem de Percurso Concluído (barra e %) */}
            <div className="shrink-0 pt-1">
              <div className="flex items-center justify-between text-lg sm:text-xl mb-1.5">
                <span className="font-black text-emerald-400">
                  {progressPercent}% concluído
                </span>
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Duplo toque para modo normal
                </span>
              </div>
              <div className="w-full h-4 rounded-full overflow-hidden bg-neutral-900 border border-neutral-800">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${progressPercent}%`,
                    background: 'linear-gradient(90deg, #10b981, #38bdf8)',
                  }}
                />
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* =====================================================================
                AJUSTE 2: CARTÃO PRINCIPAL TURN-BY-TURN COM FLEX-1 (PREENCHE TODO O VAZIO)
                - Em Modo Mapa Pelotão: fundo preto mate (#0b0e14) na coluna estreita (38%)
                - Em Modo Velocímetro Normal: cresce verticalmente (flex-1) até Próxima Paragem
               ===================================================================== */}
            <div
              className={`flex-1 flex flex-col justify-between min-h-0 px-4 pt-3 pb-3 ${
                isMapSplitLandscape ? 'landscape:p-3' : 'landscape:p-4'
              } landscape:rounded-2xl ${
                isMapSplitLandscape ? 'border border-neutral-800' : 'hud-glass-tbt'
              }`}
              style={
                isMapSplitLandscape
                  ? { background: '#0b0e14', boxShadow: '0 10px 28px rgba(0,0,0,0.85)' }
                  : undefined
              }
            >
              {/* Barra superior (visível em Portrait; em Landscape os botões passam para a coluna direita) */}
              <div className="flex landscape:hidden flex-wrap items-center justify-between gap-1.5 mb-2 shrink-0">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300 truncate">
                  {stage?.isFreeRide ? '⚡ Giro Livre' : `Dia ${stage?.day_number}`} · {stage?.title}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!isNetworkOnline && (
                    <span className="px-2 py-1 rounded-lg text-[10px] font-black bg-amber-500/25 text-amber-300 border border-amber-400/40">
                      🚇 Túnel/Offline
                    </span>
                  )}
                  {!stage?.isFreeRide && (
                    <button
                      type="button"
                      disabled={rerouting}
                      onClick={() => handleRecalculatePlannedStageDetour(true)}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-extrabold text-white border border-amber-400/40 disabled:opacity-50"
                      style={{ background: offRouteMeters > 350 ? '#d97706' : 'rgba(255,255,255,0.1)' }}
                      title="Recalcular desvio até ao próximo waypoint"
                    >
                      {rerouting ? '⏳' : '🚧 Desvio'}
                    </button>
                  )}
                  {groupNavEnabled && (
                    <button
                      type="button"
                      onClick={() => setShowSosModal(true)}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-black bg-red-600 text-white shadow"
                    >
                      🆘 SOS
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCockpitTheme((t) => (t === 'hud' ? 'sun' : 'hud'))}
                    className="px-2 py-1.5 rounded-lg text-xs font-bold bg-white/10 text-white border border-white/15"
                    title="Alternar tema Cockpit Nocturno HUD / Modo Sol Forte"
                  >
                    {isSunMode ? '🌙' : '☀️'}
                  </button>
                  <button
                    type="button"
                    onClick={onToggleVoice}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white/10 text-white border border-white/15"
                  >
                    {voiceEnabled ? '🔊' : '🔇'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode(viewMode === 'cockpit' ? 'map' : 'cockpit')}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white/10 text-white border border-white/15 flex items-center gap-1"
                  >
                    <span>{viewMode === 'cockpit' ? '🗺️ Mapa' : '🧭 Cockpit'}</span>
                    {groupNavEnabled && ridersWithDistance.length > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-500 text-slate-950 font-black">
                        +{ridersWithDistance.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                        window.speechSynthesis.cancel();
                      }
                      onExitNavigation();
                    }}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-red-600/85 text-white"
                  >
                    Sair
                  </button>
                </div>
              </div>

              {/* Bloco Central da Manobra: ocupa todo o espaço vertical disponível (flex-1) */}
              {activeStep ? (
                <div className="flex-1 flex items-center gap-3.5 landscape:gap-4 min-h-0 my-auto">
                  <div
                    className={`${
                      isMapSplitLandscape
                        ? 'w-20 h-20 landscape:w-20 landscape:h-20'
                        : 'w-20 h-20 landscape:w-28 landscape:h-28'
                    } rounded-2xl flex items-center justify-center shrink-0`}
                    style={{
                      background: isMapSplitLandscape ? '#141923' : 'rgba(9,18,29,0.55)',
                      border: '1.5px solid rgba(255,255,255,0.18)',
                    }}
                  >
                    <ManeuverGlyph
                      iconKind={activeStep.iconKind}
                      exitNumber={activeStep.exitNumber}
                      size={isMapSplitLandscape ? 60 : 88}
                      color="#ffffff"
                    />
                  </div>

                  <div className="min-w-0 flex-1 flex flex-col justify-center">
                    <div className="flex items-center justify-between gap-2">
                      <div
                        className={`${
                          isMapSplitLandscape
                            ? 'text-3xl landscape:text-4xl'
                            : 'text-4xl landscape:text-6xl'
                        } font-black tracking-tight text-emerald-400 leading-none`}
                      >
                        {rerouting ? '🔄 A recalcular...' : formatManeuverDistance(distToManeuverMeters)}
                      </div>
                      <span className="hidden landscape:inline-block text-[10px] font-extrabold uppercase tracking-wider text-amber-300 truncate max-w-[110px]">
                        {stage?.isFreeRide ? '⚡ Livre' : `Dia ${stage?.day_number}`}
                      </span>
                    </div>
                    <div
                      className={`${
                        isMapSplitLandscape
                          ? 'text-base landscape:text-lg'
                          : 'text-xl landscape:text-2xl'
                      } font-extrabold text-white leading-tight mt-1.5 line-clamp-2`}
                    >
                      {activeStep.shortAction}
                    </div>
                    {activeStep.roadName && (
                      <div
                        className={`${
                          isMapSplitLandscape
                            ? 'text-xs landscape:text-xs'
                            : 'text-sm landscape:text-base'
                        } font-semibold text-sky-200 truncate mt-1`}
                      >
                        {activeStep.roadName}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex items-center text-sm font-bold text-slate-300 py-4">
                  A calcular manobras...
                </div>
              )}

              {/* Aviso de Desvio Grave (> 350m fora da rota planeada) */}
              {!stage?.isFreeRide &&
                offRouteMeters > 350 &&
                Date.now() - detourBannerDismissedAt > 30000 && (
                  <div
                    className="mt-2 px-3 py-2 rounded-xl flex items-center justify-between gap-2 shrink-0"
                    style={{ background: 'rgba(180, 83, 9, 0.85)', border: '1.5px solid #fbbf24' }}
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-black uppercase text-amber-200">
                        ⚠️ Fora da rota ({formatRemainingKm(offRouteMeters)})
                      </div>
                      <div className="text-[11px] text-white truncate">
                        Via cortada ou engano? Recalcular?
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={rerouting}
                        onClick={() => handleRecalculatePlannedStageDetour(true)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-black bg-emerald-600 text-white shadow"
                      >
                        {rerouting ? '⏳...' : '🔄 Recalcular'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDetourBannerDismissedAt(Date.now())}
                        className="px-2 py-1.5 rounded-lg text-xs font-bold bg-black/40 text-amber-100"
                        title="Ignorar e manter rota original"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                )}

              {/* Sub-cartão: Próxima curva / rotunda a seguir ("A seguir") */}
              {nextStep && (
                <div
                  className={`mt-2 px-3 ${
                    isMapSplitLandscape ? 'py-1.5' : 'py-2 landscape:py-2.5'
                  } rounded-xl flex items-center justify-between gap-2 shrink-0`}
                  style={{
                    background: isMapSplitLandscape ? '#141923' : 'rgba(9,18,29,0.68)',
                    border: '1px solid rgba(255,255,255,0.14)',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] landscape:text-xs font-extrabold uppercase text-slate-400 shrink-0">
                      A seguir:
                    </span>
                    <ManeuverGlyph
                      iconKind={nextStep.iconKind}
                      exitNumber={nextStep.exitNumber}
                      size={isMapSplitLandscape ? 22 : 26}
                      color="#cbd5e1"
                    />
                    <span className="text-xs landscape:text-sm font-bold text-slate-100 truncate">
                      {nextStep.shortAction}
                      {nextStep.roadName ? ` (${nextStep.roadName})` : ''}
                    </span>
                  </div>
                  <span className="text-xs landscape:text-sm font-mono font-bold text-amber-300 shrink-0">
                    +{formatManeuverDistance(activeStep?.distance || 0)}
                  </span>
                </div>
              )}
            </div>

            {/* Telemetria de Próxima Paragem & Progresso */}
            <div
              className={`hidden landscape:flex flex-col justify-between p-3 rounded-2xl mt-2 shrink-0 ${
                isMapSplitLandscape ? 'border border-neutral-800' : 'hud-glass-panel'
              }`}
              style={
                isMapSplitLandscape
                  ? { background: '#0b0e14', boxShadow: '0 8px 22px rgba(0,0,0,0.8)' }
                  : undefined
              }
            >
              {nextRealStop && (
                <div
                  className="px-3 py-2 rounded-xl flex items-center justify-between gap-2 mb-2"
                  style={{
                    background: isMapSplitLandscape ? '#141923' : '#1a283a',
                    border: isMapSplitLandscape ? '1px solid #263042' : '1px solid #2b3f57',
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-300">
                      📍 Próxima Paragem
                    </div>
                    <div className="text-sm font-bold text-white truncate">{nextRealStop.name}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-black text-sky-300">
                      {formatRemainingKm(distToNextStopMeters)}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-400">
                      ETA {etaNextStopStr}
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-extrabold text-emerald-400">
                    {progressPercent}% concluído{' '}
                    <span className="text-slate-400 font-semibold">
                      ({formatRemainingKm(remainingTotalMeters)} restantes)
                    </span>
                  </span>
                  <span className="font-extrabold text-white">
                    🏁 Chegada {etaFinalStr}
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full overflow-hidden bg-slate-800 border border-slate-700">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${progressPercent}%`,
                      background: 'linear-gradient(90deg, #10b981, #5b9bd5)',
                    }}
                  />
                </div>
              </div>
            </div>
          </>
        )}
      </div>
      )}

      {/* =====================================================================
          COLUNA DIREITA (62% em Mapa Pelotão | 5/12 em Velocímetro | 100% Ecrã Inteiro Mapa)
          VELOCÍMETRO + SINAL DE LIMITE + PELOTÃO + CONTROLOS (ou Mapa Escuro tipo Waze)
         ===================================================================== */}
      {!isFullscreenTbt && (
      <div
        className={`${
          isFullscreenMap
            ? 'flex-1 w-full h-full p-0'
            : isMapSplitLandscape
            ? 'flex-1 px-4 py-2 landscape:p-0 h-full'
            : 'flex-1 landscape:col-span-5 px-4 py-2 landscape:p-0'
        } flex flex-col justify-between min-h-0`}
      >
        {/* Barra de Controlos Superiores em Landscape */}
        <div className="hidden landscape:flex flex-wrap items-center justify-between gap-1.5 mb-2 shrink-0">
          {groupNavEnabled && (
            <button
              type="button"
              onClick={() => setShowSosModal(true)}
              className="px-3 py-2 rounded-xl text-xs font-black bg-red-600 text-white shadow"
              title="Enviar alerta de paragem/avaria ao pelotão"
            >
              🆘 SOS
            </button>
          )}

          {!stage?.isFreeRide && (
            <button
              type="button"
              disabled={rerouting}
              onClick={() => handleRecalculatePlannedStageDetour(true)}
              className="px-2.5 py-2 rounded-xl text-xs font-extrabold text-white border border-amber-400/40 disabled:opacity-50"
              style={{ background: offRouteMeters > 350 ? '#d97706' : '#1e293b' }}
              title="Recalcular desvio por estrada cortada ou engano até ao próximo ponto do roteiro"
            >
              {rerouting ? '⏳' : '🚧 Desvio'}
            </button>
          )}

          <button
            type="button"
            onClick={handleParkMotoAndShare}
            className="px-2.5 py-2 rounded-xl text-xs font-extrabold bg-emerald-700 text-white"
            title="Marcar estacionamento das motas e partilhar com o Tour"
          >
            🅿️ Estacionar
          </button>

          <button
            type="button"
            onClick={() => setCockpitTheme((t) => (t === 'hud' ? 'sun' : 'hud'))}
            className="px-2.5 py-2 rounded-xl text-xs font-extrabold hud-glass-panel"
            title="Alternar entre Cockpit Nocturno HUD e Modo Sol Forte"
          >
            {isSunMode ? '🌙 HUD' : '☀️ Sol'}
          </button>

          <button
            type="button"
            onClick={onToggleVoice}
            className="px-2.5 py-2 rounded-xl text-xs font-bold bg-slate-800 text-white border border-slate-700"
            title="Voz Turn-by-Turn"
          >
            {voiceEnabled ? '🔊' : '🔇'}
          </button>

          <button
            type="button"
            onClick={() => setViewMode(viewMode === 'cockpit' ? 'map' : 'cockpit')}
            className="flex-1 py-2 px-2.5 rounded-xl text-xs font-extrabold text-white flex items-center justify-center gap-1.5 border border-slate-700"
            style={{ background: viewMode === 'map' ? '#1E466E' : '#131e2c' }}
          >
            <span>
              {viewMode === 'cockpit'
                ? groupNavEnabled
                  ? '🗺️ Mapa Pelotão'
                  : '🗺️ Mapa Rota'
                : '🧭 Velocímetro'}
            </span>
            {groupNavEnabled && ridersWithDistance.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-500 text-slate-950 font-black">
                +{ridersWithDistance.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
              }
              onExitNavigation();
            }}
            className="px-3 py-2 rounded-xl text-xs font-extrabold bg-red-600/90 text-white"
          >
            Sair
          </button>
        </div>

        {viewMode === 'map' ? (
          <div
            onDoubleClick={handleToggleFullscreenMap}
            onTouchEnd={handleTouchTapMap}
            title="Duplo toque para alternar Mapa em Ecrã Inteiro"
            className={`cockpit-touch-zone relative flex-1 w-full rounded-2xl overflow-hidden min-h-0 waze-map-viewport hud-horizon-glow ${
              isSunMode ? 'border border-slate-300' : 'hud-night-tiles border border-sky-400/35'
            }`}
          >
            {/* Contentor do mapa com rotação dinâmica Waze Heading-Up + ligeira inclinação 2.5D */}
            <div className="absolute inset-0 w-full h-full">
              <div ref={mapElRef} className="w-full h-full" />
            </div>

            {/* HUD Compacto da Próxima Manobra quando o Mapa está em Ecrã Inteiro */}
            {isFullscreenMap && activeStep && (
              <div
                className="absolute top-2 left-2 z-[420] px-3 py-2 rounded-2xl flex items-center gap-2.5 shadow-xl max-w-[68%]"
                style={{
                  background: 'linear-gradient(135deg, rgba(17,37,60,0.95), rgba(30,68,102,0.95))',
                  border: '1.5px solid rgba(255,255,255,0.2)',
                }}
              >
                <ManeuverGlyph
                  iconKind={activeStep.iconKind}
                  exitNumber={activeStep.exitNumber}
                  size={34}
                  color="#ffffff"
                />
                <div className="min-w-0">
                  <div className="text-base font-black text-emerald-400 leading-none">
                    {formatManeuverDistance(distToManeuverMeters)}
                  </div>
                  <div className="text-xs font-extrabold text-white truncate mt-0.5">
                    {activeStep.shortAction}
                    {activeStep.roadName ? ` · ${activeStep.roadName}` : ''}
                  </div>
                </div>
              </div>
            )}

            {/* Pílula compacta do Pelotão (apenas quando Navegação em Grupo está ativa) */}
            {groupNavEnabled && (
              <div
                onClick={(e) => e.stopPropagation()}
                className={`absolute ${
                  isFullscreenMap ? 'top-16 left-2' : 'top-2 left-2'
                } z-[400] px-2.5 py-1.5 rounded-xl shadow-lg max-w-[64%]`}
                style={{ background: 'rgba(13,21,32,0.88)', border: '1px solid rgba(255,255,255,0.16)' }}
              >
                <div className="text-[10.5px] font-extrabold text-amber-300 flex items-center gap-1.5">
                  <span>🏍️ Pelotão ({ridersWithDistance.length + 1})</span>
                  <span
                    className="inline-block w-2 h-2 rounded-full"
                    style={{
                      background: realtimeStatus === 'connected' ? '#10b981' : '#f59e0b',
                    }}
                  />
                </div>
                {ridersWithDistance.length > 0 && (
                  <div className="text-[10px] text-slate-300 truncate mt-0.5">
                    {ridersWithDistance
                      .map(
                        (r) =>
                          `${r.displayName.split(' ')[0]} (${
                            r.distanceMeters != null ? formatRemainingKm(r.distanceMeters) : '--'
                          })`
                      )
                      .join(' · ')}
                  </div>
                )}
              </div>
            )}

            {/* Aba Expansível de Vista do Mapa (estilo MotoAtlas Solo — maximiza área visível do mapa) */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute top-2 right-2 z-[410] flex flex-col items-end gap-1.5"
            >
              <button
                type="button"
                onClick={() => setShowMapControlsDrawer((v) => !v)}
                className="px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold text-white shadow-lg flex items-center gap-1.5"
                style={{
                  background: 'rgba(13,21,32,0.9)',
                  border: '1px solid rgba(214,186,130,0.45)',
                }}
                title="Abrir ou recolher opções de vista do mapa"
              >
                <span>
                  {mapPerspectiveMode === 'carta_militar' ? '⛰️' : '🗺️'}{' '}
                  {wazeFollowMode ? '3D' : '2D'}
                </span>
                <span className="text-amber-300 text-[10px]">
                  {showMapControlsDrawer ? '▲' : '▼ Vista'}
                </span>
              </button>

              {showMapControlsDrawer && (
                <div
                  className="p-2 rounded-2xl shadow-2xl flex flex-col gap-1.5 min-w-[162px]"
                  style={{
                    background: 'rgba(13,21,32,0.95)',
                    border: '1px solid rgba(255,255,255,0.18)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setMapPerspectiveMode((prev) =>
                        prev === 'carta_militar' ? 'bird_view' : 'carta_militar'
                      )
                    }
                    className="w-full px-2.5 py-2 rounded-xl text-[11px] font-extrabold text-white text-left flex items-center justify-between"
                    style={{
                      background: mapPerspectiveMode === 'carta_militar' ? '#b45309' : '#1e293b',
                    }}
                  >
                    <span>
                      {mapPerspectiveMode === 'carta_militar'
                        ? '⛰️ Carta Militar'
                        : '🗺️ Mapa Vetorial'}
                    </span>
                    <span className="text-[9.5px] opacity-75">Alternar</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setWazeFollowMode((v) => !v)}
                    className="w-full px-2.5 py-2 rounded-xl text-[11px] font-extrabold text-white text-left flex items-center justify-between"
                    style={{ background: wazeFollowMode ? '#0284c7' : '#1e293b' }}
                  >
                    <span>{wazeFollowMode ? '🧭 Rumo 3D' : '⬆️ Norte 2D'}</span>
                    <span className="text-[9.5px] opacity-75">Alternar</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleFullscreenMap()}
                    className="w-full px-2.5 py-2 rounded-xl text-[11px] font-extrabold bg-slate-800 text-white text-left flex items-center justify-between"
                  >
                    <span>{isFullscreenMap ? '⤡ Dividir Ecrã' : '⤢ Ecrã Inteiro'}</span>
                  </button>

                  {groupNavEnabled && ridersWithDistance.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setWazeFollowMode(false);
                        handleFitAllPeloton();
                        setShowMapControlsDrawer(false);
                      }}
                      className="w-full px-2.5 py-2 rounded-xl text-[11px] font-extrabold bg-sky-700 text-white text-left"
                    >
                      🎯 Enquadrar Grupo
                    </button>
                  )}

                  {groupNavEnabled && (
                    <button
                      type="button"
                      onClick={() => setShareGroupLive((v) => !v)}
                      className="w-full px-2.5 py-2 rounded-xl text-[11px] font-extrabold text-left"
                      style={
                        shareGroupLive
                          ? { background: '#059669', color: '#fff' }
                          : { background: '#334155', color: '#cbd5e1' }
                      }
                    >
                      {shareGroupLive ? '📡 GPS Partilhado' : '🙈 GPS Oculto'}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Velocímetro flutuante compacto sobre o mapa */}
            <div
              className={`absolute bottom-2.5 left-2.5 z-[400] px-2.5 py-1.5 rounded-xl flex items-center gap-2.5 shadow-lg ${
                isOverSpeedLimit ? 'speed-limit-exceeded' : ''
              }`}
              style={{ background: 'rgba(13,21,32,0.92)', border: '1.5px solid #334155' }}
            >
              <div>
                <div className="text-xl font-black leading-none">{currentSpeedKmh}</div>
                <div className="text-[9px] font-bold text-slate-400">km/h</div>
              </div>
              <div
                className="w-10 h-10 rounded-full bg-white text-slate-950 flex items-center justify-center font-black text-sm shrink-0"
                style={{ border: '3.5px solid #dc2626' }}
              >
                {effectiveSpeedLimit}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col justify-between gap-2 my-auto landscape:my-0 min-h-0">
            {gpsError && !simMode && (
              <div className="px-3 py-1 rounded-xl text-[11px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/30 text-center">
                📡 {gpsError}
              </div>
            )}

            {/* Bloco Velocímetro Radial HUD vs. Sinal de Limite */}
            <div
              className={`flex-1 w-full rounded-3xl landscape:rounded-2xl p-3 landscape:p-2.5 flex items-center justify-around gap-2 transition hud-glass-panel ${
                isOverSpeedLimit ? 'speed-limit-exceeded' : ''
              }`}
            >
              <RadialSpeedArc
                speedKmh={currentSpeedKmh}
                limitKmh={effectiveSpeedLimit}
                isOver={isOverSpeedLimit}
                isSunMode={isSunMode}
              />

              <div className="flex flex-col items-center">
                <div
                  className="w-22 h-22 landscape:w-20 landscape:h-20 rounded-full bg-white text-slate-950 flex items-center justify-center"
                  style={{
                    border: '6.5px solid #dc2626',
                    boxShadow: isOverSpeedLimit
                      ? '0 0 22px rgba(239, 68, 68, 0.75)'
                      : '0 6px 16px rgba(0, 0, 0, 0.45)',
                  }}
                >
                  <span className="text-3xl landscape:text-2xl font-black tracking-tighter">
                    {effectiveSpeedLimit}
                  </span>
                </div>
                <span
                  className="text-[10px] font-extrabold uppercase mt-1.5 text-center"
                  style={{
                    color: isOverSpeedLimit ? '#ef4444' : isSunMode ? '#475569' : '#94a3b8',
                  }}
                >
                  {isOverSpeedLimit ? '⚠️ ACIMA LIMITE' : 'Limite Via'}
                </span>
                {nearbyRadar && (
                  <div
                    className="radar-proximity-blink mt-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wide flex items-center gap-1"
                    style={{
                      background: 'rgba(245, 158, 11, 0.22)',
                      color: '#fbbf24',
                      border: '1.5px solid #f59e0b',
                    }}
                  >
                    <span>📡 Radar</span>
                    <span>{formatManeuverDistance(nearbyRadar.distanceMeters)}</span>
                    {nearbyRadar.limitKmh ? <span>· {nearbyRadar.limitKmh}</span> : null}
                  </div>
                )}
              </div>
            </div>


            {/* Cartão Compacto Copiloto IA: Clima, Temperatura, Vento & Estado da Via */}
            <div
              className="w-full px-3 py-2 rounded-2xl flex items-center justify-between gap-2 text-xs shrink-0"
              style={{
                background:
                  aiAdvisory?.riskLevel === 'danger'
                    ? 'rgba(127, 29, 29, 0.45)'
                    : aiAdvisory?.riskLevel === 'caution'
                    ? 'rgba(120, 53, 15, 0.35)'
                    : '#131e2c',
                border:
                  aiAdvisory?.riskLevel === 'danger'
                    ? '1px solid #ef4444'
                    : aiAdvisory?.riskLevel === 'caution'
                    ? '1px solid #f59e0b'
                    : '1px solid #223244',
              }}
            >
              <button
                type="button"
                onClick={() => setShowAiDrawer(true)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex items-center gap-1.5 font-extrabold text-white">
                  <span>{weatherData?.weatherIcon || '🤖'}</span>
                  <span>
                    {weatherData?.tempC != null ? `${weatherData.tempC}°C` : 'Clima IA'}
                  </span>
                  {weatherData?.windKmh != null && (
                    <span className="text-sky-300 font-bold">
                      · 💨 {weatherData.windKmh} km/h
                    </span>
                  )}
                  {roadSurfaceData?.roadWarnings?.length > 0 && (
                    <span className="text-amber-300 font-bold">· ⚠️ Via</span>
                  )}
                </div>
                <div className="text-[10.5px] text-slate-300 truncate mt-0.5">
                  {aiLoading
                    ? 'A analisar clima e estado da via...'
                    : aiAdvisory?.summaryText || 'Toca para ver análise IA da zona'}
                </div>
              </button>

              <button
                type="button"
                disabled={aiLoading}
                onClick={() => runCopilotEnvironmentScan(true, '')}
                className="px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold bg-indigo-600/85 text-white shrink-0 disabled:opacity-50"
                title="Ouvir ponto de situação IA no capacete"
              >
                {aiLoading ? '⏳' : '🤖 Ouvir'}
              </button>
            </div>

            {/* Cartão Compacto do Pelotão (apenas se Navegação em Grupo ativa) ou atalho direto ao Mapa */}
            <div className="flex items-center gap-1.5 shrink-0">
              {groupNavEnabled ? (
                <button
                  type="button"
                  onClick={() => setViewMode('map')}
                  className="flex-1 min-w-0 px-3 py-2 rounded-2xl flex items-center justify-between text-xs transition"
                  style={{ background: '#131e2c', border: '1px solid #223244' }}
                >
                  <span className="font-bold text-slate-200 truncate">
                    {!isNetworkOnline ? '🚇 Offline · ' : '🏍️ '}
                    {ridersWithDistance.length === 0
                      ? shareGroupLive
                        ? 'Pelotão: GPS ativo'
                        : 'Pelotão: pausado'
                      : `${ridersWithDistance.length} mota(s) · máx ${formatRemainingKm(
                          farthestRider?.distanceMeters || 0
                        )} (${farthestRider?.freshnessText})`}
                  </span>
                  <span className="font-bold text-sky-400 shrink-0 ml-1">Mapa →</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setViewMode('map')}
                  className="flex-1 min-w-0 px-3 py-2 rounded-2xl flex items-center justify-between text-xs transition"
                  style={{ background: '#131e2c', border: '1px solid #223244' }}
                >
                  <span className="font-bold text-slate-200 truncate">
                    {!isNetworkOnline ? '🚇 Modo Offline · ' : '🗺️ '}
                    Navegação Individual
                  </span>
                  <span className="font-bold text-sky-400 shrink-0 ml-1">Ver Mapa →</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleParkMotoAndShare}
                className="landscape:hidden px-3 py-2 rounded-2xl text-xs font-extrabold bg-emerald-700 text-white shrink-0"
                title="Marcar onde estacionaste a mota (sincroniza com MotoAtlas Tour)"
              >
                🅿️ Mota
              </button>
            </div>

            {/* Controlo rápido de Simulação */}
            <div className="flex items-center justify-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSimMode(!simMode);
                  setSimStepIndex(0);
                }}
                className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold"
                style={{
                  background: simMode ? 'rgba(214,186,130,0.22)' : 'rgba(255,255,255,0.06)',
                  color: simMode ? '#f3dfae' : '#94a3b8',
                  border: '1px solid rgba(255,255,255,0.1)',
                }}
              >
                {simMode ? '🧪 Sair Simulador' : '🧪 Simular Curvas'}
              </button>
              {simMode && (
                <>
                  <button
                    type="button"
                    onClick={() => setSimStepIndex((i) => Math.max(0, i - 1))}
                    className="px-2 py-1 rounded-lg text-[11px] font-bold bg-slate-800 text-white"
                  >
                    ◀
                  </button>
                  <button
                    type="button"
                    onClick={() => setSimStepIndex((i) => Math.min(steps.length - 1, i + 1))}
                    className="px-2 py-1 rounded-lg text-[11px] font-bold bg-emerald-700 text-white"
                  >
                    ▶
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
      )}

      {/* =====================================================================
          RODAPÉ DE TELEMETRIA (Apenas em Portrait — em Landscape já está à esquerda)
         ===================================================================== */}
      <div className="landscape:hidden px-4 pt-3 pb-3.5 shrink-0 hud-glass-panel rounded-t-3xl">
        <div className="max-w-lg mx-auto space-y-2.5">
          {nextRealStop && (
            <div
              className="px-3 py-2 rounded-xl flex items-center justify-between gap-2"
              style={{ background: '#1a283a', border: '1px solid #2b3f57' }}
            >
              <div className="min-w-0">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-300">
                  📍 Próxima Paragem
                </div>
                <div className="text-sm font-bold text-white truncate">{nextRealStop.name}</div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-sm font-black text-sky-300">
                  {formatRemainingKm(distToNextStopMeters)}
                </div>
                <div className="text-[11px] font-semibold text-slate-400">
                  ETA {etaNextStopStr}
                </div>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-extrabold text-emerald-400">
                {progressPercent}% concluído{' '}
                <span className="text-slate-400 font-semibold">
                  ({formatRemainingKm(remainingTotalMeters)} restantes)
                </span>
              </span>
              <span className="font-extrabold text-white">
                🏁 Chegada {etaFinalStr}
              </span>
            </div>

            <div className="w-full h-3 rounded-full overflow-hidden bg-slate-800 border border-slate-700">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${progressPercent}%`,
                  background: 'linear-gradient(90deg, #10b981, #5b9bd5)',
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Modal / Painel Detalhado do Copiloto IA (Clima, Vento, Estado da Via & Pergunta Livre) */}
      {showAiDrawer && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 bg-black/75 backdrop-blur-sm">
          <div
            className="w-full max-w-md rounded-2xl p-4 space-y-3 shadow-2xl"
            style={{ background: '#131e2c', border: '1.5px solid #2b3f57', color: '#f8fafc' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold m-0 text-white">
                  🤖 Copiloto IA · Clima &amp; Via
                </h3>
                <div className="text-[11px] text-slate-400">
                  {aiAdvisory?.source === 'gemini'
                    ? 'Síntese ativa via Gemini AI'
                    : 'Análise meteorológica & OSM em tempo real'}
                  {aiAdvisory?.updatedAt ? ` · ${aiAdvisory.updatedAt}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAiDrawer(false)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 text-slate-200"
              >
                Fechar
              </button>
            </div>

            {/* Métricas rápidas */}
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                <div className="text-[10px] uppercase text-slate-400 font-bold">Temperatura</div>
                <div className="text-lg font-black text-white mt-0.5">
                  {weatherData?.tempC != null ? `${weatherData.tempC}°C` : '--'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                <div className="text-[10px] uppercase text-slate-400 font-bold">Vento / Rajadas</div>
                <div className="text-sm font-black text-sky-300 mt-1">
                  {weatherData?.windKmh != null
                    ? `${weatherData.windKmh}/${weatherData.gustsKmh} km/h`
                    : '--'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                <div className="text-[10px] uppercase text-slate-400 font-bold">Chuva 1h</div>
                <div className="text-lg font-black text-emerald-400 mt-0.5">
                  {weatherData?.precipProbNext != null ? `${weatherData.precipProbNext}%` : '0%'}
                </div>
              </div>
            </div>

            {/* Resumo sintetizado */}
            <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-700 text-xs leading-relaxed text-slate-100">
              {aiAdvisory?.summaryText || 'Toca em Atualizar para analisar a zona atual.'}
            </div>

            {/* Pergunta rápida ao Copiloto */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!aiQuestion.trim()) return;
                runCopilotEnvironmentScan(true, aiQuestion.trim());
                setAiQuestion('');
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={aiQuestion}
                onChange={(e) => setAiQuestion(e.target.value)}
                placeholder="Ex: Há risco de vento forte ou piso molhado?"
                className="flex-1 px-3 py-2 rounded-xl text-xs bg-slate-900 text-white border border-slate-700 focus:outline-none"
              />
              <button
                type="submit"
                disabled={aiLoading || !aiQuestion.trim()}
                className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-indigo-600 text-white disabled:opacity-50"
              >
                Perguntar
              </button>
            </form>

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => runCopilotEnvironmentScan(true, '')}
                className="flex-1 py-2.5 rounded-xl text-xs font-extrabold bg-emerald-600 text-white disabled:opacity-50"
              >
                {aiLoading ? '⏳ A atualizar...' : '🔄 Atualizar & Ouvir no Capacete'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Toast de Confirmação (SOS enviado ou Estacionamento partilhado) */}
      {parkedConfirmToast && (
        <div
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[75] px-4 py-2.5 rounded-2xl text-xs font-extrabold text-white shadow-2xl"
          style={{ background: '#0f172a', border: '1.5px solid #d6ba82' }}
        >
          {parkedConfirmToast}
        </div>
      )}

      {/* Banner de Alerta SOS / Avaria Recebido de um Companheiro do Pelotão */}
      {incomingSosAlert && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div
            className="w-full max-w-md rounded-3xl p-5 space-y-4 shadow-2xl text-center"
            style={{ background: '#450a0a', border: '3px solid #ef4444', color: '#ffffff' }}
          >
            <div className="text-4xl">🆘</div>
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-red-300">
                Alerta do Pelotão
              </div>
              <h3 className="text-xl font-black m-0 mt-1">
                {incomingSosAlert.senderName}
              </h3>
              {incomingSosAlert.bikeLabel && (
                <div className="text-xs text-red-200 mt-0.5">{incomingSosAlert.bikeLabel}</div>
              )}
              <div className="mt-2 inline-block px-3.5 py-1.5 rounded-xl bg-red-600 text-sm font-black">
                {incomingSosAlert.reasonLabel}
              </div>
              {gpsPos && typeof incomingSosAlert.lat === 'number' && (
                <div className="text-xs text-red-200 mt-2">
                  Distância atual:{' '}
                  <b>
                    {formatRemainingKm(
                      haversineMeters(
                        gpsPos.lat,
                        gpsPos.lon,
                        incomingSosAlert.lat,
                        incomingSosAlert.lon
                      )
                    )}
                  </b>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  const destLat = incomingSosAlert.lat;
                  const destLon = incomingSosAlert.lon;
                  const destName = `SOS: ${incomingSosAlert.senderName}`;
                  setIncomingSosAlert(null);
                  if (gpsPos && typeof onUpdateRouteData === 'function') {
                    buildTurnByTurnRouteFromWaypoints(
                      [
                        { id: 'sos-o', name: 'Posição Atual', latitude: gpsPos.lat, longitude: gpsPos.lon },
                        { id: 'sos-d', name: destName, latitude: destLat, longitude: destLon },
                      ],
                      { ...stage, title: destName, isFreeRide: true, freeRideDestination: { name: destName, lat: destLat, lon: destLon } }
                    )
                      .then((r) => {
                        onUpdateRouteData(r);
                        setCurrentStepIdx(0);
                      })
                      .catch(() => {});
                  }
                }}
                className="py-3.5 rounded-2xl text-xs font-black bg-emerald-600 text-white shadow"
              >
                🧭 Navegar até Colega
              </button>
              <button
                type="button"
                onClick={() => setIncomingSosAlert(null)}
                className="py-3.5 rounded-2xl text-xs font-black bg-slate-900 text-white border border-white/25"
              >
                ✓ Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal SOS / Avaria com Botões Grandes (Ergonomia para Luvas) */}
      {groupNavEnabled && showSosModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div
            className="w-full max-w-md rounded-3xl p-4 space-y-3 shadow-2xl"
            style={{ background: '#131e2c', border: '2px solid #ef4444', color: '#f8fafc' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black m-0 text-red-400">
                🆘 Enviar Alerta ao Pelotão
              </h3>
              <button
                type="button"
                onClick={() => setShowSosModal(false)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 text-slate-200"
              >
                Cancelar
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {[
                { code: 'fuel', label: '⛽ Reserva / Combustível', bg: '#b45309' },
                { code: 'mechanical', label: '🔧 Furo / Avaria', bg: '#dc2626' },
                { code: 'regroup', label: '✋ Paragem / Reagrupar', bg: '#1d4ed8' },
                { code: 'emergency', label: '🚑 Emergência Médica', bg: '#991b1b' },
              ].map((btn) => (
                <button
                  key={btn.code}
                  type="button"
                  onClick={() => handleSendSosBroadcast(btn.code, btn.label)}
                  className="py-4 px-3 rounded-2xl text-xs font-black text-white shadow text-center active:scale-[0.98] transition"
                  style={{ background: btn.bg }}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
