import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
import ManeuverGlyph from './ManeuverGlyph';
import {
  haversineMeters,
  formatManeuverDistance,
  formatRemainingKm,
  formatEtaTime,
  fetchLocalRoadSpeedLimit,
} from '../utils/turnByTurnEngine';

export default function CockpitNavView({
  stage,
  routeData,
  onExitNavigation,
  voiceEnabled,
  onToggleVoice,
  speedMarginKmh = 3,
}) {
  const [viewMode, setViewMode] = useState('cockpit'); // 'cockpit' | 'map'
  const [gpsPos, setGpsPos] = useState(null);
  const [gpsError, setGpsError] = useState('');
  const [simMode, setSimMode] = useState(false);
  const [simStepIndex, setSimStepIndex] = useState(0);

  const [currentSpeedKmh, setCurrentSpeedKmh] = useState(0);
  const [roadSpeedLimit, setRoadSpeedLimit] = useState(null);
  const [currentStepIdx, setCurrentStepIdx] = useState(0);

  const lastSpokenStepIdRef = useRef('');
  const wakeLockRef = useRef(null);
  const mapElRef = useRef(null);
  const mapInstRef = useRef(null);
  const motoMarkerRef = useRef(null);

  const steps = routeData?.steps || [];
  const stopsProgress = routeData?.stopsProgress || [];
  const totalDist = routeData?.totalDistanceMeters || 0;
  const totalDur = routeData?.totalDurationSeconds || 0;

  // Manter ecrã do iPhone 7 Plus sempre ligado durante a condução
  useEffect(() => {
    let active = true;
    async function requestWakeLock() {
      try {
        if ('wakeLock' in navigator && active) {
          wakeLockRef.current = await navigator.wakeLock.request('screen');
        }
      } catch {
        // iOS mais antigo ignora silenciosamente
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
        // pos.coords.speed vem em m/s; converte para km/h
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

  // Modo Demonstração / Simulador (permite testar curvas e alertas sem sair de casa)
  useEffect(() => {
    if (!simMode || steps.length === 0) return;
    const st = steps[Math.min(simStepIndex, steps.length - 1)];
    if (st) {
      setGpsPos({ lat: st.lat, lon: st.lon, heading: 0, accuracy: 5 });
      setCurrentSpeedKmh(st.fallbackSpeedLimit === 120 ? 118 : 64);
    }
  }, [simMode, simStepIndex, steps]);

  // Determina qual o passo Turn-by-Turn ativo com base na posição GPS
  useEffect(() => {
    if (!gpsPos || steps.length === 0) return;

    if (simMode) {
      setCurrentStepIdx(Math.min(simStepIndex, steps.length - 1));
      return;
    }

    // Procura a manobra mais próxima à frente (a partir do índice atual - 1)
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

    // Se já passámos muito perto (< 28m) do ponto da manobra atual, avança para a próxima curva
    if (bestDist < 28 && bestIdx + 1 < steps.length) {
      setCurrentStepIdx(bestIdx + 1);
    } else {
      setCurrentStepIdx(bestIdx);
    }
  }, [gpsPos, steps, simMode, simStepIndex]);

  // Consulta o limite de velocidade da estrada atual (OpenStreetMap Overpass + fallback do troço)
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

  // Distância exata até à próxima curva / rotunda
  const distToManeuverMeters =
    gpsPos && activeStep
      ? Math.max(0, Math.round(haversineMeters(gpsPos.lat, gpsPos.lon, activeStep.lat, activeStep.lon)))
      : activeStep?.distance || 0;

  // Cálculo de progresso total da etapa, km restantes e ETA final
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

  // Próxima paragem real (não apenas via-point oculto, ou o destino final)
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

  // Limite de velocidade efetivo e verificação de excesso
  const effectiveSpeedLimit = roadSpeedLimit || activeStep?.fallbackSpeedLimit || 50;
  const isOverSpeedLimit = currentSpeedKmh > effectiveSpeedLimit + speedMarginKmh;

  // Anúncio por Voz PT-PT quando entra numa nova manobra
  useEffect(() => {
    if (!voiceEnabled || !activeStep) return;
    if (lastSpokenStepIdRef.current === activeStep.id) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    lastSpokenStepIdRef.current = activeStep.id;
    window.speechSynthesis.cancel();
    const distPhrase =
      distToManeuverMeters > 40 ? `A ${formatManeuverDistance(distToManeuverMeters)}, ` : '';
    const roadPhrase = activeStep.roadName ? ` para ${activeStep.roadName}` : '';
    const utter = new SpeechSynthesisUtterance(
      `${distPhrase}${activeStep.shortAction}${roadPhrase}.`
    );
    utter.lang = 'pt-PT';
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  }, [activeStep?.id, voiceEnabled]);

  // Inicialização do Mini-Mapa Leaflet quando o piloto alterna para 'map'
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

    const motoIcon = L.divIcon({
      className: '',
      html: `<div style="width:26px;height:26px;border-radius:999px;background:#10b981;border:3px solid #fff;box-shadow:0 0 0 6px rgba(16,185,129,0.3);"></div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });
    motoMarkerRef.current = L.marker(initialCenter, { icon: motoIcon }).addTo(map);
    mapInstRef.current = map;

    return () => {
      if (mapInstRef.current) {
        mapInstRef.current.remove();
        mapInstRef.current = null;
      }
    };
  }, [viewMode]);

  useEffect(() => {
    if (viewMode === 'map' && mapInstRef.current && motoMarkerRef.current && gpsPos) {
      motoMarkerRef.current.setLatLng([gpsPos.lat, gpsPos.lon]);
      mapInstRef.current.panTo([gpsPos.lat, gpsPos.lon], { animate: true });
    }
  }, [gpsPos, viewMode]);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-between select-none"
      style={{ background: '#09121d', color: '#f8fafc' }}
    >
      {/* 1. CARTÃO PRINCIPAL TURN-BY-TURN (Curva / Rotunda Atual) */}
      <div
        className="px-4 pt-3 pb-3.5 shadow-lg shrink-0"
        style={{
          background: 'linear-gradient(135deg, #11253c, #1e4466)',
          borderBottom: '1px solid rgba(255,255,255,0.14)',
        }}
      >
        <div className="max-w-lg mx-auto">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300 truncate">
              Dia {stage?.day_number} · {stage?.title}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onToggleVoice}
                className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white/10 text-white border border-white/15"
                title="Voz Turn-by-Turn"
              >
                {voiceEnabled ? '🔊 Voz' : '🔇 Mudo'}
              </button>
              <button
                type="button"
                onClick={() => setViewMode(viewMode === 'cockpit' ? 'map' : 'cockpit')}
                className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white/10 text-white border border-white/15"
              >
                {viewMode === 'cockpit' ? '🗺️ Mapa' : '🧭 Cockpit'}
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
                className="w-20 h-20 rounded-2xl flex items-center justify-center shrink-0"
                style={{ background: 'rgba(9,18,29,0.55)', border: '1.5px solid rgba(255,255,255,0.18)' }}
              >
                <ManeuverGlyph
                  iconKind={activeStep.iconKind}
                  exitNumber={activeStep.exitNumber}
                  size={66}
                  color="#ffffff"
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="text-3xl font-black tracking-tight text-emerald-400 leading-none">
                  {formatManeuverDistance(distToManeuverMeters)}
                </div>
                <div className="text-lg font-extrabold text-white leading-tight mt-1">
                  {activeStep.shortAction}
                </div>
                {activeStep.roadName && (
                  <div className="text-xs font-semibold text-sky-200 truncate mt-0.5">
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
                  size={24}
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
      </div>

      {/* 2. ÁREA CENTRAL: VELOCÍMETRO + SINAL DE LIMITE (ou Mini-Mapa Leaflet) */}
      <div className="flex-1 flex flex-col justify-center px-4 py-2 max-w-lg mx-auto w-full min-h-0">
        {viewMode === 'map' ? (
          <div className="relative flex-1 w-full rounded-2xl overflow-hidden border border-slate-700">
            <div ref={mapElRef} className="w-full h-full" />
            {/* Velocímetro flutuante compacto sobre o mapa */}
            <div
              className={`absolute bottom-3 left-3 z-[400] px-3 py-2 rounded-2xl flex items-center gap-3 shadow-lg ${
                isOverSpeedLimit ? 'speed-limit-exceeded' : ''
              }`}
              style={{ background: 'rgba(13,21,32,0.92)', border: '1.5px solid #334155' }}
            >
              <div>
                <div className="text-2xl font-black leading-none">{currentSpeedKmh}</div>
                <div className="text-[10px] font-bold text-slate-400">km/h</div>
              </div>
              <div
                className="w-11 h-11 rounded-full bg-white text-slate-950 flex items-center justify-center font-black text-base shrink-0"
                style={{ border: '4px solid #dc2626' }}
              >
                {effectiveSpeedLimit}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-3 my-auto">
            {gpsError && !simMode && (
              <div className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-500/20 text-amber-200 border border-amber-400/30 text-center">
                📡 {gpsError}
              </div>
            )}

            {/* Bloco Velocidade Atual vs. Sinal de Limite */}
            <div
              className={`w-full rounded-3xl p-4 flex items-center justify-around gap-3 transition ${
                isOverSpeedLimit ? 'speed-limit-exceeded' : ''
              }`}
              style={{
                background: '#131e2c',
                border: '1.5px solid #223244',
              }}
            >
              {/* Velocidade GPS da Mota */}
              <div className="text-center">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                  Velocidade
                </div>
                <div
                  className="text-6xl font-black tracking-tight leading-none mt-1"
                  style={{ color: isOverSpeedLimit ? '#f87171' : '#ffffff' }}
                >
                  {currentSpeedKmh}
                </div>
                <div className="text-xs font-bold text-slate-400 mt-1">km/h</div>
              </div>

              {/* Sinal de Trânsito de Limite Local */}
              <div className="flex flex-col items-center">
                <div
                  className="w-24 h-24 rounded-full bg-white text-slate-950 flex items-center justify-center shadow-lg"
                  style={{ border: '8px solid #dc2626' }}
                >
                  <span className="text-3xl font-black tracking-tighter">
                    {effectiveSpeedLimit}
                  </span>
                </div>
                <span
                  className="text-[10.5px] font-extrabold uppercase mt-1.5"
                  style={{ color: isOverSpeedLimit ? '#fca5a5' : '#94a3b8' }}
                >
                  {isOverSpeedLimit ? '⚠️ ACIMA DO LIMITE!' : 'Limite Local'}
                </span>
              </div>
            </div>

            {/* Controlo rápido de Simulação (útil para testar curvas em casa) */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSimMode(!simMode);
                  setSimStepIndex(0);
                }}
                className="px-3 py-1 rounded-lg text-[11px] font-bold"
                style={{
                  background: simMode ? 'rgba(214,186,130,0.22)' : 'rgba(255,255,255,0.06)',
                  color: simMode ? '#f3dfae' : '#94a3b8',
                  border: '1px solid rgba(255,255,255,0.1)',
                }}
              >
                {simMode ? '🧪 Simulador Ativo (Sair)' : '🧪 Simular Curvas'}
              </button>
              {simMode && (
                <>
                  <button
                    type="button"
                    onClick={() => setSimStepIndex((i) => Math.max(0, i - 1))}
                    className="px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-800 text-white"
                  >
                    ◀ Ant.
                  </button>
                  <button
                    type="button"
                    onClick={() => setSimStepIndex((i) => Math.min(steps.length - 1, i + 1))}
                    className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-700 text-white"
                  >
                    Próx. Curva ▶
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 3. RODAPÉ DE TELEMETRIA: PRÓXIMA PARAGEM + BARRA % ETAPA + HORA DE CHEGADA */}
      <div
        className="px-4 pt-3 pb-3.5 shrink-0"
        style={{
          background: '#131e2c',
          borderTop: '1px solid #223244',
        }}
      >
        <div className="max-w-lg mx-auto space-y-2.5">
          {/* Próxima Paragem */}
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

          {/* Barra de Percentagem da Etapa & Hora Prevista de Chegada */}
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
    </div>
  );
}
