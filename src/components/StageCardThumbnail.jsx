import React, { useState, useEffect } from 'react';

const CACHE_PREFIX = 'ma_stage_thumb_v1_';

/**
 * Redimensiona e comprime a imagem da etapa (para poupar dados móveis 4G/5G)
 * usando Canvas offscreen + cache persistente em localStorage por URL.
 * Se a imagem externa bloquear CORS no Canvas, faz fallback transparente
 * para o carregamento direto com lazy-loading.
 */
function compressImageToDataUrl(url, maxWidth = 320, maxHeight = 200, quality = 0.62) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        let w = img.naturalWidth || maxWidth;
        let h = img.naturalHeight || maxHeight;
        const ratio = Math.min(maxWidth / w, maxHeight / h, 1);
        w = Math.max(1, Math.round(w * ratio));
        h = Math.max(1, Math.round(h * ratio));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas indisponível'));
        ctx.drawImage(img, 0, 0, w, h);

        // Prefere WebP se suportado pelo browser, senão JPEG comprimido
        let dataUrl = canvas.toDataURL('image/webp', quality);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(dataUrl);
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Falha ao carregar imagem para compressão'));
    img.src = url;
  });
}

function getCacheKey(stageId, url) {
  let hash = 0;
  for (let i = 0; i < url.length; i++) {
    hash = (hash << 5) - hash + url.charCodeAt(i);
    hash |= 0;
  }
  return `${CACHE_PREFIX}${stageId}_${hash}`;
}

export default function StageCardThumbnail({ stage }) {
  const rawUrl = (stage?.hero_photo_url || '').trim();
  const [displaySrc, setDisplaySrc] = useState('');
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
    if (!rawUrl) {
      setDisplaySrc('');
      return;
    }

    // Se já vier como data URL compacta, usa diretamente
    if (rawUrl.startsWith('data:image/')) {
      setDisplaySrc(rawUrl);
      return;
    }

    const cacheKey = getCacheKey(stage.id, rawUrl);
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached && cached.startsWith('data:image/')) {
        setDisplaySrc(cached);
        return;
      }
    } catch {
      // Ignora erro de leitura de storage
    }

    let cancelled = false;
    compressImageToDataUrl(rawUrl, 320, 200, 0.62)
      .then((compressedDataUrl) => {
        if (cancelled) return;
        setDisplaySrc(compressedDataUrl);
        try {
          // Limpa caches antigos desta mesma etapa antes de gravar o novo
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i);
            if (k && k.startsWith(`${CACHE_PREFIX}${stage.id}_`) && k !== cacheKey) {
              localStorage.removeItem(k);
            }
          }
          localStorage.setItem(cacheKey, compressedDataUrl);
        } catch {
          // Se quota estiver cheia, mantém apenas em memória nesta sessão
        }
      })
      .catch(() => {
        if (!cancelled) {
          // Fallback caso o servidor remoto não envie cabeçalho CORS
          setDisplaySrc(rawUrl);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [stage?.id, rawUrl]);

  if (!rawUrl || hasError || !displaySrc) {
    return null;
  }

  return (
    <div
      className="relative w-20 h-20 sm:w-24 sm:h-20 rounded-xl overflow-hidden shrink-0 border shadow-sm"
      style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
      title={`Capa da Etapa — Dia ${stage.day_number}`}
    >
      <img
        src={displaySrc}
        alt={`Dia ${stage.day_number} — ${stage.title}`}
        loading="lazy"
        decoding="async"
        onError={() => setHasError(true)}
        className="w-full h-full object-cover object-center block"
      />
    </div>
  );
}
