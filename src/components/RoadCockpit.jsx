import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
import { getSupabaseClient } from '../lib/supabase';
import {
  formatMinutesToHoursAndMinutes,
  resolveWaypointTimezoneOffset,
} from '../utils/timelineUtils';

const WAYPOINT_CATEGORIES = {
  moto_parking: { label: 'Estacionamento / Visita a Pé', shortLabel: 'Estac. / A Pé', color: '#059669', icon: '🅿️' },
  fuel: { label: 'Combustível', shortLabel: 'Combustível', color: '#2B5B84', icon: '⛽' },
  restaurant: { label: 'Restaurante / Almoço', shortLabel: 'Restaurante', color: '#d97706', icon: '🍽️' },
  coffee_stop: { label: 'Paragem / Café', shortLabel: 'Café', color: '#0d9488', icon: '☕' },
  toll: { label: 'Portagem / Scut', shortLabel: 'Portagem', color: '#b45309', icon: '🛣️' },
  workshop: { label: 'Oficina / Pneus', shortLabel: 'Oficina', color: '#991b1b', icon: '🔧' },
  hotel: { label: 'Hotel / Pernoita', shortLabel: 'Hotel', color: '#6d28d9', icon: '🏨' },
  viewpoint: { label: 'Miradouro', shortLabel: 'Miradouro', color: '#4f46e5', icon: '📸' },
  zbe_warning: { label: 'Alerta ZBE / Radar', shortLabel: 'Alerta ZBE', color: '#dc2626', icon: '⚠️' },
  meeting_point: { label: 'Encontro / Referência', shortLabel: 'Encontro', color: '#475569', icon: '📍' },
  via_point: { label: 'Ponto de Passagem', shortLabel: 'Passagem', color: '#2563eb', icon: '🧭' },
};

const WALK_STOP_TYPES = {
  parking_start: { label: 'Ponto de Partida / Estac.', icon: '🅿️', color: '#1E466E' },
  monument: { label: 'Monumento / Convento', icon: '🏛️', color: '#7c3aed' },
  restaurant: { label: 'Restaurante / Almoço', icon: '🍽️', color: '#d97706' },
  viewpoint: { label: 'Praça / Miradouro', icon: '📸', color: '#0284c7' },
  coffee: { label: 'Café / Esplanada', icon: '☕', color: '#0d9488' },
  return_moto: { label: 'Regresso às Motas', icon: '🏍️', color: '#059669' },
};

const MULTI_STAGE_PALETTE = [
  '#1E466E', '#059669', '#D97706', '#7C3AED', '#DC2626',
  '#0284C7', '#DB2777', '#4F46E5', '#0D9488', '#EA580C',
];

function getCategoryMeta(key) {
  return WAYPOINT_CATEGORIES[key] || { label: 'Ponto', shortLabel: 'Ponto', color: '#475569', icon: '📍' };
}

function buildNavUrls(lat, lon, label = '') {
  const cleanLat = Number(lat).toFixed(6);
  const cleanLon = Number(lon).toFixed(6);
  const encLabel = encodeURIComponent(label || `${cleanLat},${cleanLon}`);
  return {
    googleMaps: `https://www.google.com/maps/dir/?api=1&destination=${cleanLat},${cleanLon}&travelmode=driving`,
    waze: `https://waze.com/ul?ll=${cleanLat},${cleanLon}&navigate=yes`,
    appleMaps: `https://maps.apple.com/?daddr=${cleanLat},${cleanLon}&q=${encLabel}`,
    geoUri: `geo:${cleanLat},${cleanLon}?q=${cleanLat},${cleanLon}(${encLabel})`,
  };
}

export default function RoadCockpit({ trip, stages, onRefresh }) {
  const supabase = getSupabaseClient();
  const [selectedStageId, setSelectedStageId] = useState(() => {
    const saved = localStorage.getItem(`ma_road_stage_${trip?.id}`);
    if (saved && stages.some((s) => s.id === saved)) return saved;
    return stages[0]?.id || '';
  });
  const [mapMode, setMapMode] = useState('single'); // 'single' | 'all'
  const [waypoints, setWaypoints] = useState([]);
  const [loadingWps, setLoadingWps] = useState(false);
  const [selectedWpId, setSelectedWpId] = useState(null);
  const [expandedWalkWpId, setExpandedWalkWpId] = useState(null);
  const [heroImgError, setHeroImgError] = useState(false);
  const [gpsActive, setGpsActive] = useState(false);
  const [userPos, setUserPos] = useState(null);

  const mapRef = useRef(null);
  const mapInstance = useRef(null);
  const layerGroup = useRef(null);
  const userMarkerRef = useRef(null);
  const watchIdRef = useRef(null);
  const markersByIdRef = useRef({});

  // Sincroniza etapa selecionada quando muda a viagem ou lista de etapas
  useEffect(() => {
    if (!stages || stages.length === 0) {
      setSelectedStageId('');
      setWaypoints([]);
      return;
    }
    const saved = localStorage.getItem(`ma_road_stage_${trip?.id}`);
    if (saved && stages.some((s) => s.id === saved)) {
      setSelectedStageId(saved);
    } else if (!stages.some((s) => s.id === selectedStageId)) {
      setSelectedStageId(stages[0].id);
    }
  }, [trip?.id, stages]);

  const activeStage = stages.find((s) => s.id === selectedStageId) || stages[0] || null;
  const activeStageIdx = activeStage ? stages.findIndex((s) => s.id === activeStage.id) : 0;

  useEffect(() => {
    setHeroImgError(false);
    setSelectedWpId(null);
    setExpandedWalkWpId(null);
    if (activeStage?.id) {
      localStorage.setItem(`ma_road_stage_${trip?.id}`, activeStage.id);
      loadWaypoints(activeStage.id);
    } else {
      setWaypoints([]);
    }
  }, [activeStage?.id, activeStage?.hero_photo_url]);

  async function loadWaypoints(stageId) {
    if (!supabase || !stageId) return;
    setLoadingWps(true);
    try {
      const { data, error } = await supabase
        .from('route_waypoints')
        .select('*')
        .eq('stage_id', stageId)
        .order('km_from_start', { ascending: true });
      if (error) throw error;
      const list = (data || []).map((w) => ({
        ...w,
        sub_itinerary: Array.isArray(w.sub_itinerary) ? w.sub_itinerary : [],
      }));
      setWaypoints(list);
      const firstWalk = list.find((w) => w.sub_itinerary.length > 0);
      if (firstWalk) setExpandedWalkWpId(firstWalk.id);
    } catch (err) {
      console.error('Erro ao carregar paragens:', err);
      setWaypoints([]);
    } finally {
      setLoadingWps(false);
    }
  }

  // Inicializa Leaflet
  useEffect(() => {
    if (mapInstance.current || !mapRef.current) return;
    const map = L.map(mapRef.current, { zoomControl: true }).setView([38.75, -8.5], 6);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap',
    }).addTo(map);
    layerGroup.current = L.layerGroup().addTo(map);
    mapInstance.current = map;

    const ro = new ResizeObserver(() => {
      if (mapInstance.current) mapInstance.current.invalidateSize({ animate: false });
    });
    ro.observe(mapRef.current);
    return () => {
      ro.disconnect();
      if (mapInstance.current) {
        mapInstance.current.remove();
        mapInstance.current = null;
      }
    };
  }, []);

  // Renderiza traçado e alfinetes no mapa
  useEffect(() => {
    if (!mapInstance.current || !layerGroup.current) return;
    layerGroup.current.clearLayers();
    markersByIdRef.current = {};

    if (mapMode === 'all') {
      const allBounds = [];
      stages.forEach((st, idx) => {
        const pts = Array.isArray(st.route_geometry) ? st.route_geometry : [];
        if (pts.length > 0) {
          const color = MULTI_STAGE_PALETTE[idx % MULTI_STAGE_PALETTE.length];
          const isCurrent = st.id === activeStage?.id;
          L.polyline(pts, { color: '#ffffff', weight: isCurrent ? 8 : 6, opacity: 0.75 }).addTo(layerGroup.current);
          L.polyline(pts, { color, weight: isCurrent ? 5.5 : 4, opacity: isCurrent ? 1 : 0.8 })
            .bindPopup(`<b>Dia ${st.day_number}: ${st.title}</b><br>${st.origin_name} → ${st.destination_name}<br>${st.estimated_distance_km} km`)
            .on('click', () => {
              setSelectedStageId(st.id);
              setMapMode('single');
            })
            .addTo(layerGroup.current);
          pts.forEach((p) => allBounds.push(p));

          const dayIcon = L.divIcon({
            className: '',
            html: `<div class="stage-day-badge" style="border-color:${color}">Dia ${st.day_number}</div>`,
            iconSize: [48, 22],
            iconAnchor: [24, 11],
          });
          L.marker(pts[0], { icon: dayIcon }).addTo(layerGroup.current);
        }
      });
      if (allBounds.length > 0) {
        mapInstance.current.fitBounds(allBounds, { padding: [30, 30] });
      }
      return;
    }

    if (!activeStage) return;
    const coords = Array.isArray(activeStage.route_geometry) ? activeStage.route_geometry : [];
    const bounds = [];

    if (coords.length > 0) {
      L.polyline(coords, { color: '#cbd5e1', weight: 8, opacity: 0.8 }).addTo(layerGroup.current);
      L.polyline(coords, { color: '#1E466E', weight: 5, opacity: 0.95 }).addTo(layerGroup.current);
      coords.forEach((p) => bounds.push(p));
    }

    waypoints.forEach((wp) => {
      if (typeof wp.latitude !== 'number' || typeof wp.longitude !== 'number') return;
      const cfg = getCategoryMeta(wp.waypoint_type);
      const isSelected = wp.id === selectedWpId;
      const size = isSelected ? 34 : 28;
      const anchor = size / 2;

      const icon = L.divIcon({
        className: '',
        html: `<div class="${isSelected ? 'wp-pin-selected' : ''}" style="background:${cfg.color};width:${size}px;height:${size}px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:${isSelected ? 16 : 14}px;border:2px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.45);">${cfg.icon}</div>`,
        iconSize: [size, size],
        iconAnchor: [anchor, anchor],
      });

      const nav = buildNavUrls(wp.latitude, wp.longitude, wp.name);
      const popupHtml = `
        <div style="min-width:170px;font-family:system-ui,sans-serif;">
          <b>${wp.name}</b><br/>
          <span style="font-size:11px;color:#475569;">${cfg.label} · km ${wp.km_from_start}</span>
          ${wp.arrival_time ? `<br/><span style="font-size:11px;color:#059669;font-weight:700;">🕒 ${wp.arrival_time}${wp.departure_time && wp.departure_time !== wp.arrival_time ? ` → ${wp.departure_time}` : ''}</span>` : ''}
          <div style="margin-top:6px;display:flex;gap:6px;">
            <a href="${nav.googleMaps}" target="_blank" rel="noopener noreferrer" style="background:#1E466E;color:#fff;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:700;text-decoration:none;">Google Maps</a>
            <a href="${nav.waze}" target="_blank" rel="noopener noreferrer" style="background:#0284c7;color:#fff;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:700;text-decoration:none;">Waze</a>
          </div>
        </div>
      `;

      const mk = L.marker([wp.latitude, wp.longitude], {
        icon,
        zIndexOffset: isSelected ? 1000 : 100,
      })
        .bindPopup(popupHtml)
        .on('click', () => setSelectedWpId(wp.id))
        .addTo(layerGroup.current);

      markersByIdRef.current[wp.id] = mk;
      bounds.push([wp.latitude, wp.longitude]);

      // Circuito a pé se selecionado
      const walkStops = Array.isArray(wp.sub_itinerary) ? wp.sub_itinerary : [];
      const geoWalk = walkStops.filter((s) => typeof s.latitude === 'number' && typeof s.longitude === 'number');
      if (geoWalk.length > 0 && isSelected) {
        const loop = [
          [wp.latitude, wp.longitude],
          ...geoWalk.map((s) => [s.latitude, s.longitude]),
          [wp.latitude, wp.longitude],
        ];
        L.polyline(loop, { color: '#f59e0b', weight: 3, dashArray: '6, 6' }).addTo(layerGroup.current);
        geoWalk.forEach((st, idx) => {
          const stCfg = WALK_STOP_TYPES[st.type] || WALK_STOP_TYPES.monument;
          const wIcon = L.divIcon({
            className: '',
            html: `<div style="background:${stCfg.color};color:#fff;width:22px;height:22px;border-radius:7px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;border:2px solid #fff;">${idx + 1}</div>`,
            iconSize: [22, 22],
            iconAnchor: [11, 11],
          });
          L.marker([st.latitude, st.longitude], { icon: wIcon })
            .bindPopup(`<b>🚶 ${idx + 1}. ${st.title}</b><br/>${st.time || ''}`)
            .addTo(layerGroup.current);
        });
      }
    });

    if (bounds.length === 1) {
      mapInstance.current.setView(bounds[0], 15);
    } else if (bounds.length > 1) {
      mapInstance.current.fitBounds(bounds, { padding: [32, 32] });
    }
  }, [activeStage?.id, waypoints, mapMode, stages]);

  // GPS em tempo real no cockpit
  function toggleGpsTracking() {
    if (gpsActive) {
      if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
      if (userMarkerRef.current && mapInstance.current) {
        mapInstance.current.removeLayer(userMarkerRef.current);
        userMarkerRef.current = null;
      }
      setGpsActive(false);
      setUserPos(null);
      return;
    }

    if (!('geolocation' in navigator)) {
      alert('Geolocalização não suportada neste dispositivo.');
      return;
    }

    setGpsActive(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const coords = [pos.coords.latitude, pos.coords.longitude];
        setUserPos(coords);
        if (mapInstance.current) {
          if (!userMarkerRef.current) {
            const motoIcon = L.divIcon({
              className: '',
              html: `<div style="width:18px;height:18px;border-radius:999px;background:#10b981;border:3px solid #ffffff;box-shadow:0 0 0 6px rgba(16,185,129,0.35);"></div>`,
              iconSize: [18, 18],
              iconAnchor: [9, 9],
            });
            userMarkerRef.current = L.marker(coords, { icon: motoIcon, zIndexOffset: 2000 }).addTo(mapInstance.current);
          } else {
            userMarkerRef.current.setLatLng(coords);
          }
          mapInstance.current.panTo(coords);
        }
      },
      (err) => {
        console.warn('Erro GPS:', err);
        setGpsActive(false);
        alert('Não foi possível obter a localização GPS. Verifica as permissões do navegador.');
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 12000 }
    );
  }

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
    };
  }, []);

  function focusWaypointOnMap(wp) {
    setSelectedWpId(wp.id);
    setMapMode('single');
    if (mapInstance.current && typeof wp.latitude === 'number' && typeof wp.longitude === 'number') {
      mapInstance.current.flyTo([wp.latitude, wp.longitude], 16, { animate: true, duration: 0.65 });
      setTimeout(() => {
        const mk = markersByIdRef.current[wp.id];
        if (mk) mk.openPopup();
      }, 250);
    }
  }

  function stepStage(delta) {
    if (stages.length <= 1) return;
    const nextIdx = (activeStageIdx + delta + stages.length) % stages.length;
    setSelectedStageId(stages[nextIdx].id);
    setMapMode('single');
  }

  if (!activeStage) {
    return (
      <div className="df-card p-8 text-center space-y-2">
        <div className="text-3xl">🗺️</div>
        <h2 className="text-base font-bold m-0">Esta viagem ainda não tem etapas planeadas</h2>
        <p className="text-xs m-0" style={{ color: 'var(--muted)' }}>
          Cria as etapas no MotoAtlas Studio e elas aparecerão automaticamente aqui no MotoAtlas Road.
        </p>
      </div>
    );
  }

  const isWalkDay =
    activeStage.road_type === 'walking' ||
    (Number(activeStage.estimated_distance_km) === 0 &&
      (!Array.isArray(activeStage.route_geometry) || activeStage.route_geometry.length === 0));

  const coverUrl = (activeStage.hero_photo_url || '').trim();
  const hasCover = Boolean(coverUrl) && !heroImgError;

  const destinationWp = waypoints.length > 0 ? waypoints[waypoints.length - 1] : null;
  const routeCoords = Array.isArray(activeStage.route_geometry) ? activeStage.route_geometry : [];
  const finalCoords =
    destinationWp && typeof destinationWp.latitude === 'number'
      ? [destinationWp.latitude, destinationWp.longitude]
      : routeCoords.length > 0
      ? routeCoords[routeCoords.length - 1]
      : null;

  const quickNav = finalCoords
    ? buildNavUrls(finalCoords[0], finalCoords[1], activeStage.destination_name || activeStage.title)
    : null;

  const firstDep = waypoints[0]?.departure_time || waypoints[0]?.arrival_time || '';
  const lastArr = waypoints.length > 0 ? waypoints[waypoints.length - 1]?.arrival_time || '' : '';
  const formattedDate = activeStage.stage_date
    ? new Date(`${activeStage.stage_date}T12:00:00`).toLocaleDateString('pt-PT', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
      })
    : '';

  return (
    <div className="space-y-4">
      {/* Seletor Rápido de Etapas (Chips horizontais tácteis) */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
        <button
          type="button"
          onClick={() => stepStage(-1)}
          disabled={stages.length <= 1}
          className="df-input w-9 h-9 flex items-center justify-center font-bold shrink-0 disabled:opacity-40"
          title="Etapa anterior"
        >
          ‹
        </button>

        <div className="flex items-center gap-1.5 flex-1 overflow-x-auto">
          {stages.map((st, idx) => {
            const isActive = st.id === activeStage.id;
            const dotColor = MULTI_STAGE_PALETTE[idx % MULTI_STAGE_PALETTE.length];
            const stIsWalk =
              st.road_type === 'walking' ||
              (Number(st.estimated_distance_km) === 0 &&
                (!Array.isArray(st.route_geometry) || st.route_geometry.length === 0));
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  setSelectedStageId(st.id);
                  setMapMode('single');
                }}
                className="px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 border transition flex items-center gap-1.5"
                style={
                  isActive
                    ? {
                        background: 'linear-gradient(135deg, #12263d, #1e4466)',
                        color: '#ffffff',
                        borderColor: '#d6ba82',
                        boxShadow: '0 2px 8px rgba(0,0,0,0.28)',
                      }
                    : {
                        background: 'var(--surface)',
                        color: 'var(--text)',
                        borderColor: 'var(--line)',
                      }
                }
              >
                <span
                  style={{
                    width: '8px',
                    height: '8px',
                    borderRadius: '999px',
                    background: dotColor,
                    display: 'inline-block',
                  }}
                />
                <span>Dia {st.day_number}</span>
                <span className="opacity-75 font-medium hidden sm:inline">
                  · {stIsWalk ? 'A Pé' : `${Math.round(Number(st.estimated_distance_km) || 0)} km`}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => stepStage(1)}
          disabled={stages.length <= 1}
          className="df-input w-9 h-9 flex items-center justify-center font-bold shrink-0 disabled:opacity-40"
          title="Etapa seguinte"
        >
          ›
        </button>
      </div>

      {/* PAINEL PRINCIPAL DA ETAPA COM IMAGEM IDENTIFICATIVA (HERO BANNER) */}
      <section className="df-card overflow-hidden">
        <div className="relative w-full h-48 sm:h-60 md:h-64 bg-slate-900 overflow-hidden">
          {hasCover ? (
            <img
              src={coverUrl}
              alt={`Dia ${activeStage.day_number} — ${activeStage.title}`}
              onError={() => setHeroImgError(true)}
              className="w-full h-full object-cover object-center block transition-transform duration-500"
            />
          ) : (
            <div
              className="w-full h-full flex flex-col items-center justify-center gap-1.5"
              style={{
                background: 'linear-gradient(135deg, #0d1d30 0%, #173653 55%, #244f78 100%)',
              }}
            >
              <span className="text-4xl opacity-85">{isWalkDay ? '🚶' : '🏍️'}</span>
              <span className="text-xs font-semibold tracking-wide uppercase opacity-70 text-slate-200">
                Dia {activeStage.day_number} · {activeStage.destination_name || activeStage.origin_name}
              </span>
            </div>
          )}

          {/* Gradiente escuro para leitura nítida sobre qualquer fotografia */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#09121d] via-[#09121d]/45 to-black/20 pointer-events-none" />

          {/* Barra Superior sobre a Capa: Badge Dia + Data + Modalidade */}
          <div className="absolute top-3 left-3.5 right-3.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className="px-3 py-1 rounded-full text-xs font-extrabold tracking-wider uppercase shadow-lg inline-flex items-center gap-1.5"
                style={{
                  backgroundColor: 'rgba(18, 38, 61, 0.92)',
                  color: '#f5b942',
                  border: '1px solid rgba(245, 185, 66, 0.6)',
                  backdropFilter: 'blur(6px)',
                }}
              >
                <span>{isWalkDay ? '🚶' : '🏍️'}</span>
                <span>Dia {activeStage.day_number}</span>
              </span>

              {formattedDate && (
                <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-black/55 text-white backdrop-blur-sm border border-white/15">
                  📅 {formattedDate}
                </span>
              )}
            </div>

            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                className="px-2.5 py-1 rounded-full text-xs font-semibold bg-black/55 text-white hover:bg-black/75 backdrop-blur-sm border border-white/15 transition"
                title="Sincronizar atualizações do MotoAtlas Studio"
              >
                ↻ Sync
              </button>
            )}
          </div>

          {/* Título, Trajeto e Métricas Principais sobrepostos no rodapé da Imagem */}
          <div className="absolute bottom-3.5 left-4 right-4 space-y-1.5">
            <h2 className="text-lg sm:text-2xl font-extrabold text-white leading-tight m-0 drop-shadow">
              {activeStage.title}
            </h2>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs sm:text-sm font-semibold text-slate-200 flex items-center gap-1.5">
                {isWalkDay || activeStage.origin_name === activeStage.destination_name ? (
                  <span>📍 Exploração em {activeStage.origin_name}</span>
                ) : (
                  <span>
                    🚩 {activeStage.origin_name} <span style={{ color: '#f5b942' }}>→</span>{' '}
                    {activeStage.destination_name}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
                {!isWalkDay && (
                  <>
                    <span
                      className="px-2.5 py-0.5 rounded-lg"
                      style={{
                        background: 'rgba(18, 38, 61, 0.88)',
                        color: '#73aee3',
                        border: '1px solid rgba(115, 174, 227, 0.35)',
                      }}
                    >
                      🛣️ {activeStage.estimated_distance_km} km
                    </span>
                    {Number(activeStage.estimated_duration_minutes) > 0 && (
                      <span
                        className="px-2.5 py-0.5 rounded-lg"
                        style={{
                          background: 'rgba(18, 38, 61, 0.88)',
                          color: '#e8eef5',
                          border: '1px solid rgba(255, 255, 255, 0.2)',
                        }}
                      >
                        ⏱️ {formatMinutesToHoursAndMinutes(activeStage.estimated_duration_minutes)}
                      </span>
                    )}
                  </>
                )}
                {firstDep && lastArr && (
                  <span
                    className="px-2.5 py-0.5 rounded-lg font-mono"
                    style={{
                      background: 'rgba(5, 150, 105, 0.88)',
                      color: '#ffffff',
                    }}
                  >
                    🕒 {firstDep} → {lastArr}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Barra de Navegação GPS Rápida (Google Maps / Waze / Apple Maps) + Alertas ZBE */}
        <div
          className="p-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3 border-t"
          style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}
        >
          <div className="flex flex-wrap items-center gap-2">
            {quickNav && !isWalkDay && (
              <>
                <span className="text-xs font-bold" style={{ color: 'var(--muted)' }}>
                  🧭 Navegar destino:
                </span>
                <a
                  href={quickNav.googleMaps}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-xl text-xs font-bold text-white shadow-sm transition hover:opacity-90"
                  style={{ background: '#1E466E' }}
                >
                  Google Maps
                </a>
                <a
                  href={quickNav.waze}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-xl text-xs font-bold text-white shadow-sm transition hover:opacity-90"
                  style={{ background: '#0284c7' }}
                >
                  Waze
                </a>
                <a
                  href={quickNav.appleMaps}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="df-input px-3 py-1.5 text-xs font-bold transition hover:opacity-90"
                >
                  Apple Maps
                </a>
              </>
            )}
            {isWalkDay && (
              <span className="text-xs font-semibold" style={{ color: 'var(--good)' }}>
                🚶 Dia de exploração a pé — consulta o cronograma e os mapas abaixo
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleGpsTracking}
              className="px-3 py-1.5 rounded-xl text-xs font-bold border transition flex items-center gap-1.5"
              style={
                gpsActive
                  ? {
                      background: 'rgba(16, 185, 129, 0.16)',
                      borderColor: 'var(--good)',
                      color: 'var(--good)',
                    }
                  : {
                      background: 'var(--surface-2)',
                      borderColor: 'var(--line)',
                      color: 'var(--text)',
                    }
              }
            >
              <span>{gpsActive ? '📡 GPS Ativo' : '📍 Minha Posição'}</span>
            </button>
          </div>
        </div>

        {/* Alertas de Trânsito / ZBE ou Crónica Introdutória da Etapa */}
        {(activeStage.traffic_zbe_alerts || activeStage.editorial_narrative) && (
          <div
            className="px-4 py-3 sm:px-5 border-t space-y-2 text-xs"
            style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
          >
            {activeStage.traffic_zbe_alerts && (
              <div
                className="p-2.5 rounded-xl border font-medium flex items-start gap-2"
                style={{
                  background: 'rgba(239, 68, 68, 0.12)',
                  borderColor: 'rgba(239, 68, 68, 0.4)',
                  color: 'var(--red)',
                }}
              >
                <span>⚠️</span>
                <span>{activeStage.traffic_zbe_alerts}</span>
              </div>
            )}
            {activeStage.editorial_narrative && (
              <p className="m-0 leading-relaxed" style={{ color: 'var(--text)' }}>
                {activeStage.editorial_narrative}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Grelha Principal: Mapa Interativo + Roadbook / Paragens da Etapa */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Coluna do Mapa */}
        <div className="lg:col-span-7 df-card p-3.5 space-y-2.5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex p-0.5 rounded-xl border text-xs"
              style={{ background: 'var(--surface-2)', borderColor: 'var(--line)' }}
            >
              <button
                type="button"
                onClick={() => setMapMode('single')}
                className={`px-3 py-1 rounded-lg font-bold transition ${mapMode === 'single' ? 'text-white' : ''}`}
                style={mapMode === 'single' ? { background: 'var(--accent)' } : { color: 'var(--muted)' }}
              >
                📍 Etapa Dia {activeStage.day_number}
              </button>
              <button
                type="button"
                onClick={() => setMapMode('all')}
                className={`px-3 py-1 rounded-lg font-bold transition ${mapMode === 'all' ? 'text-white' : ''}`}
                style={mapMode === 'all' ? { background: 'var(--accent)' } : { color: 'var(--muted)' }}
              >
                🗺️ Viagem Completa ({stages.length})
              </button>
            </div>

            {selectedWpId && (
              <button
                type="button"
                onClick={() => {
                  setSelectedWpId(null);
                  if (mapInstance.current && routeCoords.length > 0) {
                    mapInstance.current.fitBounds(routeCoords, { padding: [30, 30] });
                  }
                }}
                className="df-input px-2.5 py-1 text-xs font-semibold"
              >
                🔍 Ver etapa toda
              </button>
            )}
          </div>

          <div
            ref={mapRef}
            className="w-full rounded-xl border z-0 flex-1"
            style={{ borderColor: 'var(--line)', minHeight: '360px' }}
          />
        </div>

        {/* Coluna do Cronograma & Paragens (Roadbook Táctil) */}
        <div className="lg:col-span-5 df-card p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm sm:text-base font-extrabold m-0">
              📋 Roadbook & Paragens ({waypoints.length})
            </h3>
            {userPos && (
              <span className="df-pill" style={{ color: 'var(--good)' }}>
                ● GPS em direto
              </span>
            )}
          </div>

          {loadingWps ? (
            <p className="text-xs py-6 text-center" style={{ color: 'var(--muted)' }}>
              A carregar paragens da etapa...
            </p>
          ) : waypoints.length === 0 ? (
            <p className="text-xs py-6 text-center" style={{ color: 'var(--muted)' }}>
              Esta etapa ainda não tem paragens intermédias registadas.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-[620px] overflow-y-auto pr-1">
              {waypoints.map((wp, idx) => {
                const cfg = getCategoryMeta(wp.waypoint_type);
                const isSelected = wp.id === selectedWpId;
                const walkStops = Array.isArray(wp.sub_itinerary) ? wp.sub_itinerary : [];
                const isWalkOpen = expandedWalkWpId === wp.id;
                const nav = buildNavUrls(wp.latitude, wp.longitude, wp.name);
                const tzOffset = resolveWaypointTimezoneOffset(wp);

                return (
                  <div
                    key={wp.id}
                    onClick={() => focusWaypointOnMap(wp)}
                    className="df-input p-3 space-y-2 cursor-pointer transition"
                    style={
                      isSelected
                        ? {
                            borderColor: 'var(--accent-bright)',
                            borderWidth: '2px',
                            background: 'var(--surface-hover)',
                          }
                        : undefined
                    }
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        <span
                          className="w-7 h-7 rounded-full flex items-center justify-center text-sm shrink-0 text-white font-bold mt-0.5"
                          style={{ background: cfg.color }}
                        >
                          {cfg.icon}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-bold leading-snug">
                            {idx + 1}. {wp.name}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] mt-0.5">
                            <span style={{ color: 'var(--muted)' }}>{cfg.shortLabel}</span>
                            {!isWalkDay && (
                              <span className="font-mono font-bold" style={{ color: 'var(--accent-bright)' }}>
                                · km {wp.km_from_start}
                              </span>
                            )}
                            {(wp.arrival_time || wp.departure_time) && (
                              <span className="font-mono font-bold" style={{ color: 'var(--good)' }}>
                                · 🕒 {wp.arrival_time || '--:--'}
                                {wp.departure_time && wp.departure_time !== wp.arrival_time
                                  ? ` → ${wp.departure_time}`
                                  : ''}
                              </span>
                            )}
                            {Number(wp.stop_duration_minutes) > 0 && (
                              <span style={{ color: 'var(--warn)' }}>
                                · ⏸️ {formatMinutesToHoursAndMinutes(wp.stop_duration_minutes)}
                              </span>
                            )}
                            {tzOffset === 60 && (
                              <span
                                className="px-1.5 py-0.2 rounded text-[10px] font-bold"
                                style={{ background: 'rgba(214, 186, 130, 0.2)', color: 'var(--gold)' }}
                              >
                                ES +1h
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Atalhos de Navegação Direta para esta Paragem */}
                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <a
                          href={nav.googleMaps}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Abrir no Google Maps"
                          className="px-2 py-1 rounded-lg text-[10.5px] font-bold text-white"
                          style={{ background: '#1E466E' }}
                        >
                          Maps
                        </a>
                        <a
                          href={nav.waze}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Abrir no Waze"
                          className="px-2 py-1 rounded-lg text-[10.5px] font-bold text-white"
                          style={{ background: '#0284c7' }}
                        >
                          Waze
                        </a>
                      </div>
                    </div>

                    {wp.notes && (
                      <p className="text-[11.5px] m-0 leading-relaxed" style={{ color: 'var(--muted)' }}>
                        {wp.notes}
                      </p>
                    )}

                    {/* Roteiro a Pé Associado à Paragem */}
                    {walkStops.length > 0 && (
                      <div
                        className="pt-2 border-t space-y-2"
                        style={{ borderColor: 'var(--line)' }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedWalkWpId(isWalkOpen ? null : wp.id)}
                          className="w-full flex items-center justify-between text-[11px] font-bold"
                          style={{ color: 'var(--accent-bright)' }}
                        >
                          <span>🚶 Roteiro a Pé ({walkStops.length} passos)</span>
                          <span>{isWalkOpen ? '▴ Ocultar' : '▾ Ver passos'}</span>
                        </button>

                        {isWalkOpen && (
                          <div className="space-y-1.5 pl-2 border-l-2" style={{ borderColor: 'var(--gold)' }}>
                            {walkStops.map((st, sIdx) => {
                              const wCfg = WALK_STOP_TYPES[st.type] || WALK_STOP_TYPES.monument;
                              const hasWalkCoords =
                                typeof st.latitude === 'number' && typeof st.longitude === 'number';
                              const walkNav = hasWalkCoords
                                ? `https://www.google.com/maps/dir/?api=1&destination=${st.latitude},${st.longitude}&travelmode=walking`
                                : null;
                              return (
                                <div
                                  key={st.id || sIdx}
                                  className="p-2 rounded-lg text-[11px] space-y-0.5"
                                  style={{ background: 'var(--surface)' }}
                                >
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span className="font-bold">
                                      {sIdx + 1}. {wCfg.icon} {st.title}
                                    </span>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      {st.time && (
                                        <span className="font-mono font-bold" style={{ color: 'var(--good)' }}>
                                          {st.time}
                                          {st.end_time ? `–${st.end_time}` : ''}
                                        </span>
                                      )}
                                      {walkNav && (
                                        <a
                                          href={walkNav}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="px-1.5 py-0.5 rounded text-[10px] font-bold text-white"
                                          style={{ background: '#059669' }}
                                        >
                                          A pé ↗
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                  {st.notes && (
                                    <div style={{ color: 'var(--muted)' }} className="leading-snug">
                                      {st.notes}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
