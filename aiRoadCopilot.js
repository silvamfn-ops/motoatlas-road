const GEMINI_KEY_STORAGE = 'ma_road_gemini_api_key_v1';

export function getSavedGeminiKey() {
  try {
    const envKey = (import.meta.env.VITE_GEMINI_API_KEY || '').trim();
    if (envKey) return envKey;
    return (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function saveGeminiKey(key) {
  try {
    localStorage.setItem(GEMINI_KEY_STORAGE, String(key || '').trim());
  } catch (e) {
    console.warn('Falha ao guardar chave Gemini:', e);
  }
}

export function clearGeminiKey() {
  try {
    localStorage.removeItem(GEMINI_KEY_STORAGE);
  } catch {}
}

function describeWmoWeatherCode(code) {
  if (code === 0) return { label: 'Céu limpo', risk: 'low', icon: '☀️' };
  if ([1, 2, 3].includes(code)) return { label: 'Parcialmente nublado', risk: 'low', icon: '⛅' };
  if ([45, 48].includes(code)) return { label: 'Nevoeiro / Visibilidade reduzida', risk: 'high', icon: '🌫️' };
  if ([51, 53, 55, 56, 57].includes(code)) return { label: 'Chuvisco / Piso húmido', risk: 'medium', icon: '🌦️' };
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return { label: 'Chuva / Piso molhado', risk: 'high', icon: '🌧️' };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { label: 'Neve / Gelo na via', risk: 'high', icon: '❄️' };
  if ([95, 96, 99].includes(code)) return { label: 'Trovoada / Aguaceiros fortes', risk: 'high', icon: '⛈️' };
  return { label: 'Tempo variável', risk: 'low', icon: '🌤️' };
}

/**
 * Obtém clima atual, temperatura, vento e rajadas na coordenada GPS via Open-Meteo (gratuito, sem chave).
 */
export async function fetchLocalWeatherTelemetry(lat, lon) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(
    4
  )}&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_gusts_10m&hourly=precipitation_probability&forecast_hours=2&timezone=auto`;

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('Serviço meteorológico temporariamente indisponível.');
  }
  const data = await res.json();
  const cur = data?.current || {};
  const tempC = typeof cur.temperature_2m === 'number' ? Math.round(cur.temperature_2m) : null;
  const windKmh = typeof cur.wind_speed_10m === 'number' ? Math.round(cur.wind_speed_10m) : 0;
  const gustsKmh = typeof cur.wind_gusts_10m === 'number' ? Math.round(cur.wind_gusts_10m) : windKmh;
  const precipMm = typeof cur.precipitation === 'number' ? cur.precipitation : 0;
  const code = typeof cur.weather_code === 'number' ? cur.weather_code : 0;
  const precipProbNext =
    Array.isArray(data?.hourly?.precipitation_probability) &&
    typeof data.hourly.precipitation_probability[0] === 'number'
      ? data.hourly.precipitation_probability[0]
      : null;

  const wmo = describeWmoWeatherCode(code);

  return {
    tempC,
    windKmh,
    gustsKmh,
    precipMm,
    precipProbNext,
    weatherLabel: wmo.label,
    weatherIcon: wmo.icon,
    weatherRisk: wmo.risk,
  };
}

/**
 * Verifica estado do pavimento (gravilha, terra batida, calçada) e obras num raio de 1.8 km via OpenStreetMap Overpass.
 */
export async function fetchRoadSurfaceAndWorks(lat, lon) {
  try {
    const query = `[out:json][timeout:5];(way(around:1800,${lat},${lon})["highway"="construction"];way(around:1500,${lat},${lon})["highway"]["surface"~"unpaved|gravel|dirt|ground|cobblestone|sett"];);out tags 6;`;
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (!res.ok) {
      return { hasWorks: false, roughSurfaceLabel: '', roadWarnings: [] };
    }
    const json = await res.json();
    const elements = json?.elements || [];

    let hasWorks = false;
    const surfacesFound = new Set();

    elements.forEach((el) => {
      const tags = el.tags || {};
      if (tags.highway === 'construction') {
        hasWorks = true;
      }
      const surf = String(tags.surface || '').toLowerCase();
      if (surf.includes('cobblestone') || surf.includes('sett')) {
        surfacesFound.add('calçada/paralelos');
      } else if (surf.includes('gravel')) {
        surfacesFound.add('gravilha');
      } else if (surf.includes('unpaved') || surf.includes('dirt') || surf.includes('ground')) {
        surfacesFound.add('terra batida');
      }
    });

    const roadWarnings = [];
    if (hasWorks) roadWarnings.push('Obras na via nas proximidades');
    if (surfacesFound.size > 0) {
      roadWarnings.push(`Troços com ${Array.from(surfacesFound).join(' ou ')}`);
    }

    return {
      hasWorks,
      roughSurfaceLabel: Array.from(surfacesFound).join(', '),
      roadWarnings,
    };
  } catch {
    return { hasWorks: false, roughSurfaceLabel: '', roadWarnings: [] };
  }
}

/**
 * Gera um aviso curto, natural e seguro para mototurismo (via Gemini AI se houver chave, ou motor local inteligente).
 */
export async function buildSmartRoadAdvisory({
  weather,
  roadInfo,
  currentSpeedKmh = 0,
  nextManeuverText = '',
  customUserQuestion = '',
  apiKey = '',
}) {
  const facts = [];
  if (weather?.tempC != null) {
    facts.push(`Temperatura: ${weather.tempC}°C (${weather.weatherLabel})`);
  }
  if (weather?.gustsKmh >= 35 || weather?.windKmh >= 25) {
    facts.push(`Vento ${weather.windKmh} km/h com rajadas até ${weather.gustsKmh} km/h`);
  } else if (weather?.windKmh != null) {
    facts.push(`Vento fraco a moderado (${weather.windKmh} km/h)`);
  }
  if (weather?.precipProbNext != null && weather.precipProbNext >= 35) {
    facts.push(`Probabilidade de chuva na próxima hora: ${weather.precipProbNext}%`);
  }
  if (roadInfo?.roadWarnings?.length > 0) {
    facts.push(`Estado da via na zona: ${roadInfo.roadWarnings.join('; ')}`);
  } else {
    facts.push('Sem obras ou pisos irregulares assinalados no raio imediato');
  }

  // Nível global de atenção para o indicador visual do cockpit
  let riskLevel = 'ok'; // 'ok' | 'caution' | 'danger'
  if (
    (weather?.tempC != null && weather.tempC <= 4) ||
    weather?.weatherRisk === 'high' ||
    (weather?.gustsKmh != null && weather.gustsKmh >= 50)
  ) {
    riskLevel = 'danger';
  } else if (
    (weather?.tempC != null && weather.tempC <= 8) ||
    weather?.weatherRisk === 'medium' ||
    (weather?.gustsKmh != null && weather.gustsKmh >= 35) ||
    roadInfo?.hasWorks ||
    Boolean(roadInfo?.roughSurfaceLabel)
  ) {
    riskLevel = 'caution';
  }

  // Se o utilizador configurou uma chave Gemini API, usa síntese generativa otimizada para capacete
  const trimmedKey = String(apiKey || '').trim();
  if (trimmedKey) {
    try {
      const prompt = [
        'És um copiloto de segurança para motociclistas em Português de Portugal.',
        'Responde em no máximo 2 frases muito curtas, diretas e claras para serem ouvidas num intercomunicador de capacete durante a condução (sem listas, sem markdown, sem asteriscos).',
        `Dados atuais da zona GPS: ${facts.join(' | ')}.`,
        `Velocidade atual da mota: ${currentSpeedKmh} km/h.`,
        nextManeuverText ? `Próxima manobra: ${nextManeuverText}.` : '',
        customUserQuestion ? `Pergunta específica do piloto: "${customUserQuestion}"` : 'Resume apenas os alertas importantes de clima, vento ou piso.',
      ]
        .filter(Boolean)
        .join(' ');

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
          trimmedKey
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.3,
              maxOutputTokens: 120,
            },
          }),
        }
      );

      if (res.ok) {
        const json = await res.json();
        const aiText = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (aiText) {
          return {
            summaryText: aiText.replace(/[*#_]/g, ''),
            riskLevel,
            source: 'gemini',
            updatedAt: new Date().toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }),
          };
        }
      }
    } catch {
      // Faz fallback transparente para o sintetizador local
    }
  }

  // Fallback determinístico inteligente (sem chave / offline parcial)
  const alerts = [];
  if (weather?.tempC != null && weather.tempC <= 4) {
    alerts.push(`Atenção ao frio intenso (${weather.tempC} graus) e possível gelo na sombra.`);
  } else if (weather?.tempC != null && weather.tempC <= 8) {
    alerts.push(`Temperatura baixa (${weather.tempC} graus), aderência reduzida nos pneus.`);
  }
  if (weather?.weatherRisk === 'high') {
    alerts.push(`${weather.weatherLabel} na zona; aumenta a distância de segurança.`);
  } else if (weather?.weatherRisk === 'medium') {
    alerts.push(`${weather.weatherLabel} previsto na zona.`);
  }
  if (weather?.gustsKmh >= 45) {
    alerts.push(`Rajadas de vento forte até ${weather.gustsKmh} km/h.`);
  } else if (weather?.gustsKmh >= 32) {
    alerts.push(`Vento lateral moderado com rajadas de ${weather.gustsKmh} km/h.`);
  }
  if (roadInfo?.roadWarnings?.length > 0) {
    alerts.push(`${roadInfo.roadWarnings.join(' e ')}.`);
  }

  const summaryText =
    alerts.length > 0
      ? alerts.join(' ')
      : `${weather?.weatherLabel || 'Tempo estável'}, ${
          weather?.tempC != null ? `${weather.tempC} graus` : 'temperatura amena'
        } e via sem ocorrências assinaladas.`;

  return {
    summaryText,
    riskLevel,
    source: 'local',
    updatedAt: new Date().toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }),
  };
}
