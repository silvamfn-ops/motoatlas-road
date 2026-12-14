# MotoAtlas Road (v2.0.0 — MapLibre GL, PMTiles Offline & Carta Militar)

Copiloto minimalista **Turn-by-Turn** desenhado para montagem no guiador (otimizado para o ecrã do **iPhone 7 Plus** em *landscape* e *portrait*) e integrado com o **MotoAtlas Studio** e **Supabase**.

## Novidades da v2.0.0

### 1. Motor Vetorial MapLibre GL JS + Protocolo `pmtiles://`
- Substituição do motor raster Leaflet pelo **MapLibre GL JS v4.7.1** com suporte nativo ao protocolo **`pmtiles://`** (HTTP Range Requests sem necessidade de servidor de tiles).
- Rotação fluida *Heading-Up* e inclinação *pitch* **2.5D** (`52°`) nativas em WebGL, com etiquetas de ruas e localidades sempre direitas e legíveis.
- Carregamento instantâneo a partir da rede (**OpenFreeMap** `liberty` / `dark`) ou diretamente de ficheiros locais `.pmtiles` importados pelo utilizador.

### 2. Gestor de Mapas Offline (`PMTiles`) no Dispositivo
- Modal integrado **📦 Mapas Offline (PMTiles)** acessível diretamente no ecrã inicial e dentro do cockpit em andamento.
- Importação de um ou vários ficheiros **`.pmtiles`** (ex.: Portugal, Espanha, Europa extraídos via Protomaps / Geofabrik) para armazenamento persistente no **IndexedDB** (`MotoAtlasOfflineMapsDB`), com leitura *zero-copy* por *byte-range* (`File.slice()`).
- Deteção automática de *bounds* (caixa envolvente geográfica) e zoom mínimo/máximo de cada pacote, com botão para ativar/desativar ou remover mapas offline e libertar espaço.

### 3. Modo Carta Militar / Topográfica (`🧭 Carta Militar`)
- Novo tema de mapa dedicado com **curvas de nível (equidistância 20m / 100m)** via *Mapzen Terrarium DEM* + `maplibre-contour`, sombreado de relevo (*hillshade*), rede hidrográfica, trilhos, estradas secundárias e grelha cartográfica de coordenadas **MGRS / UTM**.
- Ideal para travessias de serra, reconhecimento de pistas e navegação off-road/adv em Portugal e Espanha.

### 4. Sincronização de Pelotão em Tempo Real (`Supabase Realtime Presence`)
- Canal dedicado (`motoatlas-pelotao-<trip_id>`) que publica a posição GPS, velocidade, rumo e identificação de cada mota do grupo.
- Marcadores direcionais em tempo real no mapa vetorial e botão **🎯 Grupo** para enquadrar todo o pelotão e o traçado da etapa.

## Instalação e Desenvolvimento

```bash
npm install
npm run dev
```

Para gerar a build de produção estática (pronta para **GitHub Pages**):

```bash
npm run build
```
