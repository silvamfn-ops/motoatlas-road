import { FileSource, PMTiles, Protocol } from 'pmtiles';

export const REGIOES_IBERIA_PRESETS = [
  {
    id: 'portugal',
    nome: 'Portugal Continental',
    descricao: 'Todo o território continental de Portugal (Norte a Algarve)',
    bboxCmd: '--bbox=-9.55,36.95,-6.18,42.16 --maxzoom=14',
    tamanhoEstimado: '~275 MB',
  },
  {
    id: 'andaluzia',
    nome: 'Andaluzia (Espanha)',
    descricao: 'Sevilha, Córdoba, Málaga, Granada, Ronda, Cádiz e Huelva',
    bboxCmd: '--bbox=-7.55,35.98,-1.60,38.75 --maxzoom=14',
    tamanhoEstimado: '~260 MB',
  },
  {
    id: 'extremadura',
    nome: 'Extremadura (Espanha)',
    descricao: 'Zafra, Mérida, Badajoz, Cáceres e Serra de Gredos',
    bboxCmd: '--bbox=-7.55,37.90,-4.65,40.50 --maxzoom=14',
    tamanhoEstimado: '~95 MB',
  },
  {
    id: 'galiza',
    nome: 'Galiza (Espanha)',
    descricao: 'Vigo, Santiago de Compostela, A Coruña, Lugo e Ourense',
    bboxCmd: '--bbox=-9.32,41.80,-6.72,43.80 --maxzoom=14',
    tamanhoEstimado: '~125 MB',
  },
  {
    id: 'sul_franca',
    nome: 'Pirenéus & Sul de França',
    descricao: 'Pirenéus Atlânticos, Toulouse, Perpignan e Costa Mediterrânica',
    bboxCmd: '--bbox=-1.80,42.30,4.50,44.20 --maxzoom=14',
    tamanhoEstimado: '~290 MB',
  },
  {
    id: 'acores',
    nome: 'Açores (São Miguel & Ilhas)',
    descricao: 'Arquipélago dos Açores completo com estradas regionais e miradouros',
    bboxCmd: '--bbox=-31.35,36.85,-24.95,39.80 --maxzoom=14',
    tamanhoEstimado: '~28 MB',
  },
];

const DB_NAME = 'motoatlas_road_offline_regions_db';
const STORE_NAME = 'pmtiles_regions';
const LISTA_REGIOES_KEY = 'motoatlas_road_pmtiles_regioes_v2';
const CATALOGO_URLS_KEY = 'motoatlas_road_pmtiles_urls_v2';

let pmtilesProtocolInstance = null;
const archivesAtivos = new Map();
let regioesCache = [];

function abrirDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function guardarBlobRegiaoIDB(id, blob) {
  const db = await abrirDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function lerBlobRegiaoIDB(id) {
  try {
    const db = await abrirDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => {
        db.close();
        resolve(req.result || null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

async function removerBlobRegiaoIDB(id) {
  try {
    const db = await abrirDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignora
  }
}

export function carregarUrlsCatalogoRegioes() {
  try {
    const raw = localStorage.getItem(CATALOGO_URLS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function guardarUrlsCatalogoRegioes(urls) {
  try {
    localStorage.setItem(CATALOGO_URLS_KEY, JSON.stringify(urls));
  } catch {
    // ignora
  }
}

export function obterRegioesOfflineGuardadas() {
  if (regioesCache.length > 0) return regioesCache;
  try {
    const raw = localStorage.getItem(LISTA_REGIOES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistirMetadadosRegioes(lista) {
  regioesCache = lista;
  const apenasPersistentes = lista.filter((r) => r.origemPersistente === 'indexeddb');
  try {
    localStorage.setItem(LISTA_REGIOES_KEY, JSON.stringify(apenasPersistentes));
  } catch {
    // ignora
  }
}

export function formatarTamanhoMB(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function inferirNomeRegiao(nomeFicheiro, nomeExplicit) {
  if (nomeExplicit && nomeExplicit.trim()) return nomeExplicit.trim();
  const base = nomeFicheiro.replace(/\.pmtiles$/i, '').replace(/[_-]+/g, ' ').trim();
  if (!base) return 'Região Offline';
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/**
 * Inicializa o protocolo pmtiles:// no MapLibre GL e restaura todas as regiões
 * guardadas anteriormente no armazenamento local do dispositivo.
 */
export async function inicializarProtocoloPMTiles(maplibreModule) {
  if (!pmtilesProtocolInstance) {
    pmtilesProtocolInstance = new Protocol();
    maplibreModule.addProtocol('pmtiles', pmtilesProtocolInstance.tile);
  }

  const metadados = obterRegioesOfflineGuardadas();
  const restauradas = [];

  for (const meta of metadados) {
    if (archivesAtivos.has(meta.id)) {
      restauradas.push(meta);
      continue;
    }
    const blob = await lerBlobRegiaoIDB(meta.id);
    if (!blob) continue;

    try {
      const fileObj = new File([blob], meta.nomeFicheiro, {
        type: 'application/octet-stream',
      });
      const archive = new PMTiles(new FileSource(fileObj));
      await archive.getHeader();
      archivesAtivos.set(meta.id, archive);
      pmtilesProtocolInstance.add(archive);
      restauradas.push(meta);
    } catch {
      // ignora registo corrompido
    }
  }

  persistirMetadadosRegioes(restauradas);
  return restauradas;
}

/**
 * Regista um File/Blob .pmtiles (vindo da app Ficheiros ou de um download direto por URL)
 * como uma nova região na biblioteca offline multi-região.
 */
export async function registarArquivoPMTilesRegiao(file, maplibreModule, opcoes = {}) {
  if (!pmtilesProtocolInstance) {
    pmtilesProtocolInstance = new Protocol();
    maplibreModule.addProtocol('pmtiles', pmtilesProtocolInstance.tile);
  }

  opcoes?.onProgresso?.('A validar estrutura vetorial PMTiles...');
  const archive = new PMTiles(new FileSource(file));
  const header = await archive.getHeader();

  const id = opcoes?.regiaoId || `reg_${file.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
  archivesAtivos.set(id, archive);
  pmtilesProtocolInstance.add(archive);

  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    try {
      await navigator.storage.persist();
    } catch {
      // ignora
    }
  }

  let origemPersistente = 'sessao_ficheiros';
  try {
    opcoes?.onProgresso?.(`A gravar ${formatarTamanhoMB(file.size)} na memória offline do dispositivo...`);
    await guardarBlobRegiaoIDB(id, file);
    origemPersistente = 'indexeddb';
  } catch {
    origemPersistente = 'sessao_ficheiros';
  }

  const novaRegiao = {
    id,
    nomeRegiao: inferirNomeRegiao(file.name, opcoes?.nomeRegiao),
    nomeFicheiro: file.name,
    tamanhoBytes: file.size,
    dataImportacaoISO: new Date().toISOString(),
    bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat],
    minZoom: header.minZoom,
    maxZoom: header.maxZoom,
    origemPersistente,
  };

  const existentes = obterRegioesOfflineGuardadas().filter((r) => r.id !== id);
  const atualizada = [novaRegiao, ...existentes];
  persistirMetadadosRegioes(atualizada);
  return atualizada;
}

/**
 * Descarrega um ficheiro regional .pmtiles diretamente a partir de um URL HTTPS
 * com leitura em streaming e atualização contínua de progresso (% e MB descarregados).
 */
export async function descarregarRegiaoPMTilesPorUrl(url, maplibreModule, opcoes = {}) {
  const urlLimpo = url.trim();
  if (!urlLimpo.startsWith('http://') && !urlLimpo.startsWith('https://')) {
    throw new Error('Introduz um link HTTPS válido para o ficheiro .pmtiles.');
  }

  opcoes?.onProgresso?.(0, 'A ligar ao servidor de mapas...');
  const response = await fetch(urlLimpo, { signal: opcoes?.signal });
  if (!response.ok) {
    throw new Error(`O servidor devolveu erro HTTP ${response.status}.`);
  }

  const contentLengthHeader = response.headers.get('content-length');
  const totalBytes = contentLengthHeader ? parseInt(contentLengthHeader, 10) : 0;

  if (!response.body) {
    const blob = await response.blob();
    const nomeExtraido =
      urlLimpo.split('/').pop()?.split('?')[0] || `${opcoes?.regiaoId || 'regiao'}.pmtiles`;
    const file = new File(
      [blob],
      nomeExtraido.endsWith('.pmtiles') ? nomeExtraido : `${nomeExtraido}.pmtiles`,
      { type: 'application/octet-stream' }
    );
    return registarArquivoPMTilesRegiao(file, maplibreModule, {
      regiaoId: opcoes?.regiaoId,
      nomeRegiao: opcoes?.nomeRegiao,
      onProgresso: (msg) => opcoes?.onProgresso?.(100, msg),
    });
  }

  const reader = response.body.getReader();
  const chunks = [];
  let bytesRecebidos = 0;
  let ultimoReportMs = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      bytesRecebidos += value.byteLength;
      const now = performance.now();
      if (now - ultimoReportMs > 180) {
        ultimoReportMs = now;
        if (totalBytes > 0) {
          const pct = Math.min(99, Math.round((bytesRecebidos / totalBytes) * 100));
          opcoes?.onProgresso?.(
            pct,
            `A descarregar: ${pct}% (${formatarTamanhoMB(bytesRecebidos)} / ${formatarTamanhoMB(totalBytes)})`
          );
        } else {
          opcoes?.onProgresso?.(
            null,
            `A descarregar: ${formatarTamanhoMB(bytesRecebidos)} recebidos...`
          );
        }
      }
    }
  }

  const nomeExtraido =
    urlLimpo.split('/').pop()?.split('?')[0] || `${opcoes?.regiaoId || 'regiao'}.pmtiles`;
  const nomeFinal = nomeExtraido.endsWith('.pmtiles') ? nomeExtraido : `${nomeExtraido}.pmtiles`;
  const file = new File(chunks, nomeFinal, {
    type: 'application/octet-stream',
  });

  return registarArquivoPMTilesRegiao(file, maplibreModule, {
    regiaoId: opcoes?.regiaoId,
    nomeRegiao: opcoes?.nomeRegiao,
    onProgresso: (msg) => opcoes?.onProgresso?.(100, msg),
  });
}

export async function removerRegiaoPMTiles(id) {
  archivesAtivos.delete(id);
  await removerBlobRegiaoIDB(id);
  const restante = obterRegioesOfflineGuardadas().filter((r) => r.id !== id);
  persistirMetadadosRegioes(restante);
  return restante;
}

export function isPMTilesOfflineAtivo() {
  return archivesAtivos.size > 0 && regioesCache.length > 0;
}

/**
 * Seleciona automaticamente a região PMTiles correspondente às coordenadas GPS atuais
 * (ex.: ao passar de Portugal para Extremadura ou Andaluzia), devolvendo o nome do ficheiro ativo.
 */
export function selecionarArquivoRegiaoParaPosicao(lat, lng) {
  if (regioesCache.length === 0) return null;
  if (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng)
  ) {
    const candidatas = regioesCache.filter((r) => {
      if (!r.bounds) return true;
      const [minLon, minLat, maxLon, maxLat] = r.bounds;
      return lng >= minLon && lng <= maxLon && lat >= minLat && lat <= maxLat;
    });
    if (candidatas.length > 0) {
      candidatas.sort((a, b) => {
        const areaA = a.bounds
          ? (a.bounds[2] - a.bounds[0]) * (a.bounds[3] - a.bounds[1])
          : Infinity;
        const areaB = b.bounds
          ? (b.bounds[2] - b.bounds[0]) * (b.bounds[3] - b.bounds[1])
          : Infinity;
        return areaA - areaB;
      });
      return candidatas[0].nomeFicheiro;
    }
  }
  return regioesCache[0].nomeFicheiro;
}

export function getNomeArquivoPMTilesAtivo() {
  return regioesCache[0]?.nomeFicheiro || 'iberia.pmtiles';
}

/**
 * Gera o estilo vetorial MapLibre GL (60 fps GPU) compatível tanto com:
 * 1) Regiões PMTiles offline locais (Protomaps / OpenStreetMap schema)
 * 2) Tiles vetoriais online gratuitos (OpenFreeMap)
 * 3) Carta Militar Topográfica (OpenTopoMap online + fallback vetorial topográfico offline)
 */
export function construirEstiloVetorialMapLibre(
  modoClaro,
  usarPMTilesOffline,
  nomeArquivoPMTiles = 'iberia.pmtiles',
  modo3D = true,
  estiloMapa,
  perspetivaMapa
) {
  const modoEfetivo =
    perspetivaMapa === 'carta_militar'
      ? 'carta_militar'
      : estiloMapa || (modoClaro ? 'dia' : 'noite');
  const isCartaMilitar = modoEfetivo === 'carta_militar' || perspetivaMapa === 'carta_militar';
  const dark = !isCartaMilitar && modoEfetivo === 'noite';
  const mostrarEdificios3D =
    !isCartaMilitar && (perspetivaMapa ? perspetivaMapa === 'bird_view' : modo3D);
  const temRedeOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;

  // Carta Militar: sempre que houver rede, usa OpenTopoMap pormenorizado (curvas de nível, cotas de altitude, trilhos e linhas de água),
  // mesmo que existam pacotes .PMTiles offline instalados; sem rede, usa o estilo topográfico offline reforçado.
  if (isCartaMilitar && (!usarPMTilesOffline || temRedeOnline)) {
    return {
      version: 8,
      name: 'MotoAtlas Road Carta Topográfica Militar',
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        opentopomap: {
          type: 'raster',
          tiles: [
            'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
            'https://b.tile.opentopomap.org/{z}/{x}/{y}.png',
            'https://c.tile.opentopomap.org/{z}/{x}/{y}.png',
          ],
          tileSize: 256,
          maxzoom: 17,
          attribution:
            '&copy; OpenStreetMap contributors, SRTM | Estilo: &copy; OpenTopoMap (CC-BY-SA)',
        },
      },
      layers: [
        {
          id: 'background-carta',
          type: 'background',
          paint: { 'background-color': '#efeadd' },
        },
        {
          id: 'opentopomap-raster',
          type: 'raster',
          source: 'opentopomap',
          paint: {
            'raster-opacity': 1,
            'raster-contrast': 0.08,
            'raster-saturation': 0.05,
          },
        },
      ],
    };
  }

  const textoCor = dark ? '#f8fafc' : '#0f172a';
  const textoHalo = dark ? '#020617' : '#ffffff';

  if (usarPMTilesOffline) {
    const roadKind = ['coalesce', ['get', 'kind'], ['get', 'pmap:kind'], ['get', 'class']];
    const landuseKind = ['coalesce', ['get', 'kind'], ['get', 'pmap:kind'], ['get', 'class']];

    const offlineLayers = [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': isCartaMilitar ? '#f4f0e4' : dark ? '#080e1c' : '#e2e8f0' },
      },
      {
        id: 'landuse-urban',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landuse',
        filter: ['match', landuseKind, ['residential', 'urban_area', 'commercial', 'industrial', 'suburb', 'neighbourhood'], true, false],
        paint: { 'fill-color': dark ? '#0d1526' : '#f1f5f9', 'fill-opacity': 0.7 },
      },
      {
        id: 'landuse-parks',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landuse',
        filter: ['match', landuseKind, ['park', 'forest', 'nature_reserve', 'wood', 'grass', 'cemetery', 'recreation_ground'], true, false],
        paint: { 'fill-color': isCartaMilitar ? '#c5dfb3' : dark ? '#0b2922' : '#bbf7d0', 'fill-opacity': 0.88 },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'water',
        paint: {
          'fill-color': dark ? '#0c2d57' : '#7dd3fc',
          'fill-outline-color': dark ? '#38bdf8' : '#0284c7',
        },
      },
      mostrarEdificios3D
        ? {
            id: 'buildings-3d',
            type: 'fill-extrusion',
            source: 'protomaps',
            'source-layer': 'buildings',
            minzoom: 13.5,
            paint: {
              'fill-extrusion-color': dark ? '#1e293b' : '#cbd5e1',
              'fill-extrusion-height': [
                'interpolate',
                ['linear'],
                ['zoom'],
                13.5,
                0,
                15.0,
                ['coalesce', ['get', 'height'], ['get', 'render_height'], 11],
              ],
              'fill-extrusion-base': ['coalesce', ['get', 'min_height'], 0],
              'fill-extrusion-opacity': 0.78,
            },
          }
        : {
            id: 'buildings-2d',
            type: 'fill',
            source: 'protomaps',
            'source-layer': 'buildings',
            minzoom: 13.5,
            paint: {
              'fill-color': dark ? '#141e33' : '#dce3ec',
              'fill-outline-color': dark ? '#334155' : '#94a3b8',
              'fill-opacity': 0.88,
            },
          },
      {
        id: 'roads-path-pedestrian',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['match', roadKind, ['path', 'pedestrian', 'footway', 'cycleway', 'steps', 'track'], true, false],
        minzoom: isCartaMilitar ? 12 : 14,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': isCartaMilitar ? '#9a3412' : dark ? '#475569' : '#94a3b8',
          'line-dasharray': [2.5, 2],
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.4, 14, 2.2, 17, 4.4],
        },
      },
      {
        id: 'roads-fallback-all',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        minzoom: 12,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': dark ? '#334155' : '#cbd5e1',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.0, 16, 4.0],
        },
      },
      {
        id: 'roads-minor-casing',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        minzoom: 12.5,
        filter: ['match', roadKind, ['minor_road', 'minor', 'other', 'service', 'residential', 'unclassified', 'living_street', 'track'], true, false],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': dark ? '#020617' : '#94a3b8',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12.5, 1.2, 15, 4.0, 18, 10.5],
          'line-opacity': 0.72,
        },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        minzoom: 12.5,
        filter: ['match', roadKind, ['minor_road', 'minor', 'other', 'service', 'residential', 'unclassified', 'living_street', 'track'], true, false],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': dark ? '#334155' : '#f8fafc',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12.5, 0.8, 15, 2.8, 18, 8.0],
          'line-opacity': 0.85,
        },
      },
      {
        id: 'roads-major-casing',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['match', roadKind, ['medium_road', 'major_road', 'secondary', 'tertiary', 'primary', 'trunk'], true, false],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': dark ? '#020617' : '#94a3b8',
          'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.4, 13, 4.4, 17, 11.5],
          'line-opacity': 0.82,
        },
      },
      {
        id: 'roads-major',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['match', roadKind, ['medium_road', 'major_road', 'secondary', 'tertiary', 'primary', 'trunk'], true, false],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': [
            'case',
            ['match', roadKind, ['major_road', 'primary', 'trunk'], true, false],
            dark ? '#6b5835' : '#fde68a',
            dark ? '#3f4e63' : '#fef9c3',
          ],
          'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.9, 13, 3.0, 17, 9.0],
          'line-opacity': 0.85,
        },
      },
      {
        id: 'roads-highway-casing',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['match', roadKind, ['highway', 'motorway'], true, false],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': dark ? '#0f172a' : '#475569',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.6, 12, 4.8, 16, 12.5],
          'line-opacity': 0.88,
        },
      },
      {
        id: 'roads-highway',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['match', roadKind, ['highway', 'motorway'], true, false],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': dark ? '#355270' : '#93c5fd',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.0, 12, 3.4, 16, 9.5],
          'line-opacity': 0.88,
        },
      },
      {
        id: 'road-labels',
        type: 'symbol',
        source: 'protomaps',
        'source-layer': 'roads',
        minzoom: 11.5,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 320,
          'text-font': ['Noto Sans Regular'],
          'text-field': ['coalesce', ['get', 'name:pt'], ['get', 'name'], ['get', 'ref']],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 11, 16, 14],
          'text-padding': 8,
          'text-max-angle': 28,
        },
        paint: {
          'text-color': textoCor,
          'text-halo-color': textoHalo,
          'text-halo-width': 2.2,
        },
      },
      {
        id: 'place-labels',
        type: 'symbol',
        source: 'protomaps',
        'source-layer': 'places',
        minzoom: 7,
        layout: {
          'text-font': ['Noto Sans Bold'],
          'text-field': ['coalesce', ['get', 'name:pt'], ['get', 'name']],
          'text-size': ['interpolate', ['linear'], ['zoom'], 7, 11.5, 13, 16.5],
          'text-padding': 10,
        },
        paint: {
          'text-color': textoCor,
          'text-halo-color': textoHalo,
          'text-halo-width': 2.4,
        },
      },
    ];

    return {
      version: 8,
      name: dark ? 'MotoAtlas Road Regional Offline Dark' : 'MotoAtlas Road Regional Offline Day',
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        protomaps: {
          type: 'vector',
          url: `pmtiles://${nomeArquivoPMTiles}`,
          attribution: '&copy; OpenStreetMap • PMTiles Offline',
        },
      },
      layers: offlineLayers,
    };
  }

  const onlineLayers = [
    {
      id: 'background',
      type: 'background',
      paint: { 'background-color': dark ? '#080e1c' : '#e9edf2' },
    },
    {
      id: 'landuse-residential',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['in', 'class', 'residential', 'suburb', 'commercial', 'industrial'],
      paint: {
        'fill-color': dark ? '#0d1526' : '#f1f5f9',
        'fill-opacity': 0.65,
      },
    },
    {
      id: 'landuse-parks',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['in', 'class', 'park', 'wood', 'forest', 'grass', 'cemetery', 'stadium'],
      paint: { 'fill-color': dark ? '#0b2620' : '#bbf7d0', 'fill-opacity': 0.85 },
    },
    {
      id: 'water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      paint: {
        'fill-color': dark ? '#0c2d57' : '#7dd3fc',
        'fill-outline-color': dark ? '#38bdf8' : '#0284c7',
      },
    },
    {
      id: 'waterway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'waterway',
      paint: {
        'line-color': dark ? '#0c2d57' : '#7dd3fc',
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 15, 4],
      },
    },
    mostrarEdificios3D
      ? {
          id: 'buildings-3d',
          type: 'fill-extrusion',
          source: 'openmaptiles',
          'source-layer': 'building',
          minzoom: 13.5,
          paint: {
            'fill-extrusion-color': dark ? '#1e293b' : '#cbd5e1',
            'fill-extrusion-height': [
              'interpolate',
              ['linear'],
              ['zoom'],
              13.5,
              0,
              15.5,
              ['coalesce', ['get', 'render_height'], 12],
            ],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
            'fill-extrusion-opacity': 0.78,
          },
        }
      : {
          id: 'buildings-2d',
          type: 'fill',
          source: 'openmaptiles',
          'source-layer': 'building',
          minzoom: 13.5,
          paint: {
            'fill-color': dark ? '#141e33' : '#dce3ec',
            'fill-outline-color': dark ? '#334155' : '#94a3b8',
            'fill-opacity': 0.85,
          },
        },
    {
      id: 'roads-path-pedestrian',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'path', 'pedestrian', 'footway', 'cycleway'],
      minzoom: 14,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': dark ? '#334155' : '#cbd5e1',
        'line-dasharray': [2, 2],
        'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1.2, 17, 3.2],
      },
    },
    {
      id: 'roads-minor-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'minor', 'service', 'track', 'unclassified', 'residential', 'living_street'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': dark ? '#020617' : '#64748b',
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.2, 15, 7.6, 18, 16.5],
      },
    },
    {
      id: 'roads-minor',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'minor', 'service', 'track', 'unclassified', 'residential', 'living_street'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': dark ? '#334155' : '#ffffff',
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.3, 15, 5.4, 18, 13.0],
      },
    },
    {
      id: 'roads-secondary-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'secondary', 'tertiary'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': dark ? '#020617' : '#94a3b8',
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.3, 14, 4.2, 17, 11.0],
        'line-opacity': 0.82,
      },
    },
    {
      id: 'roads-secondary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'secondary', 'tertiary'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': dark ? '#334155' : '#fef9c3',
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 14, 2.8, 17, 8.2],
        'line-opacity': 0.85,
      },
    },
    {
      id: 'roads-primary-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'primary', 'trunk'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': dark ? '#020617' : '#94a3b8',
        'line-width': ['interpolate', ['linear'], ['zoom'], 7, 1.4, 13, 4.6, 16, 11.5],
        'line-opacity': 0.85,
      },
    },
    {
      id: 'roads-primary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'primary', 'trunk'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': dark ? '#6b5835' : '#fde68a',
        'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.9, 13, 3.2, 16, 9.0],
        'line-opacity': 0.88,
      },
    },
    {
      id: 'roads-motorway-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['==', 'class', 'motorway'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': dark ? '#0f172a' : '#475569',
        'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.6, 12, 4.8, 16, 12.5],
        'line-opacity': 0.88,
      },
    },
    {
      id: 'roads-motorway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['==', 'class', 'motorway'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': dark ? '#355270' : '#93c5fd',
        'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.0, 12, 3.4, 16, 9.5],
        'line-opacity': 0.88,
      },
    },
    {
      id: 'railway-line',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['==', 'class', 'rail'],
      minzoom: 11,
      paint: {
        'line-color': dark ? '#64748b' : '#475569',
        'line-dasharray': [3, 3],
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 16, 3.0],
      },
    },
    {
      id: 'road-labels',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 12,
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 320,
        'text-font': ['Noto Sans Regular'],
        'text-field': ['coalesce', ['get', 'name:pt'], ['get', 'name'], ['get', 'ref']],
        'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10.5, 16, 13.5],
        'text-padding': 8,
        'text-max-angle': 28,
      },
      paint: {
        'text-color': textoCor,
        'text-halo-color': textoHalo,
        'text-halo-width': 2.0,
      },
    },
    {
      id: 'place-labels',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 7,
      layout: {
        'text-font': ['Noto Sans Bold'],
        'text-field': ['coalesce', ['get', 'name:pt'], ['get', 'name']],
        'text-size': ['interpolate', ['linear'], ['zoom'], 7, 11.5, 13, 16],
        'text-padding': 10,
      },
      paint: {
        'text-color': textoCor,
        'text-halo-color': textoHalo,
        'text-halo-width': 2.2,
      },
    },
  ];

  return {
    version: 8,
    name: dark ? 'MotoAtlas Road Vector Dark' : 'MotoAtlas Road Vector Day',
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      openmaptiles: {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
        attribution: '&copy; OpenStreetMap • OpenFreeMap Vector',
      },
    },
    layers: onlineLayers,
  };
}
