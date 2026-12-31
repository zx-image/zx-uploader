// Vercel Serverless Function: /api/check
// Multi-provider TikTok video metadata & visibility checker with HTTP Range MP4 header inspection.

const CACHE_TTL_MS = 90 * 1000;
const MAX_CACHE_ENTRIES = 120;
const memoryCache = new Map();

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function isValidTikTokUrl(raw) {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    return (
      (u.protocol === 'https:' || u.protocol === 'http:') &&
      (host === 'tiktok.com' ||
        host.endsWith('.tiktok.com'))
    );
  } catch {
    return false;
  }
}

function getCache(key) {
  const hit = memoryCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expires) {
    memoryCache.delete(key);
    return null;
  }
  return hit.data;
}

function setCache(key, data) {
  if (memoryCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey) memoryCache.delete(firstKey);
  }
  memoryCache.set(key, { data, expires: Date.now() + CACHE_TTL_MS });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function resolveShortUrl(inputUrl) {
  try {
    const host = new URL(inputUrl).hostname.toLowerCase();
    if (!host.startsWith('vt.') && !host.startsWith('vm.') && !inputUrl.includes('/t/')) {
      return inputUrl;
    }
    const resp = await fetchWithTimeout(
      inputUrl,
      { method: 'GET', redirect: 'follow', headers: { 'User-Agent': UA } },
      6000
    );
    return resp.url || inputUrl;
  } catch {
    return inputUrl;
  }
}

// Minimal ISO-BMFF (MP4) box parser to extract FPS, codec, resolution & HDR from moov buffer
function readU32(buf, off) {
  return buf.readUInt32BE(off);
}
function readU16(buf, off) {
  return buf.readUInt16BE(off);
}
function readType(buf, off) {
  return buf.toString('ascii', off, off + 4);
}
function findBoxes(buf, start, end) {
  const boxes = [];
  let off = start;
  while (off + 8 <= end) {
    let size = readU32(buf, off);
    const type = readType(buf, off + 4);
    let headerSize = 8;
    if (size === 1) {
      if (off + 16 > end) break;
      const hi = readU32(buf, off + 8);
      const lo = readU32(buf, off + 12);
      size = hi * 4294967296 + lo;
      headerSize = 16;
    } else if (size === 0) {
      size = end - off;
    }
    if (size < headerSize || off + size > end) break;
    boxes.push({ type, start: off, dataStart: off + headerSize, end: off + size, size });
    off += size;
  }
  return boxes;
}

function parseMoovBytes(buf) {
  const info = { fps: null, width: null, height: null, codec: null, hdr: false, colorInfo: null };
  const top = findBoxes(buf, 0, buf.length);
  const moov = top.find((b) => b.type === 'moov');
  if (!moov) return info;

  const moovChildren = findBoxes(buf, moov.dataStart, moov.end);
  for (const box of moovChildren) {
    if (box.type !== 'trak') continue;
    const trakChildren = findBoxes(buf, box.dataStart, box.end);
    const mdia = trakChildren.find((b) => b.type === 'mdia');
    if (!mdia) continue;

    const mdiaChildren = findBoxes(buf, mdia.dataStart, mdia.end);
    const hdlr = mdiaChildren.find((b) => b.type === 'hdlr');
    if (!hdlr || hdlr.dataStart + 12 > hdlr.end) continue;
    const handlerType = readType(buf, hdlr.dataStart + 8);
    if (handlerType !== 'vide') continue;

    // Resolution from tkhd
    const tkhd = trakChildren.find((b) => b.type === 'tkhd');
    if (tkhd) {
      const ver = buf[tkhd.dataStart];
      const wOff = tkhd.dataStart + (ver === 1 ? 88 : 76);
      const hOff = wOff + 4;
      if (hOff + 4 <= tkhd.end) {
        const w = Math.round(readU32(buf, wOff) / 65536);
        const h = Math.round(readU32(buf, hOff) / 65536);
        if (w > 0 && h > 0) {
          info.width = w;
          info.height = h;
        }
      }
    }

    // Timescale from mdhd
    let timescale = 0;
    const mdhd = mdiaChildren.find((b) => b.type === 'mdhd');
    if (mdhd) {
      const ver = buf[mdhd.dataStart];
      const tsOff = mdhd.dataStart + (ver === 1 ? 20 : 12);
      if (tsOff + 4 <= mdhd.end) timescale = readU32(buf, tsOff);
    }

    const minf = mdiaChildren.find((b) => b.type === 'minf');
    if (!minf) continue;
    const stbl = findBoxes(buf, minf.dataStart, minf.end).find((b) => b.type === 'stbl');
    if (!stbl) continue;
    const stblChildren = findBoxes(buf, stbl.dataStart, stbl.end);

    // FPS from stts
    const stts = stblChildren.find((b) => b.type === 'stts');
    if (stts && timescale > 0 && stts.dataStart + 8 <= stts.end) {
      const entryCount = readU32(buf, stts.dataStart + 4);
      let totalSamples = 0;
      let totalDelta = 0;
      let p = stts.dataStart + 8;
      for (let i = 0; i < Math.min(entryCount, 4096) && p + 8 <= stts.end; i++) {
        const count = readU32(buf, p);
        const delta = readU32(buf, p + 4);
        totalSamples += count;
        totalDelta += count * delta;
        p += 8;
      }
      if (totalSamples > 0 && totalDelta > 0) {
        const fps = (totalSamples * timescale) / totalDelta;
        if (fps > 1 && fps < 240) info.fps = Math.round(fps * 100) / 100;
      }
    }

    // Codec & HDR from stsd
    const stsd = stblChildren.find((b) => b.type === 'stsd');
    if (stsd && stsd.dataStart + 16 <= stsd.end) {
      const entryOff = stsd.dataStart + 8;
      const entrySize = readU32(buf, entryOff);
      const entryType = readType(buf, entryOff + 4);
      if (entryType === 'avc1' || entryType === 'avc3') info.codec = 'H.264 (AVC)';
      else if (entryType === 'hvc1' || entryType === 'hev1') info.codec = 'H.265 (HEVC)';
      else if (entryType === 'av01') info.codec = 'AV1';
      else if (entryType === 'vp09') info.codec = 'VP9';
      else info.codec = entryType;

      const entryEnd = Math.min(stsd.end, entryOff + entrySize);
      const subStart = entryOff + 86;
      if (subStart < entryEnd) {
        const subBoxes = findBoxes(buf, subStart, entryEnd);
        const colr = subBoxes.find((b) => b.type === 'colr');
        if (colr && colr.dataStart + 10 <= colr.end) {
          const colorType = readType(buf, colr.dataStart);
          if (colorType === 'nclx' || colorType === 'nclc') {
            const primaries = readU16(buf, colr.dataStart + 4);
            const transfer = readU16(buf, colr.dataStart + 6);
            // primaries 9 = BT.2020; transfer 16 = PQ (HDR10), 18 = HLG
            if (primaries === 9 && (transfer === 16 || transfer === 18)) {
              info.hdr = true;
              info.colorInfo = transfer === 16 ? 'HDR10 (BT.2020 PQ)' : 'HLG (BT.2020)';
            } else if (primaries === 1) {
              info.colorInfo = 'SDR (BT.709)';
            }
          }
        }
      }
    }
    break;
  }
  return info;
}

async function probeMp4Header(videoUrl) {
  if (!videoUrl) return null;
  try {
    // Faststart MP4s keep moov near the beginning; probe first 640 KB
    const r1 = await fetchWithTimeout(
      videoUrl,
      { headers: { 'User-Agent': UA, Range: 'bytes=0-655359' } },
      5500
    );
    if (!r1.ok && r1.status !== 206) return null;
    const ab1 = await r1.arrayBuffer();
    const b1 = Buffer.from(ab1);
    const parsed1 = parseMoovBytes(b1);
    if (parsed1.fps || parsed1.codec) return parsed1;

    // Fallback: some MP4s store moov at the tail; check Content-Range total size
    const cr = r1.headers.get('content-range');
    const match = cr && cr.match(/\/(\d+)$/);
    if (match) {
      const total = Number(match[1]);
      if (total > 655360) {
        const tailStart = Math.max(0, total - 524288);
        const r2 = await fetchWithTimeout(
          videoUrl,
          { headers: { 'User-Agent': UA, Range: `bytes=${tailStart}-${total - 1}` } },
          5000
        );
        if (r2.ok || r2.status === 206) {
          const b2 = Buffer.from(await r2.arrayBuffer());
          const parsed2 = parseMoovBytes(b2);
          if (parsed2.fps || parsed2.codec) return parsed2;
        }
      }
    }
    return parsed1;
  } catch {
    return null;
  }
}

async function fetchFromTikwm(url) {
  const endpoint = `https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`;
  const resp = await fetchWithTimeout(
    endpoint,
    { headers: { 'User-Agent': UA, Accept: 'application/json' } },
    9000
  );
  if (!resp.ok) throw new Error(`TikWM HTTP ${resp.status}`);
  const json = await resp.json();
  if (!json || json.code !== 0 || !json.data) {
    const msg = (json && json.msg) || 'Video tidak ditemukan atau bersifat privat';
    throw new Error(msg);
  }
  const d = json.data;
  const streamUrl = d.hdplay || d.play || null;
  const mp4 = await probeMp4Header(streamUrl);

  const fileSize = d.hd_size || d.size || null;
  const duration = Number(d.duration || 0);
  let bitrateMbps = null;
  if (fileSize && duration > 0) {
    bitrateMbps = Math.round(((fileSize * 8) / duration / 1_000_000) * 100) / 100;
  }

  const width = (mp4 && mp4.width) || d.width || null;
  const height = (mp4 && mp4.height) || d.height || null;

  // Build honest visibility indicator (estimate, not official TikTok shadowban flag)
  const playCount = Number(d.play_count || 0);
  const createTimeSec = Number(d.create_time || 0);
  const ageHours = createTimeSec > 0 ? (Date.now() / 1000 - createTimeSec) / 3600 : null;
  const isNewUpload = ageHours !== null && ageHours >= 0 && ageHours < 24;

  const flags = [];
  let visibility = 'public';
  let statusTag = 'public'; // 'public' | 'new' | 'review'
  if (d.is_ad) flags.push('Konten promosi / iklan');
  if (playCount === 0 && duration > 0) {
    if (isNewUpload) {
      visibility = 'public';
      statusTag = 'new';
      flags.push('Video baru diunggah (< 24 jam), tayangan belum tersinkron');
    } else if (ageHours !== null && ageHours >= 24) {
      visibility = 'review';
      statusTag = 'review';
      flags.push('Tayangan masih 0 setelah > 24 jam (berpotensi dibatasi)');
    } else {
      visibility = 'public';
      statusTag = 'new';
      flags.push('Video dapat diakses publik; tayangan mungkin belum tersinkron');
    }
  } else {
    flags.push('Video dapat diakses publik tanpa login');
  }
  if (mp4 && mp4.hdr) flags.push('Terdeteksi sinyal HDR');

  return {
    ok: true,
    source: mp4 && (mp4.fps || mp4.codec) ? 'tikwm+mp4' : 'tikwm',
    video: {
      id: d.id || null,
      title: d.title || '',
      cover: d.cover || d.origin_cover || null,
      duration,
      region: d.region || null,
      createTime: d.create_time || null,
      author: {
        uniqueId: (d.author && d.author.unique_id) || null,
        nickname: (d.author && d.author.nickname) || null,
        avatar: (d.author && d.author.avatar) || null
      },
      stats: {
        plays: playCount,
        likes: Number(d.digg_count || 0),
        comments: Number(d.comment_count || 0),
        shares: Number(d.share_count || 0),
        saves: Number(d.collect_count || 0)
      },
      technical: {
        width,
        height,
        fps: (mp4 && mp4.fps) || null,
        bitrateMbps,
        fileSizeBytes: fileSize,
        codec: (mp4 && mp4.codec) || null,
        hdr: Boolean(mp4 && mp4.hdr),
        colorInfo: (mp4 && mp4.colorInfo) || null
      },
      visibility: {
        status: visibility,
        tag: statusTag,
        note: 'Indikasi berdasarkan aksesibilitas publik (TikTok tidak menyediakan status shadowban resmi).',
        flags
      }
    }
  };
}

async function fetchFromOembed(url) {
  const endpoint = `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`;
  const resp = await fetchWithTimeout(
    endpoint,
    { headers: { 'User-Agent': UA, Accept: 'application/json' } },
    7000
  );
  if (!resp.ok) throw new Error(`oEmbed HTTP ${resp.status}`);
  const d = await resp.json();
  if (!d || !d.title) throw new Error('Data oEmbed kosong');

  return {
    ok: true,
    source: 'oembed',
    video: {
      id: d.embed_product_id || null,
      title: d.title || '',
      cover: d.thumbnail_url || null,
      duration: null,
      region: null,
      createTime: null,
      author: {
        uniqueId: (d.author_url && d.author_url.split('/@')[1]) || null,
        nickname: d.author_name || null,
        avatar: null
      },
      stats: null,
      technical: {
        width: d.thumbnail_width || null,
        height: d.thumbnail_height || null,
        fps: null,
        bitrateMbps: null,
        fileSizeBytes: null,
        codec: null,
        hdr: false,
        colorInfo: null
      },
      visibility: {
        status: 'public',
        note: 'Mode fallback (oEmbed): hanya info dasar yang tersedia saat provider utama sedang sibuk.',
        flags: ['Video dapat diakses publik tanpa login']
      }
    }
  };
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
    return;
  }

  let rawUrl = '';
  if (req.method === 'GET') {
    rawUrl = String((req.query && req.query.url) || '').trim();
  } else {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      rawUrl = String(body.url || '').trim();
    } catch {
      rawUrl = '';
    }
  }

  if (!rawUrl || !isValidTikTokUrl(rawUrl)) {
    res.statusCode = 400;
    res.end(JSON.stringify({ ok: false, error: 'Masukkan tautan TikTok yang valid (tiktok.com / vt.tiktok.com).' }));
    return;
  }

  const resolvedUrl = await resolveShortUrl(rawUrl);
  const cached = getCache(resolvedUrl);
  if (cached) {
    res.statusCode = 200;
    res.end(JSON.stringify({ ...cached, cached: true }));
    return;
  }

  let primaryError = null;
  try {
    const result = await fetchFromTikwm(resolvedUrl);
    setCache(resolvedUrl, result);
    res.statusCode = 200;
    res.end(JSON.stringify(result));
    return;
  } catch (err) {
    primaryError = err && err.message ? err.message : String(err);
  }

  // Fallback to official TikTok oEmbed when primary provider is rate-limited/down
  try {
    const fallback = await fetchFromOembed(resolvedUrl);
    setCache(resolvedUrl, fallback);
    res.statusCode = 200;
    res.end(JSON.stringify(fallback));
    return;
  } catch (err2) {
    res.statusCode = 502;
    res.end(JSON.stringify({
      ok: false,
      error: primaryError || (err2 && err2.message) || 'Gagal membaca video TikTok. Pastikan video bersifat publik.'
    }));
  }
};
