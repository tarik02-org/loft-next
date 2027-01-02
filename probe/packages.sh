# Four versions of the app, which take only what a key has signed that was made here, from a local address.
set -euxo pipefail
SYSTEM=$1; FILE=$([ $SYSTEM = mac ] && echo loft-desktop-macos-arm64.zip || echo loft-desktop-windows-x64-setup.exe)
mkdir -p packages-out k; ssh-keygen -q -t ed25519 -N "" -C "" -f k/key; ssh-keygen -q -t ed25519 -N "" -C "" -f k/other
KEY=$(tr -d '\r\n' < k/key.pub | sed 's/ *$//')
node - "$KEY" <<'J'
const fs=require("fs"); const key=process.argv[2];
const sub=(f,a,b)=>{const s=fs.readFileSync(f,"utf8"); if(!s.includes(a)) throw new Error(f+" "+a); fs.writeFileSync(f,s.replace(a,b));};
sub("packages/desktop/src/AppUpdatesLive.ts","keys = LOFT_KEYS",`keys: ReadonlyArray<string> = [${JSON.stringify(key)}]`);
sub("packages/desktop/src/newestApp.ts","UrlPath.make`https://api.github.com/repos/${UrlPath.segments(REPOSITORY)}/releases`",'"http://127.0.0.1:9123"');
sub("packages/desktop/src/electron/ElectronAppLive.ts","app.enableSandbox();",'app.enableSandbox(); app.commandLine.appendSwitch("remote-debugging-port", "9222");');
J
pnpm --dir packages/desktop build
MAIN=packages/desktop/dist/shell/main.js
make() { # name version [signer]
  rm -rf release packages/desktop/release; mkdir -p release packages-out/$1
  node packages/ci/src/main.ts package-desktop $SYSTEM $2
  (cd release; for f in loft-update-desktop-*.json; do ssh-keygen -q -Y sign -f ../k/key -n loft-desktop $f; cp $f.sig ../packages-out/$1/; cp $f ../packages-out/$1/; rm $f.sig; ssh-keygen -q -Y sign -f ../k/other -n loft-desktop $f; cp $f.sig ../packages-out/$1/forged.sig; done)
  mv release/$FILE packages-out/$1/
  cat packages-out/$1/*.json
}
make one 0.1.0-nightly.20270102.aaaaaaa; sleep 1
make two 0.1.0-nightly.20270102.0000000; sleep 1
cp $MAIN main.good; echo 'process.exit(3);' | cat - main.good > $MAIN; make broken 0.1.0-nightly.20270103.bbbbbbb; cp main.good $MAIN; sleep 1
make four 0.2.0-nightly.20270104.ccccccc
ls -la packages-out/*
