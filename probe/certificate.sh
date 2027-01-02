# The certificate lives for a day, and only in this run.
set -eux
openssl version
mkdir c certified; cd c
openssl req -x509 -newkey rsa:3072 -sha256 -days 1 -nodes -keyout key.pem -out certificate.pem \
  -subj "/CN=Loft" -addext "basicConstraints=critical,CA:false" \
  -addext "keyUsage=critical,digitalSignature" -addext "extendedKeyUsage=critical,codeSigning"
cat key.pem certificate.pem > loft.pem
cd ..
set +x
export LOFT_MAC_CERTIFICATE="$(cat c/loft.pem)"
set -x
cp release/loft-desktop-macos-arm64.zip certified/adhoc.zip
cat release/*.json
time node packages/ci/src/main.ts sign-desktop
cat release/*.json; sha256sum release/*.zip
cp release/loft-desktop-macos-arm64.zip certified/one.zip
mkdir u; (cd u; unzip -q ../release/loft-desktop-macos-arm64.zip; sed -i 's/pr\.9001\.one/pr.9001.two/g' Loft.app/Contents/Info.plist; rm ../release/*.zip; zip -qry ../release/loft-desktop-macos-arm64.zip Loft.app)
node packages/ci/src/main.ts sign-desktop
cp release/loft-desktop-macos-arm64.zip certified/two.zip
cp c/loft.pem certified/
# For `security import`, which reads only the old kind.
openssl pkcs12 -export -legacy -inkey c/key.pem -in c/certificate.pem -name Loft -out certified/loft.p12 -passout pass:loft
