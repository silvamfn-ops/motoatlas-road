import React, { useState, useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import {
  REGIOES_IBERIA_PRESETS,
  carregarUrlsCatalogoRegioes,
  guardarUrlsCatalogoRegioes,
  obterRegioesOfflineGuardadas,
  inicializarProtocoloPMTiles,
  registarArquivoPMTilesRegiao,
  descarregarRegiaoPMTilesPorUrl,
  removerRegiaoPMTiles,
  formatarTamanhoMB,
} from '../utils/offlineVectorMapService';

export default function OfflineMapsManagerModal({ onClose, onRegionsUpdated }) {
  const [regioes, setRegioes] = useState(() => obterRegioesOfflineGuardadas());
  const [urlsCatalogo, setUrlsCatalogo] = useState(() => carregarUrlsCatalogoRegioes());
  const [busyMsg, setBusyMsg] = useState('');
  const [busyPct, setBusyPct] = useState(null);
  const [erroMsg, setErroMsg] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customNome, setCustomNome] = useState('');
  const [showPresets, setShowPresets] = useState(false);

  const fileInputRef = useRef(null);
  const abortControllerRef = useRef(null);

  useEffect(() => {
    let mounted = true;
    inicializarProtocoloPMTiles(maplibregl).then((lista) => {
      if (mounted) {
        setRegioes(lista);
        onRegionsUpdated?.(lista);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  async function handleImportLocalFile(e) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setErroMsg('');
    try {
      let listaAtual = regioes;
      for (const file of files) {
        setBusyPct(null);
        setBusyMsg(`A importar ${file.name}...`);
        listaAtual = await registarArquivoPMTilesRegiao(file, maplibregl, {
          onProgresso: (msg) => setBusyMsg(msg),
        });
      }
      setRegioes(listaAtual);
      onRegionsUpdated?.(listaAtual);
    } catch (err) {
      setErroMsg(err?.message || 'Erro ao importar ficheiro .pmtiles.');
    } finally {
      setBusyMsg('');
      setBusyPct(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleDownloadByUrl(url, regiaoId, nomeRegiao) {
    if (!url || !url.trim()) {
      setErroMsg('Cola primeiro o link HTTPS do ficheiro .pmtiles.');
      return;
    }
    setErroMsg('');
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setBusyPct(0);
    setBusyMsg('A iniciar descarga...');

    try {
      const listaAtual = await descarregarRegiaoPMTilesPorUrl(url.trim(), maplibregl, {
        regiaoId,
        nomeRegiao,
        signal: controller.signal,
        onProgresso: (pct, msg) => {
          setBusyPct(pct);
          setBusyMsg(msg);
        },
      });
      setRegioes(listaAtual);
      onRegionsUpdated?.(listaAtual);
    } catch (err) {
      if (err?.name === 'AbortError') {
        setErroMsg('Descarga cancelada.');
      } else {
        setErroMsg(err?.message || 'Falha ao descarregar mapa PMTiles.');
      }
    } finally {
      abortControllerRef.current = null;
      setBusyMsg('');
      setBusyPct(null);
    }
  }

  async function handleRemover(id) {
    const restante = await removerRegiaoPMTiles(id);
    setRegioes(restante);
    onRegionsUpdated?.(restante);
  }

  function handleSavePresetUrl(presetId, val) {
    const next = { ...urlsCatalogo, [presetId]: val };
    setUrlsCatalogo(next);
    guardarUrlsCatalogoRegioes(next);
  }

  const totalBytes = regioes.reduce((acc, r) => acc + (r.tamanhoBytes || 0), 0);

  return (
    <div className="fixed inset-0 z-[1300] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div
        className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]"
        style={{
          background: '#0f1926',
          border: '1.5px solid rgba(214,186,130,0.4)',
          color: '#f8fafc',
        }}
      >
        {/* Cabeçalho */}
        <div className="px-5 py-4 bg-gradient-to-r from-[#10243a] to-[#1e466e] border-b border-white/10 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-black uppercase tracking-widest text-amber-300">
              📦 Mapas Vetoriais Offline (PMTiles)
            </div>
            <h2 className="text-lg font-black m-0">Biblioteca de Mapas Locais</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center font-black"
          >
            ✕
          </button>
        </div>

        {/* Corpo com scroll */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
          {/* Importação direta da pasta Ficheiros do iPhone */}
          <div className="p-4 rounded-2xl bg-[#162334] border border-sky-400/30 space-y-2.5">
            <div className="font-black text-sm text-white">
              📂 Carregar ficheiro .pmtiles do iPhone / Ficheiros
            </div>
            <p className="m-0 text-slate-300 leading-relaxed">
              Seleciona os ficheiros <b>.pmtiles</b> já guardados localmente no teu iPhone (ex.: os mesmos que usas no MotoAtlas Solo). O Road deteta automaticamente a região pelo GPS.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pmtiles,application/octet-stream"
              multiple
              onChange={handleImportLocalFile}
              className="hidden"
            />
            <button
              type="button"
              disabled={Boolean(busyMsg)}
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-3 rounded-xl font-black text-sm text-white shadow flex items-center justify-center gap-2 disabled:opacity-50"
              style={{ background: 'linear-gradient(135deg, #0284c7, #0369a1)' }}
            >
              <span>📥 Selecionar Ficheiro(s) .pmtiles</span>
            </button>
          </div>

          {/* Barra de Progresso */}
          {busyMsg && (
            <div className="p-3.5 rounded-2xl bg-sky-500/15 border border-sky-400/40 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sky-200">{busyMsg}</span>
                {abortControllerRef.current && (
                  <button
                    type="button"
                    onClick={() => abortControllerRef.current?.abort()}
                    className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-bold text-[11px]"
                  >
                    Cancelar
                  </button>
                )}
              </div>
              {busyPct != null && (
                <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all"
                    style={{ width: `${busyPct}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {erroMsg && (
            <div className="p-3 rounded-xl bg-red-500/20 border border-red-400/40 text-red-200 font-semibold">
              ⚠️ {erroMsg}
            </div>
          )}

          {/* Regiões Instaladas */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                Regiões Carregadas ({regioes.length})
              </span>
              {regioes.length > 0 && (
                <span className="text-[11px] font-bold text-emerald-400">
                  Total: {formatarTamanhoMB(totalBytes)}
                </span>
              )}
            </div>

            {regioes.length === 0 ? (
              <div className="p-4 rounded-2xl bg-[#131e2c] border border-white/10 text-center text-slate-400">
                Nenhum pacote <b>.pmtiles</b> carregado. Sem pacotes locais, o mapa usa dados vetoriais online quando houver rede.
              </div>
            ) : (
              <div className="space-y-2">
                {regioes.map((r) => (
                  <div
                    key={r.id}
                    className="p-3 rounded-2xl bg-[#162334] border border-emerald-500/30 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-black text-sm text-white truncate">
                        🗺️ {r.nomeRegiao}
                      </div>
                      <div className="text-[11px] text-slate-300 truncate">
                        {r.nomeFicheiro} · <b>{formatarTamanhoMB(r.tamanhoBytes)}</b> · Zoom {r.minZoom ?? 0}–{r.maxZoom ?? 14}
                      </div>
                      <div className="text-[10px] text-emerald-400 font-bold mt-0.5">
                        {r.origemPersistente === 'indexeddb'
                          ? '✓ Guardado na memória offline do dispositivo'
                          : '✓ Ativo nesta sessão'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemover(r.id)}
                      className="px-3 py-2 rounded-xl bg-red-600/80 hover:bg-red-600 text-white font-bold text-[11px] shrink-0"
                    >
                      Remover
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Opção Avançada: Descarregar por Link HTTPS Direto */}
          <div className="pt-1 border-t border-white/10 space-y-2">
            <button
              type="button"
              onClick={() => setShowPresets((v) => !v)}
              className="w-full py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 font-bold text-slate-200 flex items-center justify-between"
            >
              <span>🌐 Descarregar por URL HTTPS ou Catálogo Ibéria</span>
              <span>{showPresets ? '▲' : '▼'}</span>
            </button>

            {showPresets && (
              <div className="space-y-3 pt-1">
                <div className="p-3 rounded-2xl bg-[#131e2c] border border-white/10 space-y-2">
                  <div className="font-bold text-slate-200">Link direto .pmtiles (HTTPS):</div>
                  <input
                    type="text"
                    value={customNome}
                    onChange={(e) => setCustomNome(e.target.value)}
                    placeholder="Nome da região (ex: Andaluzia)"
                    className="w-full px-3 py-2 rounded-xl bg-[#0b131e] border border-white/15 text-white"
                  />
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={customUrl}
                      onChange={(e) => setCustomUrl(e.target.value)}
                      placeholder="https://.../andaluzia.pmtiles"
                      className="flex-1 px-3 py-2 rounded-xl bg-[#0b131e] border border-white/15 text-white"
                    />
                    <button
                      type="button"
                      disabled={Boolean(busyMsg) || !customUrl.trim()}
                      onClick={() => handleDownloadByUrl(customUrl, null, customNome)}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 font-black text-white disabled:opacity-50"
                    >
                      Baixar
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {REGIOES_IBERIA_PRESETS.map((preset) => (
                    <div
                      key={preset.id}
                      className="p-3 rounded-2xl bg-[#131e2c] border border-white/10 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-white">{preset.nome}</span>
                        <span className="text-[10.5px] text-amber-300 font-bold">
                          {preset.tamanhoEstimado}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">{preset.descricao}</div>
                      <div className="flex gap-1.5 pt-1">
                        <input
                          type="url"
                          value={urlsCatalogo[preset.id] || ''}
                          onChange={(e) => handleSavePresetUrl(preset.id, e.target.value)}
                          placeholder={`URL HTTPS para ${preset.id}.pmtiles`}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0b131e] border border-white/15 text-[11px] text-white"
                        />
                        <button
                          type="button"
                          disabled={Boolean(busyMsg) || !(urlsCatalogo[preset.id] || '').trim()}
                          onClick={() =>
                            handleDownloadByUrl(urlsCatalogo[preset.id], preset.id, preset.nome)
                          }
                          className="px-3 py-1.5 rounded-lg bg-sky-600 font-bold text-white text-[11px] disabled:opacity-40"
                        >
                          Baixar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
