import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
import {
  searchPlacesNominatim,
  buildTurnByTurnRouteFromWaypoints,
  formatRemainingKm,
  haversineMeters,
} from '../utils/turnByTurnEngine';
import { loadFreeRideRecents, saveFreeRideRecent } from '../utils/offlineStore';

export default function FreeRideModal({ onClose, onStartFreeRide }) {
  const [tab, setTab] = useState('search'); // 'search' | 'map'
  const [myGps, setMyGps] = useState(null);
  const [gpsStatus, setGpsStatus] = useState('locating'); // 'locating' | 'ready' | 'error'
  const [gpsErrText, setGpsErrText] = useState('');

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState([]);
  const [searchError, setSearchError] = useState('');
  const [recents, setRecents] = useState(() => loadFreeRideRecents());

  const [pickedMapDest, setPickedMapDest] = useState(null);
  const [calculating, setCalculating] = useState(false);

  const mapContainerRef = useRef(null);
  const mapInstRef = useRef(null);
  const destMarkerRef = useRef(null);

  // Obter GPS atual do iPhone logo ao abrir o Giro Livre
  useEffect(() => {
    if (!navigator.geolocation) {
      setGpsStatus('error');
      setGpsErrText('GPS não disponível neste dispositivo.');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setMyGps({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
        });
        setGpsStatus('ready');
      },
      (err) => {
        setGpsStatus('error');
        setGpsErrText(err.message || 'Não foi possível obter a tua posição GPS.');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
    );
  }, []);

  // Mapa interativo para escolher destino com um toque
  useEffect(() => {
    if (tab !== 'map' || !mapContainerRef.current) return;

    if (mapInstRef.current) {
      mapInstRef.current.remove();
      mapInstRef.current = null;
    }

    const center = myGps ? [myGps.lat, myGps.lon] : [38.7223, -9.1393];
    const map = L.map(mapContainerRef.current, {
      zoomControl: true,
      attributionControl: false,
    }).setView(center, myGps ? 13 : 7);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
    }).addTo(map);

    if (myGps) {
      const originPin = L.divIcon({
        className: '',
        html: `<div style="width:22px;height:22px;border-radius:999px;background:#10b981;border:3px solid #fff;box-shadow:0 0 0 5px rgba(16,185,129,0.3);"></div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      L.marker([myGps.lat, myGps.lon], { icon: originPin })
        .addTo(map)
        .bindPopup('<b>A tua posição atual</b>');
    }

    map.on('click', (e) => {
      const { lat, lng } = e.latlng;
      const destObj = {
        id: `map-${lat.toFixed(5)}-${lng.toFixed(5)}`,
        name: `Ponto no Mapa (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
        subtitle: 'Destino selecionado no mapa',
        lat,
        lon: lng,
      };
      setPickedMapDest(destObj);

      if (destMarkerRef.current) {
        destMarkerRef.current.setLatLng([lat, lng]);
      } else {
        const destPin = L.divIcon({
          className: '',
          html: `<div style="width:26px;height:26px;border-radius:999px;background:#dc2626;color:#fff;border:3px solid #fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:900;box-shadow:0 3px 8px rgba(0,0,0,0.4);">🏁</div>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        });
        destMarkerRef.current = L.marker([lat, lng], { icon: destPin }).addTo(map);
      }
    });

    mapInstRef.current = map;
    setTimeout(() => map.invalidateSize(), 150);

    return () => {
      if (mapInstRef.current) {
        mapInstRef.current.remove();
        mapInstRef.current = null;
      }
      destMarkerRef.current = null;
    };
  }, [tab, myGps?.lat, myGps?.lon]);

  async function handleSearchSubmit(e) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setSearchError('');
    try {
      const list = await searchPlacesNominatim(query, myGps);
      setResults(list);
      if (list.length === 0) {
        setSearchError('Nenhum local encontrado. Tenta incluir a localidade ou código postal.');
      }
    } catch (err) {
      setSearchError(err.message || 'Erro ao pesquisar morada.');
    } finally {
      setSearching(false);
    }
  }

  async function handleLaunchDestination(dest) {
    if (!myGps) {
      alert('Aguarda que o GPS do iPhone obtenha a tua localização atual.');
      return;
    }
    setCalculating(true);
    try {
      const syntheticStage = {
        id: `free-ride-${Date.now()}`,
        day_number: 'Livre',
        title: dest.name,
        origin_name: 'Posição Atual',
        destination_name: dest.name,
        isFreeRide: true,
        freeRideDestination: dest,
      };

      const waypoints = [
        {
          id: 'free-origin',
          name: 'A minha localização',
          latitude: myGps.lat,
          longitude: myGps.lon,
          is_via_point: false,
        },
        {
          id: 'free-dest',
          name: dest.name,
          latitude: dest.lat,
          longitude: dest.lon,
          is_via_point: false,
        },
      ];

      const routeData = await buildTurnByTurnRouteFromWaypoints(waypoints, syntheticStage);
      saveFreeRideRecent(dest);
      setRecents(loadFreeRideRecents());
      onStartFreeRide(syntheticStage, routeData);
    } catch (err) {
      alert('Não foi possível calcular o trajeto: ' + err.message);
    } finally {
      setCalculating(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/75 backdrop-blur-sm">
      <div className="df-card w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Cabeçalho */}
        <div
          className="px-4 py-3 flex items-center justify-between gap-2 shrink-0"
          style={{
            background: 'linear-gradient(135deg, #11253c, #1e4466)',
            borderBottom: '1px solid rgba(255,255,255,0.14)',
          }}
        >
          <div>
            <h2 className="text-base font-extrabold text-white m-0">
              ⚡ Giro Livre — Destino Rápido
            </h2>
            <div className="text-[11px] text-sky-200">
              {gpsStatus === 'ready' && myGps
                ? `📡 Origem GPS pronta (${myGps.lat.toFixed(4)}, ${myGps.lon.toFixed(4)})`
                : gpsStatus === 'locating'
                ? '⏳ A obter posição GPS atual...'
                : `⚠️ ${gpsErrText}`}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white/15 text-white"
          >
            Fechar
          </button>
        </div>

        {/* Separadores: Pesquisar Morada vs. Tocar no Mapa */}
        <div className="px-4 pt-3 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('search')}
            className="flex-1 py-2 rounded-xl text-xs font-extrabold transition"
            style={
              tab === 'search'
                ? { background: '#1E466E', color: '#fff' }
                : { background: 'var(--surface-2)', color: 'var(--muted)' }
            }
          >
            🔍 Pesquisar Morada / Local
          </button>
          <button
            type="button"
            onClick={() => setTab('map')}
            className="flex-1 py-2 rounded-xl text-xs font-extrabold transition"
            style={
              tab === 'map'
                ? { background: '#1E466E', color: '#fff' }
                : { background: 'var(--surface-2)', color: 'var(--muted)' }
            }
          >
            🗺️ Marcar no Mapa
          </button>
        </div>

        {/* Conteúdo */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {tab === 'search' ? (
            <>
              <form onSubmit={handleSearchSubmit} className="flex gap-2">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Morada, restaurante, vila ou lat, lon..."
                  className="df-input flex-1 px-3.5 py-2.5 text-sm"
                  autoFocus
                />
                <button
                  type="submit"
                  disabled={searching || !query.trim()}
                  className="px-4 py-2.5 rounded-xl text-xs font-extrabold text-white shrink-0 disabled:opacity-50"
                  style={{ background: '#059669' }}
                >
                  {searching ? '⏳' : 'Procurar'}
                </button>
              </form>

              {searchError && (
                <div className="text-xs font-semibold text-amber-400">{searchError}</div>
              )}

              {/* Resultados da Pesquisa */}
              {results.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
                    Resultados
                  </div>
                  {results.map((item) => {
                    const straightDist =
                      myGps ? haversineMeters(myGps.lat, myGps.lon, item.lat, item.lon) : null;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={calculating || !myGps}
                        onClick={() => handleLaunchDestination(item)}
                        className="w-full text-left p-3 rounded-xl flex items-center justify-between gap-2 transition hover:opacity-95 disabled:opacity-50"
                        style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-bold truncate">{item.name}</div>
                          {item.subtitle && (
                            <div className="text-xs truncate" style={{ color: 'var(--muted)' }}>
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          {straightDist != null && (
                            <div className="text-xs font-bold text-sky-400">
                              ~{formatRemainingKm(straightDist)}
                            </div>
                          )}
                          <span className="inline-block mt-0.5 px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-emerald-600 text-white">
                            {calculating ? '⏳' : '🧭 Ir'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Destinos Recentes */}
              {recents.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
                    Destinos Recentes
                  </div>
                  {recents.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={calculating || !myGps}
                      onClick={() => handleLaunchDestination(item)}
                      className="w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-2 disabled:opacity-50"
                      style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate">🕒 {item.name}</div>
                        {item.subtitle && (
                          <div className="text-[11px] truncate" style={{ color: 'var(--muted)' }}>
                            {item.subtitle}
                          </div>
                        )}
                      </div>
                      <span className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-emerald-700 text-white shrink-0">
                        🧭 Ir
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-3">
              <div className="text-xs" style={{ color: 'var(--muted)' }}>
                Toca diretamente no mapa no ponto exato para onde queres navegar:
              </div>
              <div className="w-full h-56 landscape:h-40 rounded-2xl overflow-hidden border border-slate-700">
                <div ref={mapContainerRef} className="w-full h-full" />
              </div>

              {pickedMapDest && (
                <button
                  type="button"
                  disabled={calculating || !myGps}
                  onClick={() => handleLaunchDestination(pickedMapDest)}
                  className="w-full py-3 rounded-2xl text-sm font-black text-white shadow-lg disabled:opacity-50"
                  style={{ background: 'linear-gradient(135deg, #059669, #047857)' }}
                >
                  {calculating
                    ? '⏳ A calcular rota Turn-by-Turn...'
                    : `🧭 Iniciar Navegação para ${pickedMapDest.name}`}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
