# Data Plan

## Context provenance
- `আমি একটি এপ stor বানাতে চাই যেখানে যারা ai দিয়ে বা নিজের এপ বানিয়ে এখানে ছাড়তে পারে` (prior user statement; the store is for anyone who builds apps, with AI or by hand, to publish them)
- `সাধারণ মানুষ wap site/app ডুকে এপ ডাউনলোড করতে পারবে। আর যারা app upload করবে তারা depolvaer account করবে তার পর অ্যাপ upload করবে আর আমি অনুমোদন দিব। তার পর সেই গুলা সাইটে বা এপে সু করবে। এবং মানুষ তা নিজের ফোনে installe করব।` (prior user statement; defines the three roles — public visitor downloads and installs, developer registers and uploads, owner approves before anything goes live)
- `প্ল্যান পছন্দ হয়েছে — MVP বানানো শুরু করো` (current request; accepts the assistant's MVP plan: storefront with search/categories/app pages/download + install help, developer accounts with upload form and dashboard, admin approval queue with approve/reject-with-reason/feature/hide, report handling)
- `অ্যাপঘর (AppGhor)` (user's name choice, 2026-12-02; picked from three options offered — অ্যাপঘর/AppGhor, অ্যাপবাজার/AppBazar, RafStore — with the slogan "নিজে বানাও, সবার কাছে পৌঁছে দাও।" The name and slogan now appear in the storefront hero, the empty state, the rules page intro, the page `<title>`, and `space.json`'s name)
- The accepted plan suggested seeding the store with the user's own apps (Island, OneUiLand, PilesCare), but no verified APK bytes for those apps exist inside this artifact and runtime blobs can only be written through actions, so the store ships honestly empty: the owner uploads the real APKs through the developer flow and approves them. No sample or demo app rows are seeded.

## Tested sources
No external content source is used. All content (developer accounts, app listings, APK files, icons, screenshots, ratings, reports) is created by users at runtime through this artifact's own actions and stored in `ctx.db` + `ctx.blobs`. Verified locally:
- Scaffold inspected: `server/src/actions.ts`, `server/src/schema.ts`, `client/src/api.ts` — typed action client (`createActionClient`) is the only client→server boundary.
- Blob capability probed in the installed SDK types (`node_modules/@hatch/space-sdk/dist/server-contract.d.ts`): `BlobClient.put(key, data: string | ArrayBuffer | ArrayBufferView | Blob)` and `getUrl(key)` — APK/icon/screenshot bytes are sent from the browser as base64 in action args, decoded server-side, and stored with `ctx.blobs.put`; downloads resolve a blob URL via an action that also increments the download counter.
- Web font only: Hind Siliguri from Google Fonts (supports Bengali + Latin) via the theme.css `@import` slot.
- Download delivery (fixed 2026-12-02 after user screenshots): the phone opens a bare blob URL in its file viewer ("This file type cannot be previewed") instead of saving the APK, so the client never navigates to the blob URL. It fetches the bytes in-page (plain fetch, falling back to a `no-cors` fetch whose opaque body is still readable when the page runs in a sandboxed frame), verifies the ZIP "PK" header and the app's exact byte size, then saves through an object URL under the APK's real file name. A user-tapped direct link remains only as a last-resort fallback after a failed in-page download. `ctx.blobs` has no byte-read method and blob responses carry no `Content-Disposition: attachment`, so this in-page path is the only forced-save channel available.

## Long-term data behavior
- **Refresh policy**: none — no external data and no scheduled refresh; all state is user-generated and read live from the DB on each open.
- **Growth**: developers, apps, screenshots, ratings, and reports grow only through real user actions in the UI; nothing is auto-populated or rewritten on read.
- **Ordering**: storefront lists featured first, then newest approved; popular rail sorts by real download counts; admin queue is oldest-pending first.
- **Time semantics**: created/updated timestamps are creation instants rendered viewer-local; no event-time reasoning.

## Rejected approaches
- **Tried**: seeding the store with the user's existing apps (Island, OneUiLand, PilesCare) as the accepted plan suggested.
  **Why rejected**: their APK bytes are not available to this artifact's runtime, so seeded rows would have dead download buttons — fake content. The store starts empty with an honest empty state and a developer CTA; the owner uploads the real files himself.
- **Tried**: linking/navigating directly to the blob URL for downloads, and a fetch-then-save path whose catch block fell back to that same navigation.
  **Why rejected**: on the user's phone both end at the system file viewer ("This file type cannot be previewed") and the APK never lands in Downloads; the silent navigation fallback also masked fetch failures inside sandboxed frames. Replaced by the verified in-page fetch + object-URL save described above, with no automatic navigation fallback.
- **Tried**: a single shared login for developers and admin.
  **Why rejected**: the owner must be the only approver. Admin is a separate passcode the owner creates on first use of the admin tab (stored hashed server-side); developer accounts are email + password, also hashed server-side, with DB-backed session tokens.
