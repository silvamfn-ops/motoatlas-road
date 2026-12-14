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
import { getSavedGeminiKey, saveGeminiKey, clearGeminiKey } from '../utils/aiRoadCopilot';

export default function SettingsPage({
  onBack,
  groupNavEnabled,
  onToggleGroupNav,
  speedMarginKmh,
  onChangeSpeedMargin,
  voiceEnabled,
  onToggleVoice,
  onRegionsUpdated,
}) {
  const [regioes, setRegioes] = useState(() => obterRegioesOfflineGuardadas());
  const [urlsCatalogo, setUrlsCatalogo] = useState(() => carregarUrlsCatalogoRegioes());
  const [busyMsg, setBusyMsg] = useState('');
  const [busyPct, setBusyPct] = useState(null);
  const [erroMsg, setErroMsg] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customNome, setCustomNome] = useState('');
  const [showPresets, setShowPresets] = useState(false);

  const [geminiKeyInput, setGeminiKeyInput] = useState(() => getSavedGeminiKey());
  const [geminiSavedToast, setGeminiSavedToast] = useState('');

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
    <div className="app-dvh-screen flex flex-col pb-10 safe-bottom">
      {/* Cabeçalho da Página de Configurações */}
      <header className="df2-header px-4 py-3.5 sticky top-0 z-30">
        <div className="max-w-lg sm:max-w-xl landscape:max-w-4xl mx-auto flex items-center justify-between gap-3 safe-x">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onBack}
              className="df2-header-btn px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1"
            >
              ← Voltar
            </button>
            <div>
              <h1 className="text-base font-extrabold text-white m-0">
                ⚙️ Configurações
              </h1>
              <div className="text-[11px] text-slate-300">
                Pelotão, Mapas Offline PMTiles, Alertas &amp; IA
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 pt-4 max-w-lg sm:max-w-xl landscape:max-w-4xl mx-auto w-full space-y-4 safe-x text-xs">
        {/* =====================================================================
            1. MODO DE NAVEGAÇÃO EM GRUPO / PELOTÃO
           ===================================================================== */}
        <section className="df-card p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-extrabold m-0 flex items-center gap-1.5">
                <span>🏍️ Navegação em Grupo (Pelotão)</span>
              </h2>
              <p className="m-0 mt-1 leading-relaxed" style={{ color: 'var(--muted)' }}>
                Ativa para partilhar a tua localização GPS em tempo real com os restantes elementos da comitiva, visualizar as motas no mapa e ativar os alertas de emergência <b>SOS</b>. Desativa quando viajares isolado para ocultar telemetria de grupo e o botão SOS.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={groupNavEnabled}
              onClick={() => onToggleGroupNav(!groupNavEnabled)}
              className="px-3.5 py-2 rounded-xl font-black text-xs shrink-0 transition"
              style={
                groupNavEnabled
                  ? { background: '#059669', color: '#ffffff' }
                  : { background: '#334155', color: '#cbd5e1' }
              }
            >
              {groupNavEnabled ? '✓ Ativo (Grupo)' : 'Individual'}
            </button>
          </div>
        </section>

        {/* =====================================================================
            2. BIBLIOTECA DE MAPAS VETORIAIS OFFLINE (PMTILES)
           ===================================================================== */}
        <section className="df-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold m-0">
                📦 Mapas Vetoriais Offline (.pmtiles)
              </h2>
              <p className="m-0 mt-0.5" style={{ color: 'var(--muted)' }}>
                Carrega os ficheiros <b>.pmtiles</b> já guardados no iPhone (os mesmos do MotoAtlas Solo). O Road deteta automaticamente a região pelo GPS.
              </p>
            </div>
            {regioes.length > 0 && (
              <span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-emerald-500/20 text-emerald-300 shrink-0">
                {regioes.length} · {formatarTamanhoMB(totalBytes)}
              </span>
            )}
          </div>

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
            <span>📥 Selecionar Ficheiro(s) .pmtiles do iPhone</span>
          </button>

          {busyMsg && (
            <div className="p-3 rounded-xl bg-sky-500/15 border border-sky-400/40 space-y-1.5">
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

          {regioes.length === 0 ? (
            <div
              className="p-3.5 rounded-xl text-center"
              style={{ background: 'var(--surface-2)', color: 'var(--muted)' }}
            >
              Nenhum pacote <b>.pmtiles</b> carregado. Sem pacotes locais, o mapa utiliza dados vetoriais online quando houver rede.
            </div>
          ) : (
            <div className="space-y-2">
              {regioes.map((r) => (
                <div
                  key={r.id}
                  className="p-3 rounded-xl flex items-center justify-between gap-2"
                  style={{
                    background: 'var(--surface-2)',
                    border: '1px solid rgba(16,185,129,0.35)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="font-black text-sm truncate">🗺️ {r.nomeRegiao}</div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--muted)' }}>
                      {r.nomeFicheiro} · <b>{formatarTamanhoMB(r.tamanhoBytes)}</b> · Zoom{' '}
                      {r.minZoom ?? 0}–{r.maxZoom ?? 14}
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
                    className="px-3 py-1.5 rounded-lg bg-red-600/85 hover:bg-red-600 text-white font-bold text-[11px] shrink-0"
                  >
                    Remover
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Secção colapsável para download por URL HTTPS */}
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowPresets((v) => !v)}
              className="df-input w-full py-2 px-3 rounded-xl font-bold flex items-center justify-between"
            >
              <span>🌐 Descarregar por URL HTTPS ou Catálogo Ibéria</span>
              <span>{showPresets ? '▲' : '▼'}</span>
            </button>

            {showPresets && (
              <div className="space-y-2.5 pt-2.5">
                <div
                  className="p-3 rounded-xl space-y-2"
                  style={{ background: 'var(--surface-2)' }}
                >
                  <div className="font-bold">Link direto .pmtiles (HTTPS):</div>
                  <input
                    type="text"
                    value={customNome}
                    onChange={(e) => setCustomNome(e.target.value)}
                    placeholder="Nome da região (ex: Andaluzia)"
                    className="df-input w-full px-3 py-2"
                  />
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={customUrl}
                      onChange={(e) => setCustomUrl(e.target.value)}
                      placeholder="https://.../andaluzia.pmtiles"
                      className="df-input flex-1 px-3 py-2"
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

                {REGIOES_IBERIA_PRESETS.map((preset) => (
                  <div
                    key={preset.id}
                    className="p-3 rounded-xl space-y-1.5"
                    style={{ background: 'var(--surface-2)' }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold">{preset.nome}</span>
                      <span className="text-[10.5px] font-bold" style={{ color: 'var(--gold)' }}>
                        {preset.tamanhoEstimado}
                      </span>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                      {preset.descricao}
                    </div>
                    <div className="flex gap-1.5 pt-1">
                      <input
                        type="url"
                        value={urlsCatalogo[preset.id] || ''}
                        onChange={(e) => handleSavePresetUrl(preset.id, e.target.value)}
                        placeholder={`URL HTTPS para ${preset.id}.pmtiles`}
                        className="df-input flex-1 px-2.5 py-1.5 text-[11px]"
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
            )}
          </div>
        </section>

        {/* =====================================================================
            3. TELEMETRIA, VELOCIDADE & VOZ TURN-BY-TURN
           ===================================================================== */}
        <section className="df-card p-4 space-y-3">
          <h2 className="text-sm font-extrabold m-0">🧭 Condução, Velocidade &amp; Voz</h2>

          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="font-bold">Margem de alerta de velocidade</div>
              <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                Tolerância acima do limite legal da via antes do aviso visual
              </div>
            </div>
            <select
              value={speedMarginKmh}
              onChange={(e) => onChangeSpeedMargin(Number(e.target.value))}
              className="df-input px-2.5 py-1.5 font-bold"
            >
              <option value={0}>Exacto (+0 km/h)</option>
              <option value={3}>+3 km/h</option>
              <option value={5}>+5 km/h</option>
              <option value={10}>+10 km/h</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
            <div>
              <div className="font-bold">Indicações por voz no capacete (PT-PT)</div>
              <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                Anuncia manobras, radares e alertas de clima/via
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleVoice}
              className="px-3.5 py-2 rounded-xl font-black text-xs"
              style={
                voiceEnabled
                  ? { background: '#0284c7', color: '#ffffff' }
                  : { background: '#334155', color: '#cbd5e1' }
              }
            >
              {voiceEnabled ? '🔊 Voz Ativa' : '🔇 Silenciado'}
            </button>
          </div>
        </section>

        {/* =====================================================================
            4. COPILOTO IA (GOOGLE GEMINI — OPCIONAL)
           ===================================================================== */}
        <section className="df-card p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold m-0">
              🤖 Copiloto IA · Chave Google Gemini (Opcional)
            </h2>
            {getSavedGeminiKey() && (
              <span className="text-[11px] font-bold text-emerald-400">✓ Configurada</span>
            )}
          </div>
          <p className="m-0 leading-relaxed" style={{ color: 'var(--muted)' }}>
            O clima, temperatura, vento e estado da via funcionam automaticamente sem chave. Com uma chave gratuita do Google AI Studio, os avisos são sintetizados por IA e podes fazer perguntas em viagem.
          </p>
          <div className="flex gap-2">
            <input
              type="password"
              value={geminiKeyInput}
              onChange={(e) => setGeminiKeyInput(e.target.value)}
              placeholder="AIzaSy..."
              className="df-input flex-1 px-3 py-2 text-xs"
            />
            <button
              type="button"
              onClick={() => {
                saveGeminiKey(geminiKeyInput);
                setGeminiSavedToast('Chave guardada!');
                setTimeout(() => setGeminiSavedToast(''), 2500);
              }}
              className="px-3.5 py-2 rounded-xl font-extrabold text-white"
              style={{ background: '#059669' }}
            >
              Guardar
            </button>
            {getSavedGeminiKey() && (
              <button
                type="button"
                onClick={() => {
                  clearGeminiKey();
                  setGeminiKeyInput('');
                }}
                className="px-3 py-2 rounded-xl font-bold bg-red-600/85 text-white"
              >
                Limpar
              </button>
            )}
          </div>
          {geminiSavedToast && (
            <div className="text-[11px] font-bold text-emerald-400">{geminiSavedToast}</div>
          )}
        </section>
      </main>
    </div>
  );
}
