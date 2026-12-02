// App Store — public storefront and developer area.
//
// One screen, two areas:
//   স্টোর (store)     — anyone browses, searches, downloads, rates, reports
//   ডেভেলপার (dev)    — register/login, upload apps, track status, new
//                       versions; reached from the "Are you a developer?"
//                       link in the header / intro card, not the tab bar
//
// The owner-only admin panel lives in a separate app; the passcode-protected
// admin API stays on the server, unreachable from this public UI.
//
// Sessions live in localStorage as opaque tokens; every privileged call is
// re-checked by the server action, so the client never decides access.

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  type AppCard,
  type MyApp,
} from "./api";

// Live (Vercel) build: the space runtime's SafeAreaTopScrim is replaced by a
// plain spacer painted with the page background colour.
function SafeAreaTopScrim({ backgroundColor }: { backgroundColor: string }) {
  return (
    <div
      aria-hidden
      style={{ height: "env(safe-area-inset-top)", backgroundColor }}
    />
  );
}

type View =
  | { name: "store" }
  | { name: "app"; id: number }
  | { name: "developer" }
  | { name: "rules" };

const DEV_TOKEN_KEY = "appstore.devToken";

const STATUS_LABEL: Record<string, string> = {
  pending: "অপেক্ষমাণ",
  approved: "লাইভ",
  rejected: "বাতিল হয়েছে",
  hidden: "লুকানো",
};

function fmtNum(n: number): string {
  return n.toLocaleString("bn-BD");
}

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("bn-BD", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

const CATEGORY_ICONS: Record<string, string> = {
  Games: "🎮",
  Tools: "🛠️",
  Health: "❤️",
  Islamic: "🕌",
  Education: "📚",
  Entertainment: "🎬",
  Productivity: "💼",
  Social: "💬",
  Other: "📦",
};

// Pastel tile colours per category (classes live in theme.css, with a
// matching deep-plum variant for dark mode).
const CATEGORY_TILE_CLASS: Record<string, string> = {
  Games: "tile-games",
  Tools: "tile-tools",
  Health: "tile-health",
  Islamic: "tile-islamic",
  Education: "tile-education",
  Entertainment: "tile-entertainment",
  Productivity: "tile-productivity",
  Social: "tile-social",
  Other: "tile-other",
};

function hashName(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h;
}

// Deterministic pastel gradient per app name, used for the no-icon
// fallback tile.
const ICON_GRADIENTS = [
  "linear-gradient(135deg,#ff8fab,#c084fc)",
  "linear-gradient(135deg,#fda65d,#ff6b81)",
  "linear-gradient(135deg,#4cc2a9,#5aa9e6)",
  "linear-gradient(135deg,#8b9cf9,#b18cff)",
  "linear-gradient(135deg,#f78fb3,#f6685e)",
  "linear-gradient(135deg,#6fce9f,#38b2ac)",
  "linear-gradient(135deg,#ffb86b,#ff8a7a)",
  "linear-gradient(135deg,#7dd3fc,#a78bfa)",
];

function iconGradient(name: string): string {
  return ICON_GRADIENTS[hashName(name) % ICON_GRADIENTS.length];
}

// Large pastel gradients for the featured card, rotated per app name —
// the "recommended this week" look from the design reference.
const FEATURED_GRADIENTS = [
  "linear-gradient(135deg,#ff7eb3,#a06cd5)",
  "linear-gradient(135deg,#ffa25e,#ff6b81)",
  "linear-gradient(135deg,#3ec6a7,#57b6e0)",
  "linear-gradient(135deg,#7aa5ff,#b18cff)",
  "linear-gradient(135deg,#f6685e,#f78fb3)",
  "linear-gradient(135deg,#5bbf8a,#7fc8a9)",
];

function featuredGradient(name: string): string {
  return FEATURED_GRADIENTS[hashName(name) % FEATURED_GRADIENTS.length];
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="flex items-center gap-2.5 font-display text-xl font-semibold text-[var(--text)]">
      <span aria-hidden className="grad-bar h-6 w-1.5 rounded-full" />
      {children}
    </h2>
  );
}

function Stars({ value, size = "text-sm" }: { value: number; size?: string }) {
  const full = Math.round(value);
  return (
    <span className={`${size} tracking-tight`} aria-label={`${value.toFixed(1)} রেটিং`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={i <= full ? "text-[var(--gold)]" : "text-[var(--star-empty)]"}>
          ★
        </span>
      ))}
    </span>
  );
}

function AppIcon({
  app,
  sizeClass = "h-14 w-14",
  textClass = "text-2xl",
}: {
  app: { name: string; iconUrl: string | null };
  sizeClass?: string;
  textClass?: string;
}) {
  if (app.iconUrl) {
    return (
      <img
        src={app.iconUrl}
        alt={`${app.name} আইকন`}
        className={`${sizeClass} shrink-0 rounded-2xl object-cover shadow-md ring-1 ring-black/10`}
      />
    );
  }
  return (
    <div
      aria-hidden
      style={{ backgroundImage: iconGradient(app.name) }}
      className={`${sizeClass} flex shrink-0 items-center justify-center rounded-2xl font-display ${textClass} font-bold text-white shadow-md ring-1 ring-black/10`}
    >
      {app.name.slice(0, 1).toUpperCase()}
    </div>
  );
}

function DownloadIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3v12" />
      <path d="m6 11 6 6 6-6" />
      <path d="M4 21h16" />
    </svg>
  );
}

function DownloadMiniIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="inline-block">
      <path d="M12 3v12" />
      <path d="m6 11 6 6 6-6" />
      <path d="M4 21h16" />
    </svg>
  );
}

function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof Error ? error.message : "কিছু একটা সমস্যা হয়েছে";
  return <p className="mt-2 text-sm text-[var(--danger)]">{msg}</p>;
}

const inputCls =
  "w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-base text-[var(--text)] shadow-sm outline-none transition focus:border-[var(--accent)]";
const labelCls = "mb-1 block text-sm font-medium text-[var(--text)]";
const primaryBtn =
  "grad-btn inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 py-2 font-display text-base font-semibold text-white shadow-lg shadow-pink-500/30 transition duration-200 active:scale-[0.97] disabled:opacity-50";
const ghostBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 font-display text-base font-medium text-[var(--text)] shadow-sm transition duration-200 active:scale-[0.97] disabled:opacity-50";

// ---------------------------------------------------------------- store

function StoreHome({
  onOpenApp,
  onGoDeveloper,
  onGoRules,
}: {
  onOpenApp: (id: number) => void;
  onGoDeveloper: () => void;
  onGoRules: () => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const store = useQuery({
    queryKey: ["storeApps", { query, category }],
    queryFn: () => api.listStoreApps({ query, category }),
  });

  const apps = store.data?.apps ?? [];
  const featured = apps.find((a) => a.featured);
  const popular = [...apps]
    .filter((a) => a.downloads > 0)
    .sort((a, b) => b.downloads - a.downloads)
    .slice(0, 5);
  const showSections = !query && !category;

  return (
    <div>
      <div className="grad-hero animate-rise relative mt-4 overflow-hidden rounded-[2rem] px-5 pb-6 pt-6 text-white shadow-xl shadow-purple-500/20">
        <div aria-hidden className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-white/15" />
        <div aria-hidden className="pointer-events-none absolute -bottom-16 -left-8 h-40 w-40 rounded-full bg-white/30 blur-2xl" />
        <div className="relative">
          <h1 className="font-display text-4xl font-bold leading-tight">
            অ্যাপঘর
            <span className="ml-2 align-middle font-display text-lg font-semibold text-white/90">
              AppGhor
            </span>
          </h1>
          <p className="mt-1 font-display text-lg font-semibold">
            নিজে বানাও, সবার কাছে পৌঁছে দাও।
          </p>
          <p className="mt-2 text-base text-white/85">
            AI দিয়ে বা নিজে হাতে বানানো Android অ্যাপ — যাচাই শেষে এখানে প্রকাশিত হয়।
          </p>
          <div className="relative mt-5">
            <label className="sr-only" htmlFor="store-search">
              অ্যাপ খুঁজুন
            </label>
            <span aria-hidden className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#a09bc0]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.8-3.8" />
              </svg>
            </span>
            <input
              id="store-search"
              className="w-full rounded-full border-0 bg-white/95 py-3 pl-11 pr-5 text-base text-[#38345f] shadow-lg outline-none transition placeholder:text-[#a09bc0] focus:bg-white focus:ring-4 focus:ring-white/40"
              placeholder="অ্যাপ খুঁজুন… নাম লিখুন"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
      </div>
      <div className="shadow-card animate-rise mt-5 rounded-[2rem] bg-[var(--surface)] p-5">
        <h2 className="font-display text-xl font-bold text-[var(--text)]">
          এটা সেই অ্যাপঘর
        </h2>
        <p className="mt-1.5 text-base text-[var(--dim)]">
          নিজে বানাও, সবার কাছে পৌঁছে দাও। AI দিয়ে বা নিজে হাতে বানানো Android অ্যাপ — যাচাই শেষে এখানে প্রকাশিত হয়।
        </p>
        <button type="button" className={`${primaryBtn} mt-4`} onClick={onGoDeveloper}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m8 8-4.5 4L8 16" />
            <path d="m16 8 4.5 4L16 16" />
          </svg>
          Are you a developer?
        </button>
      </div>
      <div className="mt-5 grid grid-cols-5 gap-2" role="group" aria-label="ক্যাটাগরি">
        <button
          type="button"
          onClick={() => setCategory("")}
          aria-pressed={category === ""}
          className={`tile-all flex flex-col items-center justify-center gap-1 rounded-3xl px-1 py-3 transition duration-200 active:scale-95 ${
            category === "" ? "shadow-pop ring-2 ring-[var(--accent)]" : "shadow-sm"
          }`}
        >
          <span aria-hidden className="text-2xl leading-none">🏠</span>
          <span className="w-full truncate px-0.5 text-center font-display text-[11px] font-semibold leading-tight">
            সব
          </span>
        </button>
        {(store.data?.categories ?? []).map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCategory(category === c ? "" : c)}
            aria-pressed={category === c}
            className={`${CATEGORY_TILE_CLASS[c] ?? "tile-other"} flex flex-col items-center justify-center gap-1 rounded-3xl px-1 py-3 transition duration-200 active:scale-95 ${
              category === c ? "shadow-pop ring-2 ring-[var(--accent)]" : "shadow-sm"
            }`}
          >
            <span aria-hidden className="text-2xl leading-none">{CATEGORY_ICONS[c] ?? "📦"}</span>
            <span className="w-full truncate px-0.5 text-center font-display text-[11px] font-semibold leading-tight">
              {c}
            </span>
          </button>
        ))}
      </div>

      {store.isPending && (
        <div className="mt-6 space-y-3" role="status" aria-label="লোড হচ্ছে…">
          {[0, 1, 2].map((i) => (
            <div key={i} className="shadow-card flex animate-pulse items-center gap-3 rounded-3xl bg-[var(--surface)] p-3.5">
              <div className="h-14 w-14 shrink-0 rounded-2xl bg-[var(--surface-alt)]" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-1/2 rounded-full bg-[var(--surface-alt)]" />
                <div className="h-3 w-3/4 rounded-full bg-[var(--surface-alt)]" />
              </div>
            </div>
          ))}
        </div>
      )}
      {store.error && (
        <div className="py-10 text-center">
          <ErrorText error={store.error} />
          <button type="button" className={ghostBtn} onClick={() => store.refetch()}>
            আবার চেষ্টা করুন
          </button>
        </div>
      )}

      {store.data && apps.length === 0 && (
        <div className="py-12 text-center">
          {query || category ? (
            <>
              <div aria-hidden className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--surface-alt)] text-3xl">
                🔍
              </div>
              <p className="mt-3 font-display text-lg font-semibold text-[var(--text)]">
                এই খোঁজে কোনো অ্যাপ পাওয়া যায়নি
              </p>
              <p className="mt-1 text-sm text-[var(--dim)]">অন্য নাম বা ক্যাটাগরি দিয়ে চেষ্টা করুন।</p>
            </>
          ) : (
            <>
              <div aria-hidden className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--surface-alt)] text-3xl">
                🚀
              </div>
              <p className="mt-3 font-display text-lg font-semibold text-[var(--text)]">
                এখনো কোনো অ্যাপ প্রকাশিত হয়নি
              </p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">
                অ্যাপঘর একদম নতুন। Developer হিসেবে অ্যাকাউন্ট খুলে প্রথম অ্যাপটি আপলোড করুন —
                মালিকের অনুমোদন পেলেই এখানে দেখা যাবে।
              </p>
              <button type="button" className={`${primaryBtn} mt-4`} onClick={onGoDeveloper}>
                Developer অ্যাকাউন্ট খুলুন
              </button>
            </>
          )}
        </div>
      )}

      {store.data && featured && showSections && (
        <button
          type="button"
          onClick={() => onOpenApp(featured.id)}
          style={{ backgroundImage: featuredGradient(featured.name) }}
          className="shadow-pop animate-rise relative mt-6 block w-full overflow-hidden rounded-[2rem] p-5 text-left text-white transition duration-200 active:scale-[0.99]"
        >
          <span aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-white/15" />
          <span aria-hidden className="pointer-events-none absolute -bottom-14 -left-6 h-32 w-32 rounded-full bg-white/20 blur-2xl" />
          <span className="relative inline-block rounded-full bg-white/90 px-3 py-0.5 font-display text-xs font-bold text-[#8a4a86] shadow">
            ★ Featured
          </span>
          <span className="relative mt-3 flex items-center gap-4">
            <AppIcon app={featured} sizeClass="h-16 w-16" textClass="text-3xl" />
            <span>
              <span className="block font-display text-2xl font-bold">
                {featured.name}
              </span>
              <span className="block text-sm text-white/85">
                {featured.category} • {fmtSize(featured.sizeBytes)} • {fmtNum(featured.downloads)} ডাউনলোড
              </span>
            </span>
          </span>
          <span className="relative mt-3 line-clamp-2 block text-sm text-white/90">
            {featured.description}
          </span>
        </button>
      )}

      {store.data && popular.length > 0 && showSections && (
        <section className="mt-8">
          <SectionTitle>জনপ্রিয় অ্যাপ</SectionTitle>
          <div className="mt-3 space-y-3">
            {popular.map((app) => (
              <AppRow key={app.id} app={app} onOpen={onOpenApp} />
            ))}
          </div>
        </section>
      )}

      {store.data && apps.length > 0 && (
        <section className="mt-8">
          <SectionTitle>{showSections ? "সব অ্যাপ" : `${fmtNum(apps.length)}টি অ্যাপ`}</SectionTitle>
          <div className="mt-3 space-y-3">
            {apps.map((app) => (
              <AppRow key={app.id} app={app} onOpen={onOpenApp} />
            ))}
          </div>
        </section>
      )}

      <p className="mt-8 pb-2 text-center text-sm text-[var(--dim)]">
        অ্যাপ প্রকাশের{" "}
        <button type="button" className="underline" onClick={onGoRules}>
          নিয়মাবলি
        </button>{" "}
        পড়ুন
      </p>
    </div>
  );
}

function AppRow({ app, onOpen }: { app: AppCard; onOpen: (id: number) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(app.id)}
      className="shadow-card flex w-full items-center gap-3 rounded-3xl bg-[var(--surface)] p-3.5 text-left transition duration-200 hover:shadow-pop active:scale-[0.98]"
    >
      <AppIcon app={app} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-display text-lg font-semibold text-[var(--text)]">
          {app.name}
          {app.featured && <span className="ml-1 text-[var(--gold)]">★</span>}
        </span>
        <span className="block text-sm text-[var(--dim)]">
          {app.category} • {fmtSize(app.sizeBytes)}
        </span>
        <span className="mt-0.5 flex items-center gap-2 text-sm text-[var(--dim)]">
          {app.ratingCount > 0 ? (
            <>
              <Stars value={app.ratingAvg} />
              <span>{app.ratingAvg.toFixed(1)}</span>
            </>
          ) : (
            <span>এখনো রেটিং নেই</span>
          )}
          <span className="flex items-center gap-1">
            • <DownloadMiniIcon /> {fmtNum(app.downloads)} ডাউনলোড
          </span>
        </span>
      </span>
    </button>
  );
}

// ---------------------------------------------------------------- app detail

function AppDetail({ appId, onBack }: { appId: number; onBack: () => void }) {
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ["appDetail", appId],
    queryFn: () => api.getAppDetail({ appId }),
  });
  const [myStars, setMyStars] = useState(0);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reported, setReported] = useState(false);
  const [reportError, setReportError] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [directUrl, setDirectUrl] = useState("");

  const download = useMutation({
    // Save the APK as a real file download under its real name. The blob
    // URL itself must never be navigated to or handed to an anchor: the
    // phone opens a bare file URL in its file viewer ("This file type
    // cannot be previewed") instead of saving it. So the bytes are pulled
    // into the page and re-issued through an object URL. A plain fetch can
    // be blocked when the page runs inside a sandboxed frame (opaque
    // origin), so a no-cors fetch — whose opaque response body is still
    // readable — is the fallback. The bytes are verified (ZIP "PK" header
    // and the app's exact size) before saving, so an error page is never
    // saved as an .apk file.
    mutationFn: async () => {
      const data = await api.getDownloadUrl({ appId });
      setDirectUrl(data.url);
      const expected = detail.data?.app.sizeBytes ?? 0;
      const fetchBytes = async (init?: RequestInit): Promise<Blob> => {
        const res = await fetch(data.url, init);
        if (init?.mode !== "no-cors" && !res.ok) {
          throw new Error("download failed");
        }
        const blob = await res.blob();
        if (blob.size === 0) throw new Error("download failed");
        if (expected > 0 && blob.size !== expected) {
          throw new Error("download failed");
        }
        const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
        if (head[0] !== 0x50 || head[1] !== 0x4b) {
          throw new Error("download failed");
        }
        return blob;
      };
      let bytes: Blob;
      try {
        bytes = await fetchBytes();
      } catch {
        bytes = await fetchBytes({ mode: "no-cors" });
      }
      const apkBlob = new Blob([bytes], {
        type: "application/vnd.android.package-archive",
      });
      const objectUrl = URL.createObjectURL(apkBlob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = data.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      return data;
    },
    onSuccess: () => {
      setDownloadError("");
      queryClient.invalidateQueries({ queryKey: ["appDetail", appId] });
    },
    onError: () => {
      setDownloadError(
        "ডাউনলোড করা যায়নি — আবার Download চাপুন, অথবা নিচের সরাসরি লিংকটি ব্যবহার করুন।",
      );
    },
  });

  const rate = useMutation({
    mutationFn: (stars: number) => api.rateApp({ appId, stars }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["appDetail", appId] }),
  });

  const report = useMutation({
    mutationFn: () => api.reportApp({ appId, reason: reportReason }),
    onSuccess: () => {
      setReported(true);
      setReportOpen(false);
    },
    onError: (e) => setReportError(e instanceof Error ? e.message : "পাঠানো যায়নি"),
  });

  const app = detail.data?.app;

  return (
    <div className="pt-4">
      <button type="button" onClick={onBack} className="font-display text-base font-medium text-[var(--accent)]">
        ← সব অ্যাপ
      </button>
      {detail.isPending && <p className="py-10 text-center text-[var(--dim)]">লোড হচ্ছে…</p>}
      {detail.error && <ErrorText error={detail.error} />}
      {app && (
        <>
          <div className="shadow-card relative mt-4 overflow-hidden rounded-[2rem] bg-[var(--surface)] p-4">
            <div aria-hidden className="grad-bar absolute inset-x-0 top-0 h-2.5" />
            <div className="flex items-start gap-4">
            <AppIcon app={app} sizeClass="h-20 w-20" textClass="text-4xl" />
            <div className="min-w-0">
              <h1 className="font-display text-2xl font-bold leading-tight text-[var(--text)]">
                {app.name}
                {app.featured && <span className="ml-1 text-[var(--gold)]">★</span>}
              </h1>
              <p className="text-sm text-[var(--dim)]">
                {app.developerName} • {app.category}
              </p>
              <p className="mt-1 flex items-center gap-2 text-sm text-[var(--dim)]">
                {app.ratingCount > 0 ? (
                  <>
                    <Stars value={app.ratingAvg} /> {app.ratingAvg.toFixed(1)} ({fmtNum(app.ratingCount)})
                  </>
                ) : (
                  "এখনো রেটিং নেই"
                )}
              </p>
            </div>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-3 gap-2 text-center">
            {[
              ["ভার্সন", app.version],
              ["সাইজ", fmtSize(app.sizeBytes)],
              ["ডাউনলোড", fmtNum(app.downloads)],
            ].map(([k, v]) => (
              <div key={k} className="shadow-card rounded-2xl bg-[var(--surface)] px-2 py-3">
                <p className="font-display text-base font-semibold text-[var(--text)]">{v}</p>
                <p className="text-xs text-[var(--dim)]">{k}</p>
              </div>
            ))}
          </div>

          <button
            type="button"
            className={`${primaryBtn} mt-4 w-full text-lg`}
            disabled={download.isPending}
            onClick={() => {
              setDownloadError("");
              download.mutate();
            }}
          >
            <DownloadIcon />
            {download.isPending ? "ডাউনলোড হচ্ছে…" : "Download"}
          </button>
          {download.data && (
            <p className="mt-2 rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-center text-sm text-[var(--text)]">
              ডাউনলোড হয়ে গেছে — এবার ফোনের নোটিফিকেশন থেকে অথবা Files অ্যাপের
              Downloads ফোল্ডারে <b>{download.data.fileName}</b> ফাইলটি খুলে{" "}
              <b>Install</b> চাপুন।
            </p>
          )}
          {downloadError && (
            <p className="mt-2 rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-center text-sm text-[var(--danger)]">
              {downloadError}
              {directUrl && (
                <>
                  {" "}
                  <a className="underline" href={directUrl} download>
                    সরাসরি লিংক থেকে নামান
                  </a>
                </>
              )}
            </p>
          )}

          <section className="mt-5 rounded-3xl bg-[var(--surface-alt)] p-4">
            <h2 className="font-display text-base font-semibold text-[var(--text)]">
              কীভাবে ইনস্টল করবেন
            </h2>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-[var(--text)]">
              <li>Download চাপুন — APK ফাইলটি ফোনে নামবে।</li>
              <li>ডাউনলোড শেষ হলে নোটিফিকেশন থেকে ফাইলটি খুলুন, অথবা Files অ্যাপে Downloads ফোল্ডারে যান।</li>
              <li>ফোন "এই উৎস থেকে ইনস্টল করার অনুমতি" চাইলে <b>Allow / অনুমতি দিন</b> চাপুন।</li>
              <li><b>Install</b> চাপলেই অ্যাপটি ফোনে বসে যাবে।</li>
            </ol>
          </section>

          {detail.data && detail.data.screenshots.length > 0 && (
            <section className="mt-6">
              <SectionTitle>স্ক্রিনশট</SectionTitle>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {detail.data.screenshots.map((url, i) => (
                  <img
                    key={i}
                    src={url}
                    alt={`${app.name} স্ক্রিনশট ${i + 1}`}
                    className="aspect-[9/16] w-full rounded-2xl object-cover shadow-md ring-1 ring-[var(--border)]"
                  />
                ))}
              </div>
            </section>
          )}

          <section className="mt-6">
            <SectionTitle>অ্যাপ সম্পর্কে</SectionTitle>
            <p className="mt-1 whitespace-pre-line text-base text-[var(--text)]">{app.description}</p>
            <p className="mt-2 text-sm text-[var(--dim)]">
              Package: {app.packageName} • আপডেট: {fmtDate(app.updatedAt)}
            </p>
            {detail.data?.whatsNew && (
              <>
                <h3 className="mt-4 font-display text-base font-semibold text-[var(--text)]">
                  এই ভার্সনে নতুন
                </h3>
                <p className="mt-1 whitespace-pre-line text-base text-[var(--text)]">
                  {detail.data.whatsNew}
                </p>
              </>
            )}
          </section>

          <section className="shadow-card mt-6 rounded-3xl bg-[var(--surface)] p-4">
            <h2 className="font-display text-base font-semibold text-[var(--text)]">রেটিং দিন</h2>
            <div className="mt-1 flex gap-1" role="group" aria-label="তারকা রেটিং">
              {[1, 2, 3, 4, 5].map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-label={`${s} তারকা`}
                  disabled={rate.isPending || myStars > 0}
                  onClick={() => {
                    setMyStars(s);
                    rate.mutate(s);
                  }}
                  className="px-1 text-3xl leading-none"
                >
                  <span className={s <= myStars ? "text-[var(--gold)]" : "text-[var(--star-empty)]"}>★</span>
                </button>
              ))}
            </div>
            {myStars > 0 && <p className="mt-1 text-sm text-[var(--dim)]">ধন্যবাদ! আপনার রেটিং যোগ হয়েছে।</p>}
            <ErrorText error={rate.error} />
          </section>

          <section className="mt-4 pb-2">
            {reported ? (
              <p className="text-sm text-[var(--dim)]">
                রিপোর্ট পাঠানো হয়েছে — অ্যাডমিন যাচাই করবেন।
              </p>
            ) : reportOpen ? (
              <form
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  setReportError("");
                  if (reportReason.trim().length < 3) {
                    setReportError("কারণটা একটু লিখুন");
                    return;
                  }
                  report.mutate();
                }}
              >
                <label className={labelCls} htmlFor="report-reason">
                  সমস্যাটা কী?
                </label>
                <textarea
                  id="report-reason"
                  className={inputCls}
                  rows={3}
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  placeholder="যেমন: অ্যাপটি খুললেই বন্ধ হয়ে যায় / ভুল তথ্য আছে…"
                />
                {reportError && <p className="mt-1 text-sm text-[var(--danger)]">{reportError}</p>}
                <div className="mt-2 flex gap-2">
                  <button type="submit" className={primaryBtn} disabled={report.isPending}>
                    রিপোর্ট পাঠান
                  </button>
                  <button type="button" className={ghostBtn} onClick={() => setReportOpen(false)}>
                    বাতিল
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                className="text-sm text-[var(--dim)] underline"
                onClick={() => setReportOpen(true)}
              >
                এই অ্যাপ নিয়ে রিপোর্ট করুন
              </button>
            )}
          </section>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- rules

function RulesPage({ onBack }: { onBack: () => void }) {
  return (
    <div className="pt-4">
      <button type="button" onClick={onBack} className="font-display text-base font-medium text-[var(--accent)]">
        ← ফিরে যান
      </button>
      <h1 className="mt-3 font-display text-2xl font-bold text-[var(--text)]">প্রকাশের নিয়মাবলি</h1>
      <div className="mt-3 space-y-3 text-base text-[var(--text)]">
        <p>অ্যাপঘরে প্রকাশিত প্রতিটি অ্যাপ মালিক নিজে যাচাই করে অনুমোদন দেন। অনুমোদন ছাড়া কোনো অ্যাপ কখনোই এখানে দেখা যায় না।</p>
        <h2 className="font-display text-lg font-semibold">Developer-দের জন্য</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>শুধু নিজের বানানো অ্যাপ আপলোড করুন — অন্যের অ্যাপ বা কপি করা কাজ জমা দেওয়া যাবে না।</li>
          <li>ক্ষতিকর কোড, ভাইরাস, লুকানো বিজ্ঞাপন বা ব্যবহারকারীর তথ্য চুরি করে এমন অ্যাপ সম্পূর্ণ নিষেধ।</li>
          <li>আপত্তিকর, প্রতারণামূলক বা আইনবিরোধী কনটেন্ট থাকলে অ্যাপ বাতিল হবে।</li>
          <li>নতুন ভার্সন শুধু ওই অ্যাপের আসল Developer-ই দিতে পারবেন, এবং প্রতিটি নতুন ভার্সন আবার অনুমোদনের অপেক্ষায় যাবে।</li>
          <li>অ্যাপের নাম, বর্ণনা ও স্ক্রিনশটে যা বলা আছে, অ্যাপে সত্যিই তা থাকতে হবে।</li>
        </ul>
        <h2 className="font-display text-lg font-semibold">ব্যবহারকারীদের জন্য</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>কোনো অ্যাপে সমস্যা দেখলে অ্যাপের পেজ থেকে রিপোর্ট করুন — অ্যাডমিন যাচাই করে ব্যবস্থা নেবেন।</li>
          <li>APK ইনস্টলের সময় ফোন অনুমতি চাইবে — এটি এই স্টোরের অ্যাপের জন্য স্বাভাবিক ধাপ।</li>
        </ul>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- developer

const MAX_APK_MB = 25;

function ForgotPassword() {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);

  const request = useMutation({
    mutationFn: () => api.requestPasswordReset({ email }),
    onSuccess: () => setSent(true),
  });

  if (!open) {
    return (
      <p className="mt-3 text-center">
        <button
          type="button"
          className="text-sm font-medium text-[var(--accent)] underline"
          onClick={() => setOpen(true)}
        >
          পাসওয়ার্ড ভুলে গেছি?
        </button>
      </p>
    );
  }

  if (sent) {
    return (
      <p className="mt-3 rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--text)]">
        অনুরোধ পাঠানো হয়েছে — Admin যাচাই করে নতুন পাসওয়ার্ড দিলে সেটা দিয়ে লগইন করুন। Admin-এর দেওয়া পাসওয়ার্ড পেতে Admin-এর সাথে যোগাযোগ করুন।
      </p>
    );
  }

  return (
    <form
      className="mt-3 space-y-2"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        request.mutate();
      }}
    >
      <div>
        <label className={labelCls} htmlFor="forgot-email">
          আপনার অ্যাকাউন্টের ইমেইল
        </label>
        <input
          id="forgot-email"
          className={inputCls}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          inputMode="email"
        />
      </div>
      <ErrorText error={request.error} />
      <button type="submit" className={`${ghostBtn} w-full`} disabled={request.isPending}>
        {request.isPending ? "পাঠানো হচ্ছে…" : "রিসেট অনুরোধ পাঠান"}
      </button>
    </form>
  );
}

function DeveloperArea({
  token,
  setToken,
  onGoRules,
}: {
  token: string | null;
  setToken: (t: string | null) => void;
  onGoRules: () => void;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"login" | "register">("register");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");

  const myApps = useQuery({
    queryKey: ["myApps", token],
    queryFn: () => api.getMyApps({ token: token ?? "" }),
    enabled: !!token,
  });

  // A stored session the server no longer accepts falls back to login.
  useEffect(() => {
    if (token && myApps.error) setToken(null);
  }, [token, myApps.error, setToken]);

  const register = useMutation({
    mutationFn: () => api.registerDeveloper({ name, email, password }),
    onSuccess: (data) => {
      setToken(data.token);
      setAuthError("");
    },
    onError: (e) => setAuthError(e instanceof Error ? e.message : "হয়নি, আবার চেষ্টা করুন"),
  });

  const login = useMutation({
    mutationFn: () => api.loginDeveloper({ email, password }),
    onSuccess: (data) => {
      setToken(data.token);
      setAuthError("");
    },
    onError: (e) => setAuthError(e instanceof Error ? e.message : "লগইন হয়নি"),
  });

  const logout = useMutation({
    mutationFn: () => api.logout({ token: token ?? "" }),
    onSettled: () => {
      setToken(null);
      queryClient.removeQueries({ queryKey: ["myApps"] });
    },
  });

  if (token && myApps.data) {
    return (
      <div className="pt-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold text-[var(--text)]">
              {myApps.data.developer.name}
            </h1>
            <p className="text-sm text-[var(--dim)]">{myApps.data.developer.email}</p>
          </div>
          <button type="button" className={ghostBtn} onClick={() => logout.mutate()}>
            লগআউট
          </button>
        </div>

        <UploadForm token={token} />

        <h2 className="mt-8 font-display text-xl font-semibold text-[var(--text)]">
          আমার অ্যাপ ({fmtNum(myApps.data.apps.length)})
        </h2>
        {myApps.data.apps.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">
            এখনো কোনো অ্যাপ আপলোড করেননি। ওপরের ফর্মে প্রথম অ্যাপটি জমা দিন।
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {myApps.data.apps.map((app) => (
              <MyAppCard key={app.id} app={app} token={token} />
            ))}
          </div>
        )}
        <p className="mt-6 text-sm text-[var(--dim)]">
          আপলোডের আগে{" "}
          <button type="button" className="underline" onClick={onGoRules}>
            নিয়মাবলি
          </button>{" "}
          পড়ে নিন।
        </p>
      </div>
    );
  }

  if (token && myApps.isPending) {
    return <p className="py-10 text-center text-[var(--dim)]">লোড হচ্ছে…</p>;
  }

  return (
    <div className="pt-4">
      <h1 className="font-display text-2xl font-bold text-[var(--text)]">Developer অ্যাকাউন্ট</h1>
      <p className="mt-1 text-base text-[var(--dim)]">
        নিজের বানানো অ্যাপ — AI দিয়ে হোক বা নিজে কোড করে — এখানে আপলোড করুন। মালিকের অনুমোদন পেলেই স্টোরে লাইভ হবে।
      </p>
      <div className="shadow-card mt-5 rounded-[2rem] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex gap-2" role="group" aria-label="লগইন বা রেজিস্টার">
        <button
          type="button"
          onClick={() => setMode("register")}
          className={`flex-1 rounded-full px-4 py-2 font-display font-semibold transition duration-200 active:scale-[0.98] ${
            mode === "register"
              ? "bg-[var(--accent)] text-[var(--accent-ink)]"
              : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
          }`}
        >
          নতুন অ্যাকাউন্ট
        </button>
        <button
          type="button"
          onClick={() => setMode("login")}
          className={`flex-1 rounded-full px-4 py-2 font-display font-semibold transition duration-200 active:scale-[0.98] ${
            mode === "login"
              ? "bg-[var(--accent)] text-[var(--accent-ink)]"
              : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
          }`}
        >
          লগইন
        </button>
      </div>

      <form
        className="mt-4 space-y-3"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setAuthError("");
          if (mode === "register") {
            if (name.trim().length < 2) return setAuthError("আপনার নাম লিখুন");
            if (password.length < 6) return setAuthError("পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে");
            register.mutate();
          } else {
            login.mutate();
          }
        }}
      >
        {mode === "register" && (
          <div>
            <label className={labelCls} htmlFor="dev-name">
              আপনার নাম
            </label>
            <input
              id="dev-name"
              className={inputCls}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
            />
          </div>
        )}
        <div>
          <label className={labelCls} htmlFor="dev-email">
            ইমেইল
          </label>
          {mode === "register" ? (
            <input
              id="dev-email"
              className={inputCls}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              inputMode="email"
            />
          ) : (
            <input
              id="dev-email"
              className={inputCls}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              inputMode="email"
            />
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="dev-password">
            পাসওয়ার্ড
          </label>
          {mode === "register" ? (
            <input
              id="dev-password"
              className={inputCls}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
            />
          ) : (
            <input
              id="dev-password"
              className={inputCls}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
          )}
        </div>
        {authError && <p className="text-sm text-[var(--danger)]">{authError}</p>}
        <button
          type="submit"
          className={`${primaryBtn} w-full`}
          disabled={register.isPending || login.isPending}
        >
          {mode === "register" ? "অ্যাকাউন্ট খুলুন" : "লগইন করুন"}
        </button>
      </form>
      {mode === "login" && <ForgotPassword />}
      </div>
    </div>
  );
}

function UploadForm({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [packageName, setPackageName] = useState("");
  const [category, setCategory] = useState("Tools");
  const [version, setVersion] = useState("1.0");
  const [description, setDescription] = useState("");
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [iconFile, setIconFile] = useState<File | null>(null);
  const [shotFiles, setShotFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const submit = useMutation({
    mutationFn: async () => {
      if (!apkFile) throw new Error("APK ফাইল বেছে নিন");
      return api.submitApp({
        token,
        name,
        packageName,
        category,
        description,
        version,
        apkFile,
        iconFile,
        screenshotFiles: shotFiles.slice(0, 3),
      });
    },
    onSuccess: () => {
      setDone(true);
      setName("");
      setPackageName("");
      setDescription("");
      setVersion("1.0");
      setApkFile(null);
      setIconFile(null);
      setShotFiles([]);
      queryClient.invalidateQueries({ queryKey: ["myApps"] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "জমা হয়নি, আবার চেষ্টা করুন"),
  });

  return (
    <section className="shadow-card mt-5 rounded-3xl bg-[var(--surface)] p-4">
      <h2 className="font-display text-lg font-semibold text-[var(--text)]">নতুন অ্যাপ আপলোড</h2>
      {done && (
        <p className="mt-2 rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--text)]">
          জমা হয়েছে! অ্যাডমিন যাচাই করে অনুমোদন দিলে স্টোরে লাইভ হবে। নিচে "আমার অ্যাপ"-এ অবস্থা দেখুন।
        </p>
      )}
      <form
        className="mt-3 space-y-3"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setError("");
          setDone(false);
          if (name.trim().length < 2) return setError("অ্যাপের নাম লিখুন");
          if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(packageName.trim()))
            return setError("সঠিক package name দিন, যেমন com.example.myapp");
          if (description.trim().length < 10) return setError("বর্ণনা অন্তত একটু বিস্তারিত লিখুন");
          if (!apkFile) return setError("APK ফাইল বেছে নিন");
          if (!apkFile.name.toLowerCase().endsWith(".apk")) return setError("শুধু .apk ফাইল চলবে");
          if (apkFile.size > MAX_APK_MB * 1024 * 1024)
            return setError(`APK সর্বোচ্চ ${MAX_APK_MB} MB হতে পারবে`);
          submit.mutate();
        }}
      >
        <div>
          <label className={labelCls} htmlFor="up-name">অ্যাপের নাম</label>
          <input id="up-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="up-package">Package name</label>
          <input id="up-package" className={inputCls} value={packageName} onChange={(e) => setPackageName(e.target.value)} placeholder="com.example.myapp" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls} htmlFor="up-category">ক্যাটাগরি</label>
            <select id="up-category" className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
              {["Games", "Tools", "Health", "Islamic", "Education", "Entertainment", "Productivity", "Social", "Other"].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="up-version">ভার্সন</label>
            <input id="up-version" className={inputCls} value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.0" />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="up-desc">বর্ণনা</label>
          <textarea id="up-desc" className={inputCls} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="অ্যাপটি কী করে, কার জন্য, কী কী সুবিধা আছে…" />
        </div>
        <div>
          <label className={labelCls} htmlFor="up-apk">APK ফাইল (সর্বোচ্চ {MAX_APK_MB} MB)</label>
          <input
            id="up-apk"
            type="file"
            accept=".apk,application/vnd.android.package-archive"
            className="w-full text-sm text-[var(--text)]"
            onChange={(e) => setApkFile(e.target.files?.[0] ?? null)}
          />
          {apkFile && <p className="mt-1 text-sm text-[var(--dim)]">{apkFile.name} • {fmtSize(apkFile.size)}</p>}
        </div>
        <div>
          <label className={labelCls} htmlFor="up-icon">আইকন ছবি (ঐচ্ছিক)</label>
          <input id="up-icon" type="file" accept="image/*" className="w-full text-sm text-[var(--text)]" onChange={(e) => setIconFile(e.target.files?.[0] ?? null)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="up-shots">স্ক্রিনশট (সর্বোচ্চ ৩টি, ঐচ্ছিক)</label>
          <input
            id="up-shots"
            type="file"
            accept="image/*"
            multiple
            className="w-full text-sm text-[var(--text)]"
            onChange={(e) => setShotFiles(Array.from(e.target.files ?? []).slice(0, 3))}
          />
        </div>
        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
        <button type="submit" className={`${primaryBtn} w-full`} disabled={submit.isPending}>
          {submit.isPending ? "আপলোড হচ্ছে…" : "যাচাইয়ের জন্য জমা দিন"}
        </button>
      </form>
    </section>
  );
}

function MyAppCard({ app, token }: { app: MyApp; token: string }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState("");
  const [whatsNew, setWhatsNew] = useState("");
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [error, setError] = useState("");

  const submitVersion = useMutation({
    mutationFn: async () => {
      if (!apkFile) throw new Error("নতুন APK ফাইল বেছে নিন");
      return api.submitNewVersion({ token, appId: app.id, version, whatsNew, apkFile });
    },
    onSuccess: () => {
      setOpen(false);
      setVersion("");
      setWhatsNew("");
      setApkFile(null);
      queryClient.invalidateQueries({ queryKey: ["myApps"] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "জমা হয়নি"),
  });

  const badge =
    app.status === "approved"
      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
      : app.status === "rejected"
        ? "bg-[var(--danger)] text-white"
        : "bg-[var(--surface-alt)] text-[var(--text)]";

  return (
    <div className="shadow-card rounded-3xl bg-[var(--surface)] p-4">
      <div className="flex items-center gap-3">
        <AppIcon app={app} sizeClass="h-12 w-12" textClass="text-xl" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-lg font-semibold text-[var(--text)]">
            {app.name} <span className="text-sm font-normal text-[var(--dim)]">v{app.version}</span>
          </p>
          <p className="text-sm text-[var(--dim)]">
            {app.category} • {fmtSize(app.sizeBytes)} • {fmtNum(app.downloads)} ডাউনলোড
          </p>
        </div>
        <span className={`rounded-full px-3 py-1 font-display text-xs font-semibold ${badge}`}>
          {STATUS_LABEL[app.status] ?? app.status}
        </span>
      </div>
      {app.status === "rejected" && app.rejectReason && (
        <p className="mt-2 rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--text)]">
          বাতিলের কারণ: {app.rejectReason} — ঠিক করে নতুন ভার্সন জমা দিন।
        </p>
      )}
      <button
        type="button"
        className="mt-3 font-display text-sm font-medium text-[var(--accent)]"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        {open ? "বন্ধ করুন" : "নতুন ভার্সন আপলোড"}
      </button>
      {open && (
        <form
          className="mt-3 space-y-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            setError("");
            if (!version.trim()) return setError("নতুন ভার্সন নম্বর লিখুন");
            if (!apkFile) return setError("নতুন APK ফাইল বেছে নিন");
            if (!apkFile.name.toLowerCase().endsWith(".apk")) return setError("শুধু .apk ফাইল চলবে");
            if (apkFile.size > MAX_APK_MB * 1024 * 1024)
              return setError(`APK সর্বোচ্চ ${MAX_APK_MB} MB হতে পারবে`);
            submitVersion.mutate();
          }}
        >
          <div>
            <label className={labelCls} htmlFor={`nv-version-${app.id}`}>নতুন ভার্সন</label>
            <input id={`nv-version-${app.id}`} className={inputCls} value={version} onChange={(e) => setVersion(e.target.value)} placeholder="যেমন 1.1" />
          </div>
          <div>
            <label className={labelCls} htmlFor={`nv-whatsnew-${app.id}`}>এই ভার্সনে নতুন কী (ঐচ্ছিক)</label>
            <textarea id={`nv-whatsnew-${app.id}`} className={inputCls} rows={2} value={whatsNew} onChange={(e) => setWhatsNew(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor={`nv-apk-${app.id}`}>নতুন APK ফাইল</label>
            <input id={`nv-apk-${app.id}`} type="file" accept=".apk,application/vnd.android.package-archive" className="w-full text-sm text-[var(--text)]" onChange={(e) => setApkFile(e.target.files?.[0] ?? null)} />
            <p className="mt-1 text-sm text-[var(--dim)]">
              Package name আগেরটাই ({app.packageName}) থাকতে হবে। জমা দিলে অ্যাপটি আবার অনুমোদনের অপেক্ষায় যাবে।
            </p>
          </div>
          {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
          <button type="submit" className={primaryBtn} disabled={submitVersion.isPending}>
            {submitVersion.isPending ? "আপলোড হচ্ছে…" : "ভার্সন জমা দিন"}
          </button>
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- root

export function App() {
  const [view, setView] = useState<View>({ name: "store" });
  const [devToken, setDevToken] = useState<string | null>(() =>
    typeof localStorage !== "undefined" ? localStorage.getItem(DEV_TOKEN_KEY) : null,
  );

  const saveDevToken = (t: string | null) => {
    setDevToken(t);
    if (t) localStorage.setItem(DEV_TOKEN_KEY, t);
    else localStorage.removeItem(DEV_TOKEN_KEY);
  };

  const tab = view.name === "app" || view.name === "rules" ? "store" : view.name;

  const goTab = (name: "store" | "developer") => {
    if (name === "store") setView({ name: "store" });
    else setView({ name: "developer" });
  };

  const navBtn = (name: "store" | "developer", label: string, icon: ReactNode) => (
    <button
      type="button"
      onClick={() => goTab(name)}
      aria-current={tab === name ? "page" : undefined}
      className="flex flex-1 items-center justify-center py-2"
    >
      <span
        className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 font-display text-sm font-semibold transition duration-200 ${
          tab === name
            ? "grad-btn text-white shadow-md shadow-pink-500/30"
            : "text-[var(--dim)]"
        }`}
      >
        {icon}
        {label}
      </span>
    </button>
  );

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <header
        className="sticky top-0 z-40 border-b border-[var(--border)] backdrop-blur-xl"
        style={{ backgroundColor: "var(--nav-bg)" }}
      >
        <div className="mx-auto flex w-full max-w-2xl items-center gap-2.5 px-4 py-2.5">
          <span aria-hidden className="grad-hero flex h-9 w-9 items-center justify-center rounded-xl font-display text-lg font-bold text-white shadow-md">
            ঘ
          </span>
          <span className="font-display text-lg font-bold leading-none text-[var(--text)]">
            অ্যাপঘর
            <span className="ml-1.5 text-sm font-semibold text-[var(--dim)]">AppGhor</span>
          </span>
          {view.name !== "developer" && (
            <button
              type="button"
              onClick={() => setView({ name: "developer" })}
              className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-display text-xs font-semibold text-[var(--text)] shadow-sm transition duration-200 active:scale-95"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m8 8-4.5 4L8 16" />
                <path d="m16 8 4.5 4L16 16" />
              </svg>
              Are you a developer?
            </button>
          )}
        </div>
      </header>
      <main className="mx-auto w-full max-w-2xl px-4 pb-24">
        {view.name === "store" && (
          <StoreHome
            onOpenApp={(id) => setView({ name: "app", id })}
            onGoDeveloper={() => setView({ name: "developer" })}
            onGoRules={() => setView({ name: "rules" })}
          />
        )}
        {view.name === "app" && (
          <AppDetail appId={view.id} onBack={() => setView({ name: "store" })} />
        )}
        {view.name === "rules" && <RulesPage onBack={() => setView({ name: "store" })} />}
        {view.name === "developer" && (
          <DeveloperArea
            token={devToken}
            setToken={saveDevToken}
            onGoRules={() => setView({ name: "rules" })}
          />
        )}
      </main>
      <nav
        aria-label="প্রধান মেনু"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] backdrop-blur-xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)", backgroundColor: "var(--nav-bg)" }}
      >
        <div className="mx-auto flex max-w-2xl px-2">
          {navBtn("store", "স্টোর", (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 8h12l-1.2 12.2a1 1 0 0 1-1 .8H8.2a1 1 0 0 1-1-.8L6 8Z" />
              <path d="M9 10V6a3 3 0 0 1 6 0v4" />
            </svg>
          ))}
        </div>
      </nav>
    </div>
  );
}
