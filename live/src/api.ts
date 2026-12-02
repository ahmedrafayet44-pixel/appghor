// REST client for the live (Vercel + Supabase) build of অ্যাপঘর (AppGhor).
//
// The space version talked to server actions through the Hatch action
// bridge; here every call is a plain POST to /api/store, /api/dev or
// /api/admin with { action, args } and the same response shapes, so the UI
// code barely changed.
//
// Uploads no longer travel as base64 inside the request (Vercel functions
// cap request bodies well below a 25 MB APK). Instead the API hands out
// Supabase Storage signed upload URLs, the browser PUTs the files straight
// to storage, and a finalize call records the app once the server has
// verified the uploaded objects.

export interface AppCard {
  id: number;
  name: string;
  packageName: string;
  category: string;
  description: string;
  version: string;
  sizeBytes: number;
  downloads: number;
  featured: boolean;
  ratingAvg: number;
  ratingCount: number;
  iconUrl: string | null;
  developerName: string;
  updatedAt: string;
}

export interface MyApp {
  id: number;
  name: string;
  packageName: string;
  category: string;
  version: string;
  status: string;
  rejectReason: string | null;
  downloads: number;
  sizeBytes: number;
  iconUrl: string | null;
  updatedAt: string;
}

export interface AdminApp extends AppCard {
  status: string;
  rejectReason: string | null;
  createdAt: string;
  screenshots: string[];
}

export interface ReportItem {
  id: number;
  appId: number;
  appName: string;
  reason: string;
  createdAt: string;
}

export interface ResetRequestItem {
  id: number;
  developerId: number;
  developerName: string;
  email: string;
  createdAt: string;
}

export interface ScanResult {
  sha256: string;
  sizeBytes: number;
  entryCount: number;
  dexCount: number;
  nativeLibs: string[];
  permissions: string[];
  parseNote: string | null;
  vtUrl: string;
}

export interface DeveloperInfo {
  id: number;
  name: string;
  email: string;
}

interface PreparedUpload {
  stamp: string;
  apkUploadUrl: string;
  iconUploadUrl: string | null;
  screenshotUploadUrls: string[];
}

async function call<T>(area: "store" | "dev" | "admin", action: string, args: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${area}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
  } catch {
    throw new Error("সার্ভারে পৌঁছানো যাচ্ছে না — ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন");
  }
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) {
    throw new Error(data?.error ?? "কিছু একটা সমস্যা হয়েছে — আবার চেষ্টা করুন");
  }
  return data as T;
}

async function putSignedFile(signedUrl: string, file: File): Promise<void> {
  const res = await fetch(signedUrl, {
    method: "PUT",
    headers: {
      "content-type": file.type || "application/octet-stream",
      "x-upsert": "true",
    },
    body: file,
  });
  if (!res.ok) {
    throw new Error("ফাইল আপলোড হয়নি — আবার চেষ্টা করুন");
  }
}

export interface SubmitAppArgs {
  token: string;
  name: string;
  packageName: string;
  category: string;
  description: string;
  version: string;
  apkFile: File;
  iconFile: File | null;
  screenshotFiles: File[];
}

export interface SubmitNewVersionArgs {
  token: string;
  appId: number;
  version: string;
  whatsNew: string;
  apkFile: File;
}

export const api = {
  // ----- public storefront -----
  listStoreApps: (args: { query: string; category: string }) =>
    call<{ apps: AppCard[]; categories: string[] }>("store", "listStoreApps", args),

  getAppDetail: (args: { appId: number }) =>
    call<{ app: AppCard; whatsNew: string | null; screenshots: string[] }>(
      "store",
      "getAppDetail",
      args,
    ),

  getDownloadUrl: (args: { appId: number }) =>
    call<{ url: string; fileName: string }>("store", "getDownloadUrl", args),

  rateApp: (args: { appId: number; stars: number }) =>
    call<{ ok: true }>("store", "rateApp", args),

  reportApp: (args: { appId: number; reason: string }) =>
    call<{ ok: true }>("store", "reportApp", args),

  // ----- developer accounts -----
  registerDeveloper: (args: { name: string; email: string; password: string }) =>
    call<{ token: string; developer: DeveloperInfo }>("dev", "registerDeveloper", args),

  loginDeveloper: (args: { email: string; password: string }) =>
    call<{ token: string; developer: DeveloperInfo }>("dev", "loginDeveloper", args),

  requestPasswordReset: (args: { email: string }) =>
    call<{ ok: true }>("dev", "requestPasswordReset", args),

  logout: (args: { token: string }) => call<{ ok: true }>("dev", "logout", args),

  getMyApps: (args: { token: string }) =>
    call<{ developer: DeveloperInfo; apps: MyApp[] }>("dev", "getMyApps", args),

  submitApp: async (args: SubmitAppArgs): Promise<{ appId: number }> => {
    const prep = await call<PreparedUpload>("dev", "prepareUpload", {
      token: args.token,
      forAppId: null,
      iconFileName: args.iconFile ? args.iconFile.name : null,
      screenshotFileNames: args.screenshotFiles.map((f) => f.name),
    });
    await putSignedFile(prep.apkUploadUrl, args.apkFile);
    if (prep.iconUploadUrl && args.iconFile) {
      await putSignedFile(prep.iconUploadUrl, args.iconFile);
    }
    for (let i = 0; i < prep.screenshotUploadUrls.length; i++) {
      const url = prep.screenshotUploadUrls[i];
      const file = args.screenshotFiles[i];
      if (url && file) await putSignedFile(url, file);
    }
    return call<{ appId: number }>("dev", "submitApp", {
      token: args.token,
      stamp: prep.stamp,
      name: args.name,
      packageName: args.packageName,
      category: args.category,
      description: args.description,
      version: args.version,
      apkFileName: args.apkFile.name,
    });
  },

  submitNewVersion: async (args: SubmitNewVersionArgs): Promise<{ ok: true }> => {
    const prep = await call<PreparedUpload>("dev", "prepareUpload", {
      token: args.token,
      forAppId: args.appId,
      iconFileName: null,
      screenshotFileNames: [],
    });
    await putSignedFile(prep.apkUploadUrl, args.apkFile);
    return call<{ ok: true }>("dev", "submitNewVersion", {
      token: args.token,
      stamp: prep.stamp,
      appId: args.appId,
      version: args.version,
      whatsNew: args.whatsNew,
      apkFileName: args.apkFile.name,
    });
  },

  // ----- admin -----
  getAdminState: (_args: Record<string, never>) =>
    call<{ passcodeSet: boolean }>("admin", "getAdminState", {}),

  setupAdmin: (args: { passcode: string }) =>
    call<{ token: string }>("admin", "setupAdmin", args),

  loginAdmin: (args: { passcode: string }) =>
    call<{ token: string }>("admin", "loginAdmin", args),

  getAdminPanel: (args: { token: string }) =>
    call<{
      pending: AdminApp[];
      allApps: AdminApp[];
      reports: ReportItem[];
      resetRequests: ResetRequestItem[];
      counts: {
        developers: number;
        approved: number;
        pending: number;
        totalDownloads: number;
      };
    }>("admin", "getAdminPanel", args),

  reviewApp: (args: {
    token: string;
    appId: number;
    decision: "approve" | "reject" | "feature" | "unfeature" | "hide" | "restore" | "delete";
    reason: string;
  }) => call<{ ok: true }>("admin", "reviewApp", args),

  resolveReport: (args: { token: string; reportId: number }) =>
    call<{ ok: true }>("admin", "resolveReport", args),

  changeAdminPasscode: (args: {
    token: string;
    currentPasscode: string;
    newPasscode: string;
  }) => call<{ ok: true }>("admin", "changeAdminPasscode", args),

  resetDeveloperPassword: (args: {
    token: string;
    requestId: number;
    newPassword: string;
  }) => call<{ ok: true }>("admin", "resetDeveloperPassword", args),

  scanApp: (args: { token: string; appId: number }) =>
    call<ScanResult>("admin", "scanApp", args),
};
