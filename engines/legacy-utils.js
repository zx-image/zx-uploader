(() => {
  "use strict";

  function asBytes(input) {
    if (input instanceof Uint8Array) {
      return input;
    }
    if (input instanceof ArrayBuffer) {
      return new Uint8Array(input);
    }
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    throw new Error("Expected a Uint8Array or ArrayBuffer.");
  }
  const viewOf = bytesForView => new DataView(bytesForView.buffer, bytesForView.byteOffset, bytesForView.byteLength);
  function typeAt(data, pos) {
    return String.fromCharCode(data[pos], data[pos + 1], data[pos + 2], data[pos + 3]);
  }
  function writeType(target, writePos, fourCC) {
    for (let i = 0; i < 4; i++) {
      target[writePos + i] = fourCC.charCodeAt(i) & 255;
    }
  }
  function writeU32(buf, at, value32) {
    buf[at] = value32 >>> 24 & 255;
    buf[at + 1] = value32 >>> 16 & 255;
    buf[at + 2] = value32 >>> 8 & 255;
    buf[at + 3] = value32 & 255;
  }
  function writeU64(outBuf, outPos, value64) {
    const bigValue = typeof value64 === "bigint" ? value64 : BigInt(Math.round(value64));
    writeU32(outBuf, outPos, Number(bigValue >> 32n & 0xFFFFFFFFn));
    writeU32(outBuf, outPos + 4, Number(bigValue & 0xFFFFFFFFn));
  }
  function structuralError(errorCode, errorMessage) {
    const error = new Error(errorMessage);
    error.code = errorCode;
    error.remuxable = true;
    return error;
  }
  function scanBoxes(bytes, view, rangeStart, rangeEnd, strict) {
    const boxes = [];
    let offset = rangeStart;
    while (offset + 8 <= rangeEnd) {
      const size32 = view.getUint32(offset, false);
      const boxType = typeAt(bytes, offset + 4);
      let boxSize = size32;
      let headerSize = 8;
      if (size32 === 1) {
        if (offset + 16 > rangeEnd) {
          if (strict) {
            throw structuralError("truncated-box", `Truncated ${boxType} box header.`);
          }
          break;
        }
        boxSize = Number(view.getBigUint64(offset + 8, false));
        headerSize = 16;
      } else if (size32 === 0) {
        boxSize = rangeEnd - offset;
      }
      if (!Number.isSafeInteger(boxSize) || boxSize < headerSize || offset + boxSize > rangeEnd) {
        if (strict) {
          throw structuralError("invalid-box", `Invalid ${boxType} box size at offset ${offset}.`);
        }
        break;
      }
      boxes.push({
        type: boxType,
        start: offset,
        body: offset + headerSize,
        end: offset + boxSize
      });
      offset += boxSize;
    }
    boxes.rest = rangeEnd - offset;
    return boxes;
  }
  const topBoxes = (fileBytes, fileView, strictTop) => scanBoxes(fileBytes, fileView, 0, fileBytes.byteLength, strictTop);
  const childBoxes = (childBytes, childView, parentBox, strictChild) => parentBox ? scanBoxes(childBytes, childView, parentBox.body, parentBox.end, strictChild) : [];
  const findBox = (boxList, wantedType) => boxList.find(candidate => candidate.type === wantedType) || null;
  function descend(descBytes, descView, rootBox, ...path) {
    let current = rootBox;
    for (const pathType of path) {
      if (!current) {
        return null;
      }
      current = findBox(childBoxes(descBytes, descView, current, false), pathType);
    }
    return current;
  }
  function trackHandler(hdlrBytes, hdlrView, hdlrTrak) {
    const hdlrBox = descend(hdlrBytes, hdlrView, hdlrTrak, "mdia", "hdlr");
    if (!hdlrBox || hdlrBox.body + 12 > hdlrBox.end) {
      return "";
    }
    return typeAt(hdlrBytes, hdlrBox.body + 8);
  }
  const trackList = (listBytes, listView, moovBox) => childBoxes(listBytes, listView, moovBox, false).filter(child => child.type === "trak");
  function sampleEntry(entryBytes, entryView, entryTrak) {
    const stsdBox = descend(entryBytes, entryView, entryTrak, "mdia", "minf", "stbl", "stsd");
    if (!stsdBox || stsdBox.body + 8 > stsdBox.end) {
      return null;
    }
    const firstEntry = scanBoxes(entryBytes, entryView, stsdBox.body + 8, stsdBox.end, false)[0];
    return firstEntry || null;
  }
  function sampleTable(tableBytes, tableView, trak) {
    const stblBox = descend(tableBytes, tableView, trak, "mdia", "minf", "stbl");
    if (!stblBox) {
      throw structuralError("missing-sample-table", "Track has no sample table (stbl).");
    }
    const stblChildren = childBoxes(tableBytes, tableView, stblBox, false);
    const stszBox = findBox(stblChildren, "stsz");
    const stscBox = findBox(stblChildren, "stsc");
    const offsetBox = findBox(stblChildren, "stco") || findBox(stblChildren, "co64");
    if (!offsetBox) {
      throw structuralError("missing-chunk-offsets", "Track has no chunk offset table (stco/co64).");
    }
    if (!stszBox || !stscBox) {
      throw structuralError("missing-sample-table", "Track sample table is incomplete (stsz/stsc missing).");
    }
    if (stszBox.body + 12 > stszBox.end) {
      throw structuralError("invalid-sample-table", "Truncated stsz box.");
    }
    const uniformSize = tableView.getUint32(stszBox.body + 4, false);
    const sampleCount = tableView.getUint32(stszBox.body + 8, false);
    if (!uniformSize && sampleCount > (stszBox.end - stszBox.body - 12) / 4) {
      throw structuralError("invalid-sample-table", "stsz entries run past the box.");
    }
    if (stscBox.body + 8 > stscBox.end) {
      throw structuralError("invalid-sample-table", "Truncated stsc box.");
    }
    const runCount = tableView.getUint32(stscBox.body + 4, false);
    if (runCount > (stscBox.end - stscBox.body - 8) / 12) {
      throw structuralError("invalid-sample-table", "stsc entries run past the box.");
    }
    if (offsetBox.body + 8 > offsetBox.end) {
      throw structuralError("invalid-sample-table", `Truncated ${offsetBox.type} box.`);
    }
    const isCo64 = offsetBox.type === "co64";
    const chunkCount = tableView.getUint32(offsetBox.body + 4, false);
    if (chunkCount > (offsetBox.end - offsetBox.body - 8) / (isCo64 ? 8 : 4)) {
      throw structuralError("invalid-sample-table", `${offsetBox.type} entries run past the box.`);
    }
    return {
      stbl: stblBox,
      stsz: stszBox,
      stsc: stscBox,
      chunkBox: offsetBox,
      wide: isCo64,
      uniformSize: uniformSize,
      sampleCount: sampleCount,
      runCount: runCount,
      chunkCount: chunkCount
    };
  }
  const sampleSizeAt = (sizeView, sizeTable, sizeIndex) => sizeTable.uniformSize || sizeView.getUint32(sizeTable.stsz.body + 12 + sizeIndex * 4, false);
  const chunkOffsetAt = (offView, offTable, chunkIdx) => offTable.wide ? Number(offView.getBigUint64(offTable.chunkBox.body + 8 + chunkIdx * 8, false)) : offView.getUint32(offTable.chunkBox.body + 8 + chunkIdx * 4, false);
  function eachChunk(chunkView, chunkTable, sampleLimit, onChunk) {
    let visited = 0;
    let runIndex = 0;
    let samplesPerChunk = chunkTable.runCount > 0 ? chunkView.getUint32(chunkTable.stsc.body + 8 + 4, false) : 0;
    for (let chunk = 0; chunk < chunkTable.chunkCount && visited < sampleLimit; chunk++) {
      while (runIndex + 1 < chunkTable.runCount && chunkView.getUint32(chunkTable.stsc.body + 8 + (runIndex + 1) * 12, false) <= chunk + 1) {
        runIndex++;
        samplesPerChunk = chunkView.getUint32(chunkTable.stsc.body + 8 + runIndex * 12 + 4, false);
      }
      const take = Math.min(samplesPerChunk, sampleLimit - visited);
      if (take > 0) {
        onChunk(chunk, visited, take);
      }
      visited += take;
    }
    return visited;
  }
  function mergedSampleRanges(rangeBytes, rangeView, table, requested) {
    const wanted = Math.min(requested, table.sampleCount);
    const ranges = [];
    const covered = eachChunk(rangeView, table, wanted, (chunkNo, firstSample, samplesInChunk) => {
      const start = chunkOffsetAt(rangeView, table, chunkNo);
      let length = 0;
      if (table.uniformSize) {
        length = table.uniformSize * samplesInChunk;
      } else {
        const sizesStart = table.stsz.body + 12 + firstSample * 4;
        for (let k = 0; k < samplesInChunk; k++) {
          length += rangeView.getUint32(sizesStart + k * 4, false);
        }
      }
      const end = start + length;
      if (start < 0 || end > rangeBytes.byteLength || end < start) {
        throw structuralError("sample-out-of-range", "A sample range points outside the file.");
      }
      const previousRange = ranges[ranges.length - 1];
      if (previousRange && previousRange[1] === start) {
        previousRange[1] = end;
      } else {
        ranges.push([start, end]);
      }
    });
    return {
      ranges: ranges,
      covered: covered,
      wanted: wanted
    };
  }
  function sampleSpans(spanView, spanTable, fromSample, spanCount) {
    const spans = [];
    eachChunk(spanView, spanTable, spanTable.sampleCount, (spanChunk, spanFirst, spanLen) => {
      if (spanFirst + spanLen <= fromSample || spanFirst >= fromSample + spanCount) {
        return;
      }
      let cursor = chunkOffsetAt(spanView, spanTable, spanChunk);
      for (let j = 0; j < spanLen; j++) {
        const size = sampleSizeAt(spanView, spanTable, spanFirst + j);
        if (spanFirst + j >= fromSample && spanFirst + j < fromSample + spanCount) {
          spans.push({
            offset: cursor,
            size: size
          });
        }
        cursor += size;
      }
    });
    return spans;
  }
  function tailSampleSpans(tailView, tailTable, tailCount) {
    return sampleSpans(tailView, tailTable, Math.max(0, tailTable.sampleCount - tailCount), tailCount);
  }
  globalThis.ContainerUtils = {
    asBytes: asBytes,
    viewOf: viewOf,
    typeAt: typeAt,
    writeType: writeType,
    writeU32: writeU32,
    writeU64: writeU64,
    structuralError: structuralError,
    scanBoxes: scanBoxes,
    topBoxes: topBoxes,
    childBoxes: childBoxes,
    findBox: findBox,
    descend: descend,
    trackHandler: trackHandler,
    trackList: trackList,
    sampleEntry: sampleEntry,
    sampleTable: sampleTable,
    sampleSizeAt: sampleSizeAt,
    chunkOffsetAt: chunkOffsetAt,
    eachChunk: eachChunk,
    mergedSampleRanges: mergedSampleRanges,
    sampleSpans: sampleSpans,
    tailSampleSpans: tailSampleSpans
  };
})();
