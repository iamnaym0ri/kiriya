#!/bin/zsh
# Signs the "send my phone's ID" profile (ios/install/send-phone-id.mobileconfig, Apple's profile
# service, server/routes/install.js) with Josh's Apple Development certificate, so Settings shows it
# as Verified instead of Unsigned. macOS asks once for the Mac login password (keychain → Allow).
# The signed copy is what kiriya.love/install serves. Re-run after editing the profile, then deploy.
set -eu
REPO=${0:A:h:h:h}
security cms -S -Z AD42A14EC4DA79C843D71C4B2D84DE7180DD00C9 \
  -i $REPO/ios/install/send-phone-id.mobileconfig -o $REPO/public/install/send-phone-id.mobileconfig
security cms -D -i $REPO/public/install/send-phone-id.mobileconfig | cmp - $REPO/ios/install/send-phone-id.mobileconfig
print "Signed: public/install/send-phone-id.mobileconfig"
