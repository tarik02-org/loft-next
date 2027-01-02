# The check of CI, on the installer as it is, and on one as electron-builder makes it by itself.
set -ux
rm -rf release; mkdir release; cp packages-out/four/*.exe release/
node packages/ci/src/main.ts try-installer && echo "NEW INSTALLER: the check passes" || echo "NEW INSTALLER: the check FAILS"
sed -i '/include: build\/installer.nsh/d' packages/desktop/electron-builder.yml
rm -rf release packages/desktop/release; node packages/ci/src/main.ts package-desktop win 0.0.0-pr.1.old
node packages/ci/src/main.ts try-installer && echo "OLD INSTALLER: the check passes" || echo "OLD INSTALLER: the check FAILS"
exit 0
