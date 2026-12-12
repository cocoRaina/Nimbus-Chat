import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import HomeWidgetGrid, { homeCardLabels } from "../components/HomeWidgetGrid";
import { fetchAlbum, type AlbumEntry } from "../storage/album";
import { useHomeWidgetData } from "../hooks/useHomeWidgetData";
import { useAppBack } from "../navigation/useAppBack";
import type { User } from "@supabase/supabase-js";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  createImageKey,
  loadHomeSettings,
  loadImageDataUrl,
  removeImageData,
  saveHomeSettings,
  saveImageDataUrl,
  type DecorativeWidget,
  type HomeCard,
  type HomeSettingsState,
} from "../storage/homeLayout";
import { createTodayCheckin, fetchRecentCheckins } from "../storage/supabaseSync";
import { supabase } from "../supabase/client";
import { fetchCurrentWeather, peekCachedWeather, type WeatherSnapshot } from "../storage/weather";
import "./HomePage.css";

const iconPaths = {
  edit: "M12 5v14M5 12h14",
  done: "m5 12 4 4L19 6",
  checklist: "M9 5h10M9 12h10M9 19h10M3 5l1 1 2-2M3 12l1 1 2-2M3 19l1 1 2-2",
  settings: "M9 3h6l1 3 3 1 2 4-2 2v4l-4 3-3-1-3 1-4-3v-4l-2-2 2-4 3-1z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  person: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2",
  heart: "M12 20 4 12C-1 6 7 1 12 7c5-6 13-1 8 5z",
  moon: "M20 15a8 8 0 0 1-11-11 9 9 0 1 0 11 11Z",
  note: "M4 20 21 3M7 17c-4-7 2-14 14-14-1 10-6 14-14 14Z",
  cloud: "M7 18h11a4 4 0 1 0-1-8 6 6 0 0 0-11 1 3.5 3.5 0 0 0 1 7Z",
  sun: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z",
  rain: "M7 15h11a4 4 0 1 0-1-8A6 6 0 0 0 6 8a3.5 3.5 0 0 0 1 7Zm2 3-1 3m6-3-1 3m6-3-1 3",
} as const;

function HomeIcon({ name }: { name: keyof typeof iconPaths }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={iconPaths[name]} /></svg>;
}

// 沈暮今天动态：把它自主唤醒的活动（醒了几次 / 写了几篇随笔 / 主动找你几次 +
// 最近一次几点、干了啥）摊在主页——不然它不主动提，用户根本不知道它出去过。
const beijingTodayKey = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());

function ShenmuTodayCard() {
  const [ready, setReady] = useState(false);
  const [summary, setSummary] = useState("");
  const [latest, setLatest] = useState<{ time: string; note: string } | null>(null);

  const load = useCallback(async () => {
    if (!supabase) return;
    const todayKey = beijingTodayKey();
    const dayStart = new Date(`${todayKey}T00:00:00+08:00`).toISOString();
    const [stateRes, essaysRes, momentsRes] = await Promise.all([
      supabase.from("autonomous_state").select("wakes_today,msgs_today,last_wake_at,last_note,day_key").eq("id", 1).maybeSingle(),
      supabase.from("essays").select("*", { count: "exact", head: true }).gte("created_at", dayStart),
      supabase.from("assistant_posts").select("*", { count: "exact", head: true }).gte("created_at", dayStart).eq("is_deleted", false),
    ]);
    const st = stateRes.data as { wakes_today?: number; msgs_today?: number; last_wake_at?: string; last_note?: string; day_key?: string } | null;
    const isToday = st?.day_key === todayKey;
    const wakes = isToday ? (st?.wakes_today ?? 0) : 0;
    const msgs = isToday ? (st?.msgs_today ?? 0) : 0;
    const essays = essaysRes.count ?? 0;
    const moments = momentsRes.count ?? 0;

    const parts: string[] = [];
    if (wakes > 0) parts.push(`醒了 ${wakes} 次`);
    if (essays > 0) parts.push(`写了 ${essays} 篇随笔`);
    if (moments > 0) parts.push(`发了 ${moments} 条动态`);
    if (msgs > 0) parts.push(`主动找你 ${msgs} 次`);
    setSummary(parts.join(" · "));
    const timestamp = isToday && st?.last_wake_at ? new Date(st.last_wake_at) : null;
    setLatest(timestamp && !Number.isNaN(timestamp.getTime()) ? {
      time: new Intl.DateTimeFormat("zh-CN", {
        timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hour12: false,
      }).format(timestamp),
      note: st?.last_note?.trim() ?? "",
    } : null);
    setReady(true);
  }, []);

  useEffect(() => {
    void load();
    // 回前台刷新（它可能在你切走时又醒过）
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  if (!ready) return null;
  return (
    <section className="home-shenmu glass-card">
      <div className="home-journal-art home-journal-art--activity" aria-hidden="true" />
      <div className="home-journal-copy">
        <div className="home-shenmu-head">沈暮的独处动态 {latest && <time>{latest.time}</time>}</div>
        <div className="home-shenmu-line">{latest?.note || summary || "今天还在安静地独处。"}</div>
        {latest?.note && summary && <div className="home-shenmu-detail">{summary}</div>}
      </div>
    </section>
  );
}

// 天气 + 沈暮碎碎念（autonomous_state.mood，自主唤醒时写的）。
function WeatherMoodCard({ variant }: { variant: "weather" | "mood" }) {
  const navigate = useNavigate();
  const [wx, setWx] = useState<WeatherSnapshot | null>(() => peekCachedWeather());
  const [mood, setMood] = useState<string>("");

  useEffect(() => {
    if (variant === "weather") {
      void fetchCurrentWeather().then((snap) => { if (snap) setWx(snap); });
      return;
    }
    if (!supabase) return;
    const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
    void supabase
      .from("autonomous_state")
      .select("mood,last_note,day_key")
      .eq("id", 1)
      .maybeSingle()
      .then(({ data }) => {
        const row = data as { mood?: string; last_note?: string; day_key?: string } | null;
        // 只显示今天的碎碎念（day_key===今天）。
        const fresh = row?.day_key === todayKey;
        const text = fresh ? (row?.mood?.trim() || row?.last_note?.trim() || "") : "";
        setMood(text);
      });
  }, [variant]);

  const weatherIcon = /晴/.test(wx?.condition ?? "") ? "sun" : /雨|雷|雪/.test(wx?.condition ?? "") ? "rain" : "cloud";

  return variant === "weather" ? (
    <section className="home-weather home-card2 glass-card" aria-label="今日天气">
      <div className="home-card2-label">{wx?.city || "今日天气"}</div>
      <div className="home-weather-reading">
        <strong>{wx ? `${Math.round(wx.temperatureC)}°` : "—"}</strong>
        <HomeIcon name={weatherIcon} />
      </div>
      <div className="home-card2-sub">{wx?.condition || "等待天气数据"}</div>
    </section>
  ) : (
      <button
        type="button"
        className="home-mood home-card2 home-card2--tap glass-card"
        onClick={() => navigate("/snacks?view=mood")}
      >
        <div className="home-journal-copy">
          <div className="home-card2-label">碎碎念 <HomeIcon name="note" /></div>
          <div className="home-card2-text home-card2-text--mood">{mood || "今天还没有碎碎念。"}</div>
        </div>
        <div className="home-journal-art home-journal-art--note" aria-hidden="true" />
      </button>
  );
}

function MemoryCard() {
  const [photo, setPhoto] = useState<AlbumEntry | null>(null);
  useEffect(() => {
    let active = true;
    void fetchAlbum(1).then(([entry]) => {
      if (active) setPhoto(entry ?? null);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  return (
    <Link className="home-memory glass-card" to="/memory-vault?view=album">
      <span className="home-card2-label">那天的回忆 <span aria-hidden="true">›</span></span>
      {photo ? <>
        <img src={photo.imageUrl} alt="" loading="lazy" />
        <small>{new Date(photo.createdAt).toLocaleDateString("zh-CN")}{photo.note ? ` · ${photo.note}` : ""}</small>
      </> : <span className="home-memory-empty">相册里的照片会出现在这里</span>}
    </Link>
  );
}

// 重要的日子：本地存储（只属于首页，不动别的存储文件），可在「编辑首页」里增删改。
export type ImportantDate = { id: string; emoji: string; name: string; date: string };
const IMPORTANT_DATES_KEY = "nimbus_important_dates_v1";
const genId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const loadImportantDates = (): ImportantDate[] => {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(IMPORTANT_DATES_KEY);
    const arr = raw ? (JSON.parse(raw) as ImportantDate[]) : [];
    return Array.isArray(arr) ? arr.filter((d) => d && d.id) : [];
  } catch {
    return [];
  }
};
const saveImportantDates = (list: ImportantDate[]) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(IMPORTANT_DATES_KEY, JSON.stringify(list));
  } catch {
    // ignore quota
  }
};
// 距下一次「每年这天」还有几天（忽略年份，按周年循环）。0 = 就是今天。
const daysUntilAnnual = (dateStr: string): number | null => {
  const m = dateStr.match(/(?:\d{4}-)?(\d{1,2})-(\d{1,2})/);
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (!month || !day) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let next = new Date(now.getFullYear(), month - 1, day);
  if (next.getTime() < today.getTime()) next = new Date(now.getFullYear() + 1, month - 1, day);
  return Math.round((next.getTime() - today.getTime()) / 86400000);
};
const impDateMMDD = (dateStr: string): string => {
  const m = dateStr.match(/(?:\d{4}-)?(\d{1,2})-(\d{1,2})/);
  if (!m) return "";
  return `${m[1].padStart(2, "0")} · ${m[2].padStart(2, "0")}`;
};

const WEEK_DAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"] as const;

const buildCurrentWeekDates = (today: Date): string[] => {
  const ref = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dayOfWeek = (ref.getDay() + 6) % 7;
  ref.setDate(ref.getDate() - dayOfWeek);
  const dates: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const cell = new Date(ref);
    cell.setDate(ref.getDate() + i);
    const yyyy = cell.getFullYear();
    const mm = String(cell.getMonth() + 1).padStart(2, "0");
    const dd = String(cell.getDate()).padStart(2, "0");
    dates.push(`${yyyy}-${mm}-${dd}`);
  }
  return dates;
};

type HomePageProps = {
  user: User | null;
  mode?: "default" | "settings" | "appearance";
};

function initialLayout(): HomeSettingsState {
  const saved = loadHomeSettings();
  if (saved?.layoutVersion === 2 || (saved && (saved.pages.length > 1 || saved.pages[0].widgets.length))) {
    return saved;
  }
  const widgets: DecorativeWidget[] = [
    { id: "home-couple", type: "home_card", card: "couple", size: "4x1" },
    { id: "home-weather", type: "home_card", card: "weather", size: "2x1" },
    { id: "home-checkin", type: "home_card", card: "checkin", size: "2x1" },
    { id: "home-mood", type: "home_card", card: "mood", size: "4x1" },
    { id: "home-activity", type: "home_card", card: "activity", size: "4x1" },
    { id: "home-dates", type: "home_card", card: "dates", size: "4x1" },
  ];
  return { ...saved, iconOrder: saved?.iconOrder ?? [], pages: [{ widgets, widgetOrder: widgets.map(({ id }) => id) }] };
}

const HomeCoupleCard = ({ days }: { days?: number }) => {
  const myAvatar = useState(() => localStorage.getItem('my-homepage-avatar'))[0]
  const claudeAvatar = useState(() => localStorage.getItem('syzygy-homepage-avatar'))[0]
  return (
    <div className="home-couple">
      <div className="home-couple__side">
        {claudeAvatar
          ? <img src={claudeAvatar} alt="Claude" className="home-couple__avatar" />
          : <div className="home-couple__avatar home-couple__avatar--empty"><HomeIcon name="person" /></div>}
      </div>
      <div className="home-couple__center">
        <span>我们在一起</span>
        <HomeIcon name="heart" />
        {days !== undefined && <span className="home-couple__count"><strong>{days}</strong> 天</span>}
      </div>
      <div className="home-couple__side">
        {myAvatar
          ? <img src={myAvatar} alt="我" className="home-couple__avatar" />
          : <div className="home-couple__avatar home-couple__avatar--empty"><HomeIcon name="person" /></div>}
      </div>
    </div>
  )
}

const readFileAsDataUrl = (file: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : null;
      if (!result) { reject(new Error("读取图片失败")); return; }
      resolve(result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });

const HomePage = ({ user, mode = "default" }: HomePageProps) => {
  const isSettingsPage = mode !== "default";
  const navigate = useNavigate();
  const [now, setNow] = useState(() => new Date());
  const goBack = useAppBack("/settings");
  const [params, setParams] = useSearchParams();
  const [editMode, setEditMode] = useState(() => !isSettingsPage && params.get("edit") === "1");
  const closeEditor = useCallback(() => {
    setEditMode(false);
    if (params.has("edit")) {
      const next = new URLSearchParams(params);
      next.delete("edit");
      setParams(next, { replace: true });
    }
  }, [params, setParams]);
  const [layout, setLayout] = useState(initialLayout);
  const [pageIndex, setPageIndex] = useState(() => Math.min(
    Math.max(0, Math.floor(Number(sessionStorage.getItem("nimbus.home.page"))) || 0),
    layout.pages.length - 1,
  ));
  const page = layout.pages[pageIndex];
  const [newCard, setNewCard] = useState<HomeCard>("couple");
  const needsHealth = page.widgets.some(({ type }) => ["health_panel", "screen_time", "period"].includes(type));
  const health = useHomeWidgetData(!isSettingsPage && needsHealth ? user?.id : undefined);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    sessionStorage.setItem("nimbus.home.page", String(pageIndex));
  }, [pageIndex]);
  useEffect(() => {
    if (!editMode || isSettingsPage) return;
    const closeOnBack = (event: Event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      closeEditor();
    };
    window.addEventListener("nimbus:backbutton", closeOnBack);
    return () => window.removeEventListener("nimbus:backbutton", closeOnBack);
  }, [editMode, isSettingsPage, closeEditor]);
  function updatePage(index: number, update: (current: typeof page) => typeof page) {
    setLayout((current) => ({
      ...current,
      pages: current.pages.map((entry, i) => i === index ? update(entry) : entry),
    }));
  }
  function addWidget(type: "home_card" | "text" | "image" | "spacer") {
    const id = createImageKey();
    const widget: DecorativeWidget = type === "home_card" ? { id, type, card: newCard, size: "2x1" }
      : type === "text" ? { id, type, text: "", size: "2x1" }
      : { id, type, size: "1x1" };
    updatePage(pageIndex, (current) => ({
      widgets: [...current.widgets, widget],
      widgetOrder: [...current.widgetOrder, id],
    }));
  }

  const [notice, setNotice] = useState<string | null>(null);

  const [togetherSince, setTogetherSince] = useState<string | null>(layout.togetherSince ?? null);
  const [checkedDates, setCheckedDates] = useState<Set<string>>(new Set());
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [backgroundImageKey, setBackgroundImageKey] = useState<string | undefined>(layout.backgroundImageKey);
  const [backgroundImageUrl, setBackgroundImageUrl] = useState<string | undefined>(undefined);
  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  const bgFileInputRef = useRef<HTMLInputElement | null>(null);
  const [importantDates, setImportantDates] = useState<ImportantDate[]>(() => loadImportantDates());

  useEffect(() => { saveImportantDates(importantDates); }, [importantDates]);
  const addImpDate = useCallback(() => {
    setImportantDates((l) => [...l, { id: genId(), emoji: "💝", name: "", date: "" }]);
  }, []);
  const updateImpDate = useCallback((id: string, patch: Partial<ImportantDate>) => {
    setImportantDates((l) => l.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  }, []);
  const removeImpDate = useCallback((id: string) => {
    setImportantDates((l) => l.filter((d) => d.id !== id));
  }, []);

  // 首页倒数只显示填好名字和日期的，按剩余天数升序。
  const visibleImportantDates = useMemo(() => {
    return importantDates
      .filter((d) => d.name.trim() && d.date)
      .map((d) => ({ ...d, left: daysUntilAnnual(d.date) }))
      .filter((d) => d.left != null)
      .sort((a, b) => (a.left ?? 0) - (b.left ?? 0));
  }, [importantDates]);

  const togetherElapsed = useMemo(() => {
    if (!togetherSince) return null;
    const start = new Date(togetherSince);
    if (Number.isNaN(start.getTime())) return null;
    const diffMs = Math.max(0, now.getTime() - start.getTime());
    const days = Math.floor(diffMs / 86400000);
    return { days };
  }, [togetherSince, now]);

  const togetherInputValue = useMemo(() => {
    if (!togetherSince) return "";
    const start = new Date(togetherSince);
    if (Number.isNaN(start.getTime())) return "";
    const pad = (v: number) => v.toString().padStart(2, "0");
    return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}T${pad(start.getHours())}:${pad(start.getMinutes())}`;
  }, [togetherSince]);

  const handleTogetherSinceChange = useCallback((value: string) => {
    if (!value) { setTogetherSince(null); return; }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return;
    setTogetherSince(parsed.toISOString());
  }, []);

  const weekDates = useMemo(() => buildCurrentWeekDates(now), [now]);
  const todayDate = useMemo(() => {
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }, [now]);
  const todayChecked = checkedDates.has(todayDate);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      try {
        const recent = await fetchRecentCheckins(14);
        if (cancelled) return;
        setCheckedDates(new Set(recent.map((row) => row.checkinDate)));
      } catch (err) {
        console.warn("加载本周打卡失败", err);
      }
    })();
    return () => { cancelled = true; };
  }, [user]);

  const handleQuickCheckin = useCallback(async () => {
    if (!user || checkinBusy || todayChecked) return;
    setCheckinBusy(true);
    try {
      await createTodayCheckin(todayDate);
      setCheckedDates((prev) => { const next = new Set(prev); next.add(todayDate); return next; });
    } catch (err) {
      console.warn("一键打卡失败", err);
      setNotice("打卡失败，请稍后重试。");
    } finally {
      setCheckinBusy(false);
    }
  }, [checkinBusy, todayChecked, todayDate, user]);

  useEffect(() => {
    const tick = () => { if (!document.hidden) setNow(new Date()); };
    const intervalId = window.setInterval(tick, 60000);
    const onVisible = () => { if (!document.hidden) setNow(new Date()); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    if (!backgroundImageKey) { setBackgroundImageUrl(undefined); return; }
    let current = true;
    void loadImageDataUrl(backgroundImageKey).then((url) => {
      if (current) setBackgroundImageUrl(url ?? undefined);
    });
    return () => { current = false; };
  }, [backgroundImageKey]);

  const initialPrefs = useRef({ layout, togetherSince, backgroundImageKey });
  useEffect(() => {
    const initial = initialPrefs.current;
    if (initial.layout === layout && initial.togetherSince === togetherSince && initial.backgroundImageKey === backgroundImageKey) return;
    saveHomeSettings({ ...layout, layoutVersion: 2, togetherSince, backgroundImageKey });
  }, [backgroundImageKey, togetherSince, layout]);

  const handleBgImageSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || wallpaperBusy) return;
    setWallpaperBusy(true);
    setNotice(null);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const key = createImageKey();
      await saveImageDataUrl(dataUrl, key);
      if (backgroundImageKey) await removeImageData(backgroundImageKey);
      setBackgroundImageKey(key);
      setBackgroundImageUrl(dataUrl);
    } catch {
      setNotice("壁纸保存失败，请换一张图片再试。");
    } finally {
      setWallpaperBusy(false);
    }
  };

  const handleRemoveBgImage = async () => {
    if (!backgroundImageKey || wallpaperBusy) return;
    setWallpaperBusy(true);
    try {
      await removeImageData(backgroundImageKey);
      setBackgroundImageKey(undefined);
      setBackgroundImageUrl(undefined);
    } finally {
      setWallpaperBusy(false);
    }
  };

  const cards = {
    couple: <section className="home-hero glass-card">
      <HomeCoupleCard days={togetherElapsed?.days} />
    </section>,
    checkin: <section className="home-hero home-checkin glass-card">
      <div className="home-card2-label">每日打卡</div>
      <div className="together-week" role="list" aria-label="本周打卡">
        {weekDates.map((iso, index) => {
          const checked = checkedDates.has(iso);
          const isToday = iso === todayDate;
          return (
            <div
              key={iso}
              role="listitem"
              className={`together-week-cell${checked ? " is-checked" : ""}${isToday ? " is-today" : ""}`}
            >
              <span className="together-week-dot" aria-hidden="true">
                {checked ? "✓" : ""}
              </span>
              <span className="together-week-label">{WEEK_DAY_LABELS[index]}</span>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        className={`together-checkin-btn${todayChecked ? " is-done" : ""}`}
        onClick={() => void handleQuickCheckin()}
        disabled={todayChecked || checkinBusy || !user}
      >
        {todayChecked ? "今日已打卡" : checkinBusy ? "打卡中…" : "今日打卡"}
      </button>
    </section>,
    weather: <WeatherMoodCard variant="weather" />,
    mood: <WeatherMoodCard variant="mood" />,
    activity: <ShenmuTodayCard />,
    memory: <MemoryCard />,
    dates: visibleImportantDates.length ? (
      <section className="home-dates glass-card" aria-label="纪念日">
        <div className="home-dates-head">纪念日</div>
        {visibleImportantDates.map((d) => (
          <div key={d.id} className="home-dates-row">
            <div className="home-dates-left">
              <span className="home-dates-emo" aria-hidden="true">{d.emoji || "💝"}</span>
              <div>
                <div className="home-dates-name">{d.name}</div>
                <div className="home-dates-date">{impDateMMDD(d.date)}</div>
              </div>
            </div>
            <div className="home-dates-cd">
              {d.left === 0 ? <b>就是今天</b> : <>还有 <b>{d.left}</b> 天</>}
            </div>
          </div>
        ))}
      </section>
    ) : <section className="home-dates glass-card">纪念日 <small>在首页编辑中添加日期</small></section>,
  };

  const homePreferences = isSettingsPage && <>
    {notice && <p className="home-notice" role="status">{notice}</p>}

    <section className={mode === "appearance" ? "blue-panel home-settings-card" : "glass-card home-settings-card"}>
      <h2 className="home-settings-title">首页壁纸</h2>
      <div className="home-wallpaper-preview">
        {backgroundImageUrl ? <img src={backgroundImageUrl} alt="当前首页壁纸预览" /> : <span>Blue Hour</span>}
      </div>
      <div className="background-controls">
        <button type="button" className="ghost" disabled={wallpaperBusy} onClick={() => bgFileInputRef.current?.click()}>
          {backgroundImageKey ? "更换壁纸" : "上传壁纸"}
        </button>
        {backgroundImageKey && <button type="button" className="ghost" disabled={wallpaperBusy}
          onClick={() => void handleRemoveBgImage()}>移除壁纸</button>}
      </div>
      <input ref={bgFileInputRef} type="file" accept="image/*" hidden
        aria-label="选择首页壁纸" onChange={(event) => void handleBgImageSelected(event)} />
    </section>

    {mode === "appearance" ? (
      <Link className="settings-link-card" to="/?edit=1">
        <span className="settings-card-copy"><strong>首页布局</strong><small>调整首页组件和摆放顺序</small></span>
        <span className="settings-card-chevron" aria-hidden="true">›</span>
      </Link>
    ) : (
      <Link className="glass-card home-preferences-link" to="/?edit=1">
        编辑首页组件 <span aria-hidden="true">›</span>
      </Link>
    )}

    <section className={mode === "appearance" ? "blue-panel home-settings-card" : "glass-card home-settings-card"}>
      <h2 className="home-settings-title ui-title">在一起时间</h2>
      <label className="together-input">
        <span>起始日期</span>
        <input
          type="datetime-local"
          value={togetherInputValue}
          onChange={(event) => handleTogetherSinceChange(event.target.value)}
        />
      </label>
    </section>

    <section className={mode === "appearance" ? "blue-panel home-settings-card" : "glass-card home-settings-card"}>
      <h2 className="home-settings-title ui-title">重要的日子</h2>
      {importantDates.length === 0 ? (
        <p className="impdate-empty">还没有——点下面添加，会在首页倒数。</p>
      ) : null}
      {importantDates.map((d) => (
        <div key={d.id} className="impdate-row">
          <input
            className="impdate-emoji"
            type="text"
            value={d.emoji}
            maxLength={2}
            onChange={(e) => updateImpDate(d.id, { emoji: e.target.value })}
            aria-label="纪念日图标"
          />
          <input
            className="impdate-name"
            type="text"
            value={d.name}
            placeholder="纪念日名称"
            aria-label="纪念日名称"
            onChange={(e) => updateImpDate(d.id, { name: e.target.value })}
          />
          <input
            className="impdate-date"
            type="date"
            value={/^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : ""}
            onChange={(e) => updateImpDate(d.id, { date: e.target.value })}
            aria-label="日期"
          />
          <button
            type="button"
            className="impdate-del"
            onClick={() => removeImpDate(d.id)}
            aria-label="删除纪念日"
          >
            ✕
          </button>
        </div>
      ))}
      <div className="background-controls">
        <button type="button" className="ghost" onClick={addImpDate}>＋ 添加</button>
      </div>
    </section>
  </>;

  if (mode === "appearance") return <div className="home-preferences">{homePreferences}</div>;

  return (
    <main data-nimbus-scroll="home"
      className={`home-page app-shell ${isSettingsPage ? "home-page--settings" : ""}${editMode ? " home-page--edit" : ""}${!isSettingsPage && backgroundImageUrl ? " home-page--has-bg" : ""}`}
      style={
        backgroundImageUrl
          ? { "--home-wallpaper": `url(${JSON.stringify(backgroundImageUrl)})` } as CSSProperties
          : undefined
      }
    >
      <div className="phone-shell">
        <div className="phone-shell__mask" aria-hidden="true" />
        <div className="phone-shell__content">

          {isSettingsPage ? (
            <div className="home-preferences">
              <header className="home-preferences-heading">
                <button type="button" className="blue-small-control" onClick={goBack} aria-label="返回">‹</button>
                <h1>首页与壁纸</h1>
              </header>

              {homePreferences}
            </div>
          ) : (
            <>
          {notice && <p className="home-notice" role="status">{notice}</p>}
          <div className="home-page__content app-shell__content">
            <div className="home-layout">

              {/* Top bar */}
              <div className="home-topbar">
                <div className="home-title">
                  <div className="home-date-line">
                    <h1 aria-label="Nimbus · 今天">{String(now.getMonth() + 1).padStart(2, "0")}/{String(now.getDate()).padStart(2, "0")}</h1>
                    <span>{now.toLocaleDateString("zh-CN", { weekday: "short" })}</span>
                  </div>
                  <p className="home-date-label">{togetherElapsed ? `在一起的第 ${togetherElapsed.days} 天` : "Nimbus"}</p>
                </div>
                <div className="home-topbar-actions">
                  {!isSettingsPage && !editMode && <button type="button" className="home-topbar-menu"
                    onClick={() => navigate("/checklist")} aria-label="备忘录" title="备忘录">
                    <HomeIcon name="checklist" />
                  </button>}
                  {!isSettingsPage && <button type="button" className="home-topbar-menu"
                    onClick={() => editMode ? closeEditor() : setEditMode(true)} aria-label={editMode ? "完成编辑" : "编辑首页"}
                    aria-pressed={editMode}><HomeIcon name={editMode ? "done" : "edit"} /></button>}
                  <button type="button" className="home-topbar-settings" onClick={() => navigate(editMode ? "/home-layout" : "/settings")}
                    aria-label={editMode ? "首页与壁纸" : "个人资料"}><HomeIcon name="settings" /></button>
                </div>
              </div>

              <div className="home-pages" onTouchStart={(event) => {
                if (editMode || event.touches.length !== 1) return;
                swipeStart.current = { x: event.touches[0].clientX, y: event.touches[0].clientY };
              }} onTouchCancel={() => { swipeStart.current = null; }} onTouchEnd={(event) => {
                const start = swipeStart.current;
                swipeStart.current = null;
                if (!start || editMode) return;
                const touch = event.changedTouches[0];
                const dx = touch.clientX - start.x;
                if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(touch.clientY - start.y) * 1.5) {
                  setPageIndex((index) => Math.max(0, Math.min(layout.pages.length - 1, index + (dx < 0 ? 1 : -1))));
                }
              }}>
                <HomeWidgetGrid page={page} cards={cards} data={health} editing={editMode}
                  onEdit={() => setEditMode(true)} onChange={(update) => updatePage(pageIndex, update)} />
              </div>
              {(layout.pages.length > 1 || editMode) && <nav className="home-pagination" aria-label="桌面分页">
                {layout.pages.map((_, index) => (
                  <button type="button" key={index} aria-current={index === pageIndex ? "page" : undefined}
                    onClick={() => setPageIndex(index)}>第 {index + 1} 页</button>
                ))}
                {editMode && <button type="button" onClick={() => {
                  setLayout((current) => ({ ...current, pages: [...current.pages, { widgets: [], widgetOrder: [] }] }));
                  setPageIndex(layout.pages.length);
                }}>添加页</button>}
              </nav>}
              {editMode && <div className="home-widget-add glass-card">
                <label>组件 <select value={newCard} onChange={(event) => setNewCard(event.currentTarget.value as HomeCard)}>
                  {Object.entries(homeCardLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select></label>
                <button type="button" onClick={() => addWidget("home_card")}>添加组件</button>
                <button type="button" onClick={() => addWidget("text")}>添加文字</button>
                <button type="button" onClick={() => addWidget("image")}>添加图片</button>
                <button type="button" onClick={() => addWidget("spacer")}>添加留白</button>
              </div>}
            </div>
          </div>
            </>
          )}

        </div>
      </div>
    </main>
  );
};

export default HomePage;
