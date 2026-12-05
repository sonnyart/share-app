/**
 * 의존성 없는 순수 JS EXIF GPS 파서 (JPEG 전용).
 *
 * 네이티브(안드로이드/iOS)에서 expo-image-picker 의 asset.exif 가 GPS를
 * 담아주지 않는 경우가 있어, 파일 바이트에서 직접 GPS IFD 를 읽는다.
 * exifr(UMD) 는 네이티브에서 로드 시 크래시하므로 사용하지 않는다.
 */

export type GpsPoint = { latitude: number; longitude: number };

const TAG_GPS_IFD = 0x8825;
const GPS_LAT_REF = 0x0001;
const GPS_LAT = 0x0002;
const GPS_LON_REF = 0x0003;
const GPS_LON = 0x0004;

type IfdEntry = {
  tag: number;
  type: number;
  count: number;
  /** value 필드의 시작 위치 (인라인이면 값 자체, 아니면 오프셋이 들어있음) */
  fieldOffset: number;
  inline: boolean;
  byteLength: number;
};

function typeSize(type: number): number {
  switch (type) {
    case 1:
    case 2:
    case 7:
      return 1; // BYTE / ASCII / UNDEFINED
    case 3:
      return 2; // SHORT
    case 4:
    case 9:
      return 4; // LONG / SLONG
    case 5:
    case 10:
      return 8; // RATIONAL / SRATIONAL
    default:
      return 1;
  }
}

/** JPEG 세그먼트를 훑어 EXIF TIFF 헤더의 시작 위치를 찾는다 */
function findTiffStart(view: DataView, len: number): number | null {
  if (len < 4 || view.getUint16(0) !== 0xffd8) return null;

  let offset = 2;
  while (offset + 4 <= len) {
    if (view.getUint8(offset) !== 0xff) {
      offset += 1;
      continue;
    }

    const marker = view.getUint8(offset + 1);

    // length 필드가 없는 마커들
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }

    // 이미지 스캔 데이터 시작 → EXIF 는 그 앞에만 있다
    if (marker === 0xda || marker === 0xd9) return null;

    const segLen = view.getUint16(offset + 2);
    if (segLen < 2) return null;

    const dataStart = offset + 4;

    if (
      marker === 0xe1 &&
      segLen >= 8 &&
      dataStart + 6 <= len &&
      view.getUint8(dataStart) === 0x45 && // E
      view.getUint8(dataStart + 1) === 0x78 && // x
      view.getUint8(dataStart + 2) === 0x69 && // i
      view.getUint8(dataStart + 3) === 0x66 && // f
      view.getUint8(dataStart + 4) === 0x00 &&
      view.getUint8(dataStart + 5) === 0x00
    ) {
      return dataStart + 6;
    }

    offset = offset + 2 + segLen;
  }

  return null;
}

function readEntries(
  view: DataView,
  ifdStart: number,
  little: boolean,
  len: number
): IfdEntry[] {
  if (ifdStart + 2 > len) return [];

  const count = view.getUint16(ifdStart, little);
  const entries: IfdEntry[] = [];

  for (let i = 0; i < count; i++) {
    const base = ifdStart + 2 + i * 12;
    if (base + 12 > len) break;

    const tag = view.getUint16(base, little);
    const type = view.getUint16(base + 2, little);
    const n = view.getUint32(base + 4, little);
    const byteLength = typeSize(type) * n;

    entries.push({
      tag,
      type,
      count: n,
      fieldOffset: base + 8,
      inline: byteLength <= 4,
      byteLength,
    });
  }

  return entries;
}

function findEntry(
  view: DataView,
  ifdStart: number,
  little: boolean,
  len: number,
  tag: number
): IfdEntry | null {
  return readEntries(view, ifdStart, little, len).find((e) => e.tag === tag) ?? null;
}

/** 엔트리의 실제 값 위치(TIFF 시작 기준 절대 오프셋) */
function valueOffset(
  view: DataView,
  entry: IfdEntry,
  tiffStart: number,
  little: boolean
): number {
  if (entry.inline) return entry.fieldOffset;

  return tiffStart + view.getUint32(entry.fieldOffset, little);
}

function readRational(view: DataView, offset: number, little: boolean): number {
  const num = view.getUint32(offset, little);
  const den = view.getUint32(offset + 4, little);

  if (!den) return 0;

  return num / den;
}

function readAscii(
  view: DataView,
  entry: IfdEntry,
  tiffStart: number,
  little: boolean,
  len: number
): string {
  const start = valueOffset(view, entry, tiffStart, little);
  let out = "";

  for (let i = 0; i < entry.count; i++) {
    const pos = start + i;

    if (pos >= len) break;

    const code = view.getUint8(pos);
    if (!code) break;

    out += String.fromCharCode(code);
  }

  return out;
}

/** RATIONAL 3개(도/분/초) → 십진 도 */
function readDms(
  view: DataView,
  entry: IfdEntry,
  tiffStart: number,
  little: boolean,
  len: number
): number | null {
  if (entry.type !== 5 || entry.count < 3) return null;

  const start = valueOffset(view, entry, tiffStart, little);
  if (start + 24 > len) return null;

  const degrees = readRational(view, start, little);
  const minutes = readRational(view, start + 8, little);
  const seconds = readRational(view, start + 16, little);

  return degrees + minutes / 60 + seconds / 3600;
}

/** JPEG 바이트에서 EXIF GPS 좌표를 읽는다. 없거나 (0,0)이면 null */
export function parseGpsFromBuffer(buffer: ArrayBuffer): GpsPoint | null {
  try {
    const view = new DataView(buffer);
    const len = view.byteLength;
    const tiffStart = findTiffStart(view, len);

    if (tiffStart === null || tiffStart + 8 > len) return null;

    const b0 = view.getUint8(tiffStart);
    const b1 = view.getUint8(tiffStart + 1);

    let little: boolean;
    if (b0 === 0x49 && b1 === 0x49) {
      little = true;
    } else if (b0 === 0x4d && b1 === 0x4d) {
      little = false;
    } else {
      return null;
    }

    if (view.getUint16(tiffStart + 2, little) !== 0x002a) return null;

    const ifd0Start = tiffStart + view.getUint32(tiffStart + 4, little);
    const gpsPointer = findEntry(view, ifd0Start, little, len, TAG_GPS_IFD);

    if (!gpsPointer) return null;

    const gpsIfdStart = tiffStart + view.getUint32(gpsPointer.fieldOffset, little);
    if (gpsIfdStart + 2 > len) return null;

    const latEntry = findEntry(view, gpsIfdStart, little, len, GPS_LAT);
    const lonEntry = findEntry(view, gpsIfdStart, little, len, GPS_LON);

    if (!latEntry || !lonEntry) return null;

    const latRefEntry = findEntry(view, gpsIfdStart, little, len, GPS_LAT_REF);
    const lonRefEntry = findEntry(view, gpsIfdStart, little, len, GPS_LON_REF);

    const latRef = latRefEntry
      ? readAscii(view, latRefEntry, tiffStart, little, len)
      : "";
    const lonRef = lonRefEntry
      ? readAscii(view, lonRefEntry, tiffStart, little, len)
      : "";

    let latitude = readDms(view, latEntry, tiffStart, little, len);
    let longitude = readDms(view, lonEntry, tiffStart, little, len);

    if (latitude === null || longitude === null) return null;

    if (latitude === 0 && longitude === 0) return null;

    if (latRef.toUpperCase() === "S") latitude = -latitude;
    if (lonRef.toUpperCase() === "W") longitude = -longitude;

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;

    return { latitude, longitude };
  } catch {
    return null;
  }
}
