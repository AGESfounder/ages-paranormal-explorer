# AGES Explorer

## Architecture
- The primary app is a Vite + React SPA in `src/`.
- Routing uses `react-router-dom` in `src/App.jsx`.
- Base44 provides authentication, entities, file storage, LLM/TTS workflows, and server functions in `base44/`.
- The app remains the source of truth for screens, navigation, branding, data, audio, tours, maps, evidence tools, and backend behavior.

## Native shell
- Capacitor 7 wraps the existing web build for iOS and Android.
- Native projects live in `ios/` and `android/`.
- `capacitor.config.ts` loads the Vite output from `dist/` with app id `com.ages.explorer`.
- The Capacitor layer is an integration shell. Do not recreate the existing UI in React Native or redesign pages.

## Tool voice (TTS)
- Plugin: `@capacitor-community/text-to-speech@6.1.0` (MIT, pinned, Capacitor 7-compatible) — Android `android.speech.tts.TextToSpeech`, iOS `AVSpeechSynthesizer`. Wired via normal Capacitor dependency handling (no manual native edits; the plugin's manifest merge supplies the Android `TTS_SERVICE` `<queries>` entry — do not duplicate it; iOS needs no Info.plist additions).
- Seam: `src/lib/toolSpeech.js` — speak/stop plus async voice enumeration with best-effort female/male role selection (voice-name heuristics + pitch; the OS gives no gender guarantee, local English voices preferred). `speakToolText()` resolves `ended`/`cancelled`/`error`; `cancelled` results must not resume a stopped session (generation-guarded against stale completions).
- Callers: only the Tools — `AlphabetSweeper`, `LocationTermBank`, `YesNoSweeper` (native TTS on device, browser `window.speechSynthesis` on web). Ghost narration elsewhere stays on `useGhostVoice` + Base44 `GenerateSpeech`.

## Ads (AdMob)
- Plugin: `@capacitor-community/admob@7.0.0` (Capacitor 7-compatible).
- Seam: `src/lib/adService.js` — production interstitial/rewarded unit IDs, UMP consent bootstrap, iOS ATT, NPA when tracking unavailable, web simulation fallback.
- Bootstrap: `initializeAdMob()` from `src/App.jsx` after auth/public-settings settle (native only; web no-op).
- UI callers unchanged: `AdGate` (interstitial fail-open), `AdRewardCard` / `UpgradePrompt` (rewarded → client `grant-ad-reward`).
- Consent: conservative fail-closed gate (`OBTAINED` / `NOT_REQUIRED` only). No privacy-options button (v7 lacks live privacy-options API; do not fake with `resetConsentInfo`).
- Audience: general public — `MaxAdContentRating.General`, not child-directed / under-age.
- SSV audit: `base44/functions/admob-ssv` verifies Google's signed GET callback, allow-lists the two production rewarded units, and writes `AdMobReward` by `transaction_id` (idempotent). Does **not** grant a second energy reward. Immediate client `grant-ad-reward` remains the UX path and is not SSV-proof against a malicious direct invoke.
- Native App IDs live in Android `strings.xml` / manifest meta-data and iOS `GADApplicationIdentifier` (never put ad-unit IDs in App ID slots).

## Billing
- **Web checkout:** Wix via `create-subscription` + `payments-webhook` (unchanged) — all products on web: Explorer/Investigator subscriptions, Aura bundles, and Trailblazer.
- **iOS Explorer/Investigator:** RevenueCat (`@revenuecat/purchases-capacitor`) StoreKit subscriptions. `revenuecat-webhook` grants the generic Base44 entitlement fields (`plan`, `plan_expiration_date`, `subscription_status`, `subscription_id`, energy) — the same fields the Wix webhook writes. iOS Trailblazer stays on the Wix path.
- **iOS Aura bundles:** RevenueCat/StoreKit **consumables** — `com.ages.explorer.aura.{flicker,apparition,haunting,spectral}`. `revenuecat-webhook` adds to the existing `aura_narration_energy` / `aura_manifestation_energy` rollover fields at the existing `AURA_BUNDLES` reward amounts (80/20 split via `getGrantForProduct`), idempotent by `transaction_id` in `RevenueCatPurchase`; refunds claw back only the granted amounts. Consumables never touch plan/subscription fields. Web Aura bundles stay on the Wix path.
- **Android Aura bundles:** RevenueCat Google Play **one-time products** — bare Play IDs `flicker` / `apparition` / `haunting` / `spectral` (store `PLAY_STORE`, `NON_SUBSCRIPTION` category). `revenuecat-webhook` applies the same Aura semantics as iOS (additive `aura_*_energy` via `getGrantForProduct`, `transaction_id` idempotency, refund clawback) and never touches plan or `google_trailblazer_*` fields.
- **Android Trailblazer:** RevenueCat (`@revenuecat/purchases-capacitor`) purchases Google Play product `trailblazer.30month` ($239.99 one-time). Public keys: `VITE_REVENUECAT_IOS_API_KEY`, `VITE_REVENUECAT_ANDROID_API_KEY`.
- Google product is **not** mapped to RevenueCat entitlement `trailblazer` (Apple-owned). Access is **not** granted from SDK entitlements.
- `revenuecat-webhook` reconciles Play purchases into isolated User fields (`google_trailblazer_*`) and `RevenueCatPurchase` ledger rows. Grant = purchase timestamp + 30 calendar months (UTC). Refunds clear only Google fields.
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
- Android `versionCode` 33 is prepared for the next physical-device test build. CatDoes cannot compile or test the Android Java/Gradle path for this target. Do not run native builds, Codemagic, or Play Store uploads. Report native code as written but unverified until the user builds it in Android Studio and tests a physical Android phone and tablet.
- Preserve visible save errors and the original recording for retry when preparation or Journal save fails. Avoid claiming Media3 can process every device codec or long/unseekable source until physical-device testing confirms it.

## iOS deployment target route
- The user selected the build-it-anyway route for the existing Capacitor iOS Podfile correction. CatDoes cannot run CocoaPods, compile, or test this native iOS target here.
- `ios/App/Podfile` sets generated CocoaPods targets to iOS 15.0 in `post_install`. Confirm persistence with a fresh `pod install` and an archive in Codemagic or Xcode outside CatDoes. Do not change Android, Capacitor versions, the app bundle ID, or marketing version for this correction.