"use client";

import { ChangeEvent, FormEvent, PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";

type MenuItem = {
  id: string;
  title: string;
  url: string;
  icon: string;
  favorite: boolean;
  order: number;
  createdAt: string;
  updatedAt: string;
};

type RecentItem = { id: string; visitedAt: string };
type Toast = { message: string; kind: "info" | "error" } | null;
type MealInfo = { date: string; dishes: string[]; calories: string };
type MealState =
  | { status: "loading" }
  | { status: "ready"; meal: MealInfo }
  | { status: "empty" }
  | { status: "error" };

const MAX_ITEMS = 10;
const MAX_RECENT = 5;
const MEAL_CACHE_HOURS = 6;
const NEIS_OFFICE_CODE = "J10";
const NEIS_SCHOOL_CODE = "7681108";
const DEFAULT_MENU_ITEMS: MenuItem[] = [];
const STORAGE_KEYS = {
  menuItems: "wasuk_quick_menu_items_v1",
  recentItems: "wasuk_quick_menu_recent_v1",
  settings: "wasuk_quick_menu_settings_v1",
  mealCache: "wasuk_quick_menu_meal_v1",
};
const MESSAGE_TYPES = {
  requestState: "wasuk-quick-menu:request-state",
  syncState: "wasuk-quick-menu:sync-state",
} as const;

const emptyDraft = { title: "", url: "", icon: "🔗", favorite: true };

function isMenuItem(value: unknown): value is MenuItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<MenuItem>;
  return (
    typeof item.id === "string" &&
    typeof item.title === "string" &&
    typeof item.url === "string" &&
    typeof item.icon === "string" &&
    typeof item.favorite === "boolean" &&
    typeof item.order === "number"
  );
}

function isRecentItem(value: unknown): value is RecentItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<RecentItem>;
  return typeof item.id === "string" && typeof item.visitedAt === "string";
}

function normalizeUrl(raw: string) {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function readItems(): MenuItem[] {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.menuItems);
    if (!saved) {
      const seeded = DEFAULT_MENU_ITEMS.map((item, order) => ({ ...item, id: item.id || newId(), order }));
      if (seeded.length) localStorage.setItem(STORAGE_KEYS.menuItems, JSON.stringify(seeded));
      return seeded;
    }
    const parsed: unknown = JSON.parse(saved);
    return Array.isArray(parsed) ? parsed.filter(isMenuItem).slice(0, MAX_ITEMS) : [];
  } catch (error) {
    console.error("퀵메뉴 데이터를 불러오지 못했습니다.", error);
    return [];
  }
}

function readRecent(): RecentItem[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEYS.recentItems) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isRecentItem).slice(0, MAX_RECENT);
  } catch (error) {
    console.error("최근 방문 데이터를 복구했습니다.", error);
    return [];
  }
}

function writeStorage(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value));
}

function notifyOpener(items: MenuItem[], recent: RecentItem[]) {
  if (!window.opener || window.opener === window || window.opener.closed) return;
  window.opener.postMessage(
    { type: MESSAGE_TYPES.syncState, items, recent },
    window.location.origin,
  );
}

function orderForDisplay(items: MenuItem[]) {
  return [...items].sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.order - b.order);
}

function getSeoulDateKey() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}${values.month}${values.day}`;
}

function cleanDishNames(raw: string) {
  return raw
    .split(/<br\s*\/?>/i)
    .map((dish) => dish.replace(/<[^>]+>/g, "").replace(/\s*\([\d.\s]+\)\s*$/, "").trim())
    .filter(Boolean);
}

function readMealResponse(value: unknown): MealInfo | null {
  if (!value || typeof value !== "object") return null;
  const sections = (value as { mealServiceDietInfo?: unknown }).mealServiceDietInfo;
  if (!Array.isArray(sections)) return null;
  const rowSection = sections.find((section) => {
    if (!section || typeof section !== "object") return false;
    return Array.isArray((section as { row?: unknown }).row);
  }) as { row?: unknown[] } | undefined;
  const row = rowSection?.row?.[0];
  if (!row || typeof row !== "object") return null;
  const meal = row as { MLSV_YMD?: unknown; DDISH_NM?: unknown; CAL_INFO?: unknown };
  if (typeof meal.MLSV_YMD !== "string" || typeof meal.DDISH_NM !== "string") return null;
  return {
    date: meal.MLSV_YMD,
    dishes: cleanDishNames(meal.DDISH_NM),
    calories: typeof meal.CAL_INFO === "string" ? meal.CAL_INFO : "",
  };
}

function MealBar() {
  const [mealState, setMealState] = useState<MealState>({ status: "loading" });
  const [dateLabel, setDateLabel] = useState("");

  useEffect(() => {
    const dateKey = getSeoulDateKey();
    setDateLabel(new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul",
      month: "numeric",
      day: "numeric",
      weekday: "short",
    }).format(new Date()));

    try {
      const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.mealCache) ?? "null") as {
        date?: unknown;
        savedAt?: unknown;
        meal?: unknown;
      } | null;
      if (
        cached?.date === dateKey &&
        typeof cached.savedAt === "number" &&
        Date.now() - cached.savedAt < MEAL_CACHE_HOURS * 60 * 60 * 1000
      ) {
        if (cached.meal === null) {
          setMealState({ status: "empty" });
          return;
        } else {
          const meal = readMealResponse({ mealServiceDietInfo: [{ row: [cached.meal] }] });
          if (meal) {
            setMealState({ status: "ready", meal });
            return;
          }
        }
      }
    } catch {
      localStorage.removeItem(STORAGE_KEYS.mealCache);
    }

    const params = new URLSearchParams({
      Type: "json",
      pIndex: "1",
      pSize: "5",
      ATPT_OFCDC_SC_CODE: NEIS_OFFICE_CODE,
      SD_SCHUL_CODE: NEIS_SCHOOL_CODE,
      MLSV_YMD: dateKey,
    });
    const controller = new AbortController();
    fetch(`https://open.neis.go.kr/hub/mealServiceDietInfo?${params}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`NEIS ${response.status}`);
        return response.json() as Promise<unknown>;
      })
      .then((data) => {
        const meal = readMealResponse(data);
        setMealState(meal ? { status: "ready", meal } : { status: "empty" });
        try {
          const cacheRow = meal ? {
            MLSV_YMD: meal.date,
            DDISH_NM: meal.dishes.join("<br/>"),
            CAL_INFO: meal.calories,
          } : null;
          localStorage.setItem(STORAGE_KEYS.mealCache, JSON.stringify({ date: dateKey, savedAt: Date.now(), meal: cacheRow }));
        } catch {
          // 급식 캐시는 저장하지 못해도 화면 표시에는 영향이 없습니다.
        }
      })
      .catch((error) => {
        if ((error as Error).name !== "AbortError") setMealState({ status: "error" });
      });
    return () => controller.abort();
  }, []);

  const mealText = mealState.status === "ready"
    ? mealState.meal.dishes.join(" · ")
    : mealState.status === "loading"
      ? "급식 정보를 불러오는 중…"
      : mealState.status === "empty"
        ? "오늘은 등록된 급식이 없습니다."
        : "급식 정보를 불러오지 못했습니다.";

  return (
    <section className="meal-bar" aria-label="오늘의 급식" title={mealText}>
      <div className="meal-label"><span aria-hidden="true">🍽️</span><strong>오늘의 급식</strong><small className="meal-date">{dateLabel}</small></div>
      <div className="meal-divider" aria-hidden="true" />
      <p className={`meal-items ${mealState.status}`}>{mealText}</p>
      {mealState.status === "ready" && mealState.meal.calories && <span className="meal-kcal">{mealState.meal.calories}</span>}
      <span className="meal-source">나이스</span>
    </section>
  );
}

function useQuickMenuData() {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const [ready, setReady] = useState(false);
  const [toast, setToast] = useState<Toast>(null);

  useEffect(() => {
    setItems(readItems());
    setRecent(readRecent());
    setReady(true);
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === STORAGE_KEYS.menuItems) setItems(readItems());
      if (!event.key || event.key === STORAGE_KEYS.recentItems) setRecent(readRecent());
    };
    const syncWindows = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || !event.data || typeof event.data !== "object") return;
      const message = event.data as { type?: unknown; items?: unknown; recent?: unknown };

      if (message.type === MESSAGE_TYPES.requestState) {
        const sourceWindow = event.source as Window | null;
        sourceWindow?.postMessage(
          { type: MESSAGE_TYPES.syncState, items: readItems(), recent: readRecent() },
          window.location.origin,
        );
        return;
      }

      if (message.type !== MESSAGE_TYPES.syncState || !Array.isArray(message.items) || !Array.isArray(message.recent)) return;
      const syncedItems = message.items.filter(isMenuItem).slice(0, MAX_ITEMS).map((item, order) => ({ ...item, order }));
      const validIds = new Set(syncedItems.map((item) => item.id));
      const syncedRecent = message.recent.filter(isRecentItem).filter((entry) => validIds.has(entry.id)).slice(0, MAX_RECENT);
      try {
        writeStorage(STORAGE_KEYS.menuItems, syncedItems);
        writeStorage(STORAGE_KEYS.recentItems, syncedRecent);
      } catch (error) {
        console.error("관리창의 퀵메뉴 상태를 저장하지 못했습니다.", error);
      }
      setItems(syncedItems);
      setRecent(syncedRecent);
    };
    window.addEventListener("storage", sync);
    window.addEventListener("message", syncWindows);
    if (window.opener && window.opener !== window) {
      window.opener.postMessage({ type: MESSAGE_TYPES.requestState }, window.location.origin);
    }
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("message", syncWindows);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const persistItems = (next: MenuItem[]) => {
    const normalized = next.map((item, order) => ({ ...item, order }));
    try {
      writeStorage(STORAGE_KEYS.menuItems, normalized);
      setItems(normalized);
      const validIds = new Set(normalized.map((item) => item.id));
      const nextRecent = recent.filter((item) => validIds.has(item.id));
      writeStorage(STORAGE_KEYS.recentItems, nextRecent);
      setRecent(nextRecent);
      notifyOpener(normalized, nextRecent);
      return true;
    } catch (error) {
      console.error("퀵메뉴를 저장하지 못했습니다.", error);
      setToast({ message: "브라우저에 저장하지 못했습니다. 사이트 저장 공간을 확인해 주세요.", kind: "error" });
      return false;
    }
  };

  const visit = (item: MenuItem) => {
    const next = [{ id: item.id, visitedAt: new Date().toISOString() }, ...recent.filter((entry) => entry.id !== item.id)].slice(0, MAX_RECENT);
    try {
      writeStorage(STORAGE_KEYS.recentItems, next);
      setRecent(next);
      notifyOpener(items, next);
    } catch (error) {
      console.error("최근 방문을 저장하지 못했습니다.", error);
    }
    const opened = window.open("about:blank", "_blank");
    if (!opened) {
      setToast({ message: "새 탭이 열리지 않았습니다. 브라우저의 팝업 허용 설정을 확인해 주세요.", kind: "error" });
      return;
    }
    opened.opener = null;
    opened.location.replace(item.url);
  };

  return { items, recent, ready, toast, setToast, persistItems, visit };
}

function ToastMessage({ toast }: { toast: Toast }) {
  if (!toast) return null;
  return <div className={`toast ${toast.kind}`} role="status">{toast.message}</div>;
}

function QuickBar() {
  const { items, recent, ready, toast, visit } = useQuickMenuData();
  const barRef = useRef<HTMLElement>(null);
  const [visibleCount, setVisibleCount] = useState(6);
  const displayed = useMemo(() => orderForDisplay(items), [items]);

  useEffect(() => {
    if (!barRef.current) return;
    const update = (width: number) => {
      if (width >= 1120) setVisibleCount(8);
      else if (width >= 860) setVisibleCount(6);
      else if (width >= 680) setVisibleCount(5);
      else if (width >= 540) setVisibleCount(4);
      else if (width >= 410) setVisibleCount(3);
      else setVisibleCount(2);
    };
    const observer = new ResizeObserver(([entry]) => update(entry.contentRect.width));
    observer.observe(barRef.current);
    return () => observer.disconnect();
  }, []);

  const hasMore = displayed.length > visibleCount || recent.length > 0;

  return (
    <main className="embed-shell quick-shell">
      <MealBar />
      <section className="quick-bar" ref={barRef} aria-label="나의 퀵메뉴">
        <div className="brand" title="나의 퀵메뉴"><span aria-hidden="true">★</span><strong>나의 퀵메뉴</strong></div>
        <div className="divider" aria-hidden="true" />
        <div className="menu-strip">
          {!ready ? <span className="empty-message">퀵메뉴를 불러오는 중…</span> : displayed.length === 0 ? (
            <span className="empty-message">자주 사용하는 페이지를 추가해 보세요</span>
          ) : displayed.slice(0, visibleCount).map((item) => (
            <button className="menu-chip" type="button" key={item.id} onClick={() => visit(item)} title={`${item.title} — 새 탭에서 열기`}>
              <span className="chip-icon" aria-hidden="true">{item.icon || "🔗"}</span><span>{item.title}</span>
              {item.favorite && <span className="favorite-dot" aria-label="즐겨찾기">★</span>}
            </button>
          ))}
        </div>
        <div className="bar-actions">
          <a className="action-button primary" href="?compact=add" aria-label="현재 노션 퀵메뉴에 추가">＋ <span>추가</span></a>
          <a className="action-button" href="?compact=manage" aria-label="현재 노션 퀵메뉴 관리">{hasMore ? "더보기" : "관리"}<span aria-hidden="true">›</span></a>
        </div>
      </section>
      <ToastMessage toast={toast} />
    </main>
  );
}

function CompactManager({ initialMode }: { initialMode: "add" | "manage" }) {
  const { items, ready, toast, setToast, persistItems } = useQuickMenuData();
  const [selectedId, setSelectedId] = useState("");
  const [editingId, setEditingId] = useState<string | null>(initialMode === "add" ? "new" : null);
  const [draft, setDraft] = useState(emptyDraft);

  const selectedItem = items.find((item) => item.id === selectedId) ?? items[0];

  useEffect(() => {
    if (!selectedId && items[0]) setSelectedId(items[0].id);
  }, [items, selectedId]);

  const returnToQuickMenu = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("compact");
    url.searchParams.delete("manage");
    url.searchParams.delete("action");
    window.location.replace(url.href);
  };

  const beginAdd = () => {
    if (items.length >= MAX_ITEMS) {
      setToast({ message: `최대 ${MAX_ITEMS}개까지 등록할 수 있습니다.`, kind: "error" });
      return;
    }
    setDraft(emptyDraft);
    setEditingId("new");
  };

  const beginEdit = () => {
    if (!selectedItem) return;
    setDraft({ title: selectedItem.title, url: selectedItem.url, icon: selectedItem.icon, favorite: selectedItem.favorite });
    setEditingId(selectedItem.id);
  };

  const saveCompact = (event: FormEvent) => {
    event.preventDefault();
    const title = draft.title.trim();
    const url = normalizeUrl(draft.url);
    if (!title) return setToast({ message: "메뉴 이름을 입력해 주세요.", kind: "error" });
    if (!url) return setToast({ message: "올바른 웹 주소를 입력해 주세요.", kind: "error" });
    if (items.some((item) => item.id !== editingId && normalizeUrl(item.url) === url)) return setToast({ message: "이미 등록된 주소입니다.", kind: "error" });

    const now = new Date().toISOString();
    const next = editingId === "new"
      ? [...items, { ...draft, title, url, icon: draft.icon.trim() || "🔗", id: newId(), order: items.length, createdAt: now, updatedAt: now }]
      : items.map((item) => item.id === editingId ? { ...item, ...draft, title, url, icon: draft.icon.trim() || "🔗", updatedAt: now } : item);
    if (persistItems(next)) returnToQuickMenu();
  };

  const moveSelected = (direction: -1 | 1) => {
    if (!selectedItem) return;
    const index = items.findIndex((item) => item.id === selectedItem.id);
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= items.length) return;
    const next = [...items];
    [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
    persistItems(next);
  };

  const toggleSelectedFavorite = () => {
    if (!selectedItem) return;
    persistItems(items.map((item) => item.id === selectedItem.id ? { ...item, favorite: !item.favorite, updatedAt: new Date().toISOString() } : item));
  };

  const deleteSelected = () => {
    if (!selectedItem) return;
    const next = items.filter((item) => item.id !== selectedItem.id);
    if (persistItems(next)) {
      setSelectedId(next[0]?.id ?? "");
      setToast({ message: "메뉴를 삭제했습니다.", kind: "info" });
    }
  };

  if (editingId) {
    return (
      <main className="embed-shell compact-shell">
        <form className="compact-bar compact-form" onSubmit={saveCompact} noValidate>
          <strong className="compact-title">{editingId === "new" ? "메뉴 추가" : "메뉴 수정"}</strong>
          <label className="visually-hidden" htmlFor="compact-icon">아이콘</label>
          <input id="compact-icon" className="compact-icon-input" value={draft.icon} maxLength={8} onChange={(event) => setDraft({ ...draft, icon: event.target.value })} placeholder="🔗" />
          <label className="visually-hidden" htmlFor="compact-title">메뉴 이름</label>
          <input id="compact-title" className="compact-name-input" value={draft.title} maxLength={30} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="메뉴 이름" autoFocus />
          <label className="visually-hidden" htmlFor="compact-url">웹 주소</label>
          <input id="compact-url" className="compact-url-input" value={draft.url} inputMode="url" onChange={(event) => setDraft({ ...draft, url: event.target.value })} placeholder="https://www.notion.so/..." />
          <button className={`compact-control compact-star ${draft.favorite ? "active" : ""}`} type="button" onClick={() => setDraft({ ...draft, favorite: !draft.favorite })} aria-label={draft.favorite ? "즐겨찾기 해제" : "즐겨찾기 설정"}>{draft.favorite ? "★" : "☆"}</button>
          <button className="compact-control compact-save" type="submit">저장</button>
          <button className="compact-control" type="button" onClick={initialMode === "add" ? returnToQuickMenu : () => setEditingId(null)}>취소</button>
        </form>
        <ToastMessage toast={toast} />
      </main>
    );
  }

  return (
    <main className="embed-shell compact-shell">
      <section className="compact-bar compact-manage" aria-label="퀵메뉴 간편 관리">
        <strong className="compact-title">메뉴 관리</strong>
        {!ready ? <span className="compact-empty">불러오는 중…</span> : items.length === 0 ? <span className="compact-empty">등록된 메뉴가 없습니다.</span> : (
          <>
            <label className="visually-hidden" htmlFor="compact-menu-select">관리할 메뉴</label>
            <select id="compact-menu-select" value={selectedItem?.id ?? ""} onChange={(event) => setSelectedId(event.target.value)}>{items.map((item) => <option key={item.id} value={item.id}>{item.icon} {item.title}</option>)}</select>
            <button className={`compact-control compact-star ${selectedItem?.favorite ? "active" : ""}`} type="button" onClick={toggleSelectedFavorite} aria-label="즐겨찾기 전환">{selectedItem?.favorite ? "★" : "☆"}</button>
            <button className="compact-control" type="button" onClick={() => moveSelected(-1)} aria-label="위로 이동">↑</button>
            <button className="compact-control" type="button" onClick={() => moveSelected(1)} aria-label="아래로 이동">↓</button>
            <button className="compact-control" type="button" onClick={beginEdit}>수정</button>
            <button className="compact-control compact-delete" type="button" onClick={deleteSelected}>삭제</button>
          </>
        )}
        <button className="compact-control compact-save" type="button" onClick={beginAdd}>＋ 추가</button>
        <button className="compact-control" type="button" onClick={returnToQuickMenu}>완료</button>
      </section>
      <ToastMessage toast={toast} />
    </main>
  );
}

function MenuForm({ item, onClose, onSave, items }: { item: MenuItem | null; onClose: () => void; onSave: (draft: typeof emptyDraft) => void; items: MenuItem[] }) {
  const [draft, setDraft] = useState(item ? { title: item.title, url: item.url, icon: item.icon, favorite: item.favorite } : emptyDraft);
  const [error, setError] = useState("");
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const title = draft.title.trim();
    const url = normalizeUrl(draft.url);
    if (!title) return setError("메뉴 이름을 입력해 주세요.");
    if (!url) return setError("http:// 또는 https://로 시작하는 올바른 주소를 입력해 주세요.");
    if (items.some((candidate) => candidate.id !== item?.id && normalizeUrl(candidate.url) === url)) return setError("이미 등록된 주소입니다.");
    onSave({ ...draft, title, url, icon: draft.icon.trim() || "🔗" });
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="form-title">
        <div className="modal-heading"><div><span className="eyebrow">QUICK MENU</span><h2 id="form-title">{item ? "메뉴 수정" : "새 메뉴 추가"}</h2></div><button className="icon-button" type="button" onClick={onClose} aria-label="닫기">×</button></div>
        <form onSubmit={submit} noValidate>
          <label>메뉴 이름<input ref={titleRef} value={draft.title} maxLength={30} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="예: 업무분장" /></label>
          <label>웹 주소<input value={draft.url} inputMode="url" onChange={(e) => setDraft({ ...draft, url: e.target.value })} placeholder="https://www.notion.so/..." /></label>
          <div className="form-row"><label className="icon-field">아이콘 또는 이모지<input value={draft.icon} maxLength={8} onChange={(e) => setDraft({ ...draft, icon: e.target.value })} placeholder="🔗" /></label><label className="check-field"><input type="checkbox" checked={draft.favorite} onChange={(e) => setDraft({ ...draft, favorite: e.target.checked })} /><span>★ 즐겨찾기로 표시</span></label></div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="modal-actions"><button className="secondary-button" type="button" onClick={onClose}>취소</button><button className="save-button" type="submit">{item ? "변경 저장" : "메뉴 추가"}</button></div>
        </form>
      </section>
    </div>
  );
}

function Manager() {
  const { items, recent, ready, toast, setToast, persistItems, visit } = useQuickMenuData();
  const [editing, setEditing] = useState<MenuItem | null | undefined>(undefined);
  const [dragging, setDragging] = useState<string | null>(null);
  const [importItems, setImportItems] = useState<MenuItem[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const touchTimer = useRef<number | null>(null);
  const touchDragId = useRef<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("action") === "add") setEditing(null);
  }, []);

  const saveDraft = (draft: typeof emptyDraft) => {
    const now = new Date().toISOString();
    if (editing) {
      persistItems(items.map((item) => item.id === editing.id ? { ...item, ...draft, updatedAt: now } : item));
    } else {
      if (items.length >= MAX_ITEMS) return setToast({ message: `퀵메뉴는 최대 ${MAX_ITEMS}개까지 등록할 수 있습니다.`, kind: "error" });
      persistItems([...items, { ...draft, id: newId(), order: items.length, createdAt: now, updatedAt: now }]);
    }
    setEditing(undefined);
    setToast({ message: editing ? "메뉴를 수정했습니다." : "새 메뉴를 추가했습니다.", kind: "info" });
  };

  const remove = (item: MenuItem) => {
    if (!window.confirm(`‘${item.title}’ 메뉴를 삭제할까요?`)) return;
    if (persistItems(items.filter((candidate) => candidate.id !== item.id))) setToast({ message: "메뉴를 삭제했습니다.", kind: "info" });
  };

  const toggleFavorite = (item: MenuItem) => persistItems(items.map((candidate) => candidate.id === item.id ? { ...candidate, favorite: !candidate.favorite, updatedAt: new Date().toISOString() } : candidate));

  const move = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const sourceIndex = items.findIndex((item) => item.id === sourceId);
    const targetIndex = items.findIndex((item) => item.id === targetId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    const next = [...items];
    const [moved] = next.splice(sourceIndex, 1);
    next.splice(targetIndex, 0, moved);
    persistItems(next);
  };

  const moveBy = (id: string, direction: -1 | 1) => {
    const index = items.findIndex((item) => item.id === id);
    const target = items[index + direction];
    if (target) move(id, target.id);
  };

  const startTouch = (event: ReactPointerEvent, id: string) => {
    if (event.pointerType === "mouse") return;
    const currentTarget = event.currentTarget as HTMLElement;
    touchTimer.current = window.setTimeout(() => {
      touchDragId.current = id;
      setDragging(id);
      currentTarget.setPointerCapture(event.pointerId);
      if (navigator.vibrate) navigator.vibrate(25);
    }, 380);
  };

  const moveTouch = (event: ReactPointerEvent) => {
    if (!touchDragId.current) return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-menu-id]");
    if (target?.dataset.menuId) move(touchDragId.current, target.dataset.menuId);
  };

  const endTouch = () => {
    if (touchTimer.current) window.clearTimeout(touchTimer.current);
    touchTimer.current = null;
    touchDragId.current = null;
    setDragging(null);
  };

  const exportData = () => {
    const blob = new Blob([JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), items }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `온라인교무실_나의퀵메뉴_${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const loadImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const candidates = Array.isArray(parsed) ? parsed : (parsed as { items?: unknown })?.items;
      if (!Array.isArray(candidates)) throw new Error("invalid data");
      const valid = candidates.filter(isMenuItem).map((item, order) => ({ ...item, id: newId(), order }));
      if (!valid.length) throw new Error("no items");
      setImportItems(valid.slice(0, MAX_ITEMS));
    } catch (error) {
      console.error("가져오기 파일을 읽지 못했습니다.", error);
      setToast({ message: "올바른 퀵메뉴 백업 파일이 아닙니다.", kind: "error" });
    }
  };

  const mergeImport = (replace: boolean) => {
    if (!importItems) return;
    const base = replace ? [] : items;
    const known = new Set(base.map((item) => normalizeUrl(item.url)));
    const merged = [...base, ...importItems.filter((item) => !known.has(normalizeUrl(item.url)))].slice(0, MAX_ITEMS);
    persistItems(merged);
    setImportItems(null);
    setToast({ message: `${merged.length}개의 메뉴를 저장했습니다.`, kind: "info" });
  };

  const finishManaging = () => {
    const quickMenuUrl = new URL(window.location.href);
    quickMenuUrl.searchParams.delete("manage");
    quickMenuUrl.searchParams.delete("action");
    window.close();
    window.setTimeout(() => {
      if (!window.closed) window.location.replace(quickMenuUrl.href);
    }, 120);
  };

  const recentMenus = recent.map((entry) => ({ entry, item: items.find((item) => item.id === entry.id) })).filter((value): value is { entry: RecentItem; item: MenuItem } => Boolean(value.item));

  return (
    <main className="manager-shell">
      <header className="manager-header"><div><span className="eyebrow">ONLINE OFFICE</span><h1><span aria-hidden="true">★</span> 나의 퀵메뉴</h1><p>자주 쓰는 페이지를 한곳에 모아 빠르게 여세요.</p></div><div className="manager-header-actions"><button className="secondary-button finish-button" type="button" onClick={finishManaging}>✓ 관리 마치기</button><button className="save-button add-main" type="button" onClick={() => items.length < MAX_ITEMS ? setEditing(null) : setToast({ message: `최대 ${MAX_ITEMS}개까지 등록할 수 있습니다.`, kind: "error" })}>＋ 새 메뉴 추가</button></div></header>

      <section className="manager-panel" aria-labelledby="all-menu-title">
        <div className="section-heading"><div><h2 id="all-menu-title">전체 메뉴</h2><p>{items.length} / {MAX_ITEMS}개 · 별표 메뉴가 위젯에 먼저 표시됩니다.</p></div><span className="drag-hint">☷ 손잡이를 끌어 순서 변경</span></div>
        {!ready ? <div className="empty-card">메뉴를 불러오는 중입니다.</div> : items.length === 0 ? (
          <div className="empty-card"><span className="empty-icon" aria-hidden="true">＋</span><strong>아직 등록된 메뉴가 없습니다</strong><p>자주 사용하는 노션 페이지나 업무 사이트를 추가해 보세요.</p><button className="save-button" type="button" onClick={() => setEditing(null)}>첫 메뉴 추가</button></div>
        ) : <div className="menu-list">
          {items.map((item, index) => <article className={`menu-row ${dragging === item.id ? "dragging" : ""}`} key={item.id} data-menu-id={item.id} draggable onDragStart={() => { setDragging(item.id); }} onDragOver={(event) => event.preventDefault()} onDrop={() => dragging && move(dragging, item.id)} onDragEnd={() => setDragging(null)}>
            <button className="drag-handle" type="button" aria-label={`${item.title} 순서 이동. 모바일에서는 길게 누르세요.`} onPointerDown={(event) => startTouch(event, item.id)} onPointerMove={moveTouch} onPointerUp={endTouch} onPointerCancel={endTouch}>⠿</button>
            <button className="item-main" type="button" onClick={() => visit(item)} title="새 탭에서 열기"><span className="item-icon" aria-hidden="true">{item.icon || "🔗"}</span><span className="item-copy"><strong>{item.title}</strong><small>{item.url}</small></span><span className="external" aria-hidden="true">↗</span></button>
            <button className={`star-button ${item.favorite ? "active" : ""}`} type="button" onClick={() => toggleFavorite(item)} aria-label={item.favorite ? `${item.title} 즐겨찾기 해제` : `${item.title} 즐겨찾기 설정`} title={item.favorite ? "즐겨찾기 해제" : "즐겨찾기 설정"}>{item.favorite ? "★" : "☆"}</button>
            <div className="row-order"><button type="button" disabled={index === 0} onClick={() => moveBy(item.id, -1)} aria-label={`${item.title} 위로 이동`}>↑</button><button type="button" disabled={index === items.length - 1} onClick={() => moveBy(item.id, 1)} aria-label={`${item.title} 아래로 이동`}>↓</button></div>
            <button className="edit-button" type="button" onClick={() => setEditing(item)}>수정</button><button className="delete-button" type="button" onClick={() => remove(item)} aria-label={`${item.title} 삭제`}>삭제</button>
          </article>)}
        </div>}
      </section>

      <div className="lower-grid">
        <section className="manager-panel recent-panel"><div className="section-heading"><div><h2>최근 방문</h2><p>이 퀵메뉴에서 연 페이지만 표시합니다.</p></div></div>{recentMenus.length ? <div className="recent-list">{recentMenus.map(({ entry, item }) => <button type="button" key={item.id} onClick={() => visit(item)}><span>{item.icon}</span><span><strong>{item.title}</strong><small>{new Intl.DateTimeFormat("ko-KR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(entry.visitedAt))}</small></span><b aria-hidden="true">↗</b></button>)}</div> : <p className="muted-empty">아직 퀵메뉴를 통해 방문한 페이지가 없습니다.</p>}</section>
        <section className="manager-panel backup-panel"><div className="section-heading"><div><h2>백업 및 복원</h2><p>PC를 옮길 때 JSON 파일로 메뉴를 가져갈 수 있습니다.</p></div></div><div className="backup-actions"><button className="secondary-button" type="button" onClick={exportData} disabled={!items.length}>↓ 설정 내보내기</button><button className="secondary-button" type="button" onClick={() => fileRef.current?.click()}>↑ 설정 가져오기</button><input ref={fileRef} className="visually-hidden" type="file" accept="application/json,.json" onChange={loadImport} /></div></section>
      </div>

      <footer className="privacy-note"><span aria-hidden="true">▣</span><span><strong>내 브라우저에만 안전하게 저장됩니다.</strong> 다른 PC나 브라우저에서는 별도로 설정하거나 백업 파일을 가져와야 합니다.</span></footer>
      {editing !== undefined && <MenuForm item={editing} items={items} onClose={() => setEditing(undefined)} onSave={saveDraft} />}
      {importItems && <div className="modal-backdrop"><section className="modal-card compact" role="dialog" aria-modal="true" aria-labelledby="import-title"><div className="modal-heading"><div><span className="eyebrow">IMPORT</span><h2 id="import-title">{importItems.length}개 메뉴 가져오기</h2></div><button className="icon-button" type="button" onClick={() => setImportItems(null)} aria-label="닫기">×</button></div><p className="import-copy">현재 메뉴에 합치거나, 기존 메뉴를 지우고 백업 내용으로 교체할 수 있습니다. 중복 주소와 10개 초과 메뉴는 제외됩니다.</p><div className="import-actions"><button className="secondary-button" type="button" onClick={() => mergeImport(false)}>현재 메뉴에 합치기</button><button className="save-button" type="button" onClick={() => mergeImport(true)}>백업으로 교체</button></div></section></div>}
      <ToastMessage toast={toast} />
    </main>
  );
}

export default function Home() {
  const [view, setView] = useState<"quick" | "manager" | "compact-add" | "compact-manage">("quick");
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("manage") === "1") setView("manager");
    else if (params.get("compact") === "add") setView("compact-add");
    else if (params.get("compact") === "manage") setView("compact-manage");
  }, []);
  if (view === "manager") return <Manager />;
  if (view === "compact-add") return <CompactManager initialMode="add" />;
  if (view === "compact-manage") return <CompactManager initialMode="manage" />;
  return <QuickBar />;
}
