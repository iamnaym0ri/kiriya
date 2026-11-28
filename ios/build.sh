#!/bin/zsh
# Builds the kiriya.love iPhone app on a Mac with Xcode (docs/refactor/IOS-APP.md).
#
#   ios/build.sh adhoc          Archive and sign for the iPhones registered in the Apple Developer account
#                               (Devices); the app lands in public/install/app/, installed from
#                               kiriya.love/install after a site deploy. Lasts a year. (Josh, 2026-11-28:
#                               how Kiriya gets the app.) About 15 minutes.
#   ios/build.sh adhoc-resign   Sign the last archive again, for a newly registered iPhone (her phone on
#                               gift day: ios/install/register-phone.mjs first). Same build number, about
#                               a minute; phones that already have this build don't need to reinstall.
#   ios/build.sh testflight     Archive and upload to App Store Connect; it reaches TestFlight after processing
#   ios/build.sh run <udid>     Debug build straight onto your own connected iPhone (xcrun xctrace list devices)
#
# A site deploy reaches the app over the air, without a rebuild. Build again only when native pieces
# change (icons, sounds, plugins, widgets, the notification extension, Info.plist), or before the
# signing expires (Ad Hoc: a year, printed below). Steps for the extension targets:
# docs/refactor/MAC-BUILD.md.
# Signing is automatic signing for team 9W8CN9V8NR. With an App Store Connect API key it needs no
# Xcode sign-in (Josh, 2026-11-28: Xcode kept dropping it): the key file stays in
# ~/.appstoreconnect/private_keys/AuthKey_<id>.p8 and only its two ids are read from .env.local
# (ASC_KEY_ID, ASC_ISSUER_ID). Without them it falls back to the Apple ID signed in to Xcode.
set -eu
MODE=${1:-}
case "$MODE" in adhoc|adhoc-resign|testflight|run) ;; *) print -u2 "usage: $0 adhoc | adhoc-resign | testflight | run <device-udid>"; exit 64;; esac

IOS=${0:A:h}
REPO=${IOS:h}
OUT=$REPO/ios/App/build
cd $REPO

ASC_KEY_ID=${ASC_KEY_ID:-$(grep -E '^ASC_KEY_ID=' $REPO/.env.local 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"[:space:]')}
ASC_ISSUER_ID=${ASC_ISSUER_ID:-$(grep -E '^ASC_ISSUER_ID=' $REPO/.env.local 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"[:space:]')}
KEYFILE=$HOME/.appstoreconnect/private_keys/AuthKey_$ASC_KEY_ID.p8
AUTH=()
if [[ -n $ASC_KEY_ID && -n $ASC_ISSUER_ID && -f $KEYFILE ]]; then
  AUTH=(-authenticationKeyPath $KEYFILE -authenticationKeyID $ASC_KEY_ID -authenticationKeyIssuerID $ASC_ISSUER_ID)
  print "Signing with the App Store Connect key."
fi

# Signs the archive for every registered iPhone, checks each part, and puts the app where
# kiriya.love/install serves it (public/install/app/). Automatic signing makes an Ad Hoc profile for
# the app and each extension, holding every device registered in the account.
export_adhoc() {
  local build=$1
  rm -rf $OUT/export
  xcodebuild -exportArchive -archivePath $OUT/kiriya.xcarchive \
    -exportOptionsPlist $IOS/ExportOptions-adhoc.plist -exportPath $OUT/export -allowProvisioningUpdates $AUTH
  # Check every part before anything replaces what the install page serves.
  rm -rf $OUT/check && mkdir -p $OUT/check && unzip -q $OUT/export/App.ipa -d $OUT/check
  local app devices expires version
  for app in $OUT/check/Payload/App.app $OUT/check/Payload/App.app/PlugIns/*.appex; do
    devices=$(security cms -D -i $app/embedded.mobileprovision | plutil -extract ProvisionedDevices raw -o - - 2>/dev/null || print 0)
    expires=$(security cms -D -i $app/embedded.mobileprovision | plutil -extract ExpirationDate raw -o - -)
    version=$(plutil -extract CFBundleVersion raw -o - $app/Info.plist)
    [[ $version == $build ]] || { print -u2 "${app:t} has build $version, expected $build"; exit 1; }
    print "${app:t}: build $version, $devices device(s), signed until $expires"
  done
  local dest=$REPO/public/install/app
  mkdir -p $dest
  cp $OUT/export/App.ipa $dest/kiriya.ipa
  cp $OUT/export/manifest.plist $dest/manifest.plist
  sips -z 57 57 $REPO/public/install/kiriya-app-icon.png --out $dest/icon-57.png >/dev/null
  print -r -- "{\"build\": $build, \"builtAt\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}" > $dest/build.json
  print "Signed for the registered iPhones. Deploy the site, then they install from kiriya.love/install."
}

if [[ $MODE == adhoc-resign ]]; then
  [[ -d $OUT/kiriya.xcarchive ]] || { print -u2 "No archive yet: run ios/build.sh adhoc"; exit 1; }
  export_adhoc $(plutil -extract ApplicationProperties.CFBundleVersion raw -o - $OUT/kiriya.xcarchive/Info.plist)
  exit 0
fi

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
    -destination "id=$UDID" -allowProvisioningUpdates $AUTH -derivedDataPath $OUT/derived
  xcrun devicectl device install app --device $UDID $OUT/derived/Build/Products/Debug-iphoneos/App.app
  print "Installed on $UDID."
  exit 0
fi

rm -rf $OUT/kiriya.xcarchive $OUT/export
# Each Ad Hoc build gets the next build number (public/install/app/build.json; the first one was 1).
# A phone with an older one shows "a new version of kiriya.love is ready ♡" (src/lib/appUpdates.js).
EXTRA=()
BUILD=
if [[ $MODE == adhoc ]]; then
  PREV=1
  [[ -f $REPO/public/install/app/build.json ]] && PREV=$(plutil -extract build raw -o - $REPO/public/install/app/build.json)
  [[ $PREV == <-> ]] || { print -u2 "public/install/app/build.json has no build number"; exit 1; }
  BUILD=$(( PREV + 1 ))
  EXTRA=(CURRENT_PROJECT_VERSION=$BUILD)
fi
xcodebuild archive -project App.xcodeproj -scheme App -configuration Release \
  -destination "generic/platform=iOS" -archivePath $OUT/kiriya.xcarchive -allowProvisioningUpdates $AUTH $EXTRA

if [[ $MODE == adhoc ]]; then
  export_adhoc $BUILD
  exit 0
fi

xcodebuild -exportArchive -archivePath $OUT/kiriya.xcarchive \
  -exportOptionsPlist $IOS/ExportOptions-testflight.plist -exportPath $OUT/export -allowProvisioningUpdates $AUTH
print "Uploaded. Apple processes it in ~10–30 minutes; then it appears in App Store Connect → TestFlight,"
print "and testers with Automatic Updates on get it by themselves. Next upload due within 90 days: $(date -v+80d '+%d %b %Y' 2>/dev/null || true)"
