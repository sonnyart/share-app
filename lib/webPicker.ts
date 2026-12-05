/**
 * 웹(아이폰 Safari 포함) 전용 사진 선택기.
 *
 * expo-image-picker의 웹 구현은 `input.dispatchEvent(new MouseEvent("click"))`로
 * 파일 창을 여는데, 사파리는 사용자 제스처 안의 "진짜" 클릭만 인정해서 선택이
 * 씹히거나(아무 일도 안 일어남) change/cancel 이벤트가 중복으로 들어와
 * "removeChild is not a child of this node" 예외가 난다.
 *
 * 그래서 웹에서는 파일 input을 우리가 직접 만들어 터치 이벤트 안에서
 * `input.click()`을 호출한다. 네이티브 번들에서도 안전하도록
 * 모듈 최상단에서는 DOM을 건드리지 않는다(함수 안에서만 사용).
 */

const DEFAULT_LIMIT = 10;

export type WebPickedPhoto = {
  uri: string;
  file: File;
  fileName: string;
  width: number;
  height: number;
  exif: undefined;
};

function toPickedPhoto(file: File): WebPickedPhoto {
  return {
    uri: URL.createObjectURL(file),
    file,
    fileName: file.name,
    width: 0,
    height: 0,
    exif: undefined,
  };
}

/** 사용자의 실제 터치(제스처) 안에서 즉시 호출해야 파일 창이 열린다 */
export function openWebPhotoPicker(
  limit: number = DEFAULT_LIMIT
): Promise<WebPickedPhoto[]> {
  if (typeof document === "undefined") {
    return Promise.resolve([]);
  }

  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.multiple = true;
  input.setAttribute("data-share-picker", "1");
  input.style.position = "fixed";
  input.style.left = "-10000px";
  input.style.top = "0";
  input.style.width = "1px";
  input.style.height = "1px";
  input.style.opacity = "0";
  document.body.appendChild(input);

  return new Promise<WebPickedPhoto[]>((resolve) => {
    let settled = false;

    const finish = (photos: WebPickedPhoto[]) => {
      if (settled) {
        return;
      }
      settled = true;
      input.remove();
      resolve(photos);
    };

    input.addEventListener("change", () => {
      const files = Array.from(input.files ?? []).slice(0, limit);
      finish(files.map(toPickedPhoto));
    });

    // 사파리는 파일 창을 그냥 닫아도 cancel 이벤트가 오지 않는 경우가 있다.
    input.addEventListener("cancel", () => finish([]));

    window.addEventListener(
      "focus",
      () => {
        window.setTimeout(() => {
          if (!settled && (input.files?.length ?? 0) === 0) {
            finish([]);
          }
        }, 1500);
      },
      { once: true }
    );

    input.click();
  });
}

/** 한 장만 고르기 (사진 교체용) */
export async function openWebPhotoPickerOne(): Promise<WebPickedPhoto | null> {
  const photos = await openWebPhotoPicker(1);
  return photos[0] ?? null;
}
