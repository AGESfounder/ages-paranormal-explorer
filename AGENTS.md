# AGES Explorer

## Architecture
- The primary app is a Vite + React SPA in `src/`.
- Routing uses `react-router-dom` in `src/App.jsx`.
- Base44 provides authentication, entities, file storage, LLM/TTS workflows, and server functions in `base44/`.
- The app remains the source of truth for screens, navigation, branding, data, audio, tours, maps, evidence tools, and backend behavior.

## Native shell
- Capacitor core/CLI/iOS/Android packages are pinned to 8.7.1. Native sync/build validation is deferred; do not treat the existing Android project as migrated to Capacitor 8.
- First-party App 7.1.2, Filesystem 7.1.8, and Geolocation 7.1.8 are retained: their published peers allow Capacitor >=7.0.0 and their CocoaPods dependencies do not constrain Capacitor to v7. Native runtime compatibility still requires device verification.
- Native projects live in `ios/` and `android/`.
- `capacitor.config.ts` loads the Vite output from `dist/` with app id `com.ages.explorer`.
- The Capacitor layer is an integration shell. Do not recreate the existing UI in React Native or redesign pages.

## Tool voice (TTS)
- Plugin: `@capacitor-community/text-to-speech@6.1.0` (MIT, pinned; published peer allows Capacitor >=7.0.0) — Android `android.speech.tts.TextToSpeech`, iOS `AVSpeechSynthesizer`. Preserve the existing `patch-package` Swift audio/session fixes in `patches/`. Wired via normal Capacitor dependency handling (the plugin's manifest merge supplies the Android `TTS_SERVICE` `<queries>` entry — do not duplicate it; iOS needs no Info.plist additions). Capacitor 8 native compilation/runtime remains unverified.
- Seam: `src/lib/toolSpeech.js` — speak/stop plus async voice enumeration with best-effort female/male role selection (voice-name heuristics + pitch; the OS gives no gender guarantee, local English voices preferred). `speakToolText()` resolves `ended`/`cancelled`/`error`; `cancelled` results must not resume a stopped session (generation-guarded against stale completions).
- Callers: only the Tools — `AlphabetSweeper`, `LocationTermBank`, `YesNoSweeper` (native TTS on device, browser `window.speechSynthesis` on web). Ghost narration elsewhere stays on `useGhostVoice` + Base44 `GenerateSpeech`.

## Ads (AdMob)
- Plugin: `@capacitor-community/admob@8.2.1` (Capacitor 8), selected instead of 8.5.1 to remove the newly added `@webview-native-ui/engine` dependency and local `WebViewNativeUIEngine` pod because the engine includes private-API code. Version 8.2.1 has no engine npm or pod dependency and retains Google Mobile Ads iOS 13.11.0 and UMP ~>3.1; verify resolution/build on macOS. Existing ad-service behavior and settings remain unchanged; removing this dependency is not a guarantee of App Store acceptance.
- Seam: `src/lib/adService.js` — production interstitial/rewarded unit IDs, UMP consent bootstrap, iOS ATT, NPA when tracking unavailable, web simulation fallback.
- Bootstrap: `initializeAdMob()` from `src/App.jsx` after auth/public-settings settle (native only; web no-op).
- UI callers unchanged: `AdGate` (interstitial fail-open), `AdRewardCard` / `UpgradePrompt` (rewarded → client `grant-ad-reward`).
- Consent: existing conservative fail-closed gate (`OBTAINED` / `NOT_REQUIRED` only) and initialize-first order are preserved. No privacy-options button is implemented; do not fake one with `resetConsentInfo`. AdMob 8 supports additional consent APIs, but this compatibility upgrade does not adopt them or alter ATT/NPA/rewards behavior.
- Audience: general public — `MaxAdContentRating.General`, not child-directed / under-age.
- SSV audit: `base44/functions/admob-ssv` verifies Google's signed GET callback, allow-lists the two production rewarded units, and writes `AdMobReward` by `transaction_id` (idempotent). Does **not** grant a second energy reward. Immediate client `grant-ad-reward` remains the UX path and is not SSV-proof against a malicious direct invoke.
- Native App IDs live in Android `strings.xml` / manifest meta-data and iOS `GADApplicationIdentifier` (never put ad-unit IDs in App ID slots).

## Billing
- SDK: `@revenuecat/purchases-capacitor@13.1.7`, CocoaPods `PurchasesHybridCommon` 18.14.1 -> RevenueCat iOS 5.78.0. Keep CocoaPods (not SPM), the exact Podfile version guard, and all eight exact/idempotent StoreKit source guards. Four payment-method patches are already upstream in 5.78.0; four remaining StoreKit/refund patches still apply. Static source review is not a CocoaPods/Xcode build.
- **Web checkout:** Wix via `create-subscription` + `payments-webhook` (unchanged) — all products on web: Explorer/Investigator subscriptions, Aura bundles, and Trailblazer.
- **iOS Explorer/Investigator:** RevenueCat (`@revenuecat/purchases-capacitor`) StoreKit subscriptions. `revenuecat-webhook` grants the generic Base44 entitlement fields (`plan`, `plan_expiration_date`, `subscription_status`, `subscription_id`, energy) — the same fields the Wix webhook writes. Native iOS Trailblazer also uses RevenueCat/StoreKit one-time product `com.ages.explorer.trailblazer.30month`; its webhook grants generic Trailblazer fields with the existing 27-calendar-month duration. Web Trailblazer stays on Wix. Preserve these source behaviors despite the legacy product ID containing `30month`.
- **iOS Aura bundles:** RevenueCat/StoreKit **consumables** — `com.ages.explorer.aura.{flicker,apparition,haunting,spectral}`. `revenuecat-webhook` adds to the existing `aura_narration_energy` / `aura_manifestation_energy` rollover fields at the existing `AURA_BUNDLES` reward amounts (80/20 split via `getGrantForProduct`), idempotent by `transaction_id` in `RevenueCatPurchase`; refunds claw back only the granted amounts. Consumables never touch plan/subscription fields. Web Aura bundles stay on the Wix path.
- **Android Aura bundles:** RevenueCat Google Play **one-time products** — bare Play IDs `flicker` / `apparition` / `haunting` / `spectral` (store `PLAY_STORE`, `NON_SUBSCRIPTION` category). `revenuecat-webhook` applies the same Aura semantics as iOS (additive `aura_*_energy` via `getGrantForProduct`, `transaction_id` idempotency, refund clawback) and never touches plan or `google_trailblazer_*` fields.
- **Android Trailblazer:** RevenueCat (`@revenuecat/purchases-capacitor`) purchases Google Play product `trailblazer.30month` ($239.99 one-time). Public keys: `VITE_REVENUECAT_IOS_API_KEY`, `VITE_REVENUECAT_ANDROID_API_KEY`.
- Google product is **not** mapped to RevenueCat entitlement `trailblazer` (Apple-owned). Access is **not** granted from SDK entitlements.
- `revenuecat-webhook` reconciles Play purchases into isolated User fields (`google_trailblazer_*`) and `RevenueCatPurchase` ledger rows. Grant = purchase timestamp + 27 calendar months (UTC), as defined by `GOOGLE_TRAILBLAZER_DURATION_MONTHS` in `base44/shared/revenuecat.js`; the legacy product ID remains `trailblazer.30month`. Refunds clear only Google fields.
- Client seam `src/lib/revenuecat.js`; Dashboard `handlePurchase` routes by platform. RevenueCat grants land server-side via webhook — the client polls `auth.me()` and never trusts SDK entitlements.
- Client paid checks use `src/lib/access.js` (mirrors `base44/shared/access.js`): effective plan honors generic `plan`/`plan_expiration_date` **and** active Google expiry. Expired Google access does not unlock paid features; Apple/Wix access stays independent.

## Commands
- `npm run dev` starts the existing Vite app.
- `npm run build` creates the web bundle.
- `npm run cap:sync` builds and syncs web assets into both native projects.
- `npm run cap:open:ios` opens the iOS project in Xcode.
- `npm run cap:open:android` opens the Android project in Android Studio.

## Native notes
- Android `MainActivity` launchMode is `singleTop` as selected for this release. RevenueCat-safe Google Play purchase modes are `standard` or `singleTop`; `singleTask` is not allowed because external purchase verification must return safely to the purchase flow. Verify purchases and back behavior on physical devices.
- AdMob App IDs, ATT usage description, and SKAdNetwork items are configured in the native shells; exercise consent/ads/SSV on physical devices before release.

## Android recording/export route
- The user selected the full Android-native recording reliability fix. Keep the existing Vite + Capacitor app; do not convert screens to Expo/React Native.
- Android video/audio preparation uses AndroidX Media3 through the existing Capacitor save plugin. Audio-only recorder paths must use the recorder or emitted chunk's actual MIME type, not synthetic MP4/video fallbacks.
- Full untrimmed Android exports may proceed when source duration metadata is unavailable if source tracks are readable; validate the transformed output's expected tracks and positive duration. Keep strict duration/sample-timeline checks for trimmed exports.
- Prepared Android audio is M4A in `Music/AGES`; the save result and UI should report that destination. MediaStore writes use pending rows where supported and remove an inserted row after a failed write.
- An Android-only `Copy save diagnostics` action is available beside save errors. Reports are session-local and include build/platform, stage, MIME/size, trim request, and safe native diagnostics; never include recording bytes, paths, or account data.
- Android `versionCode` is 37 after source-only R8 preparation; `versionName` remains 1.0. CatDoes cannot compile or test the Android Java/Gradle path for this target. Do not run native builds, Codemagic, or Play Store uploads. Report native code as written but unverified until the user builds it in Android Studio and tests a physical Android phone and tablet.
- Preserve visible save errors and the original recording for retry when preparation or Journal save fails. Avoid claiming Media3 can process every device codec or long/unseekable source until physical-device testing confirms it.

## Android R8 and Play compliance route
- The user selected source-only Android R8 and Play-compliance preparation for this existing Capacitor target. Keep the app on Vite + Capacitor and keep all implementation changes Android-only. Do not touch iOS configuration or push, build, or upload without separate approval.
- CatDoes cannot compile or test the Android Gradle path, generate a release AAB, or inspect Play Console Android Vitals in this workspace. R8 percentages, Android memory P90, and 16 KB page-size compatibility remain unverified until the user builds a signed release AAB in Android Studio, tests it on physical devices, and reviews the bundle and Vitals in Play Console.
- Preserve Capacitor and vendor consumer ProGuard rules. Do not add broad keep/dont rules or claim the 25% DEX thresholds, memory limits, or 16 KB compatibility from source settings alone.

## iOS compatibility upgrade and deployment target
- The user authorized the Capacitor 8.7.1 / RevenueCat 13.1.7 / AdMob 8.2.1 compatibility implementation only. Rollback reference: existing GitHub `main` commit `8bf64d1ea72f11593ea21f70507a9f1c9d853552` in `AGESfounder/ages-paranormal-explorer`; no backup tag/branch/push was created. Stop for user review before any native workflow, publishing, or GitHub push.
- Both iOS Codemagic workflows use Node 22 for Capacitor 8. Android workflow/native files, iOS publishing/signing/build numbers, app bundle ID, marketing version, custom bridge/plugins, URL forwarding, app behavior, Base44 backend, and billing/ads configuration are unchanged. Android's existing Node 20 workflow is not ready for the upgraded toolchain; any Android migration needs separate approval.
- CatDoes cannot run CocoaPods, compile, or test this native iOS target here. No Capacitor sync, pod install, Xcode/Gradle build, Codemagic run, or store upload was performed for this upgrade. A separately authorized macOS sync, fresh CocoaPods resolution, archive, and physical-device tests of purchases/restores/webhook grants, ads/consent/ATT, custom plugins, and patched TTS remain required.
- `ios/App/Podfile` retains iOS 15.0 for the app and generated CocoaPods targets in `post_install`; confirm the complete resolved graph's deployment/toolchain requirements in the native build. No speculative SceneDelegate/AppDelegate or Xcode lifecycle migration was added.
- Implementation checks: clean `npm ci --ignore-scripts` plus `npm run postinstall` successfully applies the existing TTS patch; Vite web build and all 113 existing iOS bridge/source-contract checks pass. Lint reports 30 unused-import errors in untouched app files. The root has no `tsconfig.json` for `tsc -b`; the existing `jsconfig.json` typecheck reports Leaflet/app typing errors. These checks do not establish native compilation or runtime compatibility.
- The repository already tracks TTS files under `node_modules/` that differ from the install-time patch output. Those tracked sources and the patch file remain unchanged by this upgrade. The initial in-place patch check failed on that pre-existing local drift; clean install plus postinstall succeeded. Use a clean install for native validation rather than assuming checked-in node_modules reflects postinstall output.