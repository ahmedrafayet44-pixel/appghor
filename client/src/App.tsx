// App Store — public storefront, developer area, and admin panel.
//
// One screen, three areas switched by the bottom bar:
//   স্টোর (store)     — anyone browses, searches, downloads, rates, reports
//   ডেভেলপার (dev)    — register/login, upload apps, track status, new versions
//   অ্যাডমিন (admin)  — owner-only passcode area: approval queue, reports
//
// Sessions live in localStorage as opaque tokens; every privileged call is
// re-checked by the server action, so the client never decides access.

import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
SafeAreaTopScrim,
fileToBase64,
setFailureNoticeText,
} from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { api, type ApiResponse } from "./api";
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();

setFailureNoticeText((error) =>
  error instanceof Error && error.message
    ? error.message
    : "কিছু একটা সমস্যা হয়েছে — আবার চেষ্টা করুন",
);

type AppCard = ApiResponse<typeof api, "listStoreApps">["apps"][number];
type MyApp = ApiResponse<typeof api, "getMyApps">["apps"][number];
type AdminApp = ApiResponse<typeof api, "getAdminPanel">["allApps"][number];
type Report = ApiResponse<typeof api, "getAdminPanel">["reports"][number];

type View =
  | { name: "store" }
  | { name: "app"; id: number }
  | { name: "developer" }
  | { name: "admin" }
  | { name: "rules" };

const DEV_TOKEN_KEY = "appstore.devToken";
const ADMIN_TOKEN_KEY = "appstore.adminToken";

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

function Stars({ value, size = "text-sm" }: { value: number; size?: string }) {
  const full = Math.round(value);
  return (
    <span className={`${size} tracking-tight`} aria-label={`${value.toFixed(1)} রেটিং`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={i <= full ? "text-[var(--gold)]" : "text-[var(--border)]"}>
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
        className={`${sizeClass} shrink-0 rounded-2xl object-cover`}
      />
    );
  }
  return (
    <div
      aria-hidden
      className={`${sizeClass} flex shrink-0 items-center justify-center rounded-2xl bg-[var(--surface-alt)] font-display ${textClass} font-semibold text-[var(--accent)]`}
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

function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof Error ? error.message : "কিছু একটা সমস্যা হয়েছে";
  return <p className="mt-2 text-sm text-[var(--danger)]">{msg}</p>;
}

const inputCls =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]";
const labelCls = "mb-1 block text-sm font-medium text-[var(--text)]";
const primaryBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2 font-display text-base font-semibold text-[var(--accent-ink)] disabled:opacity-50";
const ghostBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 font-display text-base font-medium text-[var(--text)] disabled:opacity-50";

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
      <div className="pt-4">
        <h1 className="font-display text-4xl font-bold leading-tight text-[var(--text)]">
          অ্যাপঘর
          <span className="ml-2 align-middle font-display text-lg font-semibold text-[var(--accent)]">
            AppGhor
          </span>
        </h1>
        <p className="mt-1 font-display text-lg font-semibold text-[var(--text)]">
          নিজে বানাও, সবার কাছে পৌঁছে দাও।
        </p>
        <p className="mt-2 text-base text-[var(--dim)]">
          AI দিয়ে বা নিজে হাতে বানানো Android অ্যাপ — যাচাই শেষে এখানে প্রকাশিত হয়।
        </p>
        <div className="mt-4 flex gap-2">
          <label className="sr-only" htmlFor="store-search">
            অ্যাপ খুঁজুন
          </label>
          <input
            id="store-search"
            {...FIELDS.listStoreApps.query}
            className={inputCls}
            placeholder="অ্যাপ খুঁজুন… নাম লিখুন"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="ক্যাটাগরি">
          <button
            type="button"
            onClick={() => setCategory("")}
            className={`rounded-full px-4 py-1 font-display text-sm font-medium ${
              category === ""
                ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
            }`}
          >
            সব
          </button>
          {(store.data?.categories ?? []).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCategory(category === c ? "" : c)}
              className={`rounded-full px-4 py-1 font-display text-sm font-medium ${
                category === c
                  ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {store.isPending && <p className="py-10 text-center text-[var(--dim)]">লোড হচ্ছে…</p>}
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
              <p className="font-display text-lg font-semibold text-[var(--text)]">
                এই খোঁজে কোনো অ্যাপ পাওয়া যায়নি
              </p>
              <p className="mt-1 text-sm text-[var(--dim)]">অন্য নাম বা ক্যাটাগরি দিয়ে চেষ্টা করুন।</p>
            </>
          ) : (
            <>
              <p className="font-display text-lg font-semibold text-[var(--text)]">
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
          className="mt-6 block w-full rounded-3xl bg-[var(--accent)] p-5 text-left"
        >
          <span className="inline-block rounded-full bg-[var(--gold)] px-3 py-0.5 font-display text-xs font-bold text-[#17251e]">
            ★ Featured
          </span>
          <span className="mt-3 flex items-center gap-4">
            <AppIcon app={featured} sizeClass="h-16 w-16" textClass="text-3xl" />
            <span>
              <span className="block font-display text-2xl font-bold text-[var(--accent-ink)]">
                {featured.name}
              </span>
              <span className="block text-sm text-[var(--accent-ink)] opacity-80">
                {featured.category} • {fmtSize(featured.sizeBytes)} • {fmtNum(featured.downloads)} ডাউনলোড
              </span>
            </span>
          </span>
          <span className="mt-3 line-clamp-2 block text-sm text-[var(--accent-ink)] opacity-90">
            {featured.description}
          </span>
        </button>
      )}

      {store.data && popular.length > 0 && showSections && (
        <section className="mt-8">
          <h2 className="font-display text-xl font-semibold text-[var(--text)]">জনপ্রিয় অ্যাপ</h2>
          <div className="mt-3 divide-y divide-[var(--border)] rounded-3xl bg-[var(--surface)] px-4">
            {popular.map((app) => (
              <AppRow key={app.id} app={app} onOpen={onOpenApp} />
            ))}
          </div>
        </section>
      )}

      {store.data && apps.length > 0 && (
        <section className="mt-8">
          <h2 className="font-display text-xl font-semibold text-[var(--text)]">
            {showSections ? "সব অ্যাপ" : `${fmtNum(apps.length)}টি অ্যাপ`}
          </h2>
          <div className="mt-3 divide-y divide-[var(--border)] rounded-3xl bg-[var(--surface)] px-4">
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
      className="flex w-full items-center gap-3 py-3 text-left"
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
          <span>• {fmtNum(app.downloads)} ডাউনলোড</span>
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
          <div className="mt-4 flex items-start gap-4">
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

          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            {[
              ["ভার্সন", app.version],
              ["সাইজ", fmtSize(app.sizeBytes)],
              ["ডাউনলোড", fmtNum(app.downloads)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-2xl bg-[var(--surface)] px-2 py-3">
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
              <h2 className="font-display text-lg font-semibold text-[var(--text)]">স্ক্রিনশট</h2>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {detail.data.screenshots.map((url, i) => (
                  <img
                    key={i}
                    src={url}
                    alt={`${app.name} স্ক্রিনশট ${i + 1}`}
                    className="aspect-[9/16] w-full rounded-xl object-cover"
                  />
                ))}
              </div>
            </section>
          )}

          <section className="mt-6">
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">অ্যাপ সম্পর্কে</h2>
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

          <section className="mt-6 rounded-3xl bg-[var(--surface)] p-4">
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
                  <span className={s <= myStars ? "text-[var(--gold)]" : "text-[var(--border)]"}>★</span>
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
                  {...FIELDS.reportApp.reason}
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

async function filePart(file: File) {
  const { dataBase64, mimeType } = await fileToBase64(file);
  return { fileName: file.name, mimeType, dataBase64 };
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
      <div className="mt-4 flex gap-2" role="group" aria-label="লগইন বা রেজিস্টার">
        <button
          type="button"
          onClick={() => setMode("register")}
          className={`flex-1 rounded-xl px-4 py-2 font-display font-semibold ${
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
          className={`flex-1 rounded-xl px-4 py-2 font-display font-semibold ${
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
              {...FIELDS.registerDeveloper.name}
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
              {...FIELDS.registerDeveloper.email}
              className={inputCls}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              inputMode="email"
            />
          ) : (
            <input
              id="dev-email"
              {...FIELDS.loginDeveloper.email}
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
              {...FIELDS.registerDeveloper.password}
              className={inputCls}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
            />
          ) : (
            <input
              id="dev-password"
              {...FIELDS.loginDeveloper.password}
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
      const apk = await filePart(apkFile);
      const icon = iconFile ? await filePart(iconFile) : null;
      const screenshots = [];
      for (const f of shotFiles.slice(0, 3)) screenshots.push(await filePart(f));
      return api.submitApp({
        token,
        name,
        packageName,
        category: category as never,
        description,
        version,
        apk,
        icon,
        screenshots,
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
    <section className="mt-5 rounded-3xl bg-[var(--surface)] p-4">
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
          <input id="up-name" {...FIELDS.submitApp.name} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="up-package">Package name</label>
          <input id="up-package" {...FIELDS.submitApp.packageName} className={inputCls} value={packageName} onChange={(e) => setPackageName(e.target.value)} placeholder="com.example.myapp" />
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
            <input id="up-version" {...FIELDS.submitApp.version} className={inputCls} value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.0" />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="up-desc">বর্ণনা</label>
          <textarea id="up-desc" {...FIELDS.submitApp.description} className={inputCls} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="অ্যাপটি কী করে, কার জন্য, কী কী সুবিধা আছে…" />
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
      const apk = await filePart(apkFile);
      return api.submitNewVersion({ token, appId: app.id, version, whatsNew, apk });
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
    <div className="rounded-3xl bg-[var(--surface)] p-4">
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
            <input id={`nv-version-${app.id}`} {...FIELDS.submitNewVersion.version} className={inputCls} value={version} onChange={(e) => setVersion(e.target.value)} placeholder="যেমন 1.1" />
          </div>
          <div>
            <label className={labelCls} htmlFor={`nv-whatsnew-${app.id}`}>এই ভার্সনে নতুন কী (ঐচ্ছিক)</label>
            <textarea id={`nv-whatsnew-${app.id}`} {...FIELDS.submitNewVersion.whatsNew} className={inputCls} rows={2} value={whatsNew} onChange={(e) => setWhatsNew(e.target.value)} />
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

// ---------------------------------------------------------------- admin

function AdminArea({
  token,
  setToken,
}: {
  token: string | null;
  setToken: (t: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const [passcode, setPasscode] = useState("");
  const [confirm, setConfirm] = useState("");
  const [authError, setAuthError] = useState("");

  const state = useQuery({
    queryKey: ["adminState"],
    queryFn: () => api.getAdminState({}),
  });

  const panel = useQuery({
    queryKey: ["adminPanel", token],
    queryFn: () => api.getAdminPanel({ token: token ?? "" }),
    enabled: !!token,
  });

  useEffect(() => {
    if (token && panel.error) setToken(null);
  }, [token, panel.error, setToken]);

  const setup = useMutation({
    mutationFn: () => api.setupAdmin({ passcode }),
    onSuccess: (data) => {
      setToken(data.token);
      setAuthError("");
      queryClient.invalidateQueries({ queryKey: ["adminState"] });
    },
    onError: (e) => setAuthError(e instanceof Error ? e.message : "হয়নি, আবার চেষ্টা করুন"),
  });

  const login = useMutation({
    mutationFn: () => api.loginAdmin({ passcode }),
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
      queryClient.removeQueries({ queryKey: ["adminPanel"] });
    },
  });

  if (token && panel.data) {
    const d = panel.data;
    return (
      <div className="pt-4">
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-display text-2xl font-bold text-[var(--text)]">অ্যাডমিন প্যানেল</h1>
          <button type="button" className={ghostBtn} onClick={() => logout.mutate()}>
            লগআউট
          </button>
        </div>

        <div className="mt-4 grid grid-cols-4 gap-2 text-center">
          {[
            ["Developer", fmtNum(d.counts.developers)],
            ["লাইভ অ্যাপ", fmtNum(d.counts.approved)],
            ["অপেক্ষমাণ", fmtNum(d.counts.pending)],
            ["মোট ডাউনলোড", fmtNum(d.counts.totalDownloads)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-2xl bg-[var(--surface)] px-1 py-3">
              <p className="font-display text-lg font-bold text-[var(--text)]">{v}</p>
              <p className="text-xs text-[var(--dim)]">{k}</p>
            </div>
          ))}
        </div>

        <h2 className="mt-7 font-display text-xl font-semibold text-[var(--text)]">
          অনুমোদনের অপেক্ষায় ({fmtNum(d.pending.length)})
        </h2>
        {d.pending.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">নতুন কোনো অ্যাপ অপেক্ষায় নেই।</p>
        ) : (
          <div className="mt-3 space-y-3">
            {d.pending.map((app) => (
              <PendingCard key={app.id} app={app} token={token} />
            ))}
          </div>
        )}

        <h2 className="mt-8 font-display text-xl font-semibold text-[var(--text)]">
          রিপোর্ট ({fmtNum(d.reports.length)})
        </h2>
        {d.reports.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">খোলা কোনো রিপোর্ট নেই।</p>
        ) : (
          <div className="mt-3 space-y-3">
            {d.reports.map((r) => (
              <ReportCard key={r.id} report={r} token={token} />
            ))}
          </div>
        )}

        <h2 className="mt-8 font-display text-xl font-semibold text-[var(--text)]">
          সব অ্যাপ ({fmtNum(d.allApps.length)})
        </h2>
        {d.allApps.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">এখনো কোনো অ্যাপ জমা পড়েনি।</p>
        ) : (
          <div className="mt-3 space-y-3">
            {d.allApps.map((app) => (
              <AdminAppCard key={app.id} app={app} token={token} />
            ))}
          </div>
        )}

        <ChangePasscode token={token} />
      </div>
    );
  }

  if (token && panel.isPending) {
    return <p className="py-10 text-center text-[var(--dim)]">লোড হচ্ছে…</p>;
  }

  const passcodeSet = state.data?.passcodeSet ?? false;

  return (
    <div className="pt-4">
      <h1 className="font-display text-2xl font-bold text-[var(--text)]">অ্যাডমিন</h1>
      <p className="mt-1 text-base text-[var(--dim)]">
        {passcodeSet
          ? "স্টোরের মালিকের এলাকা — আপনার passcode দিয়ে ঢুকুন।"
          : "প্রথমবারের মতো আপনার Admin passcode তৈরি করুন। এটা দিয়েই পরে লগইন করবেন — ভালো করে মনে রাখুন।"}
      </p>
      <form
        className="mt-4 space-y-3"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setAuthError("");
          if (!passcodeSet) {
            if (passcode.length < 6) return setAuthError("Passcode কমপক্ষে ৬ অক্ষরের হতে হবে");
            if (passcode !== confirm) return setAuthError("দুইবারের passcode মেলেনি");
            setup.mutate();
          } else {
            login.mutate();
          }
        }}
      >
        <div>
          <label className={labelCls} htmlFor="admin-passcode">
            Admin passcode
          </label>
          {passcodeSet ? (
            <input
              id="admin-passcode"
              {...FIELDS.loginAdmin.passcode}
              type="password"
              className={inputCls}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              autoComplete="current-password"
            />
          ) : (
            <input
              id="admin-passcode"
              {...FIELDS.setupAdmin.passcode}
              type="password"
              className={inputCls}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              autoComplete="new-password"
            />
          )}
        </div>
        {!passcodeSet && (
          <div>
            <label className={labelCls} htmlFor="admin-passcode-confirm">
              আবার লিখুন
            </label>
            <input
              id="admin-passcode-confirm"
              type="password"
              className={inputCls}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
            />
          </div>
        )}
        {authError && <p className="text-sm text-[var(--danger)]">{authError}</p>}
        <button type="submit" className={`${primaryBtn} w-full`} disabled={setup.isPending || login.isPending}>
          {passcodeSet ? "লগইন করুন" : "Passcode তৈরি করে ঢুকুন"}
        </button>
      </form>
    </div>
  );
}

function useReview(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      appId: number;
      decision: "approve" | "reject" | "feature" | "unfeature" | "hide" | "restore" | "delete";
      reason?: string;
    }) => api.reviewApp({ token, appId: args.appId, decision: args.decision, reason: args.reason ?? "" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminPanel"] });
      queryClient.invalidateQueries({ queryKey: ["storeApps"] });
    },
  });
}

function PendingCard({ app, token }: { app: AdminApp; token: string }) {
  const review = useReview(token);
  const [reason, setReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [error, setError] = useState("");

  return (
    <div className="rounded-3xl bg-[var(--surface)] p-4">
      <div className="flex items-center gap-3">
        <AppIcon app={app} sizeClass="h-12 w-12" textClass="text-xl" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-lg font-semibold text-[var(--text)]">
            {app.name} <span className="text-sm font-normal text-[var(--dim)]">v{app.version}</span>
          </p>
          <p className="text-sm text-[var(--dim)]">
            {app.developerName} • {app.category} • {fmtSize(app.sizeBytes)} • {fmtDate(app.createdAt)}
          </p>
          <p className="text-sm text-[var(--dim)]">{app.packageName}</p>
        </div>
      </div>
      <p className="mt-2 line-clamp-3 text-sm text-[var(--text)]">{app.description}</p>
      {rejecting ? (
        <form
          className="mt-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            setError("");
            if (reason.trim().length < 3) return setError("বাতিলের কারণ লিখুন");
            review.mutate(
              { appId: app.id, decision: "reject", reason: reason.trim() },
              { onError: (err) => setError(err instanceof Error ? err.message : "হয়নি") },
            );
          }}
        >
          <label className={labelCls} htmlFor={`reject-${app.id}`}>
            বাতিলের কারণ (Developer দেখতে পাবেন)
          </label>
          <input
            id={`reject-${app.id}`}
            {...FIELDS.reviewApp.reason}
            className={inputCls}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="যেমন: অ্যাপটি খুললেই বন্ধ হয়ে যায়"
          />
          {error && <p className="mt-1 text-sm text-[var(--danger)]">{error}</p>}
          <div className="mt-2 flex gap-2">
            <button type="submit" className="inline-flex min-h-11 items-center rounded-xl bg-[var(--danger)] px-4 py-2 font-display font-semibold text-white disabled:opacity-50" disabled={review.isPending}>
              বাতিল নিশ্চিত করুন
            </button>
            <button type="button" className={ghostBtn} onClick={() => setRejecting(false)}>
              ফিরে যান
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            className={primaryBtn}
            disabled={review.isPending}
            onClick={() => review.mutate({ appId: app.id, decision: "approve" })}
          >
            ✓ অনুমোদন দিন
          </button>
          <button type="button" className={ghostBtn} onClick={() => setRejecting(true)}>
            বাতিল করুন
          </button>
        </div>
      )}
      <ErrorText error={review.error} />
    </div>
  );
}

function AdminAppCard({ app, token }: { app: AdminApp; token: string }) {
  const review = useReview(token);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const badge =
    app.status === "approved"
      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
      : app.status === "rejected"
        ? "bg-[var(--danger)] text-white"
        : "bg-[var(--surface-alt)] text-[var(--text)]";

  return (
    <div className="rounded-3xl bg-[var(--surface)] p-4">
      <div className="flex items-center gap-3">
        <AppIcon app={app} sizeClass="h-12 w-12" textClass="text-xl" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-lg font-semibold text-[var(--text)]">
            {app.name}
            {app.featured && <span className="ml-1 text-[var(--gold)]">★</span>}
          </p>
          <p className="text-sm text-[var(--dim)]">
            {app.developerName} • v{app.version} • {fmtNum(app.downloads)} ডাউনলোড
          </p>
        </div>
        <span className={`rounded-full px-3 py-1 font-display text-xs font-semibold ${badge}`}>
          {STATUS_LABEL[app.status] ?? app.status}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {app.status === "approved" &&
          (app.featured ? (
            <button type="button" className={ghostBtn} disabled={review.isPending} onClick={() => review.mutate({ appId: app.id, decision: "unfeature" })}>
              Featured সরান
            </button>
          ) : (
            <button type="button" className={ghostBtn} disabled={review.isPending} onClick={() => review.mutate({ appId: app.id, decision: "feature" })}>
              ★ Featured করুন
            </button>
          ))}
        {app.status === "approved" && (
          <button type="button" className={ghostBtn} disabled={review.isPending} onClick={() => review.mutate({ appId: app.id, decision: "hide" })}>
            লুকান
          </button>
        )}
        {app.status === "hidden" && (
          <button type="button" className={ghostBtn} disabled={review.isPending} onClick={() => review.mutate({ appId: app.id, decision: "restore" })}>
            আবার লাইভ করুন
          </button>
        )}
        {confirmingDelete ? (
          <>
            <button
              type="button"
              className="inline-flex min-h-11 items-center rounded-xl bg-[var(--danger)] px-4 py-2 font-display font-semibold text-white disabled:opacity-50"
              disabled={review.isPending}
              onClick={() => review.mutate({ appId: app.id, decision: "delete" })}
            >
              সত্যিই মুছবেন?
            </button>
            <button type="button" className={ghostBtn} onClick={() => setConfirmingDelete(false)}>
              না
            </button>
          </>
        ) : (
          <button type="button" className={ghostBtn} onClick={() => setConfirmingDelete(true)}>
            মুছে ফেলুন
          </button>
        )}
      </div>
      <ErrorText error={review.error} />
    </div>
  );
}

function ReportCard({ report, token }: { report: Report; token: string }) {
  const queryClient = useQueryClient();
  const review = useReview(token);
  const resolve = useMutation({
    mutationFn: () => api.resolveReport({ token, reportId: report.id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["adminPanel"] }),
  });

  return (
    <div className="rounded-3xl bg-[var(--surface)] p-4">
      <p className="font-display text-base font-semibold text-[var(--text)]">{report.appName}</p>
      <p className="mt-1 text-sm text-[var(--text)]">{report.reason}</p>
      <p className="mt-1 text-xs text-[var(--dim)]">{fmtDate(report.createdAt)}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={ghostBtn} disabled={resolve.isPending} onClick={() => resolve.mutate()}>
          সমাধান হয়েছে
        </button>
        <button
          type="button"
          className={ghostBtn}
          disabled={review.isPending}
          onClick={() => review.mutate({ appId: report.appId, decision: "hide" })}
        >
          অ্যাপটি লুকান
        </button>
      </div>
      <ErrorText error={resolve.error ?? review.error} />
    </div>
  );
}

function ChangePasscode({ token }: { token: string }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [msg, setMsg] = useState("");
  const change = useMutation({
    mutationFn: () =>
      api.changeAdminPasscode({ token, currentPasscode: current, newPasscode: next }),
    onSuccess: () => {
      setMsg("Passcode বদলানো হয়েছে।");
      setCurrent("");
      setNext("");
    },
    onError: (e) => setMsg(e instanceof Error ? e.message : "হয়নি"),
  });

  return (
    <section className="mt-8 rounded-3xl bg-[var(--surface)] p-4">
      <h2 className="font-display text-lg font-semibold text-[var(--text)]">Passcode বদলান</h2>
      <form
        className="mt-3 space-y-3"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setMsg("");
          if (next.length < 6) return setMsg("নতুন passcode কমপক্ষে ৬ অক্ষরের হতে হবে");
          change.mutate();
        }}
      >
        <div>
          <label className={labelCls} htmlFor="cp-current">বর্তমান passcode</label>
          <input id="cp-current" {...FIELDS.changeAdminPasscode.currentPasscode} type="password" className={inputCls} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
        </div>
        <div>
          <label className={labelCls} htmlFor="cp-next">নতুন passcode</label>
          <input id="cp-next" {...FIELDS.changeAdminPasscode.newPasscode} type="password" className={inputCls} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
        </div>
        {msg && <p className="text-sm text-[var(--text)]">{msg}</p>}
        <button type="submit" className={ghostBtn} disabled={change.isPending}>
          বদলান
        </button>
      </form>
    </section>
  );
}

// ---------------------------------------------------------------- root

export function App() {
  const [view, setView] = useState<View>({ name: "store" });
  const [devToken, setDevToken] = useState<string | null>(() =>
    typeof localStorage !== "undefined" ? localStorage.getItem(DEV_TOKEN_KEY) : null,
  );
  const [adminToken, setAdminToken] = useState<string | null>(() =>
    typeof localStorage !== "undefined" ? localStorage.getItem(ADMIN_TOKEN_KEY) : null,
  );

  const saveDevToken = (t: string | null) => {
    setDevToken(t);
    if (t) localStorage.setItem(DEV_TOKEN_KEY, t);
    else localStorage.removeItem(DEV_TOKEN_KEY);
  };
  const saveAdminToken = (t: string | null) => {
    setAdminToken(t);
    if (t) localStorage.setItem(ADMIN_TOKEN_KEY, t);
    else localStorage.removeItem(ADMIN_TOKEN_KEY);
  };

  const tab = view.name === "app" || view.name === "rules" ? "store" : view.name;

  const goTab = (name: "store" | "developer" | "admin") => {
    if (name === "store") setView({ name: "store" });
    else if (name === "developer") setView({ name: "developer" });
    else setView({ name: "admin" });
  };

  const navBtn = (name: "store" | "developer" | "admin", label: string) => (
    <button
      type="button"
      onClick={() => goTab(name)}
      aria-current={tab === name ? "page" : undefined}
      className={`flex flex-1 flex-col items-center gap-0.5 py-2 font-display text-sm font-semibold ${
        tab === name ? "text-[var(--accent)]" : "text-[var(--dim)]"
      }`}
    >
      <span
        className={`h-1 w-8 rounded-full ${tab === name ? "bg-[var(--accent)]" : "bg-transparent"}`}
        aria-hidden
      />
      {label}
    </button>
  );

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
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
        {view.name === "admin" && <AdminArea token={adminToken} setToken={saveAdminToken} />}
      </main>
      <nav
        aria-label="প্রধান মেনু"
        className="fixed inset-x-0 bottom-0 border-t border-[var(--border)] bg-[var(--surface)] pb-safe"
      >
        <div className="mx-auto flex max-w-2xl px-2">
          {navBtn("store", "স্টোর")}
          {navBtn("developer", "ডেভেলপার")}
          {navBtn("admin", "অ্যাডমিন")}
        </div>
      </nav>
    </div>
  );
}
