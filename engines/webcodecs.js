/* ZX Engine Module */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.ADJNWebCodecs = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function () {
  'use strict';

  const ASCII_DEC = typeof TextDecoder !== 'undefined' ? new TextDecoder('latin1') : null;
  const ASCII_ENC = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

  function toU8(input) {
    if (input instanceof Uint8Array) return input;
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    return new Uint8Array(0);
  }

  function cloneU8(input) {
    return new Uint8Array(toU8(input));
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function hex2(n) {
    return (n & 0xff).toString(16).padStart(2, '0');
  }

  function readAscii(u8, start, end) {
    const sub = u8.subarray(start, end);
    if (ASCII_DEC) return ASCII_DEC.decode(sub);
    let s = '';
    for (let i = 0; i < sub.length; i++) s += String.fromCharCode(sub[i]);
    return s;
  }

  function asciiBytes(str) {
    if (ASCII_ENC) return ASCII_ENC.encode(str);
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
    return out;
  }

  function sleepMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function promiseWithTimeout(promise, ms, errorMessage) {
    let timer = null;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(errorMessage || 'WebCodecs operation timeout')), ms);
      })
    ]).finally(() => {
      if (timer !== null) clearTimeout(timer);
    });
  }

  function waitCodecDequeue(codec, fallbackMs = 150) {
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const done = () => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        if (codec && typeof codec.removeEventListener === 'function') {
          try { codec.removeEventListener('dequeue', done); } catch (_) {}
        }
        resolve();
      };
      if (codec && typeof codec.addEventListener === 'function') {
        try { codec.addEventListener('dequeue', done, { once: true }); } catch (_) {}
      }
      timer = setTimeout(done, fallbackMs);
    });
  }

  // ==================== MP4 BOX PARSER ====================

  function parseBoxes(u8, start = 0, end = u8.byteLength, depth = 0) {
    const boxes = [];
    if (depth > 16) return boxes;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let pos = start;
    while (pos + 8 <= end) {
      const size32 = dv.getUint32(pos, false);
      const type = readAscii(u8, pos + 4, pos + 8);
      let hdr = 8;
      let size = size32;
      if (size32 === 1) {
        if (pos + 16 > end) break;
        size = Number(dv.getBigUint64(pos + 8, false));
        hdr = 16;
      } else if (size32 === 0) {
        size = end - pos;
      }
      if (!Number.isFinite(size) || size < hdr || pos + size > end) break;
      boxes.push({ type, start: pos, body: pos + hdr, end: pos + size, size });
      pos += size;
    }
    return boxes;
  }

  function findChild(u8, parent, type) {
    if (!parent) return null;
    return parseBoxes(u8, parent.body, parent.end).find((b) => b.type === type) || null;
  }

  function findChildren(u8, parent, type) {
    if (!parent) return [];
    return parseBoxes(u8, parent.body, parent.end).filter((b) => b.type === type);
  }

  function readTimeHeader(u8, dv, box) {
    if (!box || box.body + 4 > box.end) return null;
    const ver = u8[box.body];
    if (ver === 0 && box.body + 20 <= box.end) {
      return {
        timescale: dv.getUint32(box.body + 12, false),
        duration: dv.getUint32(box.body + 16, false)
      };
    }
    if (ver === 1 && box.body + 32 <= box.end) {
      return {
        timescale: dv.getUint32(box.body + 20, false),
        duration: Number(dv.getBigUint64(box.body + 24, false))
      };
    }
    return null;
  }

  function parseDescriptor(u8, offset, limit) {
    if (offset >= limit) return null;
    const tag = u8[offset++];
    let len = 0;
    for (let i = 0; i < 4; i++) {
      if (offset >= limit) return null;
      const b = u8[offset++];
      len = (len << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return { tag, start: offset, end: Math.min(limit, offset + len) };
  }

  function parseEsdsInfo(u8, esdsBox) {
    const out = { objectTypeIndication: 0, aot: 0, sampleRate: 0, channels: 0, asc: null };
    if (!esdsBox || esdsBox.body + 4 >= esdsBox.end) return out;
    const esDesc = parseDescriptor(u8, esdsBox.body + 4, esdsBox.end);
    if (!esDesc || esDesc.tag !== 0x03 || esDesc.start + 3 > esDesc.end) return out;
    const flags = u8[esDesc.start + 2];
    let cur = esDesc.start + 3;
    if (flags & 0x80) cur += 2;
    if (flags & 0x40 && cur < esDesc.end) cur += 1 + u8[cur];
    if (flags & 0x20) cur += 2;

    const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
    while (cur < esDesc.end) {
      const sub = parseDescriptor(u8, cur, esDesc.end);
      if (!sub) break;
      if (sub.tag === 0x04 && sub.start + 13 <= sub.end) {
        out.objectTypeIndication = u8[sub.start];
        let dCur = sub.start + 13;
        while (dCur < sub.end) {
          const dsi = parseDescriptor(u8, dCur, sub.end);
          if (!dsi) break;
          if (dsi.tag === 0x05 && dsi.start + 2 <= dsi.end) {
            out.asc = u8.slice(dsi.start, dsi.end);
            const b0 = out.asc[0];
            const b1 = out.asc[1];
            let aot = b0 >>> 3;
            let srIdx = ((b0 & 0x07) << 1) | (b1 >>> 7);
            const chCfg = (b1 >>> 3) & 0x0f;
            if (aot === 31 && out.asc.length >= 3) {
              aot = 32 + (((b0 & 0x07) << 3) | (b1 >>> 5));
              srIdx = (b1 >>> 1) & 0x0f;
            }
            out.aot = aot;
            if (RATES[srIdx]) out.sampleRate = RATES[srIdx];
            if (chCfg > 0 && chCfg <= 8) out.channels = chCfg === 7 ? 8 : chCfg;
          }
          dCur = dsi.end;
        }
      }
      cur = sub.end;
    }
    return out;
  }

  function reverseBits32(val) {
    let rev = 0;
    for (let i = 0; i < 32; i++) {
      rev = (rev << 1) | (val & 1);
      val >>>= 1;
    }
    return rev >>> 0;
  }

  function buildHevcCodecString(tag, hvcCBytes) {
    if (!hvcCBytes || hvcCBytes.length < 13) return null;
    const b1 = hvcCBytes[1];
    const space = (b1 >> 6) & 0x03;
    const tier = (b1 >> 5) & 0x01;
    const profile = b1 & 0x1f;
    const spaceStr = ['', 'A', 'B', 'C'][space] || '';
    const compatBE = ((hvcCBytes[2] << 24) | (hvcCBytes[3] << 16) | (hvcCBytes[4] << 8) | hvcCBytes[5]) >>> 0;
    const compatRev = reverseBits32(compatBE).toString(16).toUpperCase();
    const level = hvcCBytes[12];
    let constraintPart = '';
    const constraintBytes = [hvcCBytes[6], hvcCBytes[7], hvcCBytes[8], hvcCBytes[9], hvcCBytes[10], hvcCBytes[11]];
    let endIdx = constraintBytes.length;
    while (endIdx > 1 && constraintBytes[endIdx - 1] === 0) endIdx--;
    for (let i = 0; i < endIdx; i++) {
      constraintPart += '.' + constraintBytes[i].toString(16).toUpperCase();
    }
    return `${tag}.${spaceStr}${profile}.${compatRev}.${tier ? 'H' : 'L'}${level}${constraintPart}`;
  }

  function buildVp9CodecString(vpcCBytes) {
    if (!vpcCBytes || vpcCBytes.length < 12) return 'vp09.00.10.08';
    // vpcC is a FullBox (4B version/flags + body)
    const p = 4;
    const profile = String(vpcCBytes[p]).padStart(2, '0');
    const level = String(vpcCBytes[p + 1]).padStart(2, '0');
    const bitDepth = String((vpcCBytes[p + 2] >> 4) & 0x0f).padStart(2, '0');
    const chroma = String((vpcCBytes[p + 2] >> 1) & 0x07).padStart(2, '0');
    const fullRange = vpcCBytes[p + 2] & 1;
    const primaries = String(vpcCBytes[p + 3] || 1).padStart(2, '0');
    const trc = String(vpcCBytes[p + 4] || 1).padStart(2, '0');
    const matrix = String(vpcCBytes[p + 5] || 1).padStart(2, '0');
    return `vp09.${profile}.${level}.${bitDepth}.${chroma}.${primaries}.${trc}.${matrix}.0${fullRange}`;
  }

  function buildAv1CodecString(av1CBytes) {
    if (!av1CBytes || av1CBytes.length < 4) return 'av01.0.08M.08';
    const seqProfile = (av1CBytes[1] >> 5) & 0x07;
    const seqLevel = av1CBytes[1] & 0x1f;
    const seqTier = (av1CBytes[2] >> 7) & 0x01;
    const highBitDepth = (av1CBytes[2] >> 6) & 0x01;
    const twelveBit = (av1CBytes[2] >> 5) & 0x01;
    const bitDepth = highBitDepth ? (twelveBit ? 12 : 10) : 8;
    const levelStr = String(seqLevel).padStart(2, '0');
    const depthStr = String(bitDepth).padStart(2, '0');
    return `av01.${seqProfile}.${levelStr}${seqTier ? 'H' : 'M'}.${depthStr}`;
  }

  function parseElstOffset(u8, dv, trak, movieTimescale) {
    const edts = findChild(u8, trak, 'edts');
    const elst = findChild(u8, edts, 'elst');
    if (!elst || elst.body + 8 > elst.end || !movieTimescale) {
      return { emptyDelaySec: 0, firstMediaTimeTicks: 0 };
    }
    const ver = u8[elst.body];
    const count = dv.getUint32(elst.body + 4, false);
    let pos = elst.body + 8;
    let emptyDelaySec = 0;
    let firstMediaTimeTicks = 0;
    for (let i = 0; i < count; i++) {
      let segDur = 0;
      let mediaTime = 0;
      if (ver === 1) {
        if (pos + 20 > elst.end) break;
        segDur = Number(dv.getBigUint64(pos, false));
        mediaTime = Number(dv.getBigInt64(pos + 8, false));
        pos += 20;
      } else {
        if (pos + 12 > elst.end) break;
        segDur = dv.getUint32(pos, false);
        mediaTime = dv.getInt32(pos + 4, false);
        pos += 12;
      }
      if (mediaTime < 0) {
        emptyDelaySec += segDur / movieTimescale;
      } else {
        firstMediaTimeTicks = mediaTime;
        break;
      }
    }
    return { emptyDelaySec, firstMediaTimeTicks };
  }

  function parseSampleTable(u8, dv, stbl, timescale, elstInfo) {
    const stsz = findChild(u8, stbl, 'stsz');
    const stts = findChild(u8, stbl, 'stts');
    const ctts = findChild(u8, stbl, 'ctts');
    const stss = findChild(u8, stbl, 'stss');
    const stsc = findChild(u8, stbl, 'stsc');
    const stco = findChild(u8, stbl, 'stco');
    const co64 = findChild(u8, stbl, 'co64');

    if (!stsz || !stts || !stsc || (!stco && !co64) || !timescale) {
      return [];
    }

    // 1. Sample sizes
    if (stsz.body + 12 > stsz.end) return [];
    const uniSize = dv.getUint32(stsz.body + 4, false);
    const sampleCount = dv.getUint32(stsz.body + 8, false);
    if (sampleCount === 0) return [];
    const sizes = new Uint32Array(sampleCount);
    if (uniSize > 0) {
      sizes.fill(uniSize);
    } else {
      for (let i = 0; i < sampleCount && stsz.body + 12 + (i + 1) * 4 <= stsz.end; i++) {
        sizes[i] = dv.getUint32(stsz.body + 12 + i * 4, false);
      }
    }

    // 2. Chunk offsets
    const chunkOffsets = [];
    if (stco && stco.body + 8 <= stco.end) {
      const cCnt = dv.getUint32(stco.body + 4, false);
      for (let i = 0; i < cCnt && stco.body + 8 + (i + 1) * 4 <= stco.end; i++) {
        chunkOffsets.push(dv.getUint32(stco.body + 8 + i * 4, false));
      }
    } else if (co64 && co64.body + 8 <= co64.end) {
      const cCnt = dv.getUint32(co64.body + 4, false);
      for (let i = 0; i < cCnt && co64.body + 8 + (i + 1) * 8 <= co64.end; i++) {
        chunkOffsets.push(Number(dv.getBigUint64(co64.body + 8 + i * 8, false)));
      }
    }
    if (chunkOffsets.length === 0) return [];

    // 3. Map samples to chunks via stsc
    const stscEntries = [];
    if (stsc.body + 8 <= stsc.end) {
      const eCnt = dv.getUint32(stsc.body + 4, false);
      for (let i = 0; i < eCnt && stsc.body + 8 + (i + 1) * 12 <= stsc.end; i++) {
        stscEntries.push({
          firstChunk: dv.getUint32(stsc.body + 8 + i * 12, false),
          samplesPerChunk: dv.getUint32(stsc.body + 12 + i * 12, false)
        });
      }
    }
    if (stscEntries.length === 0) return [];

    const offsets = new Float64Array(sampleCount);
    let sIdx = 0;
    let stscIdx = 0;
    for (let c = 0; c < chunkOffsets.length && sIdx < sampleCount; c++) {
      const chunkOneBased = c + 1;
      while (stscIdx + 1 < stscEntries.length && stscEntries[stscIdx + 1].firstChunk <= chunkOneBased) {
        stscIdx++;
      }
      const spc = stscEntries[stscIdx].samplesPerChunk;
      let cursor = chunkOffsets[c];
      for (let j = 0; j < spc && sIdx < sampleCount; j++) {
        offsets[sIdx] = cursor;
        cursor += sizes[sIdx];
        sIdx++;
      }
    }
    if (sIdx < sampleCount) return [];

    // 4. Decoding timestamps (stts)
    const dtsTicks = new Float64Array(sampleCount);
    const durTicks = new Float64Array(sampleCount);
    let dIdx = 0;
    let curDts = 0;
    if (stts.body + 8 <= stts.end) {
      const eCnt = dv.getUint32(stts.body + 4, false);
      for (let i = 0; i < eCnt && stts.body + 8 + (i + 1) * 8 <= stts.end && dIdx < sampleCount; i++) {
        const cnt = dv.getUint32(stts.body + 8 + i * 8, false);
        const delta = dv.getUint32(stts.body + 12 + i * 8, false);
        for (let j = 0; j < cnt && dIdx < sampleCount; j++) {
          dtsTicks[dIdx] = curDts;
          durTicks[dIdx] = delta;
          curDts += delta;
          dIdx++;
        }
      }
    }

    // 5. Composition offsets (ctts)
    const ctoTicks = new Int32Array(sampleCount);
    if (ctts && ctts.body + 8 <= ctts.end) {
      const cVer = u8[ctts.body];
      const eCnt = dv.getUint32(ctts.body + 4, false);
      let cIdx = 0;
      for (let i = 0; i < eCnt && ctts.body + 8 + (i + 1) * 8 <= ctts.end && cIdx < sampleCount; i++) {
        const cnt = dv.getUint32(ctts.body + 8 + i * 8, false);
        const rawOff = cVer === 1
          ? dv.getInt32(ctts.body + 12 + i * 8, false)
          : dv.getUint32(ctts.body + 12 + i * 8, false);
        const off = (cVer === 0 && rawOff > 0x7fffffff) ? (rawOff | 0) : rawOff;
        for (let j = 0; j < cnt && cIdx < sampleCount; j++) {
          ctoTicks[cIdx++] = off;
        }
      }
    }

    // 6. Sync samples (stss)
    const syncSet = new Set();
    const hasStss = !!(stss && stss.body + 8 <= stss.end);
    if (hasStss) {
      const kCnt = dv.getUint32(stss.body + 4, false);
      for (let i = 0; i < kCnt && stss.body + 8 + (i + 1) * 4 <= stss.end; i++) {
        syncSet.add(dv.getUint32(stss.body + 8 + i * 4, false) - 1);
      }
    }

    const baseEmptyUs = Math.round((elstInfo.emptyDelaySec || 0) * 1e6);
    const mediaShift = elstInfo.firstMediaTimeTicks || 0;

    const samples = new Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      const ptsTicks = dtsTicks[i] + ctoTicks[i] - mediaShift;
      const timestampUs = baseEmptyUs + Math.round((ptsTicks * 1e6) / timescale);
      const durationUs = Math.max(1, Math.round((durTicks[i] * 1e6) / timescale));
      const offset = offsets[i];
      const size = sizes[i];
      if (offset < 0 || offset + size > u8.byteLength) {
        throw new Error(`Sample ${i} out of file bounds (${offset} + ${size} > ${u8.byteLength})`);
      }
      samples[i] = {
        index: i,
        offset,
        size,
        dtsTicks: dtsTicks[i],
        ctoTicks: ctoTicks[i],
        durationTicks: durTicks[i],
        timestampUs,
        durationUs,
        isSync: hasStss ? syncSet.has(i) : true
      };
    }
    return samples;
  }

  /**
   * Demux primary video + audio tracks from an ISO-BMFF MP4/MOV buffer.
   */
  function demuxMp4Tracks(rawInput) {
    const u8 = toU8(rawInput);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const top = parseBoxes(u8, 0, u8.byteLength);
    const moov = top.find((b) => b.type === 'moov');
    if (!moov) throw new Error('Container MP4 tidak memiliki box moov.');
    if (top.some((b) => b.type === 'moof')) throw new Error('Fragmented MP4 (moof) tidak didukung WebCodecs demuxer.');

    const moovKids = parseBoxes(u8, moov.body, moov.end);
    const mvhd = moovKids.find((b) => b.type === 'mvhd');
    const mvhdTime = readTimeHeader(u8, dv, mvhd);
    const movieTimescale = mvhdTime?.timescale || 1000;
    const movieDurationSec = (mvhdTime && mvhdTime.timescale > 0) ? (mvhdTime.duration / mvhdTime.timescale) : 0;

    let videoTrack = null;
    let audioTrack = null;

    for (const trak of moovKids.filter((b) => b.type === 'trak')) {
      const mdia = findChild(u8, trak, 'mdia');
      const hdlr = findChild(u8, mdia, 'hdlr');
      if (!hdlr || hdlr.body + 12 > hdlr.end) continue;
      const handlerType = readAscii(u8, hdlr.body + 8, hdlr.body + 12);
      const mdhd = findChild(u8, mdia, 'mdhd');
      const mdhdTime = readTimeHeader(u8, dv, mdhd);
      const timescale = mdhdTime?.timescale || 0;
      const durationSec = (timescale > 0 && mdhdTime?.duration > 0) ? (mdhdTime.duration / timescale) : movieDurationSec;
      const minf = findChild(u8, mdia, 'minf');
      const stbl = findChild(u8, minf, 'stbl');
      if (!stbl || !timescale) continue;
      const stsd = findChild(u8, stbl, 'stsd');
      const entry = stsd && stsd.body + 8 <= stsd.end ? parseBoxes(u8, stsd.body + 8, stsd.end)[0] : null;
      if (!entry) continue;

      const elstInfo = parseElstOffset(u8, dv, trak, movieTimescale);

      if (handlerType === 'vide' && !videoTrack && entry.body + 78 <= entry.end) {
        const entryKids = parseBoxes(u8, entry.body + 78, entry.end);
        const tkhd = findChild(u8, trak, 'tkhd');
        let rotation = 0;
        let width = dv.getUint16(entry.body + 24, false);
        let height = dv.getUint16(entry.body + 26, false);
        if (tkhd && tkhd.end - tkhd.body >= 84) {
          const a = dv.getInt32(tkhd.end - 44, false) / 65536;
          const b = dv.getInt32(tkhd.end - 40, false) / 65536;
          let angle = Math.round((Math.atan2(b, a) * 180) / Math.PI);
          if (angle < 0) angle += 360;
          if ([90, 180, 270].includes(angle)) rotation = angle;
        }

        let codec = '';
        let description = null;
        let nalLengthSize = 4;
        const tag = entry.type;

        if (tag === 'avc1' || tag === 'avc3') {
          const avcC = entryKids.find((k) => k.type === 'avcC');
          if (avcC && avcC.body + 7 <= avcC.end) {
            description = u8.slice(avcC.body, avcC.end);
            nalLengthSize = (description[4] & 0x03) + 1;
            codec = `${tag}.${hex2(description[1])}${hex2(description[2])}${hex2(description[3])}`;
          }
        } else if (tag === 'hvc1' || tag === 'hev1') {
          const hvcC = entryKids.find((k) => k.type === 'hvcC');
          if (hvcC && hvcC.body + 23 <= hvcC.end) {
            description = u8.slice(hvcC.body, hvcC.end);
            nalLengthSize = (description[21] & 0x03) + 1;
            codec = buildHevcCodecString(tag, description) || '';
          }
        } else if (tag === 'vp09') {
          const vpcC = entryKids.find((k) => k.type === 'vpcC');
          const vpcBytes = vpcC ? u8.slice(vpcC.body, vpcC.end) : null;
          codec = buildVp9CodecString(vpcBytes);
          description = null;
        } else if (tag === 'av01') {
          const av1C = entryKids.find((k) => k.type === 'av1C');
          if (av1C && av1C.body + 4 <= av1C.end) {
            description = u8.slice(av1C.body, av1C.end);
            codec = buildAv1CodecString(description);
          }
        }

        const samples = parseSampleTable(u8, dv, stbl, timescale, elstInfo);
        if (samples.length > 0) {
          // Ensure first decoded display PTS >= 0 if elst omitted negative CTS shift
          let minPtsUs = Infinity;
          for (const s of samples) if (s.timestampUs < minPtsUs) minPtsUs = s.timestampUs;
          if (minPtsUs < 0) {
            for (const s of samples) s.timestampUs -= minPtsUs;
          }
        }

        videoTrack = {
          tag,
          codec,
          width,
          height,
          rotation,
          timescale,
          durationSec,
          description,
          nalLengthSize,
          samples
        };
      } else if (handlerType === 'soun' && !audioTrack && entry.body + 28 <= entry.end) {
        const channels = dv.getUint16(entry.body + 16, false) || 2;
        const sampleRate = Math.round(dv.getUint32(entry.body + 24, false) / 65536) || timescale || 48000;
        const kids = parseBoxes(u8, entry.body + 28, entry.end);
        let esds = kids.find((k) => k.type === 'esds');
        if (!esds) {
          const wave = kids.find((k) => k.type === 'wave');
          if (wave) esds = findChild(u8, wave, 'esds');
        }

        let codec = '';
        let description = null;
        let finalSampleRate = sampleRate;
        let finalChannels = channels;

        if (entry.type === 'mp4a') {
          const esInfo = parseEsdsInfo(u8, esds);
          if (esInfo.objectTypeIndication === 0x6b || esInfo.objectTypeIndication === 0x69) {
            codec = 'mp3';
          } else {
            const aot = esInfo.aot || 2;
            codec = `mp4a.40.${aot}`;
            description = esInfo.asc || new Uint8Array([0x11, 0x90]);
            if (esInfo.sampleRate > 0) finalSampleRate = esInfo.sampleRate;
            if (esInfo.channels > 0) finalChannels = esInfo.channels;
          }
        } else if (entry.type === '.mp3') {
          codec = 'mp3';
        } else if (entry.type === 'Opus') {
          codec = 'opus';
          const dOps = kids.find((k) => k.type === 'dOps');
          if (dOps) description = u8.slice(dOps.body, dOps.end);
        } else if (entry.type === 'fLaC') {
          codec = 'flac';
          const dfLa = kids.find((k) => k.type === 'dfLa');
          if (dfLa && dfLa.body + 4 < dfLa.end) description = u8.slice(dfLa.body + 4, dfLa.end);
        }

        const samples = parseSampleTable(u8, dv, stbl, timescale, elstInfo);
        audioTrack = {
          tag: entry.type,
          codec,
          sampleRate: finalSampleRate,
          channels: finalChannels,
          timescale,
          durationSec,
          description,
          elstInfo,
          samples
        };
      }
    }

    if (!videoTrack || videoTrack.samples.length === 0) {
      throw new Error('Tidak ditemukan sample video valid di container MP4.');
    }

    return {
      movieTimescale,
      durationSec: videoTrack.durationSec || movieDurationSec,
      videoTrack,
      audioTrack: (audioTrack && audioTrack.samples.length > 0) ? audioTrack : null
    };
  }

  /**
   * Convert 1/2/3-byte NAL length prefix to 4-byte length prefix required by WebCodecs AVCC/HVCC.
   */
  function normalizeNalSampleBytes(sampleBytes, nalLengthSize, outDescRef) {
    if (nalLengthSize === 4) return sampleBytes;
    if (nalLengthSize !== 1 && nalLengthSize !== 2) return sampleBytes;
    const chunks = [];
    let pos = 0;
    while (pos + nalLengthSize <= sampleBytes.length) {
      let nLen = 0;
      for (let i = 0; i < nalLengthSize; i++) nLen = (nLen << 8) | sampleBytes[pos + i];
      pos += nalLengthSize;
      if (pos + nLen > sampleBytes.length) break;
      const out = new Uint8Array(4 + nLen);
      out[0] = (nLen >>> 24) & 0xff;
      out[1] = (nLen >>> 16) & 0xff;
      out[2] = (nLen >>> 8) & 0xff;
      out[3] = nLen & 0xff;
      out.set(sampleBytes.subarray(pos, pos + nLen), 4);
      chunks.push(out);
      pos += nLen;
    }
    if (chunks.length === 0) return sampleBytes;
    const total = chunks.reduce((a, b) => a + b.length, 0);
    const merged = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { merged.set(c, off); off += c.length; }
    if (outDescRef && outDescRef.length > 21 && outDescRef[0] === 1 && (outDescRef[21] & 3) === nalLengthSize - 1) {
      // hvcC
      outDescRef[21] = (outDescRef[21] & 0xfc) | 0x03;
    } else if (outDescRef && outDescRef.length > 4 && outDescRef[0] === 1 && (outDescRef[4] & 3) === nalLengthSize - 1) {
      // avcC
      outDescRef[4] = (outDescRef[4] & 0xfc) | 0x03;
    }
    return merged;
  }

  // ==================== ITU-R BS.1770 K-WEIGHTED LOUDNESS & LIMITER ====================

  function designHighShelfBiquad(fs, dbGain, f0, q) {
    const a = Math.pow(10, dbGain / 40);
    const w0 = (2 * Math.PI * f0) / fs;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * q);
    const twoSqrtAAlpha = 2 * Math.sqrt(a) * alpha;
    const a0 = (a + 1) - (a - 1) * cosW + twoSqrtAAlpha;
    return {
      b0: (a * ((a + 1) + (a - 1) * cosW + twoSqrtAAlpha)) / a0,
      b1: (-2 * a * ((a - 1) + (a + 1) * cosW)) / a0,
      b2: (a * ((a + 1) + (a - 1) * cosW - twoSqrtAAlpha)) / a0,
      a1: (2 * ((a - 1) - (a + 1) * cosW)) / a0,
      a2: ((a + 1) - (a - 1) * cosW - twoSqrtAAlpha) / a0
    };
  }

  function designHighPassBiquad(fs, f0, q) {
    const w0 = (2 * Math.PI * f0) / fs;
    const cosW = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    return {
      b0: ((1 + cosW) / 2) / a0,
      b1: (-(1 + cosW)) / a0,
      b2: ((1 + cosW) / 2) / a0,
      a1: (-2 * cosW) / a0,
      a2: (1 - alpha) / a0
    };
  }

  function getKWeightCoeffs(sampleRate) {
    if (Math.abs(sampleRate - 48000) < 1) {
      // ITU-R BS.1770-4 exact 48 kHz coefficients
      return {
        s1: { b0: 1.53512485958697, b1: -2.69169618940638, b2: 1.19839281085285, a1: -1.69065929318241, a2: 0.73248077421585 },
        s2: { b0: 1.0, b1: -2.0, b2: 1.0, a1: -1.99004745483398, a2: 0.99007225036621 }
      };
    }
    return {
      s1: designHighShelfBiquad(sampleRate, 4.0, 1681.974450955533, 0.7071752369554196),
      s2: designHighPassBiquad(sampleRate, 38.13547087602444, 0.5003270373238773)
    };
  }

  function applyBiquadSqBlockEnergy(samples, c1, c2) {
    const outSq = new Float64Array(samples.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    let u1 = 0, u2 = 0, v1 = 0, v2 = 0;
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      const y = c1.b0 * x + c1.b1 * x1 + c1.b2 * x2 - c1.a1 * y1 - c1.a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      const v = c2.b0 * y + c2.b1 * u1 + c2.b2 * u2 - c2.a1 * v1 - c2.a2 * v2;
      u2 = u1; u1 = y; v2 = v1; v1 = v;
      outSq[i] = v * v;
    }
    return outSq;
  }

  /**
   * Measure ITU-R BS.1770 integrated loudness (LUFS) & oversampled peak (dBTP).
   * @param {Float32Array[]} channels
   * @param {number} sampleRate
   */
  function measurePcmLoudness(channels, sampleRate = 48000) {
    const numCh = channels?.length || 0;
    const len = numCh > 0 ? channels[0].length : 0;
    if (!numCh || !len || !sampleRate) {
      return { integratedLufs: -70, truePeakDbtp: -99, isSilent: true, clippingRisk: false, lra: 0, threshold: -70, targetOffset: 0 };
    }

    // 1. Sample + linear-cubic 4x true-peak estimate
    let maxAbs = 0;
    for (let c = 0; c < numCh; c++) {
      const ch = channels[c];
      for (let i = 0; i < ch.length; i++) {
        const s0 = Math.abs(ch[i]);
        if (s0 > maxAbs) maxAbs = s0;
        if (i >= 1 && i + 2 < ch.length) {
          // Catmull-Rom 0.5 midpoint peak estimate for fast inter-sample true peak
          const ym1 = ch[i - 1], y0 = ch[i], y1 = ch[i + 1], y2 = ch[i + 2];
          const mid = Math.abs(0.5625 * (y0 + y1) - 0.0625 * (ym1 + y2));
          if (mid > maxAbs) maxAbs = mid;
        }
      }
    }
    const truePeakDbtp = maxAbs > 1e-9 ? Number((20 * Math.log10(maxAbs)).toFixed(2)) : -99;

    // 2. BS.1770 K-weighting
    const coeffs = getKWeightCoeffs(sampleRate);
    const chWeights = [1.0, 1.0, 1.0, 1.41, 1.41];
    const sqChannels = new Array(numCh);
    for (let c = 0; c < numCh; c++) {
      sqChannels[c] = applyBiquadSqBlockEnergy(channels[c], coeffs.s1, coeffs.s2);
    }

    // Short clips (< 400ms): fallback to ungated mean energy
    const blockSize = Math.max(1, Math.round(sampleRate * 0.4));
    const hopSize = Math.max(1, Math.round(sampleRate * 0.1));
    const blockLoudness = [];
    const blockPowers = [];

    if (len < blockSize) {
      let sumMean = 0;
      for (let c = 0; c < numCh; c++) {
        let s = 0;
        const sq = sqChannels[c];
        for (let i = 0; i < len; i++) s += sq[i];
        sumMean += (chWeights[c] || 1.0) * (s / len);
      }
      if (sumMean > 1e-12) {
        blockPowers.push(sumMean);
        blockLoudness.push(-0.691 + 10 * Math.log10(sumMean));
      }
    } else {
      for (let start = 0; start + blockSize <= len; start += hopSize) {
        let zSum = 0;
        for (let c = 0; c < numCh; c++) {
          let s = 0;
          const sq = sqChannels[c];
          const end = start + blockSize;
          for (let i = start; i < end; i++) s += sq[i];
          zSum += (chWeights[c] || 1.0) * (s / blockSize);
        }
        const lufs = zSum > 1e-12 ? (-0.691 + 10 * Math.log10(zSum)) : -120;
        if (lufs > -70) {
          blockPowers.push(zSum);
          blockLoudness.push(lufs);
        }
      }
    }

    if (blockPowers.length === 0) {
      return {
        integratedLufs: -70,
        truePeakDbtp,
        lra: 0,
        threshold: -70,
        targetOffset: 0,
        isSilent: true,
        clippingRisk: false
      };
    }

    // Relative gate: mean power above -70 LUFS minus 10 LU
    let sumAbs = 0;
    for (let i = 0; i < blockPowers.length; i++) sumAbs += blockPowers[i];
    const relThresh = -0.691 + 10 * Math.log10(sumAbs / blockPowers.length) - 10;

    let gatedSum = 0;
    let gatedCnt = 0;
    const gatedVals = [];
    for (let i = 0; i < blockPowers.length; i++) {
      if (blockLoudness[i] > relThresh) {
        gatedSum += blockPowers[i];
        gatedCnt++;
        gatedVals.push(blockLoudness[i]);
      }
    }
    const finalPower = gatedCnt > 0 ? (gatedSum / gatedCnt) : (sumAbs / blockPowers.length);
    const integratedLufs = Number((-0.691 + 10 * Math.log10(Math.max(1e-12, finalPower))).toFixed(2));
    gatedVals.sort((a, b) => a - b);
    const lra = gatedVals.length >= 2
      ? Number((gatedVals[Math.floor(gatedVals.length * 0.95)] - gatedVals[Math.floor(gatedVals.length * 0.1)]).toFixed(2))
      : 0;
    const isSilent = integratedLufs <= -65;

    return {
      integratedLufs,
      truePeakDbtp,
      lra,
      threshold: Number(relThresh.toFixed(2)),
      targetOffset: Number((-14 - integratedLufs).toFixed(2)),
      isSilent,
      clippingRisk: truePeakDbtp > -0.2
    };
  }

  /**
   * Apply clean gain normalization + smooth lookahead ceiling limiter (-1.0 dBTP).
   */
  function normalizePcmLoudness(channels, sampleRate = 48000, targetLufs = -14, targetTpDb = -1.0) {
    const inputStats = measurePcmLoudness(channels, sampleRate);
    const numCh = channels.length;
    const len = channels[0].length;
    const out = new Array(numCh);

    if (inputStats.isSilent) {
      for (let c = 0; c < numCh; c++) out[c] = new Float32Array(channels[c]);
      return { channels: out, inputStats, outputStats: inputStats };
    }

    const gainDb = clamp(targetLufs - inputStats.integratedLufs, -24, 18);
    const linearGain = Math.pow(10, gainDb / 20);
    const ceiling = Math.pow(10, targetTpDb / 20); // ~0.89125

    for (let c = 0; c < numCh; c++) {
      const dst = new Float32Array(len);
      const src = channels[c];
      for (let i = 0; i < len; i++) dst[i] = src[i] * linearGain;
      out[c] = dst;
    }

    // Linked-channel envelope limiter (2ms release, instant lookahead clamp so -1.0 dBTP is never clipped)
    const releaseCoeff = Math.exp(-1 / (0.045 * sampleRate));
    let envGain = 1.0;
    for (let i = 0; i < len; i++) {
      let peak = 0;
      for (let c = 0; c < numCh; c++) {
        const a = Math.abs(out[c][i]);
        if (a > peak) peak = a;
      }
      const needed = peak > ceiling ? (ceiling / peak) : 1.0;
      if (needed < envGain) {
        envGain = needed;
      } else {
        envGain = needed + (envGain - needed) * (1 - releaseCoeff);
        if (envGain > 1.0) envGain = 1.0;
      }
      const g = Math.min(envGain, needed);
      if (g < 0.999999) {
        for (let c = 0; c < numCh; c++) out[c][i] *= g;
      }
    }

    const outputStats = measurePcmLoudness(out, sampleRate);
    return { channels: out, inputStats, outputStats };
  }

  function cubicResampleChannel(src, srcRate, dstRate, dstLen) {
    if (srcRate === dstRate && src.length === dstLen) return new Float32Array(src);
    const out = new Float32Array(dstLen);
    const srcLen = src.length;
    if (srcLen === 0) return out;
    if (srcRate === dstRate) {
      out.set(src.subarray(0, Math.min(srcLen, dstLen)), 0);
      return out;
    }

    const ratio = srcRate / dstRate;
    const lastIdx = srcLen - 1;
    const fillLimit = Math.min(dstLen, Math.ceil(srcLen / ratio));
    for (let i = 0; i < fillLimit; i++) {
      const x = i * ratio;
      const i0 = Math.floor(x);
      const t = x - i0;
      const ym1 = src[i0 > 0 ? i0 - 1 : 0];
      const y0 = src[i0 <= lastIdx ? i0 : lastIdx];
      const y1 = src[i0 + 1 <= lastIdx ? i0 + 1 : lastIdx];
      const y2 = src[i0 + 2 <= lastIdx ? i0 + 2 : lastIdx];
      const a0 = -0.5 * ym1 + 1.5 * y0 - 1.5 * y1 + 0.5 * y2;
      const a1 = ym1 - 2.5 * y0 + 2.0 * y1 - 0.5 * y2;
      const a2 = -0.5 * ym1 + 0.5 * y1;
      const a3 = y0;
      out[i] = ((a0 * t + a1) * t + a2) * t + a3;
    }
    return out;
  }

  function resampleAndMixToStereo48k(rawChannels, srcSampleRate, targetDurationSec) {
    const outRate = 48000;
    const inRate = srcSampleRate || outRate;
    const srcLen = rawChannels[0]?.length || 0;
    const naturalOutLen = Math.max(1024, Math.round((srcLen * outRate) / inRate));
    const safeTargetSec = (targetDurationSec > 0 && targetDurationSec < 36000) ? targetDurationSec : 0;
    const targetLen = safeTargetSec > 0
      ? clamp(Math.round(safeTargetSec * outRate), 1024, Math.max(naturalOutLen + outRate * 2, 1024))
      : naturalOutLen;

    // Mix source channels to stereo synchronously (avoids hidden-iframe OfflineAudioContext hangs)
    let leftSrc;
    let rightSrc;
    const chCount = rawChannels.length;
    if (chCount === 1) {
      leftSrc = rawChannels[0];
      rightSrc = rawChannels[0];
    } else if (chCount >= 6) {
      // Standard 5.1 ITU downmix: FL, FR, FC, LFE, BL, BR
      leftSrc = new Float32Array(srcLen);
      rightSrc = new Float32Array(srcLen);
      const fl = rawChannels[0], fr = rawChannels[1], fc = rawChannels[2];
      const bl = rawChannels[4], br = rawChannels[5];
      for (let i = 0; i < srcLen; i++) {
        leftSrc[i] = fl[i] + 0.70710678 * fc[i] + 0.70710678 * bl[i];
        rightSrc[i] = fr[i] + 0.70710678 * fc[i] + 0.70710678 * br[i];
      }
    } else {
      leftSrc = rawChannels[0];
      rightSrc = rawChannels[1];
    }

    return [
      cubicResampleChannel(leftSrc, inRate, outRate, targetLen),
      cubicResampleChannel(rightSrc, inRate, outRate, targetLen)
    ];
  }

  // ==================== CLEAN FASTSTART MP4 MUXER ====================

  function concatU8(parts) {
    let total = 0;
    for (let i = 0; i < parts.length; i++) total += parts[i].byteLength;
    const out = new Uint8Array(total);
    let off = 0;
    for (let i = 0; i < parts.length; i++) {
      out.set(parts[i], off);
      off += parts[i].byteLength;
    }
    return out;
  }

  function u16be(n) {
    return new Uint8Array([(n >>> 8) & 0xff, n & 0xff]);
  }

  function u32be(n) {
    return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
  }

  function u64be(n) {
    const hi = Math.floor(n / 0x100000000);
    const lo = n >>> 0;
    return concatU8([u32be(hi), u32be(lo)]);
  }

  function mp4Box(type, ...parts) {
    const body = parts.length === 1 ? parts[0] : concatU8(parts);
    return concatU8([u32be(8 + body.byteLength), asciiBytes(type), body]);
  }

  function mp4FullBox(type, ver, flags, ...parts) {
    const vf = new Uint8Array([ver & 0xff, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff]);
    return mp4Box(type, vf, ...parts);
  }

  function encodeRunLengths(values) {
    const runs = [];
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (runs.length > 0 && runs[runs.length - 1].val === v) {
        runs[runs.length - 1].count++;
      } else {
        runs.push({ count: 1, val: v });
      }
    }
    return runs;
  }

  function makeEsdsBox(audioSpecificConfig, sampleRate, maxBitrate, avgBitrate) {
    const asc = (audioSpecificConfig && audioSpecificConfig.length >= 2)
      ? cloneU8(audioSpecificConfig)
      : new Uint8Array([0x11, 0x90]); // 48kHz stereo AAC-LC default

    const dsi = concatU8([new Uint8Array([0x05, asc.length & 0x7f]), asc]);
    const decCfgBody = concatU8([
      new Uint8Array([0x40, 0x15, 0x00, 0x18, 0x00]), // OTI 0x40 MPEG-4 Audio, audio stream, 6144 buffer
      u32be(maxBitrate || 192000),
      u32be(avgBitrate || 192000),
      dsi
    ]);
    const decCfg = concatU8([new Uint8Array([0x04, decCfgBody.byteLength & 0x7f]), decCfgBody]);
    const slCfg = new Uint8Array([0x06, 0x01, 0x02]);
    const esBody = concatU8([
      u16be(2), // ES_ID
      new Uint8Array([0x00]), // flags
      decCfg,
      slCfg
    ]);
    return mp4FullBox('esds', 0, 0, concatU8([new Uint8Array([0x03, esBody.byteLength & 0x7f]), esBody]));
  }

  const UNITY_MATRIX = (() => {
    const b = new Uint8Array(36);
    const dv = new DataView(b.buffer);
    dv.setUint32(0, 0x00010000, false);
    dv.setUint32(16, 0x00010000, false);
    dv.setUint32(32, 0x40000000, false);
    return b;
  })();

  /**
   * Build a 100% clean FastStart MP4 container (`ftyp` + `moov` BEFORE `mdat`, zero dirty tags).
   * Supports B-frames via non-negative shifted `ctts` v0 + `elst` when needed, plus explicit `colr` (BT.709 TV).
   */
  function buildCleanMp4FromChunks(opts) {
    const width = opts.width;
    const height = opts.height;
    const videoTimescale = opts.videoTimescale || 60000;
    const videoSamples = opts.videoSamples || []; // [{ bytes, dtsTicks, ptsTicks, durationTicks, isSync }]
    const avcC = toU8(opts.avcC);
    const audioSampleRate = opts.audioSampleRate || 48000;
    const audioChannels = opts.audioChannels || 2;
    const audioAvgBitrate = opts.audioBitrate || 192000;
    const audioSpecificConfig = toU8(opts.audioSpecificConfig);
    const audioSamples = opts.audioSamples || []; // [{ bytes, durationTicks }]

    if (!videoSamples.length) throw new Error('Tidak ada encoded video sample untuk dimux.');
    if (avcC.byteLength < 7) throw new Error('avcC configuration record tidak tersedia.');

    // Compute B-frame composition offsets cleanly without negative ctts (prevents Open-GOP warning)
    let minRawOffset = 0;
    const rawOffsets = new Array(videoSamples.length);
    let totalVideoTicks = 0;
    for (let i = 0; i < videoSamples.length; i++) {
      const s = videoSamples[i];
      const off = Math.round((s.ptsTicks ?? s.dtsTicks) - s.dtsTicks);
      rawOffsets[i] = off;
      if (off < minRawOffset) minRawOffset = off;
      totalVideoTicks += (s.durationTicks || 1000);
    }
    const ctsShift = minRawOffset < 0 ? -minRawOffset : 0;
    const posOffsets = new Array(videoSamples.length);
    let hasNonZeroCts = false;
    for (let i = 0; i < videoSamples.length; i++) {
      const v = rawOffsets[i] + ctsShift;
      posOffsets[i] = v;
      if (v !== 0) hasNonZeroCts = true;
    }

    const totalAudioTicks = audioSamples.reduce((acc, s) => acc + (s.durationTicks || 1024), 0);
    const vDurationSec = totalVideoTicks / videoTimescale;
    const aDurationSec = totalAudioTicks > 0 ? (totalAudioTicks / audioSampleRate) : 0;
    const movieDurationMs = Math.max(1, Math.round(Math.max(vDurationSec, aDurationSec) * 1000));

    // Build interleaved chunks (~0.5s buckets) for smooth playback + minimal stco entries
    const chunks = [];
    const videoChunkMeta = []; // { firstChunk, samplesPerChunk }
    const audioChunkMeta = [];
    let vi = 0;
    let ai = 0;
    let currentMdatRelOffset = 0;

    let aAccumTicks = 0;

    while (vi < videoSamples.length || ai < audioSamples.length) {
      const vSec = vi < videoSamples.length ? (videoSamples[vi].dtsTicks / videoTimescale) : Infinity;
      const aSec = ai < audioSamples.length ? (aAccumTicks / audioSampleRate) : Infinity;

      if (vSec <= aSec && vi < videoSamples.length) {
        const startIdx = vi;
        const limitSec = vSec + 0.5;
        let chunkBytes = 0;
        const items = [];
        while (vi < videoSamples.length && (videoSamples[vi].dtsTicks / videoTimescale) < limitSec && items.length < 30) {
          items.push(videoSamples[vi].bytes);
          chunkBytes += videoSamples[vi].bytes.byteLength;
          vi++;
        }
        const chunkIdx1 = chunks.length + 1;
        chunks.push({ relOffset: currentMdatRelOffset, parts: items });
        videoChunkMeta.push({ chunkIdx1, count: vi - startIdx });
        currentMdatRelOffset += chunkBytes;
      } else if (ai < audioSamples.length) {
        const startIdx = ai;
        const items = [];
        let chunkBytes = 0;
        while (ai < audioSamples.length && items.length < 24) {
          items.push(audioSamples[ai].bytes);
          chunkBytes += audioSamples[ai].bytes.byteLength;
          aAccumTicks += (audioSamples[ai].durationTicks || 1024);
          ai++;
        }
        const chunkIdx1 = chunks.length + 1;
        chunks.push({ relOffset: currentMdatRelOffset, parts: items });
        audioChunkMeta.push({ chunkIdx1, count: ai - startIdx });
        currentMdatRelOffset += chunkBytes;
      }
    }

    const useCo64 = currentMdatRelOffset > 0xE0000000;
    const ftyp = mp4Box('ftyp', asciiBytes('isom'), u32be(512), asciiBytes('isomiso2avc1mp41'));

    function buildMoov(mdatPayloadStart) {
      const hasAudio = audioSamples.length > 0;
      const mvhd = mp4FullBox('mvhd', 0, 0,
        u32be(0), u32be(0), // clean zero timestamps
        u32be(1000),
        u32be(movieDurationMs),
        u32be(0x00010000),
        u16be(0x0100),
        new Uint8Array(10),
        UNITY_MATRIX,
        new Uint8Array(24),
        u32be(hasAudio ? 3 : 2)
      );

      // ---- VIDEO TRACK ----
      const vTkhd = mp4FullBox('tkhd', 0, 3,
        u32be(0), u32be(0),
        u32be(1), u32be(0),
        u32be(movieDurationMs),
        new Uint8Array(8),
        u16be(0), u16be(0), u16be(0), u16be(0),
        UNITY_MATRIX,
        u32be((width & 0xffff) << 16),
        u32be((height & 0xffff) << 16)
      );

      const vEdts = ctsShift > 0
        ? mp4Box('edts', mp4FullBox('elst', 0, 0, u32be(1), u32be(movieDurationMs), u32be(ctsShift), u16be(1), u16be(0)))
        : null;

      const vMdhd = mp4FullBox('mdhd', 0, 0, u32be(0), u32be(0), u32be(videoTimescale), u32be(totalVideoTicks), u16be(0x55c4), u16be(0));
      const vHdlr = mp4FullBox('hdlr', 0, 0, u32be(0), asciiBytes('vide'), new Uint8Array(12), asciiBytes('VideoHandler\0'));
      const vmhd = mp4FullBox('vmhd', 0, 1, new Uint8Array(8));
      const dinf = mp4Box('dinf', mp4FullBox('dref', 0, 0, u32be(1), mp4FullBox('url ', 0, 1)));

      const vSampleHeader = new Uint8Array(78);
      const vhDv = new DataView(vSampleHeader.buffer);
      vhDv.setUint16(6, 1, false);
      vhDv.setUint16(24, width, false);
      vhDv.setUint16(26, height, false);
      vhDv.setUint32(28, 0x00480000, false);
      vhDv.setUint32(32, 0x00480000, false);
      vhDv.setUint16(40, 1, false);
      // bytes 42..73 stay zero (empty clean compressorname)
      vhDv.setUint16(74, 24, false);
      vhDv.setUint16(76, 0xffff, false);

      const avcCBox = mp4Box('avcC', avcC);
      const colrBox = mp4Box('colr', asciiBytes('nclx'), u16be(1), u16be(1), u16be(1), new Uint8Array([0x00]));
      const paspBox = mp4Box('pasp', u32be(1), u32be(1));
      const vStsd = mp4FullBox('stsd', 0, 0, u32be(1), mp4Box('avc1', vSampleHeader, avcCBox, colrBox, paspBox));

      const sttsRuns = encodeRunLengths(videoSamples.map((s) => s.durationTicks || 1000));
      const sttsParts = [u32be(sttsRuns.length)];
      for (const r of sttsRuns) { sttsParts.push(u32be(r.count), u32be(r.val)); }
      const vStts = mp4FullBox('stts', 0, 0, ...sttsParts);

      let vCtts = null;
      if (hasNonZeroCts) {
        const cttsRuns = encodeRunLengths(posOffsets);
        const cttsParts = [u32be(cttsRuns.length)];
        for (const r of cttsRuns) { cttsParts.push(u32be(r.count), u32be(r.val)); }
        vCtts = mp4FullBox('ctts', 0, 0, ...cttsParts);
      }

      const syncIndices = [];
      for (let i = 0; i < videoSamples.length; i++) {
        if (videoSamples[i].isSync || i === 0) syncIndices.push(i + 1);
      }
      const stssParts = [u32be(syncIndices.length)];
      for (const idx of syncIndices) stssParts.push(u32be(idx));
      const vStss = mp4FullBox('stss', 0, 0, ...stssParts);

      // Chunk map for video (note interleaved chunk indices inside stco!)
      const vStscRuns = [];
      for (let i = 0; i < videoChunkMeta.length; i++) {
        vStscRuns.push(u32be(i + 1), u32be(videoChunkMeta[i].count), u32be(1));
      }
      const vStsc = mp4FullBox('stsc', 0, 0, u32be(videoChunkMeta.length), ...vStscRuns);

      const vStszSizes = new Uint8Array(videoSamples.length * 4);
      const vsDv = new DataView(vStszSizes.buffer);
      for (let i = 0; i < videoSamples.length; i++) vsDv.setUint32(i * 4, videoSamples[i].bytes.byteLength, false);
      const vStsz = mp4FullBox('stsz', 0, 0, u32be(0), u32be(videoSamples.length), vStszSizes);

      const vStcoParts = [u32be(videoChunkMeta.length)];
      for (const m of videoChunkMeta) {
        const absOff = mdatPayloadStart + chunks[m.chunkIdx1 - 1].relOffset;
        vStcoParts.push(useCo64 ? u64be(absOff) : u32be(absOff));
      }
      const vStco = mp4FullBox(useCo64 ? 'co64' : 'stco', 0, 0, ...vStcoParts);

      const vStblParts = [vStsd, vStts];
      if (vCtts) vStblParts.push(vCtts);
      vStblParts.push(vStss, vStsc, vStsz, vStco);
      const vTrakParts = [vTkhd];
      if (vEdts) vTrakParts.push(vEdts);
      vTrakParts.push(mp4Box('mdia', vMdhd, vHdlr, mp4Box('minf', vmhd, dinf, mp4Box('stbl', ...vStblParts))));
      const vTrak = mp4Box('trak', ...vTrakParts);

      const moovChildren = [mvhd, vTrak];

      // ---- AUDIO TRACK ----
      if (hasAudio) {
        const aTkhd = mp4FullBox('tkhd', 0, 3,
          u32be(0), u32be(0),
          u32be(2), u32be(0),
          u32be(movieDurationMs),
          new Uint8Array(8),
          u16be(0), u16be(0), u16be(0x0100), u16be(0),
          UNITY_MATRIX,
          u32be(0), u32be(0)
        );
        const aMdhd = mp4FullBox('mdhd', 0, 0, u32be(0), u32be(0), u32be(audioSampleRate), u32be(totalAudioTicks), u16be(0x55c4), u16be(0));
        const aHdlr = mp4FullBox('hdlr', 0, 0, u32be(0), asciiBytes('soun'), new Uint8Array(12), asciiBytes('SoundHandler\0'));
        const smhd = mp4FullBox('smhd', 0, 0, new Uint8Array(4));

        const aHdr = new Uint8Array(28);
        const ahDv = new DataView(aHdr.buffer);
        ahDv.setUint16(6, 1, false);
        ahDv.setUint16(16, audioChannels, false);
        ahDv.setUint16(18, 16, false);
        ahDv.setUint32(24, (audioSampleRate & 0xffff) << 16, false);

        const actualAvgBr = aDurationSec > 0
          ? Math.round((audioSamples.reduce((s, x) => s + x.bytes.byteLength, 0) * 8) / aDurationSec)
          : audioAvgBitrate;
        const esdsBox = makeEsdsBox(audioSpecificConfig, audioSampleRate, Math.max(audioAvgBitrate, actualAvgBr), actualAvgBr);
        const aStsd = mp4FullBox('stsd', 0, 0, u32be(1), mp4Box('mp4a', aHdr, esdsBox));

        const aSttsRuns = encodeRunLengths(audioSamples.map((s) => s.durationTicks || 1024));
        const aSttsParts = [u32be(aSttsRuns.length)];
        for (const r of aSttsRuns) { aSttsParts.push(u32be(r.count), u32be(r.val)); }
        const aStts = mp4FullBox('stts', 0, 0, ...aSttsParts);

        const aStscRuns = [];
        for (let i = 0; i < audioChunkMeta.length; i++) {
          aStscRuns.push(u32be(i + 1), u32be(audioChunkMeta[i].count), u32be(1));
        }
        const aStsc = mp4FullBox('stsc', 0, 0, u32be(audioChunkMeta.length), ...aStscRuns);

        const aStszSizes = new Uint8Array(audioSamples.length * 4);
        const asDv = new DataView(aStszSizes.buffer);
        for (let i = 0; i < audioSamples.length; i++) asDv.setUint32(i * 4, audioSamples[i].bytes.byteLength, false);
        const aStsz = mp4FullBox('stsz', 0, 0, u32be(0), u32be(audioSamples.length), aStszSizes);

        const aStcoParts = [u32be(audioChunkMeta.length)];
        for (const m of audioChunkMeta) {
          const absOff = mdatPayloadStart + chunks[m.chunkIdx1 - 1].relOffset;
          aStcoParts.push(useCo64 ? u64be(absOff) : u32be(absOff));
        }
        const aStco = mp4FullBox(useCo64 ? 'co64' : 'stco', 0, 0, ...aStcoParts);

        const aTrak = mp4Box('trak', aTkhd, mp4Box('mdia', aMdhd, aHdlr, mp4Box('minf', smhd, dinf, mp4Box('stbl', aStsd, aStts, aStsc, aStsz, aStco))));
        moovChildren.push(aTrak);
      }

      return mp4Box('moov', ...moovChildren);
    }

    const mdatHeaderSize = (8 + currentMdatRelOffset > 0xffffffff) ? 16 : 8;
    const probeMoov = buildMoov(0);
    const mdatPayloadStart = ftyp.byteLength + probeMoov.byteLength + mdatHeaderSize;
    const finalMoov = buildMoov(mdatPayloadStart);

    const mdatHdr = mdatHeaderSize === 16
      ? concatU8([u32be(1), asciiBytes('mdat'), u64be(16 + currentMdatRelOffset)])
      : concatU8([u32be(8 + currentMdatRelOffset), asciiBytes('mdat')]);

    const totalFileSize = ftyp.byteLength + finalMoov.byteLength + mdatHdr.byteLength + currentMdatRelOffset;
    const out = new Uint8Array(totalFileSize);
    let cursor = 0;
    out.set(ftyp, cursor); cursor += ftyp.byteLength;
    out.set(finalMoov, cursor); cursor += finalMoov.byteLength;
    out.set(mdatHdr, cursor); cursor += mdatHdr.byteLength;
    for (let i = 0; i < chunks.length; i++) {
      for (const p of chunks[i].parts) {
        out.set(p, cursor);
        cursor += p.byteLength;
      }
    }
    return out;
  }

  // ==================== WEBCODECS ELIGIBILITY & PREFLIGHT ====================

  function hasWebCodecsRuntime() {
    return (
      typeof VideoDecoder === 'function' &&
      typeof VideoEncoder === 'function' &&
      typeof AudioDecoder === 'function' &&
      typeof AudioEncoder === 'function' &&
      typeof VideoFrame === 'function' &&
      typeof EncodedVideoChunk === 'function' &&
      typeof AudioData === 'function' &&
      typeof EncodedAudioChunk === 'function' &&
      typeof OffscreenCanvas === 'function'
    );
  }

  function canUseWebCodecs(analysis, options = {}) {
    if (options.disableWebCodecs) return false;
    if (!hasWebCodecsRuntime()) return false;
    if (!analysis || !analysis.isIsoBmff || analysis.fragmented || !analysis.hasMoov || !analysis.hasVideo) {
      return false;
    }
    // Dolby Vision Profile 5 (dvh1/dvhe) requires proprietary IPTPQc2 tone-mapping (leave to FFmpeg zscale+tonemap)
    if (analysis.dolbyVision && (analysis.codecTag === 'dvh1' || analysis.codecTag === 'dvhe')) {
      return false;
    }
    const supportedVideoFamilies = ['avc', 'hevc', 'vp9', 'av1'];
    if (!supportedVideoFamilies.includes(analysis.codecFamily)) {
      return false;
    }
    return true;
  }

  async function selectVideoEncoderConfig(specs) {
    const targetKbps = Math.round((specs.maxrateK || 12000) * 0.72);
    const base = {
      width: specs.width,
      height: specs.height,
      bitrate: clamp(targetKbps * 1000, 1500000, 18000000),
      framerate: specs.fps || 30,
      bitrateMode: 'variable',
      latencyMode: 'quality',
      avc: { format: 'avc' }
    };

    const candidates = [
      { ...base, codec: 'avc1.64002a', hardwareAcceleration: 'prefer-hardware' }, // High@L4.2 GPU
      { ...base, codec: 'avc1.640032', hardwareAcceleration: 'prefer-hardware' }, // High@L5.0 GPU
      { ...base, codec: 'avc1.640029', hardwareAcceleration: 'prefer-hardware' }, // High@L4.1 GPU
      { ...base, codec: 'avc1.4d002a', hardwareAcceleration: 'prefer-hardware' }, // Main@L4.2 GPU
      { ...base, codec: 'avc1.4d0032', hardwareAcceleration: 'prefer-hardware' }, // Main@L5.0 GPU
      { ...base, codec: 'avc1.64002a', hardwareAcceleration: 'no-preference' },   // High@L4.2 any
      { ...base, codec: 'avc1.640032', hardwareAcceleration: 'no-preference' },   // High@L5.0 any
      { ...base, codec: 'avc1.4d002a', hardwareAcceleration: 'no-preference', latencyMode: 'realtime' },
      { ...base, codec: 'avc1.42e02a', hardwareAcceleration: 'no-preference', latencyMode: 'realtime' }
    ];

    for (const cand of candidates) {
      try {
        const res = await VideoEncoder.isConfigSupported(cand);
        if (res && res.supported) {
          return {
            config: res.config || cand,
            isHardware: cand.hardwareAcceleration === 'prefer-hardware'
          };
        }
      } catch (_) {}
    }
    return null;
  }

  async function selectAudioEncoderConfig(preferredKbps = 192) {
    const bitrates = [preferredKbps * 1000, 192000, 160000, 128000];
    const seen = new Set();
    for (const br of bitrates) {
      if (seen.has(br)) continue;
      seen.add(br);
      const configs = [
        { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: br, aac: { format: 'aac' } },
        { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: br }
      ];
      for (const cfg of configs) {
        try {
          const res = await AudioEncoder.isConfigSupported(cfg);
          if (res && res.supported) {
            return res.config || cfg;
          }
        } catch (_) {}
      }
    }
    return null;
  }

  async function preflightWebCodecs(demuxed, plan, options = {}) {
    if (!hasWebCodecsRuntime()) return { ok: false, reason: 'WebCodecs tidak tersedia' };
    const vTrack = demuxed.videoTrack;
    if (!vTrack || !vTrack.codec) return { ok: false, reason: 'Codec video tidak dikenali demuxer' };

    const decVideoCandidates = [
      {
        codec: vTrack.codec,
        codedWidth: vTrack.width,
        codedHeight: vTrack.height,
        hardwareAcceleration: 'prefer-hardware',
        ...(vTrack.description ? { description: vTrack.description } : {})
      },
      {
        codec: vTrack.codec,
        codedWidth: vTrack.width,
        codedHeight: vTrack.height,
        hardwareAcceleration: 'no-preference',
        ...(vTrack.description ? { description: vTrack.description } : {})
      }
    ];

    let videoDecoderConfig = null;
    for (const cfg of decVideoCandidates) {
      try {
        const res = await VideoDecoder.isConfigSupported(cfg);
        if (res && res.supported) {
          videoDecoderConfig = res.config || cfg;
          break;
        }
      } catch (_) {}
    }
    if (!videoDecoderConfig) {
      return { ok: false, reason: `VideoDecoder tidak mendukung ${vTrack.codec}` };
    }

    let videoEncoderSel = null;
    if (plan.action === 'clean-encode') {
      videoEncoderSel = await selectVideoEncoderConfig(plan.targetSpecs);
      if (!videoEncoderSel) {
        return { ok: false, reason: 'VideoEncoder H.264 tidak tersedia di sistem ini' };
      }
    }

    let audioDecoderConfig = null;
    let audioEncoderConfig = null;
    if (demuxed.audioTrack && (plan.action === 'clean-encode' || plan.action === 'audio-remux')) {
      const aTrack = demuxed.audioTrack;
      if (!aTrack.codec) {
        return { ok: false, reason: `AudioDecoder tidak mendukung codec ${aTrack.tag}` };
      }
      const aDecCfg = {
        codec: aTrack.codec,
        sampleRate: aTrack.sampleRate,
        numberOfChannels: aTrack.channels,
        ...(aTrack.description ? { description: aTrack.description } : {})
      };
      try {
        const aDecRes = await AudioDecoder.isConfigSupported(aDecCfg);
        if (aDecRes && aDecRes.supported) {
          audioDecoderConfig = aDecRes.config || aDecCfg;
        }
      } catch (_) {}
      if (!audioDecoderConfig) {
        return { ok: false, reason: `AudioDecoder tidak mendukung ${aTrack.codec}` };
      }

      audioEncoderConfig = await selectAudioEncoderConfig(plan.targetSpecs?.audioBitrateK || 192);
      if (!audioEncoderConfig) {
        return { ok: false, reason: 'AudioEncoder AAC-LC 48kHz tidak tersedia' };
      }
    }

    return {
      ok: true,
      videoDecoderConfig,
      videoEncoderConfig: videoEncoderSel?.config || null,
      isHardwareVideoEncode: !!videoEncoderSel?.isHardware,
      audioDecoderConfig,
      audioEncoderConfig
    };
  }

  // ==================== AUDIO DECODE + NORMALIZE + ENCODE ====================

  function extractPcmFromAudioData(audioData) {
    const chCount = audioData.numberOfChannels;
    const frames = audioData.numberOfFrames;
    const format = audioData.format || 'f32-planar';
    const isPlanar = format.endsWith('-planar');
    const out = new Array(chCount);
    for (let c = 0; c < chCount; c++) out[c] = new Float32Array(frames);

    if (isPlanar) {
      for (let c = 0; c < chCount; c++) {
        if (format === 'f32-planar') {
          audioData.copyTo(out[c], { planeIndex: c, format: 'f32-planar' });
        } else {
          const tmp = new Float32Array(frames);
          audioData.copyTo(tmp, { planeIndex: c, format: 'f32-planar' });
          out[c] = tmp;
        }
      }
    } else {
      const interleaved = new Float32Array(frames * chCount);
      audioData.copyTo(interleaved, { planeIndex: 0, format: 'f32' });
      for (let i = 0; i < frames; i++) {
        for (let c = 0; c < chCount; c++) {
          out[c][i] = interleaved[i * chCount + c];
        }
      }
    }
    return out;
  }

  async function decodeAndNormalizeAudioTrack(u8, audioTrack, audioDecConfig, audioEncConfig, targetDurationSec, targetLufs, skipLoudnorm, onProgress) {
    const report = (p) => { if (typeof onProgress === 'function') onProgress(p); };
    const decodedChunks = [];
    let actualRate = audioTrack.sampleRate || 48000;
    let actualChannels = audioTrack.channels || 2;
    let fatalError = null;

    const decoder = new AudioDecoder({
      output: (audioData) => {
        try {
          actualRate = audioData.sampleRate || actualRate;
          actualChannels = audioData.numberOfChannels || actualChannels;
          decodedChunks.push({
            timestampUs: audioData.timestamp,
            pcm: extractPcmFromAudioData(audioData)
          });
        } catch (err) {
          fatalError = err;
        } finally {
          audioData.close();
        }
      },
      error: (err) => { fatalError = err; }
    });

    try {
      decoder.configure(audioDecConfig);
      const samples = audioTrack.samples;
      report({ stage: 'clean-audio', percent: 29, detail: `WebCodecs Audio • Decode (${samples.length} paket)…` });
      for (let i = 0; i < samples.length; i++) {
        if (fatalError) throw fatalError;
        if (decoder.decodeQueueSize >= 16) {
          const waitStart = Date.now();
          while (decoder.decodeQueueSize >= 16 && !fatalError) {
            if (Date.now() - waitStart > 10000) throw new Error('AudioDecoder queue timeout');
            await waitCodecDequeue(decoder, 250);
          }
        }
        const s = samples[i];
        decoder.decode(new EncodedAudioChunk({
          type: 'key',
          timestamp: s.timestampUs,
          duration: s.durationUs,
          data: u8.subarray(s.offset, s.offset + s.size)
        }));
      }
      await promiseWithTimeout(decoder.flush(), 12000, 'AudioDecoder.flush() timeout');
      if (fatalError) throw fatalError;
    } finally {
      try { decoder.close(); } catch (_) {}
    }

    if (decodedChunks.length === 0) {
      return { encodedSamples: [], asc: new Uint8Array([0x11, 0x90]), inputLoudness: null, outputLoudness: null };
    }

    // Trim negative priming samples (elst media_time) & concatenate per channel
    let totalFrames = 0;
    const trimmed = [];
    for (const ch of decodedChunks) {
      const fLen = ch.pcm[0].length;
      if (ch.timestampUs < 0) {
        const drop = Math.min(fLen, Math.round((-ch.timestampUs * actualRate) / 1e6));
        const rem = fLen - drop;
        if (rem > 0) {
          trimmed.push(ch.pcm.map((arr) => arr.subarray(drop)));
          totalFrames += rem;
        }
      } else {
        trimmed.push(ch.pcm);
        totalFrames += fLen;
      }
    }

    const rawChannels = Array.from({ length: actualChannels }, () => new Float32Array(totalFrames));
    let writePos = 0;
    for (const block of trimmed) {
      const len = block[0].length;
      for (let c = 0; c < actualChannels; c++) {
        rawChannels[c].set(block[c] || block[0], writePos);
      }
      writePos += len;
    }

    report({ stage: 'clean-audio', percent: 31, detail: 'WebCodecs Audio • Resample 48kHz & Normalize LUFS…' });
    const stereo48 = resampleAndMixToStereo48k(rawChannels, actualRate, targetDurationSec);

    let finalChannels;
    let inputLoudness;
    let outputLoudness;
    if (skipLoudnorm) {
      inputLoudness = measurePcmLoudness(stereo48, 48000);
      finalChannels = stereo48;
      outputLoudness = inputLoudness;
    } else {
      const norm = normalizePcmLoudness(stereo48, 48000, targetLufs, -1.0);
      finalChannels = norm.channels;
      inputLoudness = norm.inputStats;
      outputLoudness = norm.outputStats;
    }

    report({ stage: 'clean-audio', percent: 33, detail: 'WebCodecs Audio • Encode AAC-LC 48kHz…' });
    // Encode via AudioEncoder (f32-planar, 48kHz stereo, AAC-LC)
    const encodedSamples = [];
    let asc = null;
    let encError = null;
    const encoder = new AudioEncoder({
      output: (chunk, metadata) => {
        if (!asc && metadata?.decoderConfig?.description) {
          asc = cloneU8(metadata.decoderConfig.description);
        }
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        encodedSamples.push({ bytes, durationTicks: 1024 });
      },
      error: (err) => { encError = err; }
    });

    try {
      encoder.configure(audioEncConfig);
      const totalOutSamples = finalChannels[0].length;
      const BLOCK = 4096;
      for (let pos = 0; pos < totalOutSamples; pos += BLOCK) {
        if (encError) throw encError;
        if (encoder.encodeQueueSize >= 8) {
          const waitStart = Date.now();
          while (encoder.encodeQueueSize >= 8 && !encError) {
            if (Date.now() - waitStart > 10000) throw new Error('AudioEncoder queue timeout');
            await waitCodecDequeue(encoder, 250);
          }
        }
        const count = Math.min(BLOCK, totalOutSamples - pos);
        const planar = new Float32Array(count * 2);
        planar.set(finalChannels[0].subarray(pos, pos + count), 0);
        planar.set(finalChannels[1].subarray(pos, pos + count), count);
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate: 48000,
          numberOfFrames: count,
          numberOfChannels: 2,
          timestamp: Math.round((pos * 1e6) / 48000),
          data: planar
        });
        try {
          encoder.encode(audioData);
        } finally {
          audioData.close();
        }
      }
      await promiseWithTimeout(encoder.flush(), 12000, 'AudioEncoder.flush() timeout');
      if (encError) throw encError;
    } finally {
      try { encoder.close(); } catch (_) {}
    }

    return {
      encodedSamples,
      asc: (asc && asc.length >= 2) ? asc : new Uint8Array([0x11, 0x90]),
      inputLoudness,
      outputLoudness
    };
  }

  // ==================== VIDEO DECODE + CFR CANVAS + GPU ENCODE ====================

  function drawFrameToCanvas(ctx, frame, outW, outH, rotation) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (rotation === 90) {
      ctx.translate(outW, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(frame, 0, 0, outH, outW);
    } else if (rotation === 180) {
      ctx.translate(outW, outH);
      ctx.rotate(Math.PI);
      ctx.drawImage(frame, 0, 0, outW, outH);
    } else if (rotation === 270) {
      ctx.translate(0, outH);
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(frame, 0, 0, outH, outW);
    } else {
      ctx.drawImage(frame, 0, 0, outW, outH);
    }
    ctx.restore();
  }

  function ensureAvcLevelForRate(avcC, encodedSamples, width, height, fps) {
    if (!avcC || avcC.byteLength < 12) return avcC;
    const mbW = Math.ceil((width || 0) / 16);
    const mbH = Math.ceil((height || 0) / 16);
    const mbPerSec = mbW * mbH * (fps || 0);
    // H.264 Level 4.0 caps at 245,760 MB/s (~1080p30); >=48fps 1080p requires Level 4.2 (42)
    if (mbPerSec <= 245760) return avcC;
    const requiredLevel = mbPerSec <= 522240 ? 42 : 50;
    const out = cloneU8(avcC);
    const oldLevel = out[3];
    if (oldLevel >= requiredLevel) return out;

    out[3] = requiredLevel;
    const numSps = out[5] & 0x1f;
    let p = 6;
    for (let i = 0; i < numSps && p + 2 <= out.length; i++) {
      const spsLen = (out[p] << 8) | out[p + 1];
      p += 2;
      if (p + spsLen <= out.length && spsLen >= 4 && (out[p] & 0x1f) === 7 && out[p + 3] === oldLevel) {
        out[p + 3] = requiredLevel;
      }
      p += spsLen;
    }

    // Also update any in-band SPS NAL units on keyframes if emitted by driver
    if (Array.isArray(encodedSamples)) {
      for (const s of encodedSamples) {
        if (!s.isSync || !s.bytes || s.bytes.byteLength < 8) continue;
        const b = s.bytes;
        let off = 0;
        while (off + 4 <= b.byteLength) {
          const nLen = ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0;
          off += 4;
          if (nLen === 0 || off + nLen > b.byteLength) break;
          if ((b[off] & 0x1f) === 7 && nLen >= 4 && b[off + 3] === oldLevel) {
            b[off + 3] = requiredLevel;
          }
          off += nLen;
        }
      }
    }
    return out;
  }

  async function transcodeVideoStream(u8, vTrack, decCfg, encCfg, analysis, plan, onProgress) {
    const specs = plan.targetSpecs;
    const outW = specs.width;
    const outH = specs.height;
    const targetFps = specs.fps || 30;
    const videoTimescale = targetFps * 1000;
    const tickStep = 1000;
    const gopFrames = Math.max(2, specs.gopFrames || targetFps * 2);

    const canZeroCopyDirect = (
      vTrack.rotation === 0 &&
      vTrack.width === outW &&
      vTrack.height === outH &&
      (!analysis.sarNum || !analysis.sarDen || analysis.sarNum === analysis.sarDen) &&
      analysis.hdrMode === 'sdr' &&
      analysis.colorRange === 'limited' &&
      analysis.colorPrimaries === 1 &&
      analysis.colorSpace === 1
    );

    const canvas = canZeroCopyDirect ? null : new OffscreenCanvas(outW, outH);
    const ctx = canvas ? canvas.getContext('2d', { alpha: false, colorSpace: 'srgb' }) : null;

    // Total output CFR frames expected from source duration
    let maxEndUs = 0;
    for (const s of vTrack.samples) {
      const e = s.timestampUs + s.durationUs;
      if (e > maxEndUs) maxEndUs = e;
    }
    const durUs = Math.max(maxEndUs, Math.round((vTrack.durationSec || 0) * 1e6));
    const stepUs = 1e6 / targetFps;
    const totalOutFrames = Math.max(1, Math.round(durUs / stepUs));

    const encodedVideoSamples = [];
    let outAvcC = null;
    const sentPtsMap = new Map();
    let encError = null;
    let decError = null;

    const encoder = new VideoEncoder({
      output: (chunk, metadata) => {
        if (!outAvcC && metadata?.decoderConfig?.description) {
          outAvcC = cloneU8(metadata.decoderConfig.description);
        }
        const dtsIdx = encodedVideoSamples.length;
        const ptsTick = sentPtsMap.has(chunk.timestamp)
          ? sentPtsMap.get(chunk.timestamp)
          : Math.round((chunk.timestamp * videoTimescale) / 1e6);
        sentPtsMap.delete(chunk.timestamp);
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        encodedVideoSamples.push({
          bytes,
          dtsTicks: dtsIdx * tickStep,
          ptsTicks: ptsTick,
          durationTicks: tickStep,
          isSync: chunk.type === 'key'
        });
      },
      error: (err) => {
        encError = err;
        notifyConsumer();
      }
    });

    const decodedQueue = [];
    let decodeDone = false;
    let wakeConsumer = null;
    let wakeProducer = null;
    const notifyConsumer = () => {
      if (wakeConsumer) { const r = wakeConsumer; wakeConsumer = null; r(); }
    };
    const notifyProducer = () => {
      if (wakeProducer) { const r = wakeProducer; wakeProducer = null; r(); }
    };
    const waitConsumer = () => new Promise((res) => { wakeConsumer = res; });
    const waitProducerSlot = (ms = 200) => new Promise((res) => {
      let done = false;
      const t = setTimeout(() => { if (!done) { done = true; wakeProducer = null; res(); } }, ms);
      wakeProducer = () => { if (!done) { done = true; clearTimeout(t); wakeProducer = null; res(); } };
    });

    const decoder = new VideoDecoder({
      output: (frame) => {
        decodedQueue.push(frame);
        notifyConsumer();
      },
      error: (err) => {
        decError = err;
        notifyConsumer();
        notifyProducer();
      }
    });

    try {
      encoder.configure(encCfg);
      const decDescCopy = decCfg.description ? cloneU8(decCfg.description) : null;
      const finalDecCfg = {
        ...decCfg,
        ...(decDescCopy ? { description: decDescCopy } : {})
      };

      // Pre-scan first sample for non-4-byte NAL length size if needed
      let needNalNorm = vTrack.nalLengthSize !== 4 && (vTrack.tag === 'avc1' || vTrack.tag === 'avc3' || vTrack.tag === 'hvc1' || vTrack.tag === 'hev1');
      if (needNalNorm && finalDecCfg.description) {
        normalizeNalSampleBytes(new Uint8Array(0), vTrack.nalLengthSize, finalDecCfg.description);
      }
      decoder.configure(finalDecCfg);

      let outIdx = 0;
      let heldFrame = null;
      let heldRendered = false;
      let lastProgressAt = 0;

      const emitSlot = async (sourceFrame, isReuse) => {
        if (encError || decError) throw (encError || decError);
        if (encoder.encodeQueueSize >= 8) {
          const waitStart = Date.now();
          while (encoder.encodeQueueSize >= 8 && !encError) {
            if (Date.now() - waitStart > 15000) throw new Error('VideoEncoder queue timeout');
            await waitCodecDequeue(encoder, 200);
          }
        }
        const timestampUs = Math.round(outIdx * stepUs);
        const durationUs = Math.max(1, Math.round(stepUs));
        sentPtsMap.set(timestampUs, outIdx * tickStep);

        let encodeFrame;
        if (canZeroCopyDirect) {
          encodeFrame = new VideoFrame(sourceFrame, { timestamp: timestampUs, duration: durationUs });
        } else {
          if (!isReuse) {
            drawFrameToCanvas(ctx, sourceFrame, outW, outH, vTrack.rotation);
          }
          encodeFrame = new VideoFrame(canvas, { timestamp: timestampUs, duration: durationUs });
        }
        try {
          encoder.encode(encodeFrame, { keyFrame: (outIdx % gopFrames === 0) });
        } finally {
          encodeFrame.close();
        }
        outIdx++;

        const now = Date.now();
        if (onProgress && (now - lastProgressAt >= 120 || outIdx === totalOutFrames)) {
          lastProgressAt = now;
          const frac = clamp(outIdx / totalOutFrames, 0, 1);
          onProgress({
            stage: 'clean-encode',
            percent: Math.round(34 + frac * 54),
            frame: outIdx,
            totalFrames: totalOutFrames,
            fps: targetFps
          });
        }
      };

      // Consumer loop running concurrently with decoder pump
      let consumerError = null;
      const consumerPromise = (async () => {
        try {
          while (true) {
            while (decodedQueue.length === 0 && !decodeDone && !decError && !encError) {
              await waitConsumer();
            }
            if (decError || encError) throw (decError || encError);
            if (decodedQueue.length === 0 && decodeDone) break;

            const curr = decodedQueue.shift();
            if (decodedQueue.length < 4) notifyProducer();
            try {
              if (!heldFrame) {
                heldFrame = curr;
                heldRendered = false;
                continue;
              }
              const midpointUs = (heldFrame.timestamp + curr.timestamp) / 2;
              while (outIdx < totalOutFrames && (outIdx * stepUs) < midpointUs) {
                await emitSlot(heldFrame, heldRendered);
                heldRendered = true;
              }
              heldFrame.close();
              heldFrame = curr;
              heldRendered = false;
            } catch (err) {
              try { curr.close(); } catch (_) {}
              throw err;
            }
          }

          // Flush tail slots with final held frame
          if (heldFrame) {
            while (outIdx < totalOutFrames) {
              await emitSlot(heldFrame, heldRendered);
              heldRendered = true;
            }
          }
        } catch (err) {
          consumerError = err;
          notifyProducer();
          throw err;
        } finally {
          if (heldFrame) {
            try { heldFrame.close(); } catch (_) {}
            heldFrame = null;
          }
        }
      })();

      // Producer pump feeding demuxed chunks with bounded backpressure
      const producerPromise = (async () => {
        try {
          const samples = vTrack.samples;
          for (let i = 0; i < samples.length; i++) {
            if (decError || encError || consumerError) throw (decError || encError || consumerError);
            if (decoder.decodeQueueSize >= 8 || decodedQueue.length >= 6) {
              const waitStart = Date.now();
              while ((decoder.decodeQueueSize >= 8 || decodedQueue.length >= 6) && !decError && !encError && !consumerError) {
                if (Date.now() - waitStart > 15000) throw new Error('VideoDecoder pipeline timeout');
                if (decoder.decodeQueueSize >= 8) await waitCodecDequeue(decoder, 150);
                else await waitProducerSlot(150);
              }
            }
            if (decError || encError || consumerError) throw (decError || encError || consumerError);
            const s = samples[i];
            let rawData = u8.subarray(s.offset, s.offset + s.size);
            if (needNalNorm) {
              rawData = normalizeNalSampleBytes(rawData, vTrack.nalLengthSize, null);
            }
            decoder.decode(new EncodedVideoChunk({
              type: (s.isSync || i === 0) ? 'key' : 'delta',
              timestamp: s.timestampUs,
              duration: s.durationUs,
              data: rawData
            }));
          }
          if (!decError && !encError && !consumerError) {
            await promiseWithTimeout(decoder.flush(), 20000, 'VideoDecoder.flush() timeout');
          }
        } finally {
          decodeDone = true;
          notifyConsumer();
        }
      })();

      await Promise.all([producerPromise, consumerPromise]);
      await promiseWithTimeout(encoder.flush(), 20000, 'VideoEncoder.flush() timeout');
      if (encError) throw encError;
      if (!outAvcC || encodedVideoSamples.length === 0) {
        throw new Error('VideoEncoder tidak menghasilkan output H.264 + avcC yang valid.');
      }

      const alignedAvcC = ensureAvcLevelForRate(outAvcC, encodedVideoSamples, outW, outH, targetFps);

      return {
        videoSamples: encodedVideoSamples,
        avcC: alignedAvcC,
        videoTimescale,
        actualDurationSec: (encodedVideoSamples.length * tickStep) / videoTimescale
      };
    } finally {
      while (decodedQueue.length > 0) {
        try { decodedQueue.shift().close(); } catch (_) {}
      }
      try { decoder.close(); } catch (_) {}
      try { encoder.close(); } catch (_) {}
    }
  }

  /**
   * Measure audio track LUFS/Peak fast in pure JS via AudioDecoder without loading FFmpeg WASM.
   */
  async function measureAudioTrackLoudness(rawInput) {
    if (!hasWebCodecsRuntime()) return null;
    const u8 = toU8(rawInput);
    const demuxed = demuxMp4Tracks(u8);
    if (!demuxed.audioTrack || !demuxed.audioTrack.codec) return { hasAudio: false, loudness: null };

    const aTrack = demuxed.audioTrack;
    const decCfg = {
      codec: aTrack.codec,
      sampleRate: aTrack.sampleRate,
      numberOfChannels: aTrack.channels,
      ...(aTrack.description ? { description: aTrack.description } : {})
    };
    const sup = await AudioDecoder.isConfigSupported(decCfg);
    if (!sup || !sup.supported) return null;

    const decoded = [];
    let actualRate = aTrack.sampleRate;
    let actualChannels = aTrack.channels;
    let fatalError = null;
    const decoder = new AudioDecoder({
      output: (audioData) => {
        try {
          actualRate = audioData.sampleRate || actualRate;
          actualChannels = audioData.numberOfChannels || actualChannels;
          decoded.push({ timestampUs: audioData.timestamp, pcm: extractPcmFromAudioData(audioData) });
        } catch (e) {
          fatalError = e;
        } finally {
          audioData.close();
        }
      },
      error: (e) => { fatalError = e; }
    });

    try {
      decoder.configure(sup.config || decCfg);
      for (let i = 0; i < aTrack.samples.length; i++) {
        if (fatalError) throw fatalError;
        if (decoder.decodeQueueSize >= 16) {
          const waitStart = Date.now();
          while (decoder.decodeQueueSize >= 16 && !fatalError) {
            if (Date.now() - waitStart > 10000) throw new Error('AudioDecoder queue timeout');
            await waitCodecDequeue(decoder, 250);
          }
        }
        const s = aTrack.samples[i];
        decoder.decode(new EncodedAudioChunk({
          type: 'key',
          timestamp: s.timestampUs,
          duration: s.durationUs,
          data: u8.subarray(s.offset, s.offset + s.size)
        }));
      }
      await promiseWithTimeout(decoder.flush(), 12000, 'AudioDecoder.flush() timeout');
      if (fatalError) throw fatalError;
    } finally {
      try { decoder.close(); } catch (_) {}
    }

    if (!decoded.length) return { hasAudio: false, loudness: null };
    let totalFrames = 0;
    const trimmed = [];
    for (const ch of decoded) {
      const len = ch.pcm[0].length;
      if (ch.timestampUs < 0) {
        const drop = Math.min(len, Math.round((-ch.timestampUs * actualRate) / 1e6));
        if (len - drop > 0) { trimmed.push(ch.pcm.map((a) => a.subarray(drop))); totalFrames += (len - drop); }
      } else {
        trimmed.push(ch.pcm); totalFrames += len;
      }
    }
    const rawChannels = Array.from({ length: actualChannels }, () => new Float32Array(totalFrames));
    let wp = 0;
    for (const blk of trimmed) {
      const len = blk[0].length;
      for (let c = 0; c < actualChannels; c++) rawChannels[c].set(blk[c] || blk[0], wp);
      wp += len;
    }
    const stereo48 = resampleAndMixToStereo48k(rawChannels, actualRate, 0);
    return { hasAudio: true, loudness: measurePcmLoudness(stereo48, 48000) };
  }

  /**
   * Main WebCodecs fast-path entry for Clean Master Encode & Audio-Only Normalize.
   */
  async function transcodeClean(rawInput, analysis, plan, options = {}, onProgress) {
    const u8 = toU8(rawInput);
    const demuxed = demuxMp4Tracks(u8);
    const preflight = await preflightWebCodecs(demuxed, plan, options);
    if (!preflight.ok) {
      throw new Error(preflight.reason || 'WebCodecs preflight tidak didukung');
    }

    const report = (p) => { if (typeof onProgress === 'function') onProgress(p); };
    const skipLoudnorm = options.targetLufs === 'keep';
    const targetLufs = skipLoudnorm ? -14 : (Number(options.targetLufs) || -14);

    if (plan.action === 'audio-remux') {
      report({ stage: 'clean-audio', percent: 35, detail: 'WebCodecs • Lossless Video + Audio Loudness' });
      const vTrack = demuxed.videoTrack;
      if (vTrack.tag !== 'avc1' && vTrack.tag !== 'avc3') {
        throw new Error('audio-remux WebCodecs membutuhkan stream video H.264');
      }
      const vSamples = vTrack.samples.map((s) => ({
        bytes: u8.subarray(s.offset, s.offset + s.size),
        dtsTicks: s.dtsTicks,
        ptsTicks: s.dtsTicks + s.ctoTicks,
        durationTicks: s.durationTicks,
        isSync: s.isSync
      }));

      let audioResult = { encodedSamples: [], asc: null, inputLoudness: null, outputLoudness: null };
      if (demuxed.audioTrack && preflight.audioDecoderConfig && preflight.audioEncoderConfig) {
        audioResult = await decodeAndNormalizeAudioTrack(
          u8,
          demuxed.audioTrack,
          preflight.audioDecoderConfig,
          preflight.audioEncoderConfig,
          demuxed.videoTrack.durationSec || demuxed.durationSec,
          targetLufs,
          skipLoudnorm,
          report
        );
      }

      report({ stage: 'muxing', percent: 90, detail: 'Menulis MP4 FastStart bersih…' });
      const mp4Bytes = buildCleanMp4FromChunks({
        width: vTrack.width,
        height: vTrack.height,
        videoTimescale: vTrack.timescale,
        videoSamples: vSamples,
        avcC: vTrack.description,
        audioSampleRate: 48000,
        audioChannels: 2,
        audioBitrate: preflight.audioEncoderConfig?.bitrate || 192000,
        audioSpecificConfig: audioResult.asc,
        audioSamples: audioResult.encodedSamples
      });

      return {
        bytes: mp4Bytes,
        usedWebCodecs: true,
        encoderMode: 'lossless-copy',
        inputLoudness: audioResult.inputLoudness,
        outputLoudness: audioResult.outputLoudness
      };
    }

    // Full clean-encode: encode audio first (~0.2s) then stream GPU video
    let audioResult = { encodedSamples: [], asc: null, inputLoudness: null, outputLoudness: null };
    if (demuxed.audioTrack && preflight.audioDecoderConfig && preflight.audioEncoderConfig) {
      report({ stage: 'clean-audio', percent: 29, detail: 'WebCodecs Audio • Memulai…' });
      audioResult = await decodeAndNormalizeAudioTrack(
        u8,
        demuxed.audioTrack,
        preflight.audioDecoderConfig,
        preflight.audioEncoderConfig,
        demuxed.videoTrack.durationSec || demuxed.durationSec,
        targetLufs,
        skipLoudnorm,
        report
      );
    }

    report({
      stage: 'clean-encode',
      percent: 34,
      detail: `WebCodecs ${preflight.isHardwareVideoEncode ? 'GPU' : 'SW'} • ${plan.targetSpecs.width}×${plan.targetSpecs.height} @${plan.targetSpecs.fps}fps`
    });

    const videoResult = await transcodeVideoStream(
      u8,
      demuxed.videoTrack,
      preflight.videoDecoderConfig,
      preflight.videoEncoderConfig,
      analysis,
      plan,
      report
    );

    report({ stage: 'muxing', percent: 91, detail: 'Menulis MP4 FastStart bersih…' });
    const mp4Bytes = buildCleanMp4FromChunks({
      width: plan.targetSpecs.width,
      height: plan.targetSpecs.height,
      videoTimescale: videoResult.videoTimescale,
      videoSamples: videoResult.videoSamples,
      avcC: videoResult.avcC,
      audioSampleRate: 48000,
      audioChannels: 2,
      audioBitrate: preflight.audioEncoderConfig?.bitrate || 192000,
      audioSpecificConfig: audioResult.asc,
      audioSamples: audioResult.encodedSamples
    });

    return {
      bytes: mp4Bytes,
      usedWebCodecs: true,
      encoderMode: preflight.isHardwareVideoEncode ? 'hardware' : 'software',
      codecUsed: preflight.videoEncoderConfig.codec,
      inputLoudness: audioResult.inputLoudness,
      outputLoudness: audioResult.outputLoudness
    };
  }

  return {
    hasWebCodecsRuntime,
    canUseWebCodecs,
    demuxMp4Tracks,
    measurePcmLoudness,
    normalizePcmLoudness,
    measureAudioTrackLoudness,
    buildCleanMp4FromChunks,
    ensureAvcLevelForRate,
    preflightWebCodecs,
    transcodeClean
  };
});
