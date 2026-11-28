#!/bin/zsh
# Builds the kiriya.love iPhone app on a Mac with Xcode (docs/refactor/IOS-APP.md).
#
#   ios/build.sh adhoc        Archive and sign for the iPhones registered in the Apple Developer account
#                             (Devices); the app lands in public/install/app/, installed from kiriya.love/install
#                             after a site deploy. Lasts a year. (Josh, 2026-11-28: how Kiriya gets the app.)
#   ios/build.sh testflight   Archive and upload to App Store Connect; it reaches TestFlight after processing
#   ios/build.sh run <udid>   Debug build straight onto your own connected iPhone (xcrun xctrace list devices)
#
# A site deploy reaches the app over the air, without a rebuild. Upload a new build only when native
# pieces change (icons, sounds, plugins, widgets, the notification extension, Info.plist), or every
# ~80 days, before TestFlight's 90-day expiry. Steps for the extension targets: docs/refactor/MAC-BUILD.md. Build numbers go up by themselves (manageAppVersionAndBuildNumber).
# Signing is Xcode's automatic signing for team 9W8CN9V8NR; no keys or secrets are read here.
set -eu
MODE=${1:-}
case "$MODE" in adhoc|testflight|run) ;; *) print -u2 "usage: $0 adhoc | testflight | run <device-udid>"; exit 64;; esac

IOS=${0:A:h}
REPO=${IOS:h}
OUT=$REPO/ios/App/build
cd $REPO

npm ci --no-audit --no-fund
# The app ships a copy of the site (capacitor.config.json webDir "dist-app", made by `npm run build`);
# later site changes reach it over the air (@capgo/capacitor-updater).
npm run build
node scripts/make-app-icon.mjs
npx cap sync ios

cd $IOS/App
if [[ $MODE == run ]]; then
  UDID=${2:?"pass the iPhone's UDID"}
  xcodebuild build -project App.xcodeproj -scheme App -configuration Debug \
    -destination "id=$UDID" -allowProvisioningUpdates -derivedDataPath $OUT/derived
  xcrun devicectl device install app --device $UDID $OUT/derived/Build/Products/Debug-iphoneos/App.app
  print "Installed on $UDID."
  exit 0
fi

rm -rf $OUT/kiriya.xcarchive $OUT/export
xcodebuild archive -project App.xcodeproj -scheme App -configuration Release \
  -destination "generic/platform=iOS" -archivePath $OUT/kiriya.xcarchive -allowProvisioningUpdates

if [[ $MODE == adhoc ]]; then
  # Automatic signing makes an Ad Hoc profile for the app and each extension, holding every device
  # registered in the account, so register a new iPhone (developer.apple.com → Devices) first.
  xcodebuild -exportArchive -archivePath $OUT/kiriya.xcarchive \
    -exportOptionsPlist $IOS/ExportOptions-adhoc.plist -exportPath $OUT/export -allowProvisioningUpdates
  DEST=$REPO/public/install/app
  mkdir -p $DEST
  cp $OUT/export/App.ipa $DEST/kiriya.ipa
  cp $OUT/export/manifest.plist $DEST/manifest.plist
  sips -z 57 57 $REPO/public/install/kiriya-app-icon.png --out $DEST/icon-57.png >/dev/null
  rm -rf $OUT/check && mkdir -p $OUT/check && unzip -q $OUT/export/App.ipa -d $OUT/check
  for app in $OUT/check/Payload/App.app $OUT/check/Payload/App.app/PlugIns/*.appex; do
    devices=$(security cms -D -i $app/embedded.mobileprovision | plutil -extract ProvisionedDevices raw -o - - 2>/dev/null || print 0)
    expires=$(security cms -D -i $app/embedded.mobileprovision | plutil -extract ExpirationDate raw -o - -)
    print "${app:t}: $devices device(s), signed until $expires"
  done
  print "Built for the registered iPhones. Deploy the site, then they install from kiriya.love/install."
  exit 0
fi

xcodebuild -exportArchive -archivePath $OUT/kiriya.xcarchive \
  -exportOptionsPlist $IOS/ExportOptions-testflight.plist -exportPath $OUT/export -allowProvisioningUpdates
print "Uploaded. Apple processes it in ~10–30 minutes; then it appears in App Store Connect → TestFlight,"
print "and testers with Automatic Updates on get it by themselves. Next upload due within 90 days: $(date -v+80d '+%d %b %Y' 2>/dev/null || true)"
