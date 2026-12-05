import { decode } from "base64-arraybuffer";
import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { Platform } from "react-native";

import { supabase } from "@/lib/supabase";
import type { PhotoGroup, PhotoMemory } from "@/lib/types";
import { parseGpsFromBuffer } from "@/lib/exifGps";
import { openWebPhotoPicker, openWebPhotoPickerOne } from "@/lib/webPicker";

/** 사진 전체 목록 (최신순) */
export async function loadPhotos(): Promise<PhotoMemory[]> {
  const { data, error } = await supabase
    .from("photos")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []) as PhotoMemory[];
}

/** 사진을 한 페이지(그룹) 단위로 묶기. group_id가 있으면 그룹, 없으면(옛 사진) 낱장 처리 */
export function groupPhotos(photos: PhotoMemory[]): PhotoGroup[] {
  const map = new Map<string, PhotoMemory[]>();

  for (const photo of photos) {
    const key = photo.group_id ?? photo.id;
    const list = map.get(key) ?? [];
    list.push(photo);
    map.set(key, list);
  }

  return [...map.entries()].map(([key, list]) => ({
    key,
    // 업로드(선택) 순서대로 정렬 → 첫 번째 사진이 그룹의 메인(커버) 사진
    photos: [...list].sort((a, b) =>
      (a.created_at ?? "").localeCompare(b.created_at ?? "")
    ),
  }));
}

/** group_id 컬럼이 uuid 타입이라, 유효한 UUID v4를 생성해야 함 */
function genId(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function formatPhotoDate(date: Date): string {
  return `${date.getFullYear()}.${date.getMonth() + 1}.${date.getDate()}`;
}

function getPhotoDateFromExif(exif: any): string {
  const photoDate = exif?.DateTimeOriginal || exif?.DateTime;

  if (!photoDate) {
    return formatPhotoDate(new Date());
  }

  return String(photoDate).split(" ")[0].replaceAll(":", ".");
}

/** 위치 정보가 없을 때 표시할 문구 */
export const NO_LOCATION = "위치 정보 없음";

function formatCoord(latitude: number, longitude: number): string {
  return `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
}

/** 웹에서는 expo-location reverseGeocodeAsync를 지원하지 않으므로 OSM(Nominatim)으로 대체 */
async function reverseGeocodeWeb(
  latitude: number,
  longitude: number
): Promise<string> {
  const url =
    "https://nominatim.openstreetmap.org/reverse" +
    `?format=jsonv2&lat=${latitude}&lon=${longitude}&accept-language=ko`;

  const res = await fetch(url, { headers: { Accept: "application/json" } });

  if (!res.ok) {
    throw new Error(`geocode ${res.status}`);
  }

  const data = await res.json();
  const address = data?.address;

  if (!address) {
    throw new Error("no address");
  }

  const city =
    address.city ||
    address.town ||
    address.village ||
    address.municipality ||
    address.county;
  const district = address.borough || address.suburb || address.district;
  const place = [city, district].filter(Boolean).join(" ");

  if (place) {
    return place;
  }

  const region = [address.state, address.country].filter(Boolean).join(" ");

  if (region) {
    return region;
  }

  throw new Error("no place name");
}

async function reverseGeocodeText(
  latitude: number,
  longitude: number
): Promise<string> {
  try {
    if (Platform.OS === "web") {
      return await reverseGeocodeWeb(latitude, longitude);
    }

    const addresses = await Location.reverseGeocodeAsync({
      latitude,
      longitude,
    });

    const address = addresses[0];

    if (!address) {
      return formatCoord(latitude, longitude);
    }

    return (
      [address.city, address.district].filter(Boolean).join(" ") ||
      [address.region, address.country].filter(Boolean).join(" ") ||
      formatCoord(latitude, longitude)
    );
  } catch {
    return formatCoord(latitude, longitude);
  }
}

function toDmsDecimal(parts: number[]): number | null {
  if (parts.length < 3 || !parts.every((n) => Number.isFinite(n))) {
    return null;
  }

  return parts[0] + parts[1] / 60 + parts[2] / 3600;
}

function getGpsNumber(value: any): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === "string") {
    const parts = value
      .split(/[,\s]+/)
      .map((part) => Number(part))
      .filter((n) => Number.isFinite(n));

    if (parts.length >= 3) {
      return toDmsDecimal(parts.slice(0, 3));
    }

    const single = Number(value);
    return Number.isFinite(single) ? single : null;
  }

  if (Array.isArray(value) && value.length >= 3) {
    return toDmsDecimal(value.slice(0, 3).map((part: any) => Number(part)));
  }

  return null;
}

/** 웹에서 파일 바이트의 EXIF GPS를 읽기. exifr을 동적 import 하므로 네이티브에서는 로드되지 않음 */
async function readGpsFromFile(
  arrayBuffer: ArrayBuffer
): Promise<{ latitude: number; longitude: number } | null> {
  try {
    const mod: any = await import("exifr");
    const gpsFn = mod.gps ?? mod.default?.gps;
    if (typeof gpsFn !== "function") {
      return null;
    }

    const result = await gpsFn(arrayBuffer);
    if (
      !result ||
      typeof result.latitude !== "number" ||
      typeof result.longitude !== "number"
    ) {
      return null;
    }

    return { latitude: result.latitude, longitude: result.longitude };
  } catch {
    return null;
  }
}

/** 웹에서 파일 바이트의 촬영일(EXIF) 읽기 → "2024.1.5" 형식. 없으면 null */
async function readDateFromFile(arrayBuffer: ArrayBuffer): Promise<string | null> {
  try {
    const mod: any = await import("exifr");
    const parseFn = mod.parse ?? mod.default?.parse;
    if (typeof parseFn !== "function") {
      return null;
    }

    const tags = ["DateTimeOriginal", "CreateDate", "DateTimeDigitized"];
    const data = await parseFn(arrayBuffer, tags);
    const raw = data?.DateTimeOriginal ?? data?.CreateDate ?? data?.DateTimeDigitized;

    if (!raw) {
      return null;
    }

    const date = raw instanceof Date ? raw : new Date(raw);

    if (Number.isNaN(date.getTime())) {
      return null;
    }

    return formatPhotoDate(date);
  } catch {
    return null;
  }
}

/** 사진의 촬영일. 네이티브는 asset.exif, 웹은 파일 바이트에서 읽고, 없으면 오늘 날짜 */
async function getPhotoDate(
  exif: any,
  arrayBuffer: ArrayBuffer
): Promise<string> {
  if (Platform.OS === "web") {
    return (await readDateFromFile(arrayBuffer)) ?? formatPhotoDate(new Date());
  }

  return getPhotoDateFromExif(exif);
}

/** 사진 GPS 좌표를 장소명으로. 파일 바이트(JPEG) → 웹 exifr → asset.exif 순. GPS 없거나 (0,0)이면 null */
async function getPhotoLocationText(
  exif: any,
  arrayBuffer: ArrayBuffer
): Promise<string | null> {
  let latitude: number | null = null;
  let longitude: number | null = null;

  // 1) 파일 바이트에서 직접 GPS 파싱 (JPEG). 웹/네이티브 공통으로 가장 정확.
  const fromFile = parseGpsFromBuffer(arrayBuffer);

  if (fromFile) {
    latitude = fromFile.latitude;
    longitude = fromFile.longitude;
  } else if (Platform.OS === "web") {
    // 2) 웹은 HEIC/PNG 등 다른 포맷도 exifr 로 시도
    const gps = await readGpsFromFile(arrayBuffer);
    latitude = gps?.latitude ?? null;
    longitude = gps?.longitude ?? null;
  } else {
    // 3) 네이티브 fallback: asset.exif
    latitude = getGpsNumber(exif?.GPSLatitude);
    longitude = getGpsNumber(exif?.GPSLongitude);

    if (latitude !== null && longitude !== null) {
      latitude = exif?.GPSLatitudeRef === "S" ? -latitude : latitude;
      longitude = exif?.GPSLongitudeRef === "W" ? -longitude : longitude;
    }
  }

  if (latitude === null || longitude === null) {
    return null;
  }

  if (latitude === 0 && longitude === 0) {
    return null;
  }

  return reverseGeocodeText(latitude, longitude);
}

/** 웹/네이티브 공통으로 파일을 ArrayBuffer로 읽기 (웹은 fetch, 네이티브는 FileSystem) */
async function readFileAsArrayBuffer(uri: string): Promise<ArrayBuffer> {
  if (Platform.OS === "web") {
    const res = await fetch(uri);
    return await res.arrayBuffer();
  }

  const base64 = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return decode(base64);
}

/** 사진 선택 → Storage 업로드 → DB 저장. 최대 10장, 취소 시 빈 배열 반환 */
const MAX_PHOTOS = 10;

export type PickedAsset = ImagePicker.ImagePickerAsset;

/** 사진 선택만 (업로드 X). 취소 시 빈 배열 */
export async function pickPhotos(): Promise<PickedAsset[]> {
  // 웹(아이폰 Safari)은 expo-image-picker의 합성 클릭이 씹히므로 직접 만든 input 사용
  if (Platform.OS === "web") {
    const picked = await openWebPhotoPicker(MAX_PHOTOS);
    return picked as unknown as PickedAsset[];
  }

  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();

  if (permission.status !== "granted") {
    throw new Error("사진 접근 권한이 필요해요.");
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsMultipleSelection: true,
    selectionLimit: MAX_PHOTOS,
    quality: 0.8,
    exif: true,
  });

  if (result.canceled) {
    return [];
  }

  return result.assets.slice(0, MAX_PHOTOS);
}

/** 선택된 사진들을 한 그룹으로 업로드 (선택 순서 유지) */
export async function uploadPhotoAssets(
  assets: PickedAsset[]
): Promise<PhotoMemory[]> {
  const groupId = genId();
  const added: PhotoMemory[] = [];

  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i];

    const arrayBuffer = await readFileAsArrayBuffer(asset.uri);
    const filePath = `${Date.now()}-${i}.jpg`;

    const { error: uploadError } = await supabase.storage
      .from("photos")
      .upload(filePath, arrayBuffer, {
        contentType: "image/jpeg",
        upsert: false,
      });

    if (uploadError) {
      throw new Error(`사진 업로드 실패: ${uploadError.message}`);
    }

    const { data: publicUrlData } = supabase.storage
      .from("photos")
      .getPublicUrl(filePath);

    const imageUrl = publicUrlData.publicUrl;
    const photoDate = await getPhotoDate(asset.exif, arrayBuffer);
    const exifLocation = await getPhotoLocationText(asset.exif, arrayBuffer);
    const location = exifLocation ?? NO_LOCATION;

    const { data: inserted, error: insertError } = await supabase
      .from("photos")
      .insert({
        image_url: imageUrl,
        file_path: filePath,
        date: photoDate,
        location,
        group_id: groupId,
      })
      .select()
      .single();

    if (insertError) {
      throw new Error(`사진 저장 실패: ${insertError.message}`);
    }

    added.push(inserted as PhotoMemory);
  }

  return added;
}

/** 사진 선택 → 바로 업로드 (미리보기 없는 단순 흐름). 취소 시 빈 배열 */
export async function addPhotos(): Promise<PhotoMemory[]> {
  const assets = await pickPhotos();
  if (assets.length === 0) {
    return [];
  }
  return uploadPhotoAssets(assets);
}

/** 사진 한 장을 다른 사진으로 교체 (같은 id 유지, 새 파일 업로드 + 기존 파일 삭제). 취소 시 null */
export async function replacePhoto(photo: PhotoMemory): Promise<PhotoMemory | null> {
  let asset: PickedAsset | null = null;

  if (Platform.OS === "web") {
    const picked = await openWebPhotoPickerOne();
    if (!picked) {
      return null;
    }
    asset = picked as unknown as PickedAsset;
  } else {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (permission.status !== "granted") {
      throw new Error("사진 접근 권한이 필요해요.");
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.8,
      exif: true,
    });

    if (result.canceled) {
      return null;
    }

    asset = result.assets[0];
  }

  if (!asset) {
    return null;
  }

  const arrayBuffer = await readFileAsArrayBuffer(asset.uri);
  const filePath = `${Date.now()}-replace.jpg`;

  const { error: uploadError } = await supabase.storage
    .from("photos")
    .upload(filePath, arrayBuffer, {
      contentType: "image/jpeg",
      upsert: false,
    });

  if (uploadError) {
    throw new Error(`사진 업로드 실패: ${uploadError.message}`);
  }

  const { data: publicUrlData } = supabase.storage
    .from("photos")
    .getPublicUrl(filePath);

  const imageUrl = publicUrlData.publicUrl;
  const photoDate = await getPhotoDate(asset.exif, arrayBuffer);
  const exifLocation = await getPhotoLocationText(asset.exif, arrayBuffer);
  const location = exifLocation ?? NO_LOCATION;

  const { data: updated, error: updateError } = await supabase
    .from("photos")
    .update({
      image_url: imageUrl,
      file_path: filePath,
      date: photoDate,
      location,
    })
    .eq("id", photo.id)
    .select()
    .single();

  if (updateError) {
    throw new Error(`사진 수정 실패: ${updateError.message}`);
  }

  if (photo.file_path) {
    const { error: removeError } = await supabase.storage
      .from("photos")
      .remove([photo.file_path]);

    if (removeError) {
      console.log("기존 파일 삭제 실패(무시):", removeError.message);
    }
  }

  return updated as PhotoMemory;
}

/** 여러 사진을 한 번에 삭제 (Storage + DB) */
export async function deletePhotos(photos: PhotoMemory[]): Promise<void> {
  const paths = photos.map((p) => p.file_path).filter(Boolean);
  const ids = photos.map((p) => p.id).filter(Boolean);

  if (paths.length > 0) {
    const { error: storageError } = await supabase.storage
      .from("photos")
      .remove(paths);

    if (storageError) {
      throw new Error(`사진 파일 삭제 실패: ${storageError.message}`);
    }
  }

  if (ids.length > 0) {
    const { error: dbError } = await supabase
      .from("photos")
      .delete()
      .in("id", ids);

    if (dbError) {
      throw new Error(`사진 기록 삭제 실패: ${dbError.message}`);
    }
  }
}
