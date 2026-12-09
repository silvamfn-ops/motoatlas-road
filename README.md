# MotoAtlas Road (v1.0.0)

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
