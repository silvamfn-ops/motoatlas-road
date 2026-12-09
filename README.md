# MotoAtlas Road (v1.4.0)

Copiloto minimalista **Turn-by-Turn** desenhado para montagem no guiador (otimizado para o ecrã do **iPhone 7 Plus**) e integrado com o **MotoAtlas Studio** e **Supabase**.

## Funcionalidades Principais

- **Cockpit Minimalista Turn-by-Turn:**
  - Seta vetorial de alto contraste (viragens, bifurcações e rotundas com indicação da saída `1.ª`, `2.ª`, `3.ª`) e contagem decrescente em metros.
  - Sub-cartão **"A seguir"** com a próxima curva/rotunda para antecipação de trajetória.
  - Instruções por voz PT-PT (`SpeechSynthesis`) para o intercomunicador do capacete.
  - Modo **Simulador de Curvas** integrado para testar a navegação antes de sair de casa.
- **Velocímetro GPS & Alerta de Limite Local:**
  - Velocidade real contínua via sensor GPS do iPhone.
  - Sinal de limite de velocidade local obtido via OpenStreetMap Overpass (com cache inteligente por troço) e alerta visual pulsante quando excedes o limite + margem configurável.
- **Telemetria da Etapa & Paragens:**
  - Cartão da próxima paragem com km restantes e ETA.
  - Barra visual de percentagem concluída da etapa, km restantes e hora prevista de chegada (ETA) ao destino final.
  - *Screen Wake Lock* para impedir o bloqueio automático do ecrã durante a condução.

## Pelotão em Tempo Real (v1.4.0)

- Utiliza **Supabase Realtime Presence** sobre o canal da viagem (`motoatlas-pelotao-<trip_id>`), sem necessidade de tabelas extra na base de dados.
- Cada mota publica automaticamente a sua posição GPS, velocidade e identificação (nome/alcunha e modelo/matrícula configurados na Comitiva) com botão rápido para pausar ou retomar a partilha (`📡 Visível` / `🙈 Oculto`).
- Na vista **🗺️ Mapa**, todas as motas do grupo aparecem em simultâneo com o botão **🎯 Grupo** para enquadrar todo o pelotão e o traçado da etapa.

## Cockpit Horizontal / Landscape (v1.4.0)

- Orientação desbloqueada (`orientation: any`) e layout responsivo em **2 colunas lado a lado** (`landscape:grid-cols-12`) otimizado para o **iPhone 7 Plus** montado na horizontal no guiador.
- Coluna esquerda dedicada à navegação **Turn-by-Turn** + **Próxima Paragem** + **Barra de Progresso e ETA**; coluna direita dedicada ao **Velocímetro GPS**, **Sinal de Limite Local** e **Mapa do Pelotão em tempo real**.

## Giro Livre — Destino Rápido fora do Roteiro (v1.4.0)

- Botão **⚡ Giro Livre** disponível no ecrã principal (e mesmo antes do login) para utilizar o **MotoAtlas Road** como GPS convencional numa volta espontânea.
- Usa automaticamente a posição GPS atual do iPhone como origem e permite escolher o destino por **pesquisa de morada/local**, **coordenadas**, **destinos recentes** ou **toque direto no mapa**.
- Inclui **recálculo automático de rota** sempre que te afastares mais de 65 metros do traçado calculado.

## Copiloto IA: Clima, Temperatura, Vento & Estado da Via (v1.4.0)

- Monitorização automática na posição GPS atual via **Open-Meteo** (temperatura, precipitação, vento e rajadas) e **OpenStreetMap Overpass** (obras na via e pisos irregulares como gravilha, terra batida ou calçada).
- Síntese de avisos curtos para o intercomunicador do capacete (`SpeechSynthesis` PT-PT), com suporte opcional para chave **Google Gemini (`gemini-2.5-flash`)** e perguntas rápidas durante a viagem.
