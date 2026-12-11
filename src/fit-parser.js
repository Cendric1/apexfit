// Pure JavaScript Binary Garmin .FIT Protocol Parser
// Extracts real second-by-second Heart Rate, Power (Watts), Altitude/Elevation & Zwift detection

const FIT_EPOCH_OFFSET_MS = Date.UTC(1989, 11, 31, 0, 0, 0);

const BASE_TYPE_SIZES = {
  0x00: 1, // enum
  0x01: 1, // sint8
  0x02: 1, // uint8
  0x83: 2, // sint16
  0x84: 2, // uint16
  0x85: 4, // sint32
  0x86: 4, // uint32
  0x07: 1, // string
  0x88: 4, // float32
  0x89: 8, // float64
  0x0a: 1, // uint8z
  0x8b: 2, // uint16z
  0x8c: 4, // uint32z
  0x0d: 1  // byte
};

function readFieldValue(view, offset, baseType, littleEndian) {
  switch (baseType) {
    case 0x00:
    case 0x02:
    case 0x0a:
    case 0x0d: {
      const v = view.getUint8(offset);
      return v === 0xff ? null : v;
    }
    case 0x01: {
      const v = view.getInt8(offset);
      return v === 0x7f ? null : v;
    }
    case 0x83: {
      const v = view.getInt16(offset, littleEndian);
      return v === 0x7fff ? null : v;
    }
    case 0x84:
    case 0x8b: {
      const v = view.getUint16(offset, littleEndian);
      return v === 0xffff ? null : v;
    }
    case 0x85: {
      const v = view.getInt32(offset, littleEndian);
      return v === 0x7fffffff ? null : v;
    }
    case 0x86:
    case 0x8c: {
      const v = view.getUint32(offset, littleEndian);
      return v === 0xffffffff ? null : v;
    }
    case 0x88: {
      const v = view.getFloat32(offset, littleEndian);
      return Number.isNaN(v) ? null : v;
    }
    default:
      return null;
  }
}

export function parseFitBinary(arrayBuffer, maxChartPoints = 180) {
  const view = new DataView(arrayBuffer);
  if (view.byteLength < 14) {
    throw new Error('FIT-Datei zu klein oder beschädigt.');
  }

  const headerSize = view.getUint8(0);
  const dataSize = view.getUint32(4, true);
  const sig = String.fromCharCode(
    view.getUint8(8),
    view.getUint8(9),
    view.getUint8(10),
    view.getUint8(11)
  );
  if (sig !== '.FIT') {
    throw new Error('Keine gültige .FIT-Signatur gefunden.');
  }

  const endOffset = Math.min(view.byteLength, headerSize + dataSize);
  let pos = headerSize;
  const localDefs = new Map();
  const rawRecords = [];
  let manufacturer = null;
  let sport = null;
  let subSport = null;
  let firstTimestamp = null;

  while (pos < endOffset) {
    const recordHeader = view.getUint8(pos);
    pos += 1;

    // Compressed timestamp header (bit 7 == 1)
    if ((recordHeader & 0x80) !== 0) {
      const localMsgType = (recordHeader >> 5) & 0x03;
      const def = localDefs.get(localMsgType);
      if (!def) break;
      const msg = decodeDataMessage(view, pos, def);
      pos += def.totalBytes;
      if (def.globalMsgNum === 20) rawRecords.push(msg);
      continue;
    }

    const isDefinition = (recordHeader & 0x40) !== 0;
    const hasDevFields = (recordHeader & 0x20) !== 0;
    const localMsgType = recordHeader & 0x0f;

    if (isDefinition) {
      if (pos + 5 > endOffset) break;
      pos += 1; // reserved
      const arch = view.getUint8(pos);
      const littleEndian = arch === 0;
      pos += 1;
      const globalMsgNum = view.getUint16(pos, littleEndian);
      pos += 2;
      const numFields = view.getUint8(pos);
      pos += 1;

      const fields = [];
      let totalBytes = 0;
      for (let f = 0; f < numFields; f++) {
        if (pos + 3 > endOffset) break;
        const fieldDefNum = view.getUint8(pos);
        const size = view.getUint8(pos + 1);
        const baseType = view.getUint8(pos + 2);
        pos += 3;
        fields.push({ fieldDefNum, size, baseType });
        totalBytes += size;
      }

      if (hasDevFields && pos < endOffset) {
        const numDevFields = view.getUint8(pos);
        pos += 1;
        for (let d = 0; d < numDevFields; d++) {
          if (pos + 3 > endOffset) break;
          const devSize = view.getUint8(pos + 1);
          pos += 3;
          totalBytes += devSize;
        }
      }

      localDefs.set(localMsgType, { globalMsgNum, littleEndian, fields, totalBytes });
    } else {
      const def = localDefs.get(localMsgType);
      if (!def || pos + def.totalBytes > endOffset) break;
      const msg = decodeDataMessage(view, pos, def);
      pos += def.totalBytes;

      // Global Msg 0: file_id
      if (def.globalMsgNum === 0 && msg[1] != null) {
        manufacturer = msg[1];
      }
      // Global Msg 18: session
      if (def.globalMsgNum === 18) {
        if (msg[5] != null) sport = msg[5];
        if (msg[6] != null) subSport = msg[6];
      }
      // Global Msg 20: record
      if (def.globalMsgNum === 20) {
        if (msg[253] != null && firstTimestamp === null) {
          firstTimestamp = msg[253];
        }
        rawRecords.push(msg);
      }
    }
  }

  // Convert FIT record fields into clean telemetry points
  const parsedPoints = [];
  for (let i = 0; i < rawRecords.length; i++) {
    const r = rawRecords[i];
    const ts = r[253];
    const timeSec = (ts != null && firstTimestamp != null) ? Math.max(0, ts - firstTimestamp) : i;
    const hr = r[3] != null ? r[3] : null;
    const watts = r[7] != null ? r[7] : null;
    // Field 78 is enhanced_altitude (uint32, scale 5, offset 500), field 2 is altitude (uint16, scale 5, offset 500)
    let elevation = null;
    if (r[78] != null) {
      elevation = Math.round((r[78] / 5 - 500) * 10) / 10;
    } else if (r[2] != null) {
      elevation = Math.round((r[2] / 5 - 500) * 10) / 10;
    }

    if (hr !== null || watts !== null || elevation !== null) {
      parsedPoints.push({ timeSec, hr, watts, elevation });
    }
  }

  const downsampled = downsamplePoints(parsedPoints, maxChartPoints);
  const isZwift = manufacturer === 260 || subSport === 58; // 260 = Zwift manufacturer ID in FIT SDK

  return {
    isZwift,
    manufacturer,
    sport,
    subSport,
    startTimeISO: firstTimestamp ? new Date(FIT_EPOCH_OFFSET_MS + firstTimestamp * 1000).toISOString() : null,
    points: downsampled
  };
}

function decodeDataMessage(view, startPos, def) {
  const result = {};
  let cursor = startPos;
  for (const field of def.fields) {
    const expectedSize = BASE_TYPE_SIZES[field.baseType];
    if (expectedSize && field.size === expectedSize) {
      result[field.fieldDefNum] = readFieldValue(view, cursor, field.baseType, def.littleEndian);
    }
    cursor += field.size;
  }
  return result;
}

function downsamplePoints(points, targetCount) {
  if (points.length <= targetCount) return points;
  const bucketSize = points.length / targetCount;
  const out = [];
  for (let i = 0; i < targetCount; i++) {
    const start = Math.floor(i * bucketSize);
    const end = Math.min(points.length, Math.floor((i + 1) * bucketSize));
    let hrSum = 0, hrN = 0;
    let wSum = 0, wN = 0;
    let elSum = 0, elN = 0;
    let timeSec = points[start].timeSec;

    for (let j = start; j < end; j++) {
      const p = points[j];
      if (p.hr != null) { hrSum += p.hr; hrN++; }
      if (p.watts != null) { wSum += p.watts; wN++; }
      if (p.elevation != null) { elSum += p.elevation; elN++; }
    }
    out.push({
      timeSec,
      hr: hrN ? Math.round(hrSum / hrN) : null,
      watts: wN ? Math.round(wSum / wN) : null,
      elevation: elN ? Math.round(elSum / elN) : null
    });
  }
  return out;
}
