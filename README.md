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

## Novidades da v1.8.0

- **Selo de Frescura GPS por Mota (`há Xs`):** Cada participante no mapa e na barra do pelotão mostra há quantos segundos foi recebido o último sinal GPS; se passar de 60 segundos sem rede (ex.: túnel ou serra), o marcador fica acinzentado com aro tracejado para evitar decisões baseadas em posições antigas.
- **Cache Preventiva de Mapa Offline (`📥 Mapa Offline`):** Permite pré-descarregar antes de arrancar tanto as instruções curva-a-curva como os blocos de mapa (`tile.openstreetmap.org`) ao longo de todo o corredor da etapa, com indicador **`🚇 Túnel/Offline`** quando a rede cai.
- **Botão `🆘 SOS` com Ergonomia para Luvas:** Envia alerta visual e sonoro imediato a todo o pelotão (*Combustível*, *Furo / Avaria*, *Paragem / Reagrupar* ou *Emergência*), permitindo aos colegas iniciar navegação direta até à mota parada com um toque.
- **Partilha do Estacionamento (`🅿️ Estacionar`):** Grava as coordenadas exatas onde paraste as motas e partilha automaticamente com o **MotoAtlas Tour** de toda a comitiva.

## Novidades da v1.8.0

- **Recálculo Inteligente de Desvio em Etapas Planeadas (`🚧 Desvio`):** Protege o traçado desenhado no **MotoAtlas Studio** contra pequenos desvios ou flutuações GPS; apenas em caso de engano grave (`> 350 m` fora da rota) ou toque manual em **`🚧 Desvio`** (ex.: estrada cortada/obras), recalcula o trajeto desde o GPS atual até ao **próximo waypoint/paragem**, preservando intacto o restante roteiro da etapa.

## Novidades da v1.8.0

- **Duplo Toque para Ecrã Inteiro (Mapa ou Turn-by-Turn):** Faz duplo toque (ou duplo clique) sobre o cartão **Turn-by-Turn** ou sobre o **Mapa** para o expandir a 100% do ecrã com ergonomia para luvas; volta a fazer duplo toque para regressar à vista dividida.
- **Comportamento Visual de Mapa estilo Waze (`🧭 3D`):** Em movimento, o mapa orienta-se automaticamente no sentido da marcha (*Heading-Up*) com ligeira perspetiva 2.5D, posiciona a mota no terço inferior para antecipar a estrada à frente (*look-ahead*), ajusta o zoom consoante a velocidade e mantém os nomes do pelotão e números das paragens direitos.

## Novidades da v1.8.0

- **Interface Cockpit HUD Futurista (*Glassmorphism*):** Painéis translúcidos com bordas luminosas ciano, mapa noturno de alto contraste (`hud-night-tiles`) com horizonte 2.5D suavizado e traçado néon ciano/esmeralda.
- **Velocímetro Radial Dinâmico (`RadialSpeedArc`):** Arco luminoso progressivo que muda de cor conforme o ritmo (**esmeralda** normal → **âmbar** próximo do limite → **vermelho pulsante** em excesso de velocidade).
- **Alternância Rápida `🌙 HUD` / `☀️ Sol`:** Permite alternar com um toque entre o cockpit noturno de alto impacto visual e um tema claro de alto contraste para condução sob sol direto.

## Novidades da v1.8.0

- **Modo Mapa Pelotão estilo Waze Escuro (7/12 largura):** Mapa noturno escuro de alto contraste à direita com traçado ciano luminoso e painel lateral esquerdo preto mate.
- **Modo Velocímetro Expandido:** O painel de indicações Turn-by-Turn expande-se verticalmente até ao cartão de Próxima Paragem com ícones e números de maior dimensão.
- **Modo Ecrã Inteiro Preto Puro (`#000000`):** Duplo toque nas indicações exibe apenas a manobra imediata gigante, a manobra seguinte e a percentagem concluída.
