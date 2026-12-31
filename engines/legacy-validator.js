(() => {
  "use strict";

  const LEGACY_TAIL_SAMPLES = 4;
  const RECOVERY_SAMPLES = 4;
  const TAIL_PREFIX = [160, 152, 8, 0, 4, 0, 0];
  const LEGACY_LAYOUT = ["ftyp", "free", "free", "mdat", "mdat", "moov"];
  const MULTI_AUDIO_LAYOUT = ["ftyp", "moov", "free", "mdat"];
  function validateContainer(input) {
    let bytes;
    try {
      bytes = ContainerUtils.asBytes(input);
    } catch (convertErr) {
      throw new Error("The prepared file is missing.");
    }
    if (bytes.byteLength < 24) {
      throw new Error("The prepared file is empty or incomplete.");
    }
    const view = ContainerUtils.viewOf(bytes);
    let topLevel;
    try {
      topLevel = ContainerUtils.topBoxes(bytes, view, true);
    } catch (topErr) {
      throw new Error(`The prepared MP4 has a malformed top-level box (${topErr.message})`);
    }
    if (topLevel.rest !== 0) {
      throw new Error("The prepared MP4 has trailing bytes after its last box.");
    }
    const layout = topLevel.map(topBox => topBox.type);
    const isMultiAudio = layout.length === MULTI_AUDIO_LAYOUT.length && layout.every((typeName, typeIndex) => typeName === MULTI_AUDIO_LAYOUT[typeIndex]);
    if (isMultiAudio) {
      const tracks = ContainerUtils.trackList(bytes, view, topLevel[1]);
      const handlers = tracks.map(track => ContainerUtils.trackHandler(bytes, view, track));
      if (!handlers.includes("vide") || handlers.filter(handlerName => handlerName === "soun").length !== 3) {
        throw new Error("The prepared MP4 multi-audio layout is incomplete.");
      }
      return true;
    }
    if (layout.length !== LEGACY_LAYOUT.length || layout.some((legacyType, legacyIndex) => legacyType !== LEGACY_LAYOUT[legacyIndex])) {
      throw new Error(`The prepared MP4 has an unexpected box layout (${layout.join(", ")}).`);
    }
    let frontBoxes;
    try {
      frontBoxes = ContainerUtils.scanBoxes(bytes, view, topLevel[1].body, topLevel[1].end, true);
    } catch (frontErr) {
      throw new Error(`The prepared MP4 front section is malformed (${frontErr.message})`);
    }
    if (frontBoxes.rest !== 0 || !frontBoxes.length || frontBoxes[0].type !== "mvhd" || !frontBoxes.some(frontBox => frontBox.type === "trak")) {
      throw new Error("The prepared MP4 front section is incomplete.");
    }
    return true;
  }
  const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([16909060]).buffer)[0] === 4;
  function bytesEqual(bytesA, viewA, startA, bytesB, viewB, startB, byteCount) {
    let done = 0;
    const absA = bytesA.byteOffset + startA;
    const absB = bytesB.byteOffset + startB;
    if (IS_LITTLE_ENDIAN && byteCount >= 16) {
      while (done < byteCount && (absA + done & 3) !== 0) {
        if (bytesA[startA + done] !== bytesB[startB + done]) {
          return false;
        }
        done++;
      }
      const wordCount = byteCount - done >> 2;
      if (wordCount > 0) {
        const wordsA = new Uint32Array(bytesA.buffer, absA + done, wordCount);
        const alignedPosB = absB + done;
        const misalign = alignedPosB & 3;
        if (misalign === 0) {
          const wordsB = new Uint32Array(bytesB.buffer, alignedPosB, wordCount);
          for (let w = 0; w < wordCount; w++) {
            if (wordsA[w] !== wordsB[w]) {
              return false;
            }
          }
          done += wordCount * 4;
        } else {
          const baseB = alignedPosB - misalign;
          const availableWords = bytesB.buffer.byteLength - baseB >> 2;
          const safeWords = Math.min(wordCount, Math.max(0, availableWords - 1));
          const rawWordsB = new Uint32Array(bytesB.buffer, baseB, safeWords + 1);
          const shiftRight = misalign * 8;
          const shiftLeft = 32 - shiftRight;
          for (let s = 0; s < safeWords; s++) {
            const joinedWord = rawWordsB[s] >>> shiftRight | rawWordsB[s + 1] << shiftLeft;
            if (wordsA[s] !== joinedWord >>> 0) {
              return false;
            }
          }
          done += safeWords * 4;
        }
      }
    } else {
      const wholeBytes = byteCount & ~3;
      for (; done < wholeBytes; done += 4) {
        if (viewA.getUint32(startA + done, true) !== viewB.getUint32(startB + done, true)) {
          return false;
        }
      }
    }
    for (; done < byteCount; done++) {
      if (bytesA[startA + done] !== bytesB[startB + done]) {
        return false;
      }
    }
    return true;
  }
  function rangesEqual(srcBytes, srcView, srcRanges, outBytes, outView, outRanges) {
    let srcTotal = 0;
    let outTotal = 0;
    for (const [srcBegin, srcStop] of srcRanges) {
      srcTotal += srcStop - srcBegin;
    }
    for (const [outBegin, outStop] of outRanges) {
      outTotal += outStop - outBegin;
    }
    if (srcTotal !== outTotal) {
      return false;
    }
    let srcIndex = 0;
    let outIndex = 0;
    let srcPos = srcRanges.length ? srcRanges[0][0] : 0;
    let outPos = outRanges.length ? outRanges[0][0] : 0;
    while (srcIndex < srcRanges.length && outIndex < outRanges.length) {
      const step = Math.min(srcRanges[srcIndex][1] - srcPos, outRanges[outIndex][1] - outPos);
      if (step > 0 && !bytesEqual(srcBytes, srcView, srcPos, outBytes, outView, outPos, step)) {
        return false;
      }
      srcPos += step;
      outPos += step;
      if (srcPos >= srcRanges[srcIndex][1]) {
        srcIndex++;
        if (srcIndex < srcRanges.length) {
          srcPos = srcRanges[srcIndex][0];
        }
      }
      if (outPos >= outRanges[outIndex][1]) {
        outIndex++;
        if (outIndex < outRanges.length) {
          outPos = outRanges[outIndex][0];
        }
      }
    }
    return srcIndex >= srcRanges.length && outIndex >= outRanges.length;
  }
  function sampleSizesMatch(sizeViewA, tableA, sizeViewB, tableB, compareCount) {
    if (tableA.uniformSize && tableB.uniformSize) {
      return compareCount === 0 || tableA.uniformSize === tableB.uniformSize;
    }
    for (let n = 0; n < compareCount; n++) {
      if (ContainerUtils.sampleSizeAt(sizeViewA, tableA, n) !== ContainerUtils.sampleSizeAt(sizeViewB, tableB, n)) {
        return false;
      }
    }
    return true;
  }
  function findTrack(findBytes, findView, wantedHandler) {
    const moovBox = ContainerUtils.findBox(ContainerUtils.topBoxes(findBytes, findView, true), "moov");
    if (!moovBox) {
      return null;
    }
    return ContainerUtils.trackList(findBytes, findView, moovBox).find(candidateTrak => ContainerUtils.trackHandler(findBytes, findView, candidateTrak) === wantedHandler) || null;
  }
  function compareTrack(origBytes, origView, newBytes, newView, handlerType, skipTail) {
    const origTrak = findTrack(origBytes, origView, handlerType);
    const newTrak = findTrack(newBytes, newView, handlerType);
    if (!origTrak || !newTrak) {
      if (!origTrak && !newTrak) {
        return null;
      } else {
        return false;
      }
    }
    const origTable = ContainerUtils.sampleTable(origBytes, origView, origTrak);
    const newTable = ContainerUtils.sampleTable(newBytes, newView, newTrak);
    const extraSamples = handlerType === "soun" ? newTable.sampleCount - origTable.sampleCount : 0;
    if (extraSamples !== 0 && extraSamples !== RECOVERY_SAMPLES) {
      return false;
    }
    if (handlerType !== "soun" && origTable.sampleCount !== newTable.sampleCount) {
      return false;
    }
    const comparable = Math.max(0, origTable.sampleCount - skipTail);
    if (!sampleSizesMatch(origView, origTable, newView, newTable, comparable)) {
      return false;
    }
    const origMerged = ContainerUtils.mergedSampleRanges(origBytes, origView, origTable, comparable);
    const newMerged = ContainerUtils.mergedSampleRanges(newBytes, newView, newTable, comparable);
    if (origMerged.covered !== comparable || newMerged.covered !== comparable) {
      return false;
    }
    return rangesEqual(origBytes, origView, origMerged.ranges, newBytes, newView, newMerged.ranges);
  }
  function verifyAudioTail(beforeBytes, beforeView, afterBytes, afterView) {
    const beforeTrak = findTrack(beforeBytes, beforeView, "soun");
    const afterTrak = findTrack(afterBytes, afterView, "soun");
    if (!beforeTrak || !afterTrak) {
      return !beforeTrak && !afterTrak;
    }
    const beforeTable = ContainerUtils.sampleTable(beforeBytes, beforeView, beforeTrak);
    const afterTable = ContainerUtils.sampleTable(afterBytes, afterView, afterTrak);
    const addedSamples = afterTable.sampleCount - beforeTable.sampleCount;
    if (addedSamples !== 0 && addedSamples !== RECOVERY_SAMPLES) {
      return false;
    }
    const tailLength = Math.min(LEGACY_TAIL_SAMPLES, beforeTable.sampleCount);
    const beforeTail = ContainerUtils.tailSampleSpans(beforeView, beforeTable, tailLength);
    const afterTail = ContainerUtils.sampleSpans(afterView, afterTable, beforeTable.sampleCount - tailLength, tailLength);
    if (beforeTail.length !== tailLength || afterTail.length !== tailLength) {
      return false;
    }
    if (addedSamples === RECOVERY_SAMPLES) {
      const recoverySpans = ContainerUtils.tailSampleSpans(afterView, afterTable, RECOVERY_SAMPLES);
      if (recoverySpans.length !== RECOVERY_SAMPLES) {
        return false;
      }
      for (const span of recoverySpans) {
        if (span.size < 8 || span.size > 32) {
          return false;
        }
        if (span.offset + span.size > afterBytes.byteLength) {
          return false;
        }
        if (afterBytes[span.offset] !== 160) {
          return false;
        }
        if (span.size !== recoverySpans[0].size || !bytesEqual(afterBytes, afterView, recoverySpans[0].offset, afterBytes, afterView, span.offset, span.size)) {
          return false;
        }
      }
    }
    for (let t = 0; t < tailLength; t++) {
      if (afterTail[t].size !== beforeTail[t].size + TAIL_PREFIX.length) {
        return false;
      }
      if (afterTail[t].offset + afterTail[t].size > afterBytes.byteLength) {
        return false;
      }
      for (let p = 0; p < TAIL_PREFIX.length; p++) {
        if (afterBytes[afterTail[t].offset + p] !== TAIL_PREFIX[p]) {
          return false;
        }
      }
      if (!bytesEqual(beforeBytes, beforeView, beforeTail[t].offset, afterBytes, afterView, afterTail[t].offset + TAIL_PREFIX.length, beforeTail[t].size)) {
        return false;
      }
    }
    return true;
  }
  function verifyPreserved(originalInput, preparedInput) {
    try {
      const original = ContainerUtils.asBytes(originalInput);
      const prepared = ContainerUtils.asBytes(preparedInput);
      const originalView = ContainerUtils.viewOf(original);
      const preparedView = ContainerUtils.viewOf(prepared);
      if (compareTrack(original, originalView, prepared, preparedView, "vide", 0) !== true) {
        return false;
      }
      const preparedLayout = ContainerUtils.topBoxes(prepared, preparedView, true).map(preparedBox => preparedBox.type);
      if (preparedLayout.join(",") === MULTI_AUDIO_LAYOUT.join(",")) {
        const originalAudio = findTrack(original, originalView, "soun");
        const preparedAudio = findTrack(prepared, preparedView, "soun");
        if (!originalAudio || !preparedAudio) {
          return false;
        }
        const originalAudioTable = ContainerUtils.sampleTable(original, originalView, originalAudio);
        const preparedAudioTable = ContainerUtils.sampleTable(prepared, preparedView, preparedAudio);
        if (originalAudioTable.sampleCount !== preparedAudioTable.sampleCount) {
          return false;
        }
        if (!sampleSizesMatch(originalView, originalAudioTable, preparedView, preparedAudioTable, originalAudioTable.sampleCount)) {
          return false;
        }
        const originalRanges = ContainerUtils.mergedSampleRanges(original, originalView, originalAudioTable, originalAudioTable.sampleCount);
        const preparedRanges = ContainerUtils.mergedSampleRanges(prepared, preparedView, preparedAudioTable, preparedAudioTable.sampleCount);
        if (originalRanges.covered !== originalAudioTable.sampleCount || preparedRanges.covered !== preparedAudioTable.sampleCount) {
          return false;
        }
        return rangesEqual(original, originalView, originalRanges.ranges, prepared, preparedView, preparedRanges.ranges);
      }
      if (compareTrack(original, originalView, prepared, preparedView, "soun", LEGACY_TAIL_SAMPLES) === false) {
        return false;
      }
      return verifyAudioTail(original, originalView, prepared, preparedView);
    } catch (verifyErr) {
      return false;
    }
  }
  globalThis.MediaValidator = {
    validateContainer: validateContainer,
    verifyPreserved: verifyPreserved
  };
})();
