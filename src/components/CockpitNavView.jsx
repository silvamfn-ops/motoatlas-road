import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
import ManeuverGlyph from './ManeuverGlyph';
import { getSupabaseClient } from '../lib/supabase';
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

export default function CockpitNavView({
  tripId,
  currentUserProfile,
  stage,
  routeData,
  onUpdateRouteData,
  onExitNavigation,
  voiceEnabled,
  onToggleVoice,
  speedMarginKmh = 3,
}) {
  const supabase = getSupabaseClient();
  const [viewMode, setViewMode] = useState('cockpit'); // 'cockpit' | 'map'
  const [gpsPos, setGpsPos] = useState(null);
  const [gpsError, setGpsError] = useState('');
  const [simMode, setSimMode] = useState(false);
  const [simStepIndex, setSimStepIndex] = useState(0);

  const [currentSpeedKmh, setCurrentSpeedKmh] = useState(0);
  const [roadSpeedLimit, setRoadSpeedLimit] = useState(null);
  const [currentStepIdx, setCurrentStepIdx] = useState(0);

  // Pelotão / Grupo em Tempo Real (Supabase Realtime Presence)
  const [shareGroupLive, setShareGroupLive] = useState(true);
  const [groupRiders, setGroupRiders] = useState([]);
  const [realtimeStatus, setRealtimeStatus] = useState('connecting');

  const lastSpokenStepIdRef = useRef('');
  const wakeLockRef = useRef(null);
  const mapElRef = useRef(null);
  const mapInstRef = useRef(null);
  const motoMarkerRef = useRef(null);
  const groupLayerRef = useRef(null);
  const channelRef = useRef(null);
  const lastBroadcastAtRef = useRef(0);
  const lastRerouteAtRef = useRef(0);
  const [rerouting, setRerouting] = useState(false);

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
    const st = steps[Math.min(simStepIndex, steps.length - 1)];
    if (st) {
      setGpsPos({ lat: st.lat, lon: st.lon, heading: 0, accuracy: 5 });
      setCurrentSpeedKmh(st.fallbackSpeedLimit === 120 ? 118 : 64);
    }
  }, [simMode, simStepIndex, steps]);

  // Subscrição ao Canal Supabase Realtime Presence do Pelotão
  useEffect(() => {
    if (!supabase || !tripId) {
      setRealtimeStatus('offline');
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
  }, [supabase, tripId, myKey]);

  // Publica a posição atual da mota no canal do pelotão
  useEffect(() => {
    const channel = channelRef.current;
    if (!channel || realtimeStatus !== 'connected') return;

    if (!shareGroupLive) {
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
  }, [gpsPos?.lat, gpsPos?.lon, currentSpeedKmh, shareGroupLive, realtimeStatus, myDisplayName, myBikeLabel, stage?.day_number]);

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


  // Recálculo automático se sair da rota num Giro Livre (> 65m fora do traçado)
  useEffect(() => {
    if (!stage?.isFreeRide || !stage?.freeRideDestination || !gpsPos || simMode || rerouting) {
      return;
    }
    const poly = routeData?.polyline || [];
    if (poly.length < 2) return;

    const offTrackMeters = minDistanceToPolylineMeters(gpsPos.lat, gpsPos.lon, poly);
    const now = Date.now();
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
          }
        })
        .catch(() => {})
        .finally(() => setRerouting(false));
    }
  }, [gpsPos?.lat, gpsPos?.lon, stage?.isFreeRide, simMode]);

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

  const effectiveSpeedLimit = roadSpeedLimit || activeStep?.fallbackSpeedLimit || 50;
  const isOverSpeedLimit = currentSpeedKmh > effectiveSpeedLimit + speedMarginKmh;

  const ridersWithDistance = groupRiders
    .map((r, idx) => ({
      ...r,
      color: RIDER_COLORS[idx % RIDER_COLORS.length],
      distanceMeters:
        gpsPos && typeof gpsPos.lat === 'number'
          ? Math.round(haversineMeters(gpsPos.lat, gpsPos.lon, r.lat, r.lon))
          : null,
    }))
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

  // Inicialização do Mapa Leaflet e redimensionamento automático ao rodar o telemóvel
  useEffect(() => {
    if (viewMode !== 'map' || !mapElRef.current) return;

    if (mapInstRef.current) {
      mapInstRef.current.remove();
      mapInstRef.current = null;
    }

    const poly = routeData?.polyline || [];
    const initialCenter = gpsPos
      ? [gpsPos.lat, gpsPos.lon]
      : poly[0] || [38.7223, -9.1393];

    const map = L.map(mapElRef.current, {
      zoomControl: false,
      attributionControl: false,
    }).setView(initialCenter, 15);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
    }).addTo(map);

    if (poly.length >= 2) {
      L.polyline(poly, { color: '#5b9bd5', weight: 5, opacity: 0.9 }).addTo(map);
    }

    stopsProgress.forEach((st, idx) => {
      if (st.is_via_point) return;
      const pin = L.divIcon({
        className: '',
        html: `<div style="width:24px;height:24px;border-radius:999px;background:#1E466E;color:#fff;border:2px solid #fff;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;">${idx + 1}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      L.marker([st.latitude, st.longitude], { icon: pin })
        .addTo(map)
        .bindPopup(`<b>${st.name}</b>`);
    });

    const groupLayer = L.layerGroup().addTo(map);
    groupLayerRef.current = groupLayer;

    const motoIcon = L.divIcon({
      className: '',
      html: `<div style="width:30px;height:30px;border-radius:999px;background:#10b981;color:#fff;border:3px solid #fff;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:900;box-shadow:0 0 0 6px rgba(16,185,129,0.3);">EU</div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
    motoMarkerRef.current = L.marker(initialCenter, { icon: motoIcon, zIndexOffset: 500 })
      .addTo(map)
      .bindPopup(`<b>🏍️ ${myDisplayName} (Tu)</b>`);

    mapInstRef.current = map;

    const handleResize = () => {
      setTimeout(() => {
        mapInstRef.current?.invalidateSize();
      }, 150);
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    handleResize();

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      if (mapInstRef.current) {
        mapInstRef.current.remove();
        mapInstRef.current = null;
      }
      groupLayerRef.current = null;
    };
  }, [viewMode]);

  useEffect(() => {
    if (viewMode === 'map' && mapInstRef.current && motoMarkerRef.current && gpsPos) {
      motoMarkerRef.current.setLatLng([gpsPos.lat, gpsPos.lon]);
    }
  }, [gpsPos, viewMode]);

  useEffect(() => {
    if (viewMode !== 'map' || !groupLayerRef.current) return;
    const layer = groupLayerRef.current;
    layer.clearLayers();

    ridersWithDistance.forEach((rider) => {
      const initials = getInitials(rider.displayName);
      const distLabel =
        rider.distanceMeters != null ? formatRemainingKm(rider.distanceMeters) : '';
      const riderIcon = L.divIcon({
        className: '',
        html: `<div style="display:flex;flex-direction:column;align-items:center;">
          <div style="width:32px;height:32px;border-radius:999px;background:${rider.color};color:#fff;border:2.5px solid #fff;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:900;box-shadow:0 3px 10px rgba(0,0,0,0.45);">${initials}</div>
          <div style="margin-top:2px;background:rgba(9,18,29,0.88);color:#fff;padding:1px 5px;border-radius:6px;font-size:9.5px;font-weight:800;white-space:nowrap;border:1px solid rgba(255,255,255,0.2);">${rider.displayName.split(' ')[0]} · ${rider.speedKmh}km/h</div>
        </div>`,
        iconSize: [76, 48],
        iconAnchor: [38, 16],
      });

      L.marker([rider.lat, rider.lon], { icon: riderIcon, zIndexOffset: 400 })
        .addTo(layer)
        .bindPopup(
          `<div style="font-size:12px;">
            <b>🏍️ ${rider.displayName}</b>
            ${rider.bikeLabel ? `<br/><span style="color:#475569;">${rider.bikeLabel}</span>` : ''}
            <br/>Velocidade: <b>${rider.speedKmh} km/h</b>
            ${distLabel ? `<br/>Distância a ti: <b>${distLabel}</b>` : ''}
          </div>`
        );
    });
  }, [ridersWithDistance, viewMode]);

  function handleFitAllPeloton() {
    if (!mapInstRef.current) return;
    const pts = [];
    if (gpsPos && typeof gpsPos.lat === 'number') {
      pts.push([gpsPos.lat, gpsPos.lon]);
    }
    ridersWithDistance.forEach((r) => {
      pts.push([r.lat, r.lon]);
    });
    if (pts.length >= 2) {
      mapInstRef.current.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 16 });
    } else if (pts.length === 1) {
      mapInstRef.current.setView(pts[0], 15, { animate: true });
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col landscape:grid landscape:grid-cols-12 landscape:gap-2.5 landscape:p-2.5 safe-x select-none overflow-hidden"
      style={{ background: '#09121d', color: '#f8fafc' }}
    >
      {/* =====================================================================
          COLUNA ESQUERDA (Landscape 7/12) / TOPO (Portrait):
          1. CARTÃO TURN-BY-TURN + "A SEGUIR"
          2. PRÓXIMA PARAGEM + BARRA DE PROGRESSO % E ETA (em Landscape)
         ===================================================================== */}
      <div className="landscape:col-span-7 flex flex-col justify-between min-h-0 shrink-0 landscape:shrink">
        {/* Cartão Principal Turn-by-Turn */}
        <div
          className="px-4 pt-3 pb-3 landscape:p-3.5 landscape:rounded-2xl shadow-lg"
          style={{
            background: 'linear-gradient(135deg, #11253c, #1e4466)',
            borderBottom: '1px solid rgba(255,255,255,0.14)',
          }}
        >
          {/* Barra superior (visível em Portrait; em Landscape os botões passam para a coluna direita) */}
          <div className="flex landscape:hidden items-center justify-between gap-2 mb-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300 truncate">
              {stage?.isFreeRide ? '⚡ Giro Livre' : `Dia ${stage?.day_number}`} · {stage?.title}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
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
                {ridersWithDistance.length > 0 && (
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

          {activeStep ? (
            <div className="flex items-center gap-3.5">
              <div
                className="w-20 h-20 landscape:w-24 landscape:h-24 rounded-2xl flex items-center justify-center shrink-0"
                style={{ background: 'rgba(9,18,29,0.55)', border: '1.5px solid rgba(255,255,255,0.18)' }}
              >
                <ManeuverGlyph
                  iconKind={activeStep.iconKind}
                  exitNumber={activeStep.exitNumber}
                  size={68}
                  color="#ffffff"
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-3xl landscape:text-4xl font-black tracking-tight text-emerald-400 leading-none">
                    {rerouting ? '🔄 A recalcular...' : formatManeuverDistance(distToManeuverMeters)}
                  </div>
                  <span className="hidden landscape:inline-block text-[10px] font-extrabold uppercase tracking-wider text-amber-300 truncate max-w-[140px]">
                    {stage?.isFreeRide ? '⚡ Livre' : `Dia ${stage?.day_number}`}
                  </span>
                </div>
                <div className="text-lg landscape:text-xl font-extrabold text-white leading-tight mt-1 line-clamp-2">
                  {activeStep.shortAction}
                </div>
                {activeStep.roadName && (
                  <div className="text-xs landscape:text-sm font-semibold text-sky-200 truncate mt-0.5">
                    {activeStep.roadName}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="text-sm font-bold text-slate-300 py-4">A calcular manobras...</div>
          )}

          {/* Sub-cartão compacto: Próxima curva / rotunda a seguir */}
          {nextStep && (
            <div
              className="mt-2.5 px-3 py-1.5 rounded-xl flex items-center justify-between gap-2"
              style={{ background: 'rgba(9,18,29,0.65)', border: '1px solid rgba(255,255,255,0.12)' }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[11px] font-extrabold uppercase text-slate-400 shrink-0">
                  A seguir:
                </span>
                <ManeuverGlyph
                  iconKind={nextStep.iconKind}
                  exitNumber={nextStep.exitNumber}
                  size={22}
                  color="#cbd5e1"
                />
                <span className="text-xs font-bold text-slate-100 truncate">
                  {nextStep.shortAction}
                  {nextStep.roadName ? ` (${nextStep.roadName})` : ''}
                </span>
              </div>
              <span className="text-xs font-mono font-bold text-amber-300 shrink-0">
                +{formatManeuverDistance(activeStep?.distance || 0)}
              </span>
            </div>
          )}
        </div>

        {/* Telemetria de Próxima Paragem & Progresso (apenas na Coluna Esquerda em Landscape) */}
        <div
          className="hidden landscape:flex flex-col justify-between p-3 rounded-2xl mt-2"
          style={{ background: '#131e2c', border: '1px solid #223244' }}
        >
          {nextRealStop && (
            <div
              className="px-3 py-2 rounded-xl flex items-center justify-between gap-2 mb-2"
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
      </div>

      {/* =====================================================================
          COLUNA DIREITA (Landscape 5/12) / CENTRO (Portrait):
          VELOCÍMETRO + SINAL DE LIMITE + PELOTÃO + CONTROLOS (ou Mapa em Tempo Real)
         ===================================================================== */}
      <div className="flex-1 landscape:col-span-5 flex flex-col justify-between px-4 py-2 landscape:p-0 min-h-0">
        {/* Barra de Controlos Superiores em Landscape */}
        <div className="hidden landscape:flex items-center justify-between gap-1.5 mb-2 shrink-0">
          <button
            type="button"
            onClick={onToggleVoice}
            className="px-2.5 py-2 rounded-xl text-xs font-bold bg-slate-800 text-white border border-slate-700"
            title="Voz Turn-by-Turn"
          >
            {voiceEnabled ? '🔊 Voz' : '🔇 Mudo'}
          </button>

          <button
            type="button"
            onClick={() => setViewMode(viewMode === 'cockpit' ? 'map' : 'cockpit')}
            className="flex-1 py-2 px-2.5 rounded-xl text-xs font-extrabold text-white flex items-center justify-center gap-1.5 border border-slate-700"
            style={{ background: viewMode === 'map' ? '#1E466E' : '#131e2c' }}
          >
            <span>{viewMode === 'cockpit' ? '🗺️ Mapa Pelotão' : '🧭 Velocímetro'}</span>
            {ridersWithDistance.length > 0 && (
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
          <div className="relative flex-1 w-full rounded-2xl overflow-hidden border border-slate-700 min-h-0">
            <div ref={mapElRef} className="w-full h-full" />

            {/* Barra Superior Flutuante: Estado do Pelotão & Partilha GPS */}
            <div
              className="absolute top-2 left-2 right-2 z-[400] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-1.5 shadow-lg"
              style={{ background: 'rgba(13,21,32,0.92)', border: '1px solid rgba(255,255,255,0.16)' }}
            >
              <div className="min-w-0">
                <div className="text-[10.5px] font-extrabold text-amber-300 flex items-center gap-1">
                  <span>🏍️ Pelotão ({ridersWithDistance.length + 1})</span>
                  <span
                    className="inline-block w-2 h-2 rounded-full"
                    style={{
                      background: realtimeStatus === 'connected' ? '#10b981' : '#f59e0b',
                    }}
                  />
                </div>
                <div className="text-[10px] text-slate-300 truncate">
                  {ridersWithDistance.length === 0
                    ? 'A aguardar grupo...'
                    : ridersWithDistance
                        .map(
                          (r) =>
                            `${r.displayName.split(' ')[0]} (${
                              r.distanceMeters != null ? formatRemainingKm(r.distanceMeters) : '--'
                            })`
                        )
                        .join(' · ')}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {ridersWithDistance.length > 0 && (
                  <button
                    type="button"
                    onClick={handleFitAllPeloton}
                    className="px-2 py-1 rounded-lg text-[10.5px] font-bold bg-sky-700 text-white"
                  >
                    🎯
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShareGroupLive((v) => !v)}
                  className="px-2 py-1 rounded-lg text-[10.5px] font-bold"
                  style={
                    shareGroupLive
                      ? { background: '#059669', color: '#fff' }
                      : { background: '#334155', color: '#cbd5e1' }
                  }
                >
                  {shareGroupLive ? '📡' : '🙈'}
                </button>
              </div>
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

            {/* Bloco Velocidade Atual vs. Sinal de Limite */}
            <div
              className={`flex-1 w-full rounded-3xl landscape:rounded-2xl p-4 landscape:p-3 flex items-center justify-around gap-2 transition ${
                isOverSpeedLimit ? 'speed-limit-exceeded' : ''
              }`}
              style={{
                background: '#131e2c',
                border: '1.5px solid #223244',
              }}
            >
              <div className="text-center">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                  Velocidade
                </div>
                <div
                  className="text-6xl landscape:text-5xl font-black tracking-tight leading-none mt-1"
                  style={{ color: isOverSpeedLimit ? '#f87171' : '#ffffff' }}
                >
                  {currentSpeedKmh}
                </div>
                <div className="text-xs font-bold text-slate-400 mt-1">km/h</div>
              </div>

              <div className="flex flex-col items-center">
                <div
                  className="w-24 h-24 landscape:w-20 landscape:h-20 rounded-full bg-white text-slate-950 flex items-center justify-center shadow-lg"
                  style={{ border: '7px solid #dc2626' }}
                >
                  <span className="text-3xl landscape:text-2xl font-black tracking-tighter">
                    {effectiveSpeedLimit}
                  </span>
                </div>
                <span
                  className="text-[10px] font-extrabold uppercase mt-1.5 text-center"
                  style={{ color: isOverSpeedLimit ? '#fca5a5' : '#94a3b8' }}
                >
                  {isOverSpeedLimit ? '⚠️ ACIMA LIMITE' : 'Limite Local'}
                </span>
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

            {/* Cartão Compacto do Pelotão */}
            <button
              type="button"
              onClick={() => setViewMode('map')}
              className="w-full px-3 py-2 rounded-2xl flex items-center justify-between text-xs transition shrink-0"
              style={{ background: '#131e2c', border: '1px solid #223244' }}
            >
              <span className="font-bold text-slate-200 truncate">
                🏍️{' '}
                {ridersWithDistance.length === 0
                  ? shareGroupLive
                    ? 'Pelotão: a partilhar GPS'
                    : 'Pelotão: GPS pausado'
                  : `${ridersWithDistance.length} mota(s) · máx ${formatRemainingKm(
                      farthestRider?.distanceMeters || 0
                    )}`}
              </span>
              <span className="font-bold text-sky-400 shrink-0 ml-1">Mapa →</span>
            </button>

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

      {/* =====================================================================
          RODAPÉ DE TELEMETRIA (Apenas em Portrait — em Landscape já está à esquerda)
         ===================================================================== */}
      <div
        className="landscape:hidden px-4 pt-3 pb-3.5 shrink-0"
        style={{
          background: '#131e2c',
          borderTop: '1px solid #223244',
        }}
      >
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
    </div>
  );
}
