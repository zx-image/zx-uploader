(() => {
  "use strict";

  const SUPPORTED_VIDEO_CODECS = new Set(["avc1", "avc3", "hvc1", "hev1"]);
  function readDuration(hdrBytes, hdrView, headerBox) {
    if (!headerBox || headerBox.body + 20 > headerBox.end) {
      return null;
    }
    if (hdrBytes[headerBox.body] === 1) {
      if (headerBox.body + 36 > headerBox.end) {
        return null;
      }
      return {
        timescale: hdrView.getUint32(headerBox.body + 20, false),
        duration: Number(hdrView.getBigUint64(headerBox.body + 28, false))
      };
    }
    return {
      timescale: hdrView.getUint32(headerBox.body + 12, false),
      duration: hdrView.getUint32(headerBox.body + 16, false)
    };
  }
  function inspect(input) {
    const info = {
      isIsoBmff: false,
      majorBrand: "",
      isQuickTime: false,
      isFragmented: false,
      width: 0,
      height: 0,
      rotation: 0,
      durationSec: 0,
      avgFps: 0,
      hasAudio: false,
      hasVideo: false,
      videoCodec: "",
      audioCodec: "",
      hdrMode: "sdr",
      supportedVideoCodec: false
    };
    let bytes;
    try {
      bytes = ContainerUtils.asBytes(input);
    } catch (err) {
      return info;
    }
    if (bytes.byteLength < 8) {
      return info;
    }
    const view = ContainerUtils.viewOf(bytes);
    const topLevel = ContainerUtils.topBoxes(bytes, view, false);
    const ftypBox = ContainerUtils.findBox(topLevel, "ftyp");
    if (ftypBox && ftypBox.body + 4 <= ftypBox.end) {
      info.majorBrand = ContainerUtils.typeAt(bytes, ftypBox.body);
      info.isQuickTime = info.majorBrand === "qt  ";
    }
    info.isFragmented = topLevel.some(topBox => topBox.type === "moof" || topBox.type === "sidx" || topBox.type === "mfra");
    const moovBox = ContainerUtils.findBox(topLevel, "moov");
    if (!moovBox) {
      return info;
    }
    info.isIsoBmff = true;
    const moovChildren = ContainerUtils.childBoxes(bytes, view, moovBox, false);
    if (moovChildren.some(moovChild => moovChild.type === "mvex")) {
      info.isFragmented = true;
    }
    const movieTime = readDuration(bytes, view, ContainerUtils.findBox(moovChildren, "mvhd"));
    if (movieTime && movieTime.timescale > 0 && movieTime.duration > 0 && movieTime.duration < 1000000000000000) {
      info.durationSec = movieTime.duration / movieTime.timescale;
    }
    let videoSeen = false;
    for (const trak of moovChildren) {
      if (trak.type !== "trak") {
        continue;
      }
      const handler = ContainerUtils.trackHandler(bytes, view, trak);
      if (handler === "soun") {
        info.hasAudio = true;
        if (!info.audioCodec) {
          const audioEntry = ContainerUtils.sampleEntry(bytes, view, trak);
          if (audioEntry) {
            info.audioCodec = audioEntry.type;
          }
        }
        continue;
      }
      if (handler !== "vide") {
        continue;
      }
      info.hasVideo = true;
      if (videoSeen) {
        continue;
      }
      videoSeen = true;
      const videoEntry = ContainerUtils.sampleEntry(bytes, view, trak);
      if (videoEntry) {
        info.videoCodec = videoEntry.type;
        info.supportedVideoCodec = SUPPORTED_VIDEO_CODECS.has(videoEntry.type);
      }
      const tkhdBox = ContainerUtils.findBox(ContainerUtils.childBoxes(bytes, view, trak, false), "tkhd");
      if (tkhdBox && tkhdBox.end - tkhdBox.body >= 84) {
        const tkhdWidth = Math.round(view.getUint32(tkhdBox.end - 8, false) / 65536);
        const tkhdHeight = Math.round(view.getUint32(tkhdBox.end - 4, false) / 65536);
        if (tkhdWidth > 0 && tkhdHeight > 0) {
          info.width = tkhdWidth;
          info.height = tkhdHeight;
        }
        const matrixA = view.getInt32(tkhdBox.end - 44, false) / 65536;
        const matrixB = view.getInt32(tkhdBox.end - 40, false) / 65536;
        if (Math.abs(matrixA) < 0.01 && Math.abs(matrixB - 1) < 0.01) {
          info.rotation = 90;
        } else if (Math.abs(matrixA) < 0.01 && Math.abs(matrixB + 1) < 0.01) {
          info.rotation = 270;
        } else if (Math.abs(matrixA + 1) < 0.01) {
          info.rotation = 180;
        }
      }
      if (info.width === 0 && videoEntry && videoEntry.body + 28 <= videoEntry.end) {
        const entryWidth = view.getUint16(videoEntry.body + 24, false);
        const entryHeight = view.getUint16(videoEntry.body + 26, false);
        if (entryWidth > 0 && entryHeight > 0) {
          info.width = entryWidth;
          info.height = entryHeight;
        }
      }
      if (videoEntry && videoEntry.body + 78 <= videoEntry.end) {
        const colrBox = ContainerUtils.findBox(ContainerUtils.scanBoxes(bytes, view, videoEntry.body + 78, videoEntry.end, false), "colr");
        if (colrBox && colrBox.body + 10 <= colrBox.end) {
          const colourType = ContainerUtils.typeAt(bytes, colrBox.body);
          if (colourType === "nclx" || colourType === "nclc") {
            const transferCharacteristic = view.getUint16(colrBox.body + 6, false);
            if (transferCharacteristic === 18) {
              info.hdrMode = "hlg";
            } else if (transferCharacteristic === 16) {
              info.hdrMode = "pq";
            }
          }
        }
      }
      const mdhdBox = ContainerUtils.descend(bytes, view, trak, "mdia", "mdhd");
      const mediaTime = readDuration(bytes, view, mdhdBox);
      if (mediaTime && mediaTime.timescale > 0 && mediaTime.duration > 0) {
        info.durationSec = mediaTime.duration / mediaTime.timescale;
        const stszBox = ContainerUtils.descend(bytes, view, trak, "mdia", "minf", "stbl", "stsz");
        if (stszBox && stszBox.body + 12 <= stszBox.end) {
          const frameCount = view.getUint32(stszBox.body + 8, false);
          if (frameCount > 1) {
            info.avgFps = frameCount * mediaTime.timescale / mediaTime.duration;
          }
        }
      }
    }
    return info;
  }
  globalThis.VideoInspector = {
    inspect: inspect
  };
})();
