import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { palette } from "@/constants/theme";
import heartLogo from "../assets/images/heart-logo.png";
import { daysSince, formatKoreanDate, isValidDateStr, todayStr } from "@/lib/dates";
import { showAlert } from "@/lib/dialog";
import { groupPhotos, loadPhotos, NO_LOCATION, pickPhotos, uploadPhotoAssets } from "@/lib/photos";
import type { PickedAsset } from "@/lib/photos";
import { getStartDate, setStartDate } from "@/lib/storage";
import type { PhotoMemory } from "@/lib/types";

const MAX_WIDTH = 935;
const MODAL_MAX_WIDTH = 400;
const GAP = 1;

export default function HomeScreen() {
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const [startDate, setStartDateState] = useState<string | null>(null);
  const [loadingDate, setLoadingDate] = useState(true);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [photos, setPhotos] = useState<PhotoMemory[]>([]);
  const [adding, setAdding] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingAssets, setPendingAssets] = useState<PickedAsset[]>([]);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [previewVisible, setPreviewVisible] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;

      (async () => {
        const [saved, photoList] = await Promise.all([
          getStartDate(),
          loadPhotos().catch(() => [] as PhotoMemory[]),
        ]);
        if (active) {
          setStartDateState(saved);
          setPhotos(photoList);
          setLoadingDate(false);
        }
      })();

      return () => {
        active = false;
      };
    }, [])
  );

  async function handleAddPhoto() {
    if (adding) {
      return;
    }
    try {
      const assets = await pickPhotos();
      if (assets.length > 0) {
        setPendingAssets(assets);
        setPreviewIndex(0);
        setPreviewVisible(true);
      }
    } catch (error) {
      showAlert(
        "사진 추가 오류",
        error instanceof Error ? error.message : "알 수 없는 오류"
      );
    }
  }

  async function handleUploadPending() {
    if (adding || pendingAssets.length === 0) {
      return;
    }
    setPreviewVisible(false);
    setAdding(true);
    try {
      await uploadPhotoAssets(pendingAssets);
      setPhotos(await loadPhotos());
      setPendingAssets([]);
    } catch (error) {
      showAlert(
        "사진 추가 오류",
        error instanceof Error ? error.message : "알 수 없는 오류"
      );
    } finally {
      setAdding(false);
    }
  }

  async function refreshAll() {
    const [saved, photoList] = await Promise.all([
      getStartDate(),
      loadPhotos().catch(() => [] as PhotoMemory[]),
    ]);
    setStartDateState(saved);
    setPhotos(photoList);
  }

  function handleRefresh() {
    setRefreshing(true);
    refreshAll().finally(() => setRefreshing(false));
  }

  const gridWidth = Math.min(windowWidth, MAX_WIDTH);
  const cellWidth = Math.max((gridWidth - 2 * GAP) / 3, 0);

  return (
    <SafeAreaView
      style={[
        styles.screen,
        Platform.OS === "web"
          ? ({ height: "100dvh", width: "100%" } as any)
          : { flex: 1 },
      ]}
      edges={["top"]}>
      <View style={styles.column}>
        <ScrollView
          style={styles.list}
          contentContainerStyle={styles.scrollContent}
          overScrollMode="always"
          alwaysBounceVertical
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor="#ffffff"
              colors={["#ffffff"]}
            />
          }>
          <Hero
            startDate={startDate}
            loadingDate={loadingDate}
            onEditDate={() => setPickerVisible(true)}
            onAddPhoto={handleAddPhoto}
            onOpenCalendar={() => router.push("/calendar")}
            onOpenWish={() => router.push("/wish")}
          />
          {adding ? (
            <View style={styles.uploadingBanner}>
              <ActivityIndicator size="small" color="#ffffff" />
              <Text style={styles.uploadingText}>사진 업로드 중...</Text>
            </View>
          ) : null}
          <View style={styles.grid}>
            {groupPhotos(photos).map((group) => {
              const thumb = group.photos[0];
              const isMulti = group.photos.length > 1;
              return (
                <Pressable
                  key={group.key}
                  style={[styles.cell, { width: cellWidth }]}
                  onPress={() =>
                    router.push({
                      pathname: "/photo/[id]",
                      params: { id: group.key },
                    })
                  }>
                  <Image
                    source={{ uri: thumb.image_url }}
                    style={styles.cellImage}
                    contentFit="cover"
                    transition={150}
                  />
                  {isMulti ? (
                    <View style={styles.stackedBadge}>
                      <Ionicons name="copy" size={13} color="#ffffff" />
                    </View>
                  ) : null}
                  {thumb.location && thumb.location !== NO_LOCATION ? (
                    <View style={styles.locationBadge}>
                      <Ionicons name="location" size={11} color="#ffffff" />
                      <Text style={styles.locationText} numberOfLines={1}>
                        {thumb.location}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </View>

      <DatePickerModal
        visible={pickerVisible}
        initialValue={startDate ?? undefined}
        onClose={() => setPickerVisible(false)}
        onSave={async (date) => {
          await setStartDate(date);
          setStartDateState(date);
          setPickerVisible(false);
        }}
      />

      <Modal
        visible={previewVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewVisible(false)}>
        <View style={styles.previewBackdrop}>
          <View style={styles.previewHeader}>
            <Pressable
              onPress={() => {
                setPreviewVisible(false);
                setPendingAssets([]);
              }}
              hitSlop={8}>
              <Ionicons name="close" size={26} color="#ffffff" />
            </Pressable>
            <Text style={styles.previewTitle}>
              사진 미리보기
              {pendingAssets.length > 0 ? ` (${pendingAssets.length}장)` : ""}
            </Text>
            <Pressable
              onPress={handleUploadPending}
              hitSlop={8}
              style={styles.previewUploadBtn}>
              <Text style={styles.previewUploadText}>올리기</Text>
            </Pressable>
          </View>

          <View style={styles.previewStage}>
            {pendingAssets[previewIndex] ? (
              <Image
                source={{ uri: pendingAssets[previewIndex].uri }}
                style={styles.previewImage}
                contentFit="contain"
              />
            ) : null}
            {previewIndex === 0 ? (
              <View style={styles.previewMainBadge}>
                <Text style={styles.previewMainBadgeText}>메인</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.previewGridWrap}>
            <ScrollView contentContainerStyle={styles.previewGrid}>
              {pendingAssets.map((asset, i) => (
                <Pressable
                  key={`${asset.uri}-${i}`}
                  onPress={() => setPreviewIndex(i)}
                  style={[
                    styles.previewGridCell,
                    i === previewIndex && styles.previewGridCellActive,
                  ]}>
                  <Image
                    source={{ uri: asset.uri }}
                    style={styles.previewGridImage}
                    contentFit="cover"
                  />
                  <View style={styles.previewGridNum}>
                    <Text style={styles.previewGridNumText}>{i + 1}</Text>
                  </View>
                  {i === 0 ? (
                    <View style={styles.previewGridMain}>
                      <Text style={styles.previewGridMainText}>메인</Text>
                    </View>
                  ) : null}
                </Pressable>
              ))}
            </ScrollView>
          </View>

          <Text style={styles.previewHint}>
            첫 번째 사진이 메인(커버) 사진이 됩니다
          </Text>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function Hero({
  startDate,
  loadingDate,
  onEditDate,
  onAddPhoto,
  onOpenCalendar,
  onOpenWish,
}: {
  startDate: string | null;
  loadingDate: boolean;
  onEditDate: () => void;
  onAddPhoto: () => void;
  onOpenCalendar: () => void;
  onOpenWish: () => void;
}) {
  return (
    <View style={styles.hero}>
      <View style={styles.heroTop}>
        <View style={styles.ddayBlock}>
        <Image source={heartLogo} style={styles.logoImage} contentFit="contain" />

      {loadingDate ? (
        <ActivityIndicator color="#ffffff" style={styles.ddayLoading} />
      ) : startDate ? (
        <Pressable style={styles.ddayWrap} onPress={onEditDate}>
          <Text style={styles.ddayDate}>시작일 {formatKoreanDate(startDate)}</Text>
          <View style={styles.ddayRow}>
            <Text style={styles.ddayNumber}>+{daysSince(startDate)}</Text>
            <Text style={styles.ddayUnit}>일</Text>
          </View>
        </Pressable>
      ) : (
        <Pressable style={styles.ddayWrap} onPress={onEditDate}>
          <Text style={styles.ddayDate}>시작일 입력하기</Text>
          <View style={styles.ddayRow}>
            <Ionicons name="add" size={22} color="#ffffff" />
          </View>
        </Pressable>
      )}
        </View>
      </View>

      <View style={styles.iconRow}>
        <IconButton icon="add-circle" onPress={onAddPhoto} />
        <IconButton icon="calendar" onPress={onOpenCalendar} />
        <IconButton icon="heart" onPress={onOpenWish} />
      </View>
    </View>
  );
}

function IconButton({
  icon,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
}) {
  return (
    <Pressable style={styles.iconButton} onPress={onPress} hitSlop={6}>
      <Ionicons name={icon} size={20} color="#ffffff" />
    </Pressable>
  );
}

function DatePickerModal({
  visible,
  initialValue,
  onClose,
  onSave,
}: {
  visible: boolean;
  initialValue?: string;
  onClose: () => void;
  onSave: (date: string) => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      {visible ? (
        <DateForm initialValue={initialValue} onClose={onClose} onSave={onSave} />
      ) : null}
    </Modal>
  );
}

function DateForm({
  initialValue,
  onClose,
  onSave,
}: {
  initialValue?: string;
  onClose: () => void;
  onSave: (date: string) => void;
}) {
  const [text, setText] = useState(initialValue ?? "");
  const [error, setError] = useState<string | null>(null);

  function handleSave() {
    const trimmed = text.trim();
    if (!isValidDateStr(trimmed)) {
      setError("날짜를 YYYY-MM-DD 형식으로 입력해주세요.");
      return;
    }
    if (trimmed > todayStr()) {
      setError("미래 날짜는 입력할 수 없어요.");
      return;
    }
    onSave(trimmed);
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.modalBackdrop}>
      <View style={styles.modalCard}>
        <Text style={styles.modalTitle}>시작 날짜 입력</Text>
        <TextInput
          style={styles.input}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={palette.textFaint}
          value={text}
          onChangeText={(value) => {
            setText(value);
            setError(null);
          }}
          keyboardType="numbers-and-punctuation"
          autoFocus
        />
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
        <Pressable style={styles.todayButton} onPress={() => setText(todayStr())}>
          <Text style={styles.todayButtonText}>오늘로 채우기</Text>
        </Pressable>
        <View style={styles.modalActions}>
          <Pressable style={styles.cancelButton} onPress={onClose}>
            <Text style={styles.cancelButtonText}>취소</Text>
          </Pressable>
          <Pressable style={styles.saveButton} onPress={handleSave}>
            <Text style={styles.saveButtonText}>저장</Text>
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    backgroundColor: palette.background,
  },
  column: {
    flex: 1,
    width: "100%",
    maxWidth: MAX_WIDTH,
    alignSelf: "center",
  },
  list: {
    flex: 1,
  },
  hero: {
    alignItems: "flex-start",
    paddingTop: 18,
    paddingBottom: 18,
    paddingHorizontal: 16,
  },
  logoImage: {
    position: "absolute",
    right: "100%",
    marginRight: 12,
    top: "50%",
    marginTop: -23.5,
    width: 86,
    height: 47,
  },
  heroTop: {
    alignItems: "center",
    width: "100%",
    marginTop: 6,
    marginBottom: 14,
  },
  ddayBlock: {
    alignItems: "center",
    justifyContent: "center",
  },
  ddayLoading: {
    alignSelf: "center",
    marginVertical: 20,
  },
  ddayWrap: {
    alignItems: "center",
  },
  ddayDate: {
    fontSize: 13,
    color: palette.textMuted,
    fontWeight: "600",
    marginBottom: 4,
  },
  ddayRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 3,
  },
  ddayNumber: {
    fontSize: 22,
    fontWeight: "600",
    color: palette.text,
  },
  ddayUnit: {
    fontSize: 22,
    fontWeight: "600",
    color: palette.text,
  },
  iconRow: {
    flexDirection: "row",
    gap: 22,
  },
  iconButton: {
    padding: 4,
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 32,
  },
  uploadingBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    alignSelf: "center",
    backgroundColor: "rgba(0, 0, 0, 0.35)",
    borderRadius: 999,
    paddingVertical: 10,
    paddingHorizontal: 18,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  uploadingText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "700",
  },
  previewBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.95)",
  },
  previewHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 52,
    paddingBottom: 12,
  },
  previewTitle: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "800",
  },
  previewUploadBtn: {
    backgroundColor: palette.accent,
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 18,
  },
  previewUploadText: {
    color: palette.accentDark,
    fontSize: 15,
    fontWeight: "800",
  },
  previewStage: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  previewImage: {
    width: "100%",
    height: "100%",
  },
  previewMainBadge: {
    position: "absolute",
    top: 12,
    left: 20,
    backgroundColor: palette.accent,
    borderRadius: 999,
    paddingVertical: 5,
    paddingHorizontal: 12,
  },
  previewMainBadgeText: {
    color: palette.accentDark,
    fontSize: 13,
    fontWeight: "800",
  },
  previewGridWrap: {
    maxHeight: 220,
    paddingHorizontal: 12,
  },
  previewGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    paddingBottom: 4,
  },
  previewGridCell: {
    width: "31.5%",
    aspectRatio: 1,
    borderRadius: 8,
    overflow: "hidden",
    borderWidth: 2,
    borderColor: "transparent",
    backgroundColor: "#1c1c1e",
  },
  previewGridCellActive: {
    borderColor: "#ffffff",
  },
  previewGridImage: {
    width: "100%",
    height: "100%",
  },
  previewGridNum: {
    position: "absolute",
    top: 4,
    right: 4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  previewGridNumText: {
    color: "#ffffff",
    fontSize: 10,
    fontWeight: "800",
  },
  previewGridMain: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    paddingVertical: 2,
    alignItems: "center",
  },
  previewGridMainText: {
    color: "#ffffff",
    fontSize: 10,
    fontWeight: "800",
  },
  previewHint: {
    color: "rgba(255, 255, 255, 0.7)",
    fontSize: 13,
    textAlign: "center",
    paddingBottom: 28,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: GAP,
  },
  cell: {
    aspectRatio: 1,
    backgroundColor: palette.surfaceSolid,
    overflow: "hidden",
  },
  cellImage: {
    width: "100%",
    height: "100%",
  },
  stackedBadge: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  locationBadge: {
    position: "absolute",
    right: 5,
    bottom: 5,
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    maxWidth: "88%",
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    borderRadius: 8,
    paddingVertical: 3,
    paddingHorizontal: 6,
  },
  locationText: {
    color: "#ffffff",
    fontSize: 10,
    fontWeight: "700",
    flexShrink: 1,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.5)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  modalCard: {
    width: "100%",
    maxWidth: MODAL_MAX_WIDTH,
    backgroundColor: palette.surfaceSolid,
    borderRadius: 20,
    padding: 24,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: palette.text,
    marginBottom: 16,
  },
  input: {
    width: "100%",
    height: 52,
    backgroundColor: palette.background,
    borderRadius: 14,
    paddingHorizontal: 16,
    fontSize: 16,
    color: palette.text,
  },
  errorText: {
    marginTop: 8,
    fontSize: 13,
    color: "#FFF0F0",
    fontWeight: "700",
  },
  todayButton: {
    alignSelf: "flex-start",
    marginTop: 10,
  },
  todayButtonText: {
    fontSize: 14,
    color: palette.text,
    fontWeight: "700",
  },
  modalActions: {
    flexDirection: "row",
    gap: 12,
    marginTop: 20,
  },
  cancelButton: {
    flex: 1,
    height: 50,
    borderRadius: 14,
    backgroundColor: palette.background,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelButtonText: {
    fontSize: 16,
    fontWeight: "700",
    color: palette.text,
  },
  saveButton: {
    flex: 1,
    height: 50,
    borderRadius: 14,
    backgroundColor: palette.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  saveButtonText: {
    fontSize: 16,
    fontWeight: "800",
    color: palette.accentDark,
  },
});
