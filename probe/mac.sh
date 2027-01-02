set -u
W=$RUNNER_TEMP/w; mkdir -p $W; cd $W; C=$GITHUB_WORKSPACE/certified
for v in adhoc one two; do mkdir $v; ditto -xk $C/$v.zip $v; echo "== $v"; codesign -d -r- ./$v/Loft.app 2>&1 | tail -1; codesign --verify --deep --strict ./$v/Loft.app && echo verified; done
REQ=$(codesign -d -r- ./one/Loft.app 2>/dev/null | sed 's/.*designated => //')
codesign --verify -R="$REQ" ./two/Loft.app; echo "two meets what one is: $?"
codesign --verify -R="$REQ" ./adhoc/Loft.app; echo "adhoc meets what one is: $?"
REQ=$(codesign -d -r- ./adhoc/Loft.app 2>/dev/null | sed 's/.*designated => //')
codesign --verify -R="$REQ" ./one/Loft.app; echo "one meets what adhoc is: $?"
spctl -a -vv ./one/Loft.app
for v in adhoc one two; do rm -rf /Applications/Loft.app; ditto ./$v/Loft.app /Applications/Loft.app; open -n /Applications/Loft.app & sleep 14; kill $! 2>/dev/null && echo "open waits"; echo "-- $v runs:"; ps -axo command | grep "[M]acOS/Loft" | head -2; screencapture -x $v.png; pkill -x Loft; sleep 2; done
echo "== probe apps"
npm init -y >/dev/null; npm i electron@45.8.2 2>&1 | tail -1; node node_modules/electron/install.js
curl -sSfL https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F0.29.0/apple-codesign-0.29.0-aarch64-apple-darwin.tar.gz | tar xz; RC=$(find . -name rcodesign -type f | head -1)
make() { # dir version sign id
  local a=./$1/Probe.app; mkdir -p $1; ditto node_modules/electron/dist/Electron.app $a
  mkdir $a/Contents/Resources/app; cp $GITHUB_WORKSPACE/probe/main.js $a/Contents/Resources/app/
  echo "{\"name\":\"probe$4\",\"productName\":\"Probe$4\",\"version\":\"$2\",\"main\":\"main.js\"}" > $a/Contents/Resources/app/package.json
  plutil -replace CFBundleIdentifier -string loft.probe$4 $a/Contents/Info.plist
  plutil -replace CFBundleName -string Probe$4 $a/Contents/Info.plist
  plutil -replace CFBundleShortVersionString -string $2 $a/Contents/Info.plist
  xattr -cr $a
  if [ $3 = adhoc ]; then $RC sign $a >/dev/null 2>&1; else $RC sign --pem-file $C/loft.pem --timestamp-url none $a 2>&1 | tail -1; fi
  codesign --verify --deep $a; echo "$1 verify $?"
}
make a1 1.0.0 adhoc A; make a2 2.0.0 adhoc A; make s1 1.0.0 cert S; make s2 2.0.0 cert S; make m1 1.0.0 adhoc M; make m2 2.0.0 cert M; make m3 3.0.0 cert M
DB="$HOME/Library/Application Support/com.apple.TCC/TCC.db"
run() {
  rm -rf /Applications/Probe$2.app; ditto ./$1/Probe.app /Applications/Probe$2.app; : > out.txt
  open -n --env PROBE_OUT=$W/out.txt --env PROBE_BLOB=$W/blob$2 --env PROBE_DATA=$W/data$2 ${3:+--env PROBE_KEYCHAIN=1} /Applications/Probe$2.app &
  for i in $(seq 25); do sleep 1; pgrep -f "Probe$2.app/Contents/MacOS" >/dev/null || [ $i -lt 3 ] || break; done
  echo "-- $1 $4 after ${i}s"; cat out.txt
  if pgrep -f "Probe$2.app/Contents/MacOS" >/dev/null; then echo "STILL RUNNING"; pkill -f Probe$2.app; killall SecurityAgent 2>/dev/null; sleep 1; fi
}
grant() { codesign -d -r- ./$1/Probe.app 2>/dev/null | sed 's/.*designated => //' | csreq -r - -b req.bin
  sqlite3 "$DB" "INSERT OR REPLACE INTO access VALUES('kTCCServiceMicrophone','loft.probe$2',0,2,3,1,X'$(xxd -p req.bin | tr -d '\n')',NULL,NULL,'UNUSED',NULL,0,$(date +%s),NULL,NULL,'UNUSED',0);" && echo granted to $1; killall tccd; sleep 1; }
set +u
run a1 A; grant a1 A; run a1 A; run a2 A
run s1 S; grant s1 S; run s1 S; run s2 S
run m1 M; grant m1 M; run m1 M; run m2 M; grant m2 M; run m2 M; run m3 M
echo "== keychain"
run s1 S k; run s2 S k; run a1 A k; run a2 A k; run m1 M k; run m2 M k
for f in adhoc one two; do sips -Z 900 -s format jpeg $f.png --out $f.jpg >/dev/null; echo "PICTURE $f"; base64 -i $f.jpg | fold -w 2000; echo ENDPICTURE; done
