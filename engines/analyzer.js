/* ZX Engine Module */
((root, factory) => {
  'use strict';
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ADJNAnalyzer = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  'use strict';

  const latin1 = new TextDecoder('latin1');
  const utf8 = new TextDecoder('utf-8', { fatal: false });

  const AAC_SAMPLE_RATES = [
    96000, 88200, 64000, 48000, 44100, 32000,
    24000, 22050, 16000, 12000, 11025, 8000, 7350
  ];

  const AVC_PROFILES = {
    66: 'Baseline',
    77: 'Main',
    88: 'Extended',
    100: 'High',
    110: 'High 10',
    122: 'High 4:2:2',
    244: 'High 4:4:4'
  };

  const HEVC_PROFILES = {
    1: 'Main',
    2: 'Main 10',
    3: 'Main Still Picture',
    4: 'Range Extensions'
  };

  const AAC_OBJECT_TYPES = {
    1: 'AAC Main',
    2: 'AAC-LC',
    3: 'AAC-SSR',
    4: 'AAC-LTP',
    5: 'HE-AAC (SBR)',
    29: 'HE-AACv2 (PS)'
  };

  const COLOR_PRIMARIES = {
    1: 'BT.709',
    4: 'BT.470M',
    5: 'BT.601 PAL',
    6: 'BT.601 NTSC',
    7: 'SMPTE 240M',
    9: 'BT.2020',
    11: 'DCI-P3',
    12: 'Display P3'
  };

  const COLOR_TRC = {
    1: 'BT.709',
    4: 'Gamma 2.2',
    5: 'Gamma 2.8',
    6: 'BT.601',
    7: 'SMPTE 240M',
    8: 'Linear',
    13: 'sRGB',
    14: 'BT.2020 10-bit',
    15: 'BT.2020 12-bit',
    16: 'PQ (SMPTE 2084)',
    18: 'HLG (ARIB B67)'
  };

  const COLOR_MATRIX = {
    0: 'Identity (RGB)',
    1: 'BT.709',
    4: 'FCC',
    5: 'BT.601 PAL',
    6: 'BT.601 NTSC',
    7: 'SMPTE 240M',
    9: 'BT.2020 NCL',
    10: 'BT.2020 CL'
  };

  function toU8(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    throw new Error('Input harus berupa Uint8Array atau ArrayBuffer.');
  }

  function dvOf(u8) {
    return new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  }

  function tagStr(u8, s, e) {
    return latin1.decode(u8.subarray(s, e));
  }

  function parseBoxes(u8, start = 0, end = u8.byteLength, depth = 0) {
    if (depth > 16) return [];
    const dv = dvOf(u8);
    const out = [];
    let p = start;
    while (p + 8 <= end) {
      let size = dv.getUint32(p, false);
      const type = tagStr(u8, p + 4, p + 8);
      let hdr = 8;
      if (size === 1) {
        if (p + 16 > end) break;
        size = Number(dv.getBigUint64(p + 8, false));
        hdr = 16;
      } else if (size === 0) {
        size = end - p;
      }
      if (!Number.isFinite(size) || size < hdr || p + size > end) break;
      out.push({ type, start: p, body: p + hdr, end: p + size, size, hdr });
      p += size;
    }
    return out;
  }

  function findChild(u8, parent, type) {
    if (!parent) return null;
    return parseBoxes(u8, parent.body, parent.end).find(x => x.type === type) || null;
  }

  function findChildren(u8, parent, type) {
    if (!parent) return [];
    return parseBoxes(u8, parent.body, parent.end).filter(x => x.type === type);
  }

  function gcd(a, b) {
    a = Math.abs(Math.round(a));
    b = Math.abs(Math.round(b));
    while (b > 0) {
      const t = b;
      b = a % b;
      a = t;
    }
    return a || 1;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function readTimeHeader(u8, dv, box) {
    if (!box || box.body + 20 > box.end) return null;
    const version = u8[box.body];
    if (version === 0) {
      const ctime = dv.getUint32(box.body + 4, false);
      const mtime = dv.getUint32(box.body + 8, false);
      const timescale = dv.getUint32(box.body + 12, false);
      const duration = dv.getUint32(box.body + 16, false);
      return { version, ctime, mtime, timescale, duration };
    }
    if (version === 1 && box.body + 32 <= box.end) {
      const ctime = Number(dv.getBigUint64(box.body + 4, false));
      const mtime = Number(dv.getBigUint64(box.body + 12, false));
      const timescale = dv.getUint32(box.body + 20, false);
      const duration = Number(dv.getBigUint64(box.body + 24, false));
      return { version, ctime, mtime, timescale, duration };
    }
    return null;
  }

  // Exp-Golomb bit reader for H.264 SPS VUI inspection
  function createBitReader(bytes) {
    let bitPos = 0;
    const totalBits = bytes.length * 8;
    const readBit = () => {
      if (bitPos >= totalBits) return 0;
      const b = (bytes[bitPos >> 3] >> (7 - (bitPos & 7))) & 1;
      bitPos++;
      return b;
    };
    const readBits = (n) => {
      let val = 0;
      for (let i = 0; i < n; i++) val = (val << 1) | readBit();
      return val >>> 0;
    };
    const readUE = () => {
      let zeros = 0;
      while (bitPos < totalBits && readBit() === 0) zeros++;
      if (zeros === 0) return 0;
      return ((1 << zeros) - 1) + readBits(zeros);
    };
    const readSE = () => {
      const u = readUE();
      return (u & 1) ? ((u + 1) >> 1) : -(u >> 1);
    };
    return { readBit, readBits, readUE, readSE, hasMore: () => bitPos < totalBits };
  }

  function removeEmulationPrevention(nal) {
    const out = [];
    for (let i = 0; i < nal.length; i++) {
      if (i + 2 < nal.length && nal[i] === 0 && nal[i + 1] === 0 && nal[i + 2] === 3) {
        out.push(0, 0);
        i += 2;
      } else {
        out.push(nal[i]);
      }
    }
    return new Uint8Array(out);
  }

  function skipScalingList(br, size) {
    let last = 8;
    let next = 8;
    for (let j = 0; j < size; j++) {
      if (next !== 0) {
        const delta = br.readSE();
        next = (last + delta + 256) % 256;
      }
      last = next === 0 ? last : next;
    }
  }

  function parseAvcSps(nalBytes) {
    const out = {
      bitDepth: 8,
      chromaFormatIdc: 1,
      vuiPresent: false,
      fullRangeFlag: null,
      colorPrimaries: null,
      colorTrc: null,
      colorMatrix: null,
      fixedFrameRateFlag: null
    };
    try {
      if (!nalBytes || nalBytes.length < 4) return out;
      const rbsp = removeEmulationPrevention(nalBytes.subarray(1)); // skip NAL header
      if (rbsp.length < 3) return out;
      const profileIdc = rbsp[0];
      const br = createBitReader(rbsp.subarray(3));
      br.readUE(); // seq_parameter_set_id

      if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profileIdc)) {
        const chroma = br.readUE();
        out.chromaFormatIdc = chroma;
        if (chroma === 3) br.readBit(); // separate_colour_plane_flag
        out.bitDepth = br.readUE() + 8; // bit_depth_luma_minus8
        br.readUE(); // bit_depth_chroma_minus8
        br.readBit(); // qpprime_y_zero_transform_bypass_flag
        if (br.readBit()) { // seq_scaling_matrix_present_flag
          const limit = chroma !== 3 ? 8 : 12;
          for (let i = 0; i < limit; i++) {
            if (br.readBit()) skipScalingList(br, i < 6 ? 16 : 64);
          }
        }
      }

      br.readUE(); // log2_max_frame_num_minus4
      const pocType = br.readUE();
      if (pocType === 0) {
        br.readUE();
      } else if (pocType === 1) {
        br.readBit();
        br.readSE();
        br.readSE();
        const n = br.readUE();
        for (let i = 0; i < n && i < 256; i++) br.readSE();
      }
      br.readUE(); // max_num_ref_frames
      br.readBit(); // gaps_in_frame_num_value_allowed_flag
      br.readUE(); // pic_width_in_mbs_minus1
      br.readUE(); // pic_height_in_map_units_minus1
      const frameMbsOnly = br.readBit();
      if (!frameMbsOnly) br.readBit(); // mb_adaptive_frame_field_flag
      br.readBit(); // direct_8x8_inference_flag
      if (br.readBit()) { // frame_cropping_flag
        br.readUE(); br.readUE(); br.readUE(); br.readUE();
      }

      if (br.hasMore() && br.readBit()) { // vui_parameters_present_flag
        out.vuiPresent = true;
        if (br.readBit()) { // aspect_ratio_info_present_flag
          const aspectIdc = br.readBits(8);
          if (aspectIdc === 255) { br.readBits(16); br.readBits(16); }
        }
        if (br.readBit()) br.readBit(); // overscan_info_present_flag
        if (br.readBit()) { // video_signal_type_present_flag
          br.readBits(3); // video_format
          out.fullRangeFlag = br.readBit(); // video_full_range_flag
          if (br.readBit()) { // colour_description_present_flag
            out.colorPrimaries = br.readBits(8);
            out.colorTrc = br.readBits(8);
            out.colorMatrix = br.readBits(8);
          }
        }
        if (br.readBit()) { // chroma_loc_info_present_flag
          br.readUE(); br.readUE();
        }
        if (br.readBit()) { // timing_info_present_flag
          br.readBits(32); // num_units_in_tick
          br.readBits(32); // time_scale
          out.fixedFrameRateFlag = br.readBit();
        }
      }
    } catch (_) {}
    return out;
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
    const end = Math.min(limit, offset + len);
    return { tag, start: offset, end };
  }

  function parseEsds(u8, esdsBox) {
    const out = {
      objectTypeIndication: 0,
      audioObjectType: 0,
      audioObjectLabel: '',
      sampleRate: 0,
      channels: 0,
      maxBitrateBps: 0,
      avgBitrateBps: 0
    };
    if (!esdsBox || esdsBox.body + 4 >= esdsBox.end) return out;
    const dv = dvOf(u8);
    let p = esdsBox.body + 4; // version/flags
    const esDesc = parseDescriptor(u8, p, esdsBox.end);
    if (!esDesc || esDesc.tag !== 0x03 || esDesc.start + 3 > esDesc.end) return out;
    const flags = u8[esDesc.start + 2];
    let cur = esDesc.start + 3;
    if (flags & 0x80) cur += 2; // streamDependenceFlag
    if (flags & 0x40 && cur < esDesc.end) cur += 1 + u8[cur]; // URL_Flag
    if (flags & 0x20) cur += 2; // OCRstreamFlag

    while (cur < esDesc.end) {
      const sub = parseDescriptor(u8, cur, esDesc.end);
      if (!sub) break;
      if (sub.tag === 0x04 && sub.start + 13 <= sub.end) {
        out.objectTypeIndication = u8[sub.start];
        out.maxBitrateBps = dv.getUint32(sub.start + 5, false);
        out.avgBitrateBps = dv.getUint32(sub.start + 9, false);
        let dCur = sub.start + 13;
        while (dCur < sub.end) {
          const dsi = parseDescriptor(u8, dCur, sub.end);
          if (!dsi) break;
          if (dsi.tag === 0x05 && dsi.start + 2 <= dsi.end) {
            const b0 = u8[dsi.start];
            const b1 = u8[dsi.start + 1];
            let aot = b0 >>> 3;
            let srIdx = ((b0 & 0x07) << 1) | (b1 >>> 7);
            let chCfg = (b1 >>> 3) & 0x0f;
            if (aot === 31 && dsi.start + 3 <= dsi.end) {
              aot = 32 + (((b0 & 0x07) << 3) | (b1 >>> 5));
              srIdx = (b1 >>> 1) & 0x0f;
            }
            out.audioObjectType = aot;
            out.audioObjectLabel = AAC_OBJECT_TYPES[aot] || `AAC (Type ${aot})`;
            if (AAC_SAMPLE_RATES[srIdx]) out.sampleRate = AAC_SAMPLE_RATES[srIdx];
            if (chCfg > 0 && chCfg <= 8) out.channels = chCfg === 7 ? 8 : chCfg;
          }
          dCur = dsi.end;
        }
      }
      cur = sub.end;
    }
    return out;
  }

  function extractAmve(u8, entryKids) {
    const amve = entryKids.find(k => k.type === 'amve');
    if (amve && amve.end - amve.body === 8) {
      return u8.slice(amve.body, amve.end);
    }
    const hvcC = entryKids.find(k => k.type === 'hvcC');
    if (hvcC) {
      const marker = [0x4e, 0x01, 0x94, 0x08];
      for (let i = hvcC.body; i <= hvcC.end - 12; i++) {
        if (u8[i] === marker[0] && u8[i + 1] === marker[1] && u8[i + 2] === marker[2] && u8[i + 3] === marker[3]) {
          return u8.slice(i + 4, i + 12);
        }
      }
    }
    return null;
  }

  function mapCodecFamily(tag) {
    const t = String(tag || '').toLowerCase();
    if (t === 'avc1' || t === 'avc3') return 'avc';
    if (t === 'hvc1' || t === 'hev1' || t === 'dvhe' || t === 'dvh1') return 'hevc';
    if (t === 'av01') return 'av1';
    if (t === 'vp09' || t === 'vp08') return t.slice(0, 3);
    if (t.startsWith('ap')) return 'prores';
    if (t === 'mp4v') return 'mpeg4';
    return t || 'unknown';
  }

  function formatFpsFraction(avgFps, totalSamples, ts, dur) {
    if (!Number.isFinite(avgFps) || avgFps <= 0) return { fpsNum: 60000, fpsDen: 1001 };
    if (avgFps >= 59.995) return { fpsNum: 60000, fpsDen: 1001 };
    if (totalSamples > 1 && ts > 0 && dur > 0) {
      const g = gcd(totalSamples * ts, dur);
      return { fpsNum: Math.round((totalSamples * ts) / g), fpsDen: Math.round(dur / g) };
    }
    return { fpsNum: Math.round(avgFps * 1000), fpsDen: 1000 };
  }

  /**
   * Deep pure-JS ISO-BMFF MP4 / MOV inspector.
   */
  function analyzeMp4Container(rawInput, fileMeta = {}) {
    const u8 = toU8(rawInput);
    const dv = dvOf(u8);
    const top = parseBoxes(u8, 0, u8.byteLength);
    const ftyp = top.find(x => x.type === 'ftyp');
    const moov = top.find(x => x.type === 'moov');
    const mdats = top.filter(x => x.type === 'mdat');

    const result = {
      isIsoBmff: !!ftyp || !!moov,
      fileName: fileMeta.fileName || 'video.mp4',
      fileSize: u8.byteLength,
      majorBrand: '',
      compatibleBrands: [],
      fastStart: false,
      fragmented: top.some(x => x.type === 'moof' || x.type === 'sidx' || x.type === 'mfra'),
      hasMoov: !!moov,
      mdatCount: mdats.length,
      durationSec: 0,
      movieTimescale: 0,

      // Video
      hasVideo: false,
      videoTrackCount: 0,
      codecTag: '',
      codecFamily: '',
      codecProfile: '',
      codecLevel: '',
      bitDepth: 8,
      chromaSubsampling: '4:2:0',
      width: 0,
      height: 0,
      displayWidth: 0,
      displayHeight: 0,
      rotation: 0,
      sarNum: 1,
      sarDen: 1,
      compressorName: '',
      videoSampleCount: 0,
      videoBitrateBps: 0,
      videoBitrateKbps: 0,
      bitsPerPixelFrame: 0,

      // FPS & Timing
      avgFps: 0,
      minFps: 0,
      maxFps: 0,
      fpsNum: 60000,
      fpsDen: 1001,
      isVfr: false,
      hasEditList: false,

      // Color & HDR
      hasColrBox: false,
      colrType: '',
      colorPrimaries: 0,
      colorPrimariesLabel: 'Unspecified',
      colorTrc: 0,
      colorTrcLabel: 'Unspecified',
      colorSpace: 0,
      colorSpaceLabel: 'Unspecified',
      colorRange: 'unspecified', // 'limited' | 'full' | 'unspecified'
      hdrMode: 'sdr', // 'sdr' | 'hlg' | 'pq' | 'hdr10+' | 'dolby-vision' | 'main10'
      dolbyVision: false,
      hdr10Plus: false,
      amveBytes: null,

      // GOP
      hasStss: false,
      allKeyframes: false,
      keyframeCount: 0,
      gopMinFrames: 0,
      gopMaxFrames: 0,
      gopAvgFrames: 0,
      gopMaxSec: 0,
      gopAvgSec: 0,
      hasBFrames: false,
      hasNegativeCts: false,
      hasPartialSync: false,
      openGopLikely: false,

      // Audio
      hasAudio: false,
      audioTrackCount: 0,
      audioCodecTag: '',
      audioCodecLabel: '',
      audioSampleRate: 0,
      audioChannels: 0,
      audioBitrateBps: 0,
      audioBitrateKbps: 0,
      audioDurationSec: 0,
      avDriftMs: 0,

      // Hygiene & Loudness (loudness filled later by FFmpeg pass if run)
      hasUdta: false,
      hasMetaBox: false,
      hasNonZeroTimestamps: false,
      dirtyMetadataReasons: [],
      loudness: null
    };

    if (ftyp && ftyp.body + 8 <= ftyp.end) {
      result.majorBrand = tagStr(u8, ftyp.body, ftyp.body + 4).trim();
      for (let p = ftyp.body + 8; p + 4 <= ftyp.end; p += 4) {
        const b = tagStr(u8, p, p + 4).trim();
        if (b) result.compatibleBrands.push(b);
      }
    }

    if (moov && mdats.length > 0) {
      result.fastStart = moov.start < mdats[0].start;
    }

    if (!moov) return result;

    const moovKids = parseBoxes(u8, moov.body, moov.end);
    result.hasUdta = moovKids.some(k => k.type === 'udta') || top.some(k => k.type === 'udta');
    result.hasMetaBox = moovKids.some(k => k.type === 'meta') || top.some(k => k.type === 'meta');

    const mvhd = moovKids.find(k => k.type === 'mvhd');
    const mvhdTime = readTimeHeader(u8, dv, mvhd);
    if (mvhdTime) {
      result.movieTimescale = mvhdTime.timescale;
      if (mvhdTime.ctime > 0 || mvhdTime.mtime > 0) result.hasNonZeroTimestamps = true;
      if (mvhdTime.timescale > 0 && mvhdTime.duration > 0 && mvhdTime.duration < 1e15) {
        result.durationSec = mvhdTime.duration / mvhdTime.timescale;
      }
    }

    for (const trak of moovKids.filter(k => k.type === 'trak')) {
      const mdia = findChild(u8, trak, 'mdia');
      const hdlr = findChild(u8, mdia, 'hdlr');
      if (!hdlr || hdlr.body + 12 > hdlr.end) continue;
      const handlerType = tagStr(u8, hdlr.body + 8, hdlr.body + 12);

      if (handlerType === 'vide') {
        result.videoTrackCount++;
        if (result.hasVideo) continue; // Inspect primary video track
        result.hasVideo = true;

        const edts = findChild(u8, trak, 'edts');
        if (edts && findChild(u8, edts, 'elst')) result.hasEditList = true;

        const tkhd = findChild(u8, trak, 'tkhd');
        if (tkhd && tkhd.end - tkhd.body >= 84) {
          const tv = u8[tkhd.body];
          if (tv === 0) {
            if (dv.getUint32(tkhd.body + 4, false) > 0 || dv.getUint32(tkhd.body + 8, false) > 0) {
              result.hasNonZeroTimestamps = true;
            }
          } else if (tv === 1 && tkhd.body + 20 <= tkhd.end) {
            if (Number(dv.getBigUint64(tkhd.body + 4, false)) > 0 || Number(dv.getBigUint64(tkhd.body + 12, false)) > 0) {
              result.hasNonZeroTimestamps = true;
            }
          }
          const wFixed = dv.getUint32(tkhd.end - 8, false);
          const hFixed = dv.getUint32(tkhd.end - 4, false);
          const tw = Math.round(wFixed / 65536);
          const th = Math.round(hFixed / 65536);
          if (tw > 0 && th > 0) {
            result.width = tw;
            result.height = th;
          }
          const a = dv.getInt32(tkhd.end - 44, false) / 65536;
          const b = dv.getInt32(tkhd.end - 40, false) / 65536;
          let angle = Math.round((Math.atan2(b, a) * 180) / Math.PI);
          if (angle < 0) angle += 360;
          if ([90, 180, 270].includes(angle)) result.rotation = angle;
        }

        const mdhd = findChild(u8, mdia, 'mdhd');
        const mdhdTime = readTimeHeader(u8, dv, mdhd);
        if (mdhdTime && (mdhdTime.ctime > 0 || mdhdTime.mtime > 0)) {
          result.hasNonZeroTimestamps = true;
        }
        const vTs = mdhdTime?.timescale || 0;
        const vDurTicks = mdhdTime?.duration || 0;
        const vDurSec = (vTs > 0 && vDurTicks > 0 && vDurTicks < 1e15) ? (vDurTicks / vTs) : result.durationSec;
        if (vDurSec > 0) result.durationSec = vDurSec;

        const minf = findChild(u8, mdia, 'minf');
        const stbl = findChild(u8, minf, 'stbl');
        if (!stbl) continue;

        // Visual Sample Entry (stsd)
        const stsd = findChild(u8, stbl, 'stsd');
        const entry = stsd && stsd.body + 8 <= stsd.end ? parseBoxes(u8, stsd.body + 8, stsd.end)[0] : null;
        let spsParsed = null;

        if (entry && entry.body + 78 <= entry.end) {
          result.codecTag = entry.type;
          result.codecFamily = mapCodecFamily(entry.type);

          const ew = dv.getUint16(entry.body + 24, false);
          const eh = dv.getUint16(entry.body + 26, false);
          if (ew > 0 && eh > 0) {
            result.width = ew;
            result.height = eh;
          }

          const compLen = clamp(u8[entry.body + 42], 0, 31);
          if (compLen > 0) {
            result.compressorName = utf8.decode(u8.subarray(entry.body + 43, entry.body + 43 + compLen)).replace(/\0/g, '').trim();
          }

          const entryKids = parseBoxes(u8, entry.body + 78, entry.end);
          result.amveBytes = extractAmve(u8, entryKids);

          const pasp = entryKids.find(k => k.type === 'pasp');
          if (pasp && pasp.body + 8 <= pasp.end) {
            const hn = dv.getUint32(pasp.body, false);
            const vn = dv.getUint32(pasp.body + 4, false);
            if (hn > 0 && vn > 0) {
              const g = gcd(hn, vn);
              result.sarNum = hn / g;
              result.sarDen = vn / g;
            }
          }

          if (entryKids.some(k => k.type === 'dvvC' || k.type === 'dvcC')) {
            result.dolbyVision = true;
          }

          const avcC = entryKids.find(k => k.type === 'avcC');
          if (avcC && avcC.body + 7 <= avcC.end) {
            const profileIdc = u8[avcC.body + 1];
            const levelIdc = u8[avcC.body + 3];
            result.codecProfile = AVC_PROFILES[profileIdc] || `Profile ${profileIdc}`;
            result.codecLevel = (levelIdc / 10).toFixed(1);
            const numSps = u8[avcC.body + 5] & 0x1f;
            if (numSps >= 1 && avcC.body + 8 <= avcC.end) {
              const spsLen = dv.getUint16(avcC.body + 6, false);
              if (spsLen > 0 && avcC.body + 8 + spsLen <= avcC.end) {
                spsParsed = parseAvcSps(u8.subarray(avcC.body + 8, avcC.body + 8 + spsLen));
                result.bitDepth = spsParsed.bitDepth || 8;
                result.chromaSubsampling = spsParsed.chromaFormatIdc === 2 ? '4:2:2' : spsParsed.chromaFormatIdc === 3 ? '4:4:4' : '4:2:0';
              }
            }
          }

          const hvcC = entryKids.find(k => k.type === 'hvcC');
          if (hvcC && hvcC.body + 22 <= hvcC.end) {
            const pIdc = u8[hvcC.body + 1] & 0x1f;
            const lvl = u8[hvcC.body + 12];
            const chroma = u8[hvcC.body + 16] & 0x03;
            const bitLuma = (u8[hvcC.body + 17] & 0x07) + 8;
            result.codecProfile = HEVC_PROFILES[pIdc] || `Profile ${pIdc}`;
            result.codecLevel = (lvl / 30).toFixed(1);
            result.bitDepth = bitLuma;
            result.chromaSubsampling = chroma === 2 ? '4:2:2' : chroma === 3 ? '4:4:4' : '4:2:0';
            // HDR10+ SEI marker scan inside hvcC if any
            for (let i = hvcC.body; i <= hvcC.end - 6; i++) {
              if (u8[i] === 0xb5 && u8[i + 1] === 0x00 && u8[i + 2] === 0x3c && u8[i + 3] === 0x00 && u8[i + 4] === 0x01 && u8[i + 5] === 0x04) {
                result.hdr10Plus = true;
                break;
              }
            }
          }

          const av1C = entryKids.find(k => k.type === 'av1C');
          if (av1C && av1C.body + 4 <= av1C.end) {
            const seqProfile = (u8[av1C.body + 1] >> 5) & 0x07;
            const seqLevel = u8[av1C.body + 1] & 0x1f;
            const highBit = (u8[av1C.body + 2] >> 6) & 1;
            const twelveBit = (u8[av1C.body + 2] >> 5) & 1;
            result.codecProfile = seqProfile === 0 ? 'Main' : seqProfile === 1 ? 'High' : 'Professional';
            result.codecLevel = `${2 + (seqLevel >> 2)}.${seqLevel & 3}`;
            result.bitDepth = twelveBit ? 12 : (highBit ? 10 : 8);
          }

          // Color box (`colr`) + SPS VUI fallback
          const colr = entryKids.find(k => k.type === 'colr');
          if (colr && colr.body + 4 <= colr.end) {
            const colrType = tagStr(u8, colr.body, colr.body + 4);
            if ((colrType === 'nclx' && colr.body + 11 <= colr.end) || (colrType === 'nclc' && colr.body + 10 <= colr.end)) {
              result.hasColrBox = true;
              result.colrType = colrType;
              result.colorPrimaries = dv.getUint16(colr.body + 4, false);
              result.colorTrc = dv.getUint16(colr.body + 6, false);
              result.colorSpace = dv.getUint16(colr.body + 8, false);
              if (colrType === 'nclx') {
                result.colorRange = ((u8[colr.body + 10] >> 7) & 1) ? 'full' : 'limited';
              } else {
                result.colorRange = 'limited';
              }
            }
          }
        }

        // Supplement color info from H.264 SPS VUI when colr box is missing or partial
        if (spsParsed && spsParsed.vuiPresent) {
          if (!result.hasColrBox) {
            if (spsParsed.colorPrimaries !== null) result.colorPrimaries = spsParsed.colorPrimaries;
            if (spsParsed.colorTrc !== null) result.colorTrc = spsParsed.colorTrc;
            if (spsParsed.colorMatrix !== null) result.colorSpace = spsParsed.colorMatrix;
            if (spsParsed.fullRangeFlag !== null) {
              result.colorRange = spsParsed.fullRangeFlag === 1 ? 'full' : 'limited';
            }
          } else if (result.colorRange === 'unspecified' && spsParsed.fullRangeFlag !== null) {
            result.colorRange = spsParsed.fullRangeFlag === 1 ? 'full' : 'limited';
          }
        }

        result.colorPrimariesLabel = COLOR_PRIMARIES[result.colorPrimaries] || (result.colorPrimaries ? `Code ${result.colorPrimaries}` : 'Unspecified');
        result.colorTrcLabel = COLOR_TRC[result.colorTrc] || (result.colorTrc ? `Code ${result.colorTrc}` : 'Unspecified');
        result.colorSpaceLabel = COLOR_MATRIX[result.colorSpace] || (result.colorSpace ? `Code ${result.colorSpace}` : 'Unspecified');

        if (result.dolbyVision) result.hdrMode = 'dolby-vision';
        else if (result.hdr10Plus) result.hdrMode = 'hdr10+';
        else if (result.colorTrc === 18) result.hdrMode = 'hlg';
        else if (result.colorTrc === 16) result.hdrMode = 'pq';
        else if (result.bitDepth >= 10) result.hdrMode = 'main10';
        else result.hdrMode = 'sdr';

        const rotated = result.rotation === 90 || result.rotation === 270;
        result.displayWidth = rotated ? result.height : result.width;
        result.displayHeight = rotated ? result.width : result.height;

        // Sample sizes (`stsz`) -> bitrate & frame count
        const stsz = findChild(u8, stbl, 'stsz');
        let totalVideoBytes = 0;
        if (stsz && stsz.body + 12 <= stsz.end) {
          const uni = dv.getUint32(stsz.body + 4, false);
          const cnt = dv.getUint32(stsz.body + 8, false);
          result.videoSampleCount = cnt;
          if (uni > 0) {
            totalVideoBytes = uni * cnt;
          } else {
            for (let i = 0; i < cnt && stsz.body + 12 + (i + 1) * 4 <= stsz.end; i++) {
              totalVideoBytes += dv.getUint32(stsz.body + 12 + i * 4, false);
            }
          }
          if (totalVideoBytes > 0 && vDurSec > 0) {
            result.videoBitrateBps = Math.round((totalVideoBytes * 8) / vDurSec);
            result.videoBitrateKbps = Math.round(result.videoBitrateBps / 1000);
          }
        }

        // Frame timing (`stts`) -> avg/min/max FPS & CFR vs VFR
        const stts = findChild(u8, stbl, 'stts');
        if (stts && stts.body + 8 <= stts.end && vTs > 0) {
          const entryCount = dv.getUint32(stts.body + 4, false);
          let sumSamples = 0;
          let sumTicks = 0;
          let minDelta = Infinity;
          let maxDelta = 0;
          const distinctDeltas = new Set();

          for (let i = 0; i < entryCount && stts.body + 8 + (i + 1) * 8 <= stts.end; i++) {
            const sc = dv.getUint32(stts.body + 8 + i * 8, false);
            const sd = dv.getUint32(stts.body + 12 + i * 8, false);
            if (sc > 0 && sd > 0) {
              sumSamples += sc;
              sumTicks += sc * sd;
              if (sd < minDelta) minDelta = sd;
              if (sd > maxDelta) maxDelta = sd;
              distinctDeltas.add(sd);
            }
          }

          if (sumSamples > 0 && sumTicks > 0) {
            result.avgFps = (sumSamples * vTs) / sumTicks;
            result.maxFps = minDelta > 0 && minDelta < Infinity ? (vTs / minDelta) : result.avgFps;
            result.minFps = maxDelta > 0 ? (vTs / maxDelta) : result.avgFps;
            const spreadRatio = minDelta > 0 && minDelta < Infinity ? (maxDelta - minDelta) / minDelta : 0;
            // Ignore tiny 1-2 tick NTSC rounding jitter (e.g. 1001 vs 1002 in 60000 timescale)
            result.isVfr = distinctDeltas.size > 1 && spreadRatio > 0.025 && (maxDelta - minDelta) > 2;
            const frac = formatFpsFraction(result.avgFps, sumSamples, vTs, sumTicks);
            result.fpsNum = frac.fpsNum;
            result.fpsDen = frac.fpsDen;
          }
        } else if (result.videoSampleCount > 1 && vTs > 0 && vDurTicks > 0) {
          result.avgFps = (result.videoSampleCount * vTs) / vDurTicks;
          result.minFps = result.avgFps;
          result.maxFps = result.avgFps;
          const frac = formatFpsFraction(result.avgFps, result.videoSampleCount, vTs, vDurTicks);
          result.fpsNum = frac.fpsNum;
          result.fpsDen = frac.fpsDen;
        }

        if (result.width > 0 && result.height > 0 && result.avgFps > 0 && result.videoBitrateBps > 0) {
          result.bitsPerPixelFrame = Number((result.videoBitrateBps / (result.width * result.height * result.avgFps)).toFixed(4));
        }

        // GOP analysis (`stss` + `ctts` + `stps`)
        const ctts = findChild(u8, stbl, 'ctts');
        if (ctts && ctts.body + 8 <= ctts.end) {
          const cVer = u8[ctts.body];
          const cCount = dv.getUint32(ctts.body + 4, false);
          let hasNonZero = false;
          let hasNeg = false;
          for (let i = 0; i < cCount && ctts.body + 8 + (i + 1) * 8 <= ctts.end; i++) {
            const offVal = cVer === 1
              ? dv.getInt32(ctts.body + 12 + i * 8, false)
              : dv.getUint32(ctts.body + 12 + i * 8, false);
            if (offVal !== 0) hasNonZero = true;
            if (cVer === 1 && offVal < 0) hasNeg = true;
          }
          result.hasBFrames = hasNonZero;
          result.hasNegativeCts = hasNeg;
        }

        const stps = findChild(u8, stbl, 'stps');
        if (stps) {
          result.hasPartialSync = true;
          result.openGopLikely = true;
        }
        if (result.hasNegativeCts) {
          result.openGopLikely = true;
        }

        const stss = findChild(u8, stbl, 'stss');
        const totalFrames = result.videoSampleCount || 0;
        if (!stss) {
          // Per ISO 14496-12, absent stss means every frame is a sync sample (All-I)
          if (totalFrames > 0) {
            result.hasStss = false;
            result.allKeyframes = true;
            result.keyframeCount = totalFrames;
            result.gopMinFrames = 1;
            result.gopMaxFrames = 1;
            result.gopAvgFrames = 1;
            if (result.avgFps > 0) {
              result.gopMinSec = 1 / result.avgFps;
              result.gopMaxSec = 1 / result.avgFps;
              result.gopAvgSec = 1 / result.avgFps;
            }
          }
        } else if (stss.body + 8 <= stss.end) {
          result.hasStss = true;
          const kCount = dv.getUint32(stss.body + 4, false);
          result.keyframeCount = kCount;
          if (kCount > 0) {
            const indices = [];
            for (let i = 0; i < kCount && stss.body + 8 + (i + 1) * 4 <= stss.end; i++) {
              indices.push(dv.getUint32(stss.body + 8 + i * 4, false));
            }
            const gops = [];
            for (let i = 1; i < indices.length; i++) {
              const span = indices[i] - indices[i - 1];
              if (span > 0) gops.push(span);
            }
            if (totalFrames > 0 && indices.length > 0) {
              const tailSpan = totalFrames - indices[indices.length - 1] + 1;
              if (tailSpan > 0 && (gops.length === 0 || tailSpan > Math.max(...gops))) {
                gops.push(tailSpan);
              }
            }
            if (gops.length > 0) {
              result.gopMinFrames = Math.min(...gops);
              result.gopMaxFrames = Math.max(...gops);
              result.gopAvgFrames = Math.round(gops.reduce((a, b) => a + b, 0) / gops.length);
            } else if (totalFrames > 0) {
              result.gopMinFrames = totalFrames;
              result.gopMaxFrames = totalFrames;
              result.gopAvgFrames = totalFrames;
            }
            if (result.avgFps > 0) {
              result.gopMaxSec = Number((result.gopMaxFrames / result.avgFps).toFixed(2));
              result.gopAvgSec = Number((result.gopAvgFrames / result.avgFps).toFixed(2));
            }
          }
        }
      } else if (handlerType === 'soun') {
        result.audioTrackCount++;
        if (result.hasAudio) continue;
        result.hasAudio = true;

        const mdhd = findChild(u8, mdia, 'mdhd');
        const mdhdTime = readTimeHeader(u8, dv, mdhd);
        if (mdhdTime && mdhdTime.timescale > 0 && mdhdTime.duration > 0) {
          result.audioDurationSec = mdhdTime.duration / mdhdTime.timescale;
        }

        const minf = findChild(u8, mdia, 'minf');
        const stbl = findChild(u8, minf, 'stbl');
        if (!stbl) continue;

        const stsd = findChild(u8, stbl, 'stsd');
        const entry = stsd && stsd.body + 8 <= stsd.end ? parseBoxes(u8, stsd.body + 8, stsd.end)[0] : null;
        if (entry && entry.body + 28 <= entry.end) {
          result.audioCodecTag = entry.type;
          const version = dv.getUint16(entry.body + 8, false);
          result.audioChannels = dv.getUint16(entry.body + 16, false);
          result.audioSampleRate = dv.getUint32(entry.body + 24, false) >>> 16;

          const extraOff = version === 1 ? 44 : version === 2 ? 64 : 28;
          const kidsStart = Math.min(entry.end, entry.body + extraOff);
          const kids = parseBoxes(u8, kidsStart, entry.end);
          let esds = kids.find(k => k.type === 'esds');
          if (!esds) {
            const wave = kids.find(k => k.type === 'wave');
            if (wave) esds = findChild(u8, wave, 'esds');
          }
          if (esds) {
            const parsedEsds = parseEsds(u8, esds);
            if (parsedEsds.audioObjectLabel) result.audioCodecLabel = parsedEsds.audioObjectLabel;
            if (parsedEsds.sampleRate > 0) result.audioSampleRate = parsedEsds.sampleRate;
            if (parsedEsds.channels > 0) result.audioChannels = parsedEsds.channels;
            if (parsedEsds.avgBitrateBps > 0) result.audioBitrateBps = parsedEsds.avgBitrateBps;
          }
          if (!result.audioCodecLabel) {
            result.audioCodecLabel = result.audioCodecTag === 'mp4a' ? 'AAC' : result.audioCodecTag.toUpperCase();
          }
        }

        const stsz = findChild(u8, stbl, 'stsz');
        if (stsz && stsz.body + 12 <= stsz.end) {
          const uni = dv.getUint32(stsz.body + 4, false);
          const cnt = dv.getUint32(stsz.body + 8, false);
          let totalAudioBytes = 0;
          if (uni > 0) {
            totalAudioBytes = uni * cnt;
          } else {
            for (let i = 0; i < cnt && stsz.body + 12 + (i + 1) * 4 <= stsz.end; i++) {
              totalAudioBytes += dv.getUint32(stsz.body + 12 + i * 4, false);
            }
          }
          const aDur = result.audioDurationSec || result.durationSec;
          if (totalAudioBytes > 0 && aDur > 0) {
            result.audioBitrateBps = Math.round((totalAudioBytes * 8) / aDur);
          }
        }
        if (result.audioBitrateBps > 0) {
          result.audioBitrateKbps = Math.round(result.audioBitrateBps / 1000);
        }
      }
    }

    if (result.hasAudio && result.durationSec > 0 && result.audioDurationSec > 0) {
      result.avDriftMs = Math.round((result.audioDurationSec - result.durationSec) * 1000);
    }

    if (!result.videoBitrateBps && result.durationSec > 0 && u8.byteLength > 0) {
      result.videoBitrateBps = Math.round((u8.byteLength * 0.94 * 8) / result.durationSec);
      result.videoBitrateKbps = Math.round(result.videoBitrateBps / 1000);
    }

    // Dirty metadata audit
    if (result.hasUdta) result.dirtyMetadataReasons.push('udta atom present');
    if (result.hasMetaBox) result.dirtyMetadataReasons.push('meta atom present');
    if (result.compressorName) result.dirtyMetadataReasons.push(`compressorname="${result.compressorName}"`);
    if (result.hasNonZeroTimestamps) result.dirtyMetadataReasons.push('non-zero creation/mod timestamps');
    if (result.audioTrackCount > 1) result.dirtyMetadataReasons.push(`${result.audioTrackCount} audio tracks`);

    return result;
  }

  /**
   * Merge FFmpeg loudnorm JSON measurement into analysis object.
   */
  function attachLoudnessStats(analysis, loudnormJson) {
    if (!analysis || !loudnormJson) return analysis;
    const rawI = String(loudnormJson.input_i ?? '');
    const integratedLufs = Number(loudnormJson.input_i);
    const truePeakDbtp = Number(loudnormJson.input_tp);
    const lraLu = Number(loudnormJson.input_lra);
    const thresholdLufs = Number(loudnormJson.input_thresh);
    const targetOffsetDb = Number(loudnormJson.target_offset);

    if (rawI === '-inf' || !Number.isFinite(integratedLufs)) {
      analysis.loudness = {
        integratedLufs: null,
        truePeakDbtp: null,
        lraLu: null,
        thresholdLufs: null,
        targetOffsetDb: 0,
        normalizationType: 'silent',
        clippingRisk: false,
        isSilent: true,
        status: 'silent'
      };
      return analysis;
    }

    let status = 'ideal';
    if (Number.isFinite(truePeakDbtp) && truePeakDbtp > -0.8) {
      status = 'clipping';
    } else if (integratedLufs > -11.5) {
      status = 'too-loud';
    } else if (integratedLufs < -17.5) {
      status = 'too-quiet';
    }

    analysis.loudness = {
      integratedLufs: Number(integratedLufs.toFixed(2)),
      truePeakDbtp: Number.isFinite(truePeakDbtp) ? Number(truePeakDbtp.toFixed(2)) : null,
      lraLu: Number.isFinite(lraLu) ? Number(lraLu.toFixed(2)) : null,
      thresholdLufs: Number.isFinite(thresholdLufs) ? Number(thresholdLufs.toFixed(2)) : null,
      targetOffsetDb: Number.isFinite(targetOffsetDb) ? Number(targetOffsetDb.toFixed(2)) : 0,
      normalizationType: loudnormJson.normalization_type || 'dynamic',
      clippingRisk: Number.isFinite(truePeakDbtp) && truePeakDbtp > -1.0,
      isSilent: false,
      status
    };
    return analysis;
  }

  /**
   * Pick clean CFR target rate <= 60fps without absurd frame duplication.
   */
  function pickCleanTargetFps(avgFps) {
    const fps = Number(avgFps || 0);
    if (!Number.isFinite(fps) || fps <= 0) return { num: 30, den: 1, expr: '30', numeric: 30 };
    if (fps >= 57) return { num: 60, den: 1, expr: '60', numeric: 60 };
    if (fps >= 47 && fps < 53) return { num: 50, den: 1, expr: '50', numeric: 50 };
    if (fps >= 28.5 && fps < 35) return { num: 30, den: 1, expr: '30', numeric: 30 };
    if (fps >= 24.5 && fps < 26) return { num: 25, den: 1, expr: '25', numeric: 25 };
    if (fps >= 23 && fps < 24.5) return { num: 24, den: 1, expr: '24', numeric: 24 };
    const rounded = clamp(Math.round(fps), 15, 60);
    return { num: rounded, den: 1, expr: String(rounded), numeric: rounded };
  }

  function computeCleanVideoDimensions(width, height, maxShortSide = 1080) {
    const w = Math.max(2, Math.round(Number(width || 0)));
    const h = Math.max(2, Math.round(Number(height || 0)));
    if (!w || !h) return { width: 1080, height: 1920, scaled: false };
    const shortSide = Math.min(w, h);
    if (shortSide <= maxShortSide) {
      return {
        width: Math.floor(w / 2) * 2,
        height: Math.floor(h / 2) * 2,
        scaled: (w % 2 !== 0) || (h % 2 !== 0)
      };
    }
    const scale = maxShortSide / shortSide;
    const nw = Math.max(2, Math.floor((w * scale) / 2) * 2);
    const nh = Math.max(2, Math.floor((h * scale) / 2) * 2);
    return { width: nw, height: nh, scaled: true };
  }

  function computeVbvTier(outWidth, outHeight, targetFps, qualityBias = 'high') {
    const shortSide = Math.min(outWidth, outHeight);
    const isHighFps = targetFps >= 48;
    let crf = 18;
    if (qualityBias === 'crisp') crf = 16;
    else if (qualityBias === 'compact') crf = 20;

    let maxrateK;
    if (shortSide >= 1000) {
      maxrateK = isHighFps ? 16000 : 12000;
    } else if (shortSide >= 700) {
      maxrateK = isHighFps ? 10000 : 8000;
    } else {
      maxrateK = isHighFps ? 7000 : 5500;
    }
    if (qualityBias === 'crisp') maxrateK = Math.round(maxrateK * 1.25);
    if (qualityBias === 'compact') maxrateK = Math.round(maxrateK * 0.8);
    const bufsizeK = Math.round(maxrateK * 1.5);
    return { crf, maxrateK, bufsizeK };
  }

  /**
   * Evaluate 540p/720p/1080p re-compression resilience & produce Smart Adaptive Plan.
   */
  function evaluateResilienceAndPlan(analysis, options = {}) {
    const maxShortSide = Number(options.maxShortSide) || 1080;
    const targetLufs = options.targetLufs !== undefined ? Number(options.targetLufs) : -14;
    const forceMode = options.mode || 'auto'; // 'auto' | 'clean-encode' | 'fast-remux'
    const qualityBias = options.qualityBias || 'high'; // 'high' | 'crisp' | 'compact'
    const presetSpeed = options.presetSpeed || 'fast'; // 'veryfast' | 'fast' | 'medium'

    const checks = [];
    let score = 100;
    let needsVideoEncode = false;
    let needsAudioEncode = false;
    let needsContainerFix = false;
    const encodeReasons = [];
    const audioReasons = [];
    const containerReasons = [];

    const addCheck = (id, category, label, status, detail, penalty = 0) => {
      score = Math.max(0, score - penalty);
      checks.push({ id, category, label, status, detail, penalty });
    };

    if (!analysis || !analysis.isIsoBmff || !analysis.hasVideo) {
      const outFps = pickCleanTargetFps(analysis?.avgFps || 30);
      const vbv = computeVbvTier(1080, 1920, outFps.numeric, qualityBias);
      const gopFrames = clamp(Math.round(outFps.numeric * 2), 48, 120);
      const minKeyint = clamp(Math.round(outFps.numeric), 24, 60);
      return {
        score: 0,
        grade: 'D',
        readyForRecompression: false,
        action: 'clean-encode',
        actionLabel: 'Clean Master Re-Encode (Non-MP4 / Dynamic Scale ≤ 1080p)',
        needsVideoEncode: true,
        needsAudioEncode: true,
        needsContainerFix: true,
        checks: [{ id: 'container', category: 'Container', label: 'Format Container', status: 'fail', detail: 'Bukan MP4 ISO-BMFF standar yang lengkap — akan dikonversi ke MP4 bersih', penalty: 100 }],
        encodeReasons: ['Container bukan MP4 ISO-BMFF standar; dikonversi ke H.264 High + AAC-LC BT.709 TV'],
        audioReasons: ['Audio dinormalisasi ke AAC-LC 48kHz Stereo (-14 LUFS)'],
        containerReasons: ['Dikemas ulang ke MP4 FastStart non-fragmented'],
        targetSpecs: {
          width: 0,
          height: 0,
          dynamicMaxShortSide: maxShortSide,
          fps: outFps.numeric,
          fpsExpr: outFps.expr,
          gopFrames,
          minKeyint,
          crf: vbv.crf,
          maxrateK: vbv.maxrateK,
          bufsizeK: vbv.bufsizeK,
          preset: presetSpeed,
          targetLufs,
          audioBitrateK: 192
        }
      };
    }

    // 1. Codec & Bit Depth
    const isCleanH264 = analysis.codecFamily === 'avc' && analysis.bitDepth === 8 && analysis.chromaSubsampling === '4:2:0';
    if (isCleanH264) {
      addCheck('codec', 'Video', 'Codec & Bit Depth', 'pass',
        `${analysis.codecTag.toUpperCase()} (${analysis.codecProfile || 'H.264'} L${analysis.codecLevel || '?'}) • 8-bit 4:2:0`, 0);
    } else {
      needsVideoEncode = true;
      encodeReasons.push(`Codec ${analysis.codecTag || analysis.codecFamily} (${analysis.bitDepth}-bit ${analysis.chromaSubsampling}) dinormalisasi ke H.264 High 8-bit yuv420p`);
      addCheck('codec', 'Video', 'Codec & Bit Depth', 'warn',
        `${(analysis.codecTag || analysis.codecFamily || 'Unknown').toUpperCase()} ${analysis.bitDepth}-bit ${analysis.chromaSubsampling} — berisiko decode/color drift saat re-encode 540p/720p`, 12);
    }

    // 2. Resolution & Mod-2 alignment
    const shortSide = Math.min(analysis.displayWidth || analysis.width, analysis.displayHeight || analysis.height);
    const oddDim = (analysis.width % 2 !== 0) || (analysis.height % 2 !== 0);
    if (shortSide > maxShortSide || oddDim || analysis.rotation !== 0) {
      needsVideoEncode = true;
      if (shortSide > maxShortSide) {
        encodeReasons.push(`Resolusi ${analysis.displayWidth}×${analysis.displayHeight} (> ${maxShortSide}p short side) di-downscale bersih dengan Lanczos`);
      }
      if (analysis.rotation !== 0) {
        encodeReasons.push(`Display rotation ${analysis.rotation}° di-bake permanen ke orientasi piksel bersih`);
      }
      if (oddDim) encodeReasons.push('Dimensi ganjil dirapikan ke kelipatan 2 (mod-2)');
      addCheck('resolution', 'Video', 'Resolusi & Orientasi', 'warn',
        `${analysis.displayWidth || analysis.width}×${analysis.displayHeight || analysis.height}${analysis.rotation ? ` (rot ${analysis.rotation}°)` : ''} — di atas target ${maxShortSide}p atau perlu bake orientasi`, 10);
    } else {
      addCheck('resolution', 'Video', 'Resolusi & Orientasi', 'pass',
        `${analysis.width}×${analysis.height} • aman untuk ladder 540p/720p/1080p`, 0);
    }

    // 3. FPS & Timing (CFR vs VFR)
    if (analysis.isVfr || analysis.avgFps > 60.05 || analysis.avgFps <= 0) {
      needsVideoEncode = true;
      if (analysis.isVfr) encodeReasons.push(`VFR terdeteksi (${analysis.minFps.toFixed(1)}–${analysis.maxFps.toFixed(1)} FPS) — distabilkan ke CFR`);
      if (analysis.avgFps > 60.05) encodeReasons.push(`FPS tinggi (${analysis.avgFps.toFixed(1)} FPS) dinormalisasi ke CFR 60 FPS`);
      addCheck('fps', 'Timing', 'FPS & CFR Stability', 'fail',
        `${analysis.avgFps ? analysis.avgFps.toFixed(2) : '?'} FPS (${analysis.isVfr ? `VFR ${analysis.minFps.toFixed(1)}–${analysis.maxFps.toFixed(1)}` : 'di atas 60 FPS'}) — memicu stutter saat re-kompresi`, 15);
    } else {
      addCheck('fps', 'Timing', 'FPS & CFR Stability', 'pass',
        `${analysis.avgFps.toFixed(2)} FPS • Constant Frame Rate (CFR)`, 0);
    }

    // 4. Color Space & Range (TV vs Full/Unspecified/HDR)
    const colorBt709 = analysis.colorPrimaries === 1 && analysis.colorTrc === 1 && analysis.colorSpace === 1;
    const rangeTv = analysis.colorRange === 'limited';
    if (analysis.hdrMode !== 'sdr') {
      needsVideoEncode = true;
      encodeReasons.push(`Sinyal ${analysis.hdrMode.toUpperCase()} dikonversi aman ke SDR BT.709 Limited agar tidak clipping/washed di 540p/720p`);
      addCheck('color', 'Color', 'Color Range & Matrix', 'fail',
        `${analysis.hdrMode.toUpperCase()} (${analysis.colorPrimariesLabel}/${analysis.colorTrcLabel}) — rawan highlight clipping saat turun ke 540p/720p SDR`, 18);
    } else if (!colorBt709 || !rangeTv) {
      needsVideoEncode = true;
      encodeReasons.push(`Color range/matrix (${analysis.colorSpaceLabel}, ${analysis.colorRange}) distandarkan ke BT.709 Limited (TV)`);
      addCheck('color', 'Color', 'Color Range & Matrix', analysis.colorRange === 'full' ? 'fail' : 'warn',
        `${analysis.colorSpaceLabel} • Range: ${analysis.colorRange.toUpperCase()}${!analysis.hasColrBox ? ' (tanpa box colr)' : ''} — rawan black crush / washout`,
        analysis.colorRange === 'full' ? 16 : 10);
    } else {
      addCheck('color', 'Color', 'Color Range & Matrix', 'pass',
        'BT.709 • Limited (TV 16-235) • Tag colr eksplisit', 0);
    }

    // 5. GOP Structure & Keyframes
    const longGop = analysis.gopMaxSec > 2.35 || (analysis.videoSampleCount > 90 && analysis.keyframeCount <= 1);
    if (longGop || analysis.openGopLikely) {
      needsVideoEncode = true;
      if (longGop) encodeReasons.push(`GOP terlalu panjang (${analysis.gopMaxSec || '?'}s / ${analysis.gopMaxFrames} frame) — distandarkan ke Closed GOP 2 detik`);
      if (analysis.openGopLikely) encodeReasons.push('Indikasi Open-GOP / negative CTS — ditutup dengan open_gop=0');
      addCheck('gop', 'GOP', 'Struktur GOP & Keyframe', 'fail',
        `Max GOP ${analysis.gopMaxFrames}f (${analysis.gopMaxSec}s)${analysis.openGopLikely ? ' • Open-GOP/Neg-CTS' : ''} — membuat transcode 540p/720p buram antar keyframe`, 15);
    } else if (analysis.allKeyframes) {
      needsVideoEncode = true;
      encodeReasons.push('Intra-only (All-I) tidak efisien untuk bitrate upload — diubah ke Closed GOP 2s dengan B-frames');
      addCheck('gop', 'GOP', 'Struktur GOP & Keyframe', 'warn',
        'All-I (setiap frame keyframe) — boros bitrate, detail per-bit turun saat dikompres ulang', 8);
    } else {
      addCheck('gop', 'GOP', 'Struktur GOP & Keyframe', 'pass',
        `Closed GOP • ${analysis.keyframeCount} keyframe (max ${analysis.gopMaxFrames}f / ${analysis.gopMaxSec}s)`, 0);
    }

    // 6. Bitrate & BPP Resilience
    const kbps = analysis.videoBitrateKbps || 0;
    const minCleanKbps = shortSide >= 1000 ? 4500 : shortSide >= 700 ? 2800 : 1800;
    const maxCleanKbps = shortSide >= 1000 ? (analysis.avgFps >= 48 ? 20000 : 15000) : 11000;
    if (kbps > 0 && kbps < minCleanKbps) {
      addCheck('bitrate', 'Video', 'Bitrate & Detail Headroom', 'warn',
        `${kbps} kbps (${analysis.bitsPerPixelFrame} bpp) tergolong rendah — kompresi ulang 540p/720p dapat memperparah blok/noise`, 8);
    } else if (kbps > maxCleanKbps) {
      needsVideoEncode = true;
      encodeReasons.push(`Bitrate berlebih (${kbps} kbps) dirapikan dengan CRF+VBV agar terhindar dari pemangkasan agresif server`);
      addCheck('bitrate', 'Video', 'Bitrate & Detail Headroom', 'warn',
        `${kbps} kbps terlalu tinggi (bloat) — memicu pemangkasan CBR/ABR agresif di server`, 8);
    } else {
      addCheck('bitrate', 'Video', 'Bitrate & Detail Headroom', 'pass',
        `${kbps} kbps (${analysis.bitsPerPixelFrame} bpp) • headroom optimal`, 0);
    }

    // 7. Audio Codec & Loudness
    if (!analysis.hasAudio) {
      addCheck('audio', 'Audio', 'Audio & Loudness', 'pass', 'Video tanpa audio track (silent video)', 0);
    } else {
      const cleanAac = analysis.audioCodecTag === 'mp4a' &&
        (analysis.audioObjectLabel === 'AAC-LC' || !analysis.audioObjectLabel) &&
        analysis.audioSampleRate === 48000 &&
        analysis.audioChannels === 2;
      const loud = analysis.loudness;
      const loudOutOfBounds = loud && !loud.isSilent && (
        loud.clippingRisk ||
        Math.abs(loud.integratedLufs - targetLufs) > 2.2
      );
      if (!cleanAac || loudOutOfBounds || Math.abs(analysis.avDriftMs) > 250) {
        needsAudioEncode = true;
        if (!cleanAac) audioReasons.push(`Audio ${analysis.audioCodecLabel || analysis.audioCodecTag} ${analysis.audioSampleRate}Hz ${analysis.audioChannels}ch distandarkan ke AAC-LC 48kHz Stereo 192kbps`);
        if (loudOutOfBounds) audioReasons.push(`Loudness ${loud.integratedLufs} LUFS / ${loud.truePeakDbtp} dBTP dinormalisasi ke ${targetLufs} LUFS / -1.0 dBTP`);
        if (Math.abs(analysis.avDriftMs) > 250) audioReasons.push(`A/V drift ${analysis.avDriftMs} ms dirapikan`);
        const loudText = loud
          ? (loud.isSilent ? ' • audio hening' : ` • ${loud.integratedLufs} LUFS / ${loud.truePeakDbtp} dBTP`)
          : '';
        addCheck('audio', 'Audio', 'Audio & Loudness', loud?.clippingRisk ? 'fail' : 'warn',
          `${analysis.audioCodecLabel || analysis.audioCodecTag} ${analysis.audioSampleRate}Hz ${analysis.audioChannels}ch ${analysis.audioBitrateKbps}kbps${loudText}`,
          loud?.clippingRisk ? 12 : 7);
      } else {
        const loudText = loud
          ? (loud.isSilent ? ' • audio hening' : ` • ${loud.integratedLufs} LUFS / ${loud.truePeakDbtp} dBTP`)
          : ' • belum diukur loudness';
        addCheck('audio', 'Audio', 'Audio & Loudness', 'pass',
          `AAC-LC 48kHz Stereo ${analysis.audioBitrateKbps}kbps${loudText}`, 0);
      }
    }

    // 8. Container Hygiene & FastStart
    if (!analysis.fastStart || analysis.fragmented || analysis.dirtyMetadataReasons.length > 0) {
      needsContainerFix = true;
      if (!analysis.fastStart) containerReasons.push('moov masih di akhir file — dipindah ke awal (+faststart)');
      if (analysis.fragmented) containerReasons.push('Fragmented MP4 (moof) dirapikan menjadi flat MP4 non-fragmented');
      if (analysis.dirtyMetadataReasons.length > 0) containerReasons.push(`Metadata dibersihkan (${analysis.dirtyMetadataReasons.join(', ')})`);
      addCheck('container', 'Container', 'FastStart & Metadata Bersih', !analysis.fastStart ? 'warn' : 'warn',
        `${!analysis.fastStart ? 'moov di belakang (bukan FastStart)' : 'FastStart OK'}${analysis.dirtyMetadataReasons.length ? ' • ' + analysis.dirtyMetadataReasons.join(', ') : ''}`,
        (!analysis.fastStart ? 6 : 0) + (analysis.dirtyMetadataReasons.length ? 4 : 0));
    } else {
      addCheck('container', 'Container', 'FastStart & Metadata Bersih', 'pass',
        'moov di depan (+faststart) • non-fragmented • metadata bersih', 0);
    }

    let action = 'fast-remux';
    if (forceMode === 'clean-encode') {
      action = 'clean-encode';
    } else if (forceMode === 'fast-remux') {
      action = needsAudioEncode ? 'audio-remux' : 'fast-remux';
    } else {
      if (needsVideoEncode) action = 'clean-encode';
      else if (needsAudioEncode) action = 'audio-remux';
      else action = 'fast-remux';
    }

    const outDims = computeCleanVideoDimensions(
      analysis.displayWidth || analysis.width,
      analysis.displayHeight || analysis.height,
      maxShortSide
    );
    const outFps = pickCleanTargetFps(analysis.avgFps);
    const vbv = computeVbvTier(outDims.width, outDims.height, outFps.numeric, qualityBias);
    const gopFrames = clamp(Math.round(outFps.numeric * 2), 48, 120);
    const minKeyint = clamp(Math.round(outFps.numeric), 24, 60);

    const actionLabel = action === 'clean-encode'
      ? `Clean Master Re-Encode (${outDims.width}×${outDims.height} @${outFps.numeric}fps • CRF ${vbv.crf} • Closed GOP 2s)`
      : action === 'audio-remux'
        ? 'Lossless Video Copy + Clean Audio Loudness & FastStart'
        : (needsContainerFix ? 'Zero-Loss FastStart & Metadata Clean Remux' : 'Already Clean • FastStart Verified Remux');

    score = clamp(Math.round(score), 0, 100);
    const grade = score >= 92 ? 'A+' : score >= 82 ? 'A' : score >= 68 ? 'B' : score >= 50 ? 'C' : 'D';

    return {
      score,
      grade,
      readyForRecompression: score >= 88 && !needsVideoEncode && !needsAudioEncode,
      action,
      actionLabel,
      needsVideoEncode,
      needsAudioEncode,
      needsContainerFix,
      checks,
      encodeReasons,
      audioReasons,
      containerReasons,
      targetSpecs: {
        width: outDims.width,
        height: outDims.height,
        fps: outFps.numeric,
        fpsExpr: outFps.expr,
        gopFrames,
        minKeyint,
        crf: vbv.crf,
        maxrateK: vbv.maxrateK,
        bufsizeK: vbv.bufsizeK,
        preset: presetSpeed,
        targetLufs,
        audioBitrateK: 192
      }
    };
  }

  function mapInputMatrixForScale(colorSpace) {
    if (colorSpace === 5 || colorSpace === 6) return 'bt470bg';
    if (colorSpace === 9 || colorSpace === 10) return 'bt2020';
    return 'bt709';
  }

  /**
   * Build deterministic, clean FFmpeg CLI arguments from analysis + plan.
   */
  function buildCleanPresetArgs(inputPath, outputPath, analysis, plan, options = {}) {
    const specs = plan.targetSpecs;
    const action = plan.action;
    const targetLufs = specs ? specs.targetLufs : -14;
    const measured = analysis.loudness;
    const mayHaveAudio = !analysis.isIsoBmff || analysis.hasAudio;
    const skipAudioNorm = options.targetLufs === 'keep' || !mayHaveAudio || measured?.isSilent;

    let audioFilterArgs = [];
    if (mayHaveAudio) {
      if (skipAudioNorm) {
        audioFilterArgs = action === 'fast-remux'
          ? ['-c:a', 'copy']
          : ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'];
      } else {
        let lnFilter = `loudnorm=I=${targetLufs}:TP=-1.0:LRA=11`;
        if (measured && Number.isFinite(measured.integratedLufs) && Number.isFinite(measured.truePeakDbtp) &&
            Number.isFinite(measured.lraLu) && Number.isFinite(measured.thresholdLufs)) {
          lnFilter += `:measured_i=${measured.integratedLufs}:measured_tp=${measured.truePeakDbtp}:measured_lra=${measured.lraLu}:measured_thresh=${measured.thresholdLufs}:offset=${measured.targetOffsetDb || 0}:linear=true`;
        }
        audioFilterArgs = [
          '-af', `${lnFilter},aresample=48000`,
          '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'
        ];
      }
    }

    if (action === 'fast-remux') {
      return [
        '-nostdin', '-y',
        '-i', inputPath,
        '-map', '0:v:0', '-map', '0:a:0?',
        '-sn', '-dn',
        '-c:v', 'copy',
        '-tag:v', analysis.codecFamily === 'hevc' ? 'hvc1' : 'avc1',
        '-c:a', 'copy',
        '-map_metadata', '-1', '-map_chapters', '-1',
        '-movflags', '+faststart',
        outputPath
      ];
    }

    if (action === 'audio-remux') {
      return [
        '-nostdin', '-y',
        '-i', inputPath,
        '-map', '0:v:0', '-map', '0:a:0?',
        '-sn', '-dn',
        '-c:v', 'copy',
        '-tag:v', analysis.codecFamily === 'hevc' ? 'hvc1' : 'avc1',
        ...audioFilterArgs,
        '-map_metadata', '-1', '-map_chapters', '-1',
        '-movflags', '+faststart',
        outputPath
      ];
    }

    // action === 'clean-encode'
    const inRange = analysis?.colorRange === 'full' ? 'pc' : 'tv';
    const inMatrix = mapInputMatrixForScale(analysis?.colorSpace);
    const maxCap = specs.dynamicMaxShortSide || 1080;
    const scaleExpr = (specs.width > 0 && specs.height > 0)
      ? `scale=${specs.width}:${specs.height}:flags=lanczos:in_color_matrix=${inMatrix}:out_color_matrix=bt709:in_range=${inRange}:out_range=tv`
      : `scale=w='if(gt(min(iw\\,ih)\\,${maxCap})\\,if(gt(iw\\,ih)\\,trunc(iw*${maxCap}/ih/2)*2\\,${maxCap})\\,trunc(iw/2)*2)':h='if(gt(min(iw\\,ih)\\,${maxCap})\\,if(gt(iw\\,ih)\\,${maxCap}\\,trunc(ih*${maxCap}/iw/2)*2)\\,trunc(ih/2)*2)':flags=lanczos:in_color_matrix=${inMatrix}:out_color_matrix=bt709:in_range=${inRange}:out_range=tv`;
    const vfParts = [
      `fps=${specs.fpsExpr}`,
      scaleExpr
    ];
    if (analysis?.hdrMode && analysis.hdrMode !== 'sdr') {
      // Safe highlight-preserving SDR contrast roll-off when zscale/tonemap is unavailable in WASM
      vfParts.push('eq=gamma=1.06:contrast=1.04:saturation=1.06');
    }
    vfParts.push('format=yuv420p');

    const threads = String(options.threads || (options.wasm ? 1 : 0));
    const refs = options.wasm ? 2 : 3;

    const args = ['-nostdin', '-y'];
    if (options.progressPipe) {
      args.push('-stats', '-stats_period', '1', '-progress', options.progressPipe);
    }
    args.push(
      '-fflags', '+genpts',
      '-i', inputPath,
      '-map', '0:v:0', '-map', '0:a:0?',
      '-sn', '-dn',
      '-vf', vfParts.join(','),
      '-fps_mode', 'cfr',
      '-c:v', 'libx264',
      '-preset', specs.preset,
      '-profile:v', 'high',
      '-level:v', '4.2',
      '-threads', threads,
      '-crf', String(specs.crf),
      '-maxrate', `${specs.maxrateK}k`,
      '-bufsize', `${specs.bufsizeK}k`,
      '-g', String(specs.gopFrames),
      '-keyint_min', String(specs.minKeyint),
      '-sc_threshold', '40',
      '-bf', '2',
      '-b_strategy', '1',
      '-refs', String(refs),
      '-pix_fmt', 'yuv420p',
      '-tag:v', 'avc1',
      '-color_primaries', 'bt709',
      '-color_trc', 'bt709',
      '-colorspace', 'bt709',
      '-color_range', 'tv',
      '-x264-params', 'open_gop=0:aq-mode=2:aq-strength=1.0:psy-rd=1.0,0.15:deblock=-1,-1:colorprim=bt709:transfer=bt709:colormatrix=bt709:fullrange=off',
      ...audioFilterArgs,
      '-shortest',
      '-avoid_negative_ts', 'make_zero',
      '-map_metadata', '-1', '-map_chapters', '-1',
      '-movflags', '+faststart',
      outputPath
    );

    return args;
  }

  function formatCliCommand(args) {
    return ['ffmpeg', ...args.map(a => /[\s:,"'=]/.test(a) ? `"${a}"` : a)].join(' ');
  }

  return {
    analyzeMp4Container,
    attachLoudnessStats,
    evaluateResilienceAndPlan,
    buildCleanPresetArgs,
    formatCliCommand,
    pickCleanTargetFps,
    computeCleanVideoDimensions
  };
});
