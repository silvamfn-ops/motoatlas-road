import React, { useState, useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import {
  searchPlacesNominatim,
  buildTurnByTurnRouteFromWaypoints,
  formatRemainingKm,
  haversineMeters,
} from '../utils/turnByTurnEngine';
import { loadFreeRideRecents, saveFreeRideRecent } from '../utils/offlineStore';
import {
  inicializarProtocoloPMTiles,
  construirEstiloVetorialMapLibre,
  isPMTilesOfflineAtivo,
  selecionarArquivoRegiaoParaPosicao,
} from '../utils/offlineVectorMapService';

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

  // Mapa vetorial MapLibre GL + PMTiles offline para escolher destino com um toque
  useEffect(() => {
    if (tab !== 'map' || !mapContainerRef.current) return;

    let cancelled = false;

    async function initPickerMap() {
      await inicializarProtocoloPMTiles(maplibregl);
      if (cancelled || !mapContainerRef.current) return;

      if (mapInstRef.current) {
        mapInstRef.current.remove();
        mapInstRef.current = null;
      }

      const centerLngLat = myGps ? [myGps.lon, myGps.lat] : [-9.1393, 38.7223];
      const usarOffline = isPMTilesOfflineAtivo();
      const arquivoRegiao = usarOffline
        ? selecionarArquivoRegiaoParaPosicao(centerLngLat[1], centerLngLat[0])
        : 'iberia.pmtiles';
      const style = construirEstiloVetorialMapLibre(
        false,
        usarOffline,
        arquivoRegiao || 'iberia.pmtiles',
        true,
        'noite',
        'bird_view'
      );

      const map = new maplibregl.Map({
        container: mapContainerRef.current,
        style,
        center: centerLngLat,
        zoom: myGps ? 12.5 : 6.5,
        attributionControl: false,
      });

      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

      if (myGps) {
        const originEl = document.createElement('div');
        originEl.innerHTML = `<div style="width:20px;height:20px;border-radius:999px;background:#10b981;border:3px solid #fff;box-shadow:0 0 0 5px rgba(16,185,129,0.3);"></div>`;
        new maplibregl.Marker({ element: originEl })
          .setLngLat([myGps.lon, myGps.lat])
          .addTo(map);
      }

      map.on('click', (e) => {
        const { lat, lng } = e.lngLat;
        const destObj = {
          id: `map-${lat.toFixed(5)}-${lng.toFixed(5)}`,
          name: `Ponto no Mapa (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
          subtitle: 'Destino selecionado no mapa',
          lat,
          lon: lng,
        };
        setPickedMapDest(destObj);

        if (destMarkerRef.current) {
          destMarkerRef.current.setLngLat([lng, lat]);
        } else {
          const destEl = document.createElement('div');
          destEl.innerHTML = `<div style="width:26px;height:26px;border-radius:999px;background:#dc2626;color:#fff;border:3px solid #fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:900;box-shadow:0 3px 8px rgba(0,0,0,0.4);">🏁</div>`;
          destMarkerRef.current = new maplibregl.Marker({ element: destEl })
            .setLngLat([lng, lat])
            .addTo(map);
        }
      });

      mapInstRef.current = map;
    }

    initPickerMap();

    return () => {
      cancelled = true;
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
      const updatedRecents = saveFreeRideRecent(dest);
      setRecents(updatedRecents);
      onStartFreeRide(syntheticStage, routeData);
    } catch (err) {
      alert(err.message || 'Não foi possível calcular a rota para este destino.');
    } finally {
      setCalculating(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[1300] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#0f1926] border border-[var(--line-strong)] text-white shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]">
        {/* Cabeçalho */}
        <div className="px-5 py-4 bg-gradient-to-r from-[#10243a] to-[#1a3a5c] border-b border-white/10 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-black uppercase tracking-widest text-amber-300">
              ⚡ Navegação Rápida
            </div>
            <h2 className="text-lg font-black">Giro Livre — Para onde vamos?</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center font-black"
          >
            ✕
          </button>
        </div>

        {/* Estado GPS */}
        <div className="px-5 py-2.5 bg-[#0b131e] border-b border-white/10 flex items-center justify-between text-xs">
          {gpsStatus === 'locating' && (
            <span className="text-sky-300 font-semibold animate-pulse">
              🛰️ A obter localização GPS atual...
            </span>
          )}
          {gpsStatus === 'ready' && myGps && (
            <span className="text-emerald-400 font-bold">
              🛰️ GPS pronto ({myGps.lat.toFixed(4)}, {myGps.lon.toFixed(4)})
            </span>
          )}
          {gpsStatus === 'error' && (
            <span className="text-rose-400 font-bold">⚠️ {gpsErrText}</span>
          )}

          {/* Seletor Pesquisa vs Toque no Mapa */}
          <div className="inline-flex rounded-xl bg-white/5 p-0.5 border border-white/10">
            <button
              type="button"
              onClick={() => setTab('search')}
              className={`px-2.5 py-1 rounded-lg font-bold transition ${
                tab === 'search' ? 'bg-sky-600 text-white' : 'text-slate-300'
              }`}
            >
              🔍 Morada
            </button>
            <button
              type="button"
              onClick={() => setTab('map')}
              className={`px-2.5 py-1 rounded-lg font-bold transition ${
                tab === 'map' ? 'bg-sky-600 text-white' : 'text-slate-300'
              }`}
            >
              🗺️ Mapa
            </button>
          </div>
        </div>

        {/* Conteúdo */}
        {tab === 'search' ? (
          <div className="p-5 overflow-y-auto space-y-4 flex-1">
            <form onSubmit={handleSearchSubmit} className="flex gap-2">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ex: Cabo da Roca, Serra da Estrela, Café..."
                className="flex-1 rounded-xl bg-[#162334] border border-white/15 px-3.5 py-3 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                disabled={searching}
                className="px-4 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 font-black text-sm shrink-0 disabled:opacity-50"
              >
                {searching ? '...' : 'Procurar'}
              </button>
            </form>

            {searchError && (
              <div className="rounded-xl bg-amber-500/15 border border-amber-400/30 p-3 text-xs text-amber-200">
                {searchError}
              </div>
            )}

            {/* Resultados da Pesquisa */}
            {results.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                  Resultados Encontrados
                </div>
                {results.map((item) => {
                  const distKm = myGps
                    ? haversineMeters(myGps.lat, myGps.lon, item.lat, item.lon) / 1000
                    : null;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={calculating}
                      onClick={() => handleLaunchDestination(item)}
                      className="w-full text-left rounded-2xl bg-[#162334] hover:bg-[#1f3148] border border-white/10 p-3.5 transition flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="font-black text-sm text-white truncate">{item.name}</div>
                        <div className="text-xs text-slate-400 truncate mt-0.5">{item.subtitle}</div>
                      </div>
                      <div className="shrink-0 text-right">
                        {distKm != null && (
                          <div className="text-xs font-black text-amber-300">
                            ~{formatRemainingKm(distKm)}
                          </div>
                        )}
                        <div className="mt-1 inline-block px-2.5 py-1 rounded-lg bg-emerald-600 text-[11px] font-black">
                          Ir →
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Destinos Recentes */}
            {results.length === 0 && recents.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                  Destinos Recentes
                </div>
                {recents.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={calculating}
                    onClick={() => handleLaunchDestination(item)}
                    className="w-full text-left rounded-2xl bg-[#162334]/70 hover:bg-[#1f3148] border border-white/10 p-3 transition flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-white truncate">🕒 {item.name}</div>
                      <div className="text-[11px] text-slate-400 truncate">{item.subtitle}</div>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-sky-600/80 text-[11px] font-black shrink-0">
                      Arrancar
                    </span>
                  </button>
                ))}
              </div>
            )}

            {calculating && (
              <div className="rounded-xl bg-sky-500/20 border border-sky-400/40 p-3 text-center text-xs font-bold text-sky-200 animate-pulse">
                🧭 A calcular melhor percurso Turn-by-Turn...
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col">
            <div className="px-5 py-2 bg-[#132030] text-xs text-slate-300">
              👆 Toca num ponto do mapa vetorial (online ou PMTiles offline) para marcar o destino.
            </div>
            <div ref={mapContainerRef} className="w-full h-[320px] bg-[#0b131e]" />
            <div className="p-4 bg-[#0f1926] border-t border-white/10 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-black text-white truncate">
                  {pickedMapDest ? pickedMapDest.name : 'Nenhum ponto selecionado'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {pickedMapDest
                    ? 'Pronto para iniciar navegação'
                    : 'Toca diretamente na estrada ou local pretendido'}
                </div>
              </div>
              <button
                type="button"
                disabled={!pickedMapDest || calculating}
                onClick={() => pickedMapDest && handleLaunchDestination(pickedMapDest)}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 font-black text-xs shrink-0"
              >
                {calculating ? 'A calcular...' : '🏁 Iniciar Rota'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
