# MotoAtlas Road (v2.14.0)

Aplicação web progressiva (PWA) de cockpit de estrada e navegação sincronizada com o **MotoAtlas Studio**.

## Funcionalidades Principais
- **Painel Principal com Imagem Identificativa da Etapa:** Lê automaticamente o campo `hero_photo_url` da tabela `stages` do Supabase e apresenta o *hero banner* da etapa ativa com sobreposição do número do dia, data, trajeto, distância, duração e janela horária.
- **Navegação Direta por Paragem e Destino:** Botões tácteis de 1 toque para abrir o destino da etapa ou qualquer paragem intermédia diretamente no **Google Maps**, **Waze** ou **Apple Maps**.
- **Mapa Interativo + Posição GPS:** Visualização do traçado da etapa ativa ou de toda a viagem, com modo de seguimento GPS em direto no telemóvel montado na mota.
- **Roteiros a Pé:** Consulta passo-a-passo dos circuitos pedonais associados a cada paragem, com links de navegação a pé.

## Instalação no GitHub Pages
1. Extrai este `.zip` para a raiz do repositório `motoatlas-road`.
2. Garante que a coluna `hero_photo_url` existe na tabela `stages` do Supabase (`ALTER TABLE public.stages ADD COLUMN IF NOT EXISTS hero_photo_url text;`).
3. Ativa **Settings > Pages > Source: GitHub Actions** no GitHub.
