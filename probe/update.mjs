import { execFileSync, execSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const packages = path.resolve(process.argv[2]);
const isMac = process.platform === "darwin";
const out = path.resolve("out");
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const begun = Date.now();
const log = (...words) => console.log(((Date.now() - begun) / 1000).toFixed(1).padStart(6), ...words);
const sh = (command) => {
  try {
    return execSync(command, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 }).trim();
  } catch (error) {
    return `FAILED ${error.status} ${String(error.stdout)}${String(error.stderr)}`.trim();
  }
};
const ps = (script) => {
  try {
    return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", timeout: 120000 }).trim();
  } catch (error) {
    return `FAILED ${error.status} ${error.stdout}${error.stderr}`.trim();
  }
};

const FILE = isMac ? "loft-desktop-macos-arm64.zip" : "loft-desktop-windows-x64-setup.exe";
const ABOUT = isMac ? "loft-update-desktop-macos-arm64.json" : "loft-update-desktop-windows-x64.json";
let app = isMac ? "/Applications/Loft.app" : `${process.env.LOCALAPPDATA}\\Programs\\@loftdesktop`;
const program = () => (isMac ? `${app}/Contents/MacOS/Loft` : `${app}\\Loft.exe`);
const folder = () => path.join(path.dirname(app), ".loft-update");

/** What is served as the only release. */
let offered = { name: "one", forged: false };
http
  .createServer((request, response) => {
    const about = JSON.parse(fs.readFileSync(path.join(packages, offered.name, ABOUT), "utf8"));
    const name = request.url.slice(1);
    if (name.startsWith("?")) {
      const assets = [FILE, ABOUT, `${ABOUT}.sig`].map((one) => ({ name: one, browser_download_url: `http://127.0.0.1:9123/${one}` }));
      response.end(JSON.stringify([{ tag_name: `v${about.version}`, draft: false, prerelease: true, published_at: about.built, body: "", html_url: "http://127.0.0.1:9123", assets }]));
      return;
    }
    const file = path.join(packages, offered.name, name === `${ABOUT}.sig` && offered.forged ? "forged.sig" : name);
    if (!fs.existsSync(file)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-length": fs.statSync(file).size });
    fs.createReadStream(file).pipe(response);
  })
  .listen(9123, "127.0.0.1");
const offer = (name, forged = false) => {
  offered = { name, forged };
  log(`== offered: ${name}${forged ? ", signed by another key" : ""}`);
};

const version = () =>
  isMac ? sh(`defaults read "${app}/Contents/Info.plist" CFBundleShortVersionString`) : ps(`(Get-Item -LiteralPath '${program()}' -ErrorAction SilentlyContinue).VersionInfo.ProductVersion`);
/** All that is called loft: the app, its updater, Loft's server. */
const running = () =>
  (isMac ? sh(`ps -axo pid=,command= | grep -i "[l]oft" | grep -v "probe/\\|update.mjs\\|Helper\\|crashpad"`) : ps(`Get-CimInstance Win32_Process | ? { $_.Name -match 'loft|updater|setup' -and $_.CommandLine -notmatch '--type=' } | % { "$($_.ProcessId) $($_.CommandLine)" }`))
    .split("\n").map((line) => line.trim().slice(0, 190)).filter(Boolean);
const mains = () => running().filter((line) => line.includes(isMac ? "/MacOS/Loft" : "\\Loft.exe"));
const show = (what) => { log(what); for (const line of running()) console.log("        ", line); };
const picture = (name) => {
  if (isMac) sh(`screencapture -x "${out}/${name}.png"`);
  else ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${out}\\${name}.png')`);
};
const start = (...args) => {
  if (isMac) spawn("open", ["-n", app, ...(args.length ? ["--args", ...args] : [])], { detached: true, stdio: "ignore" }).unref();
  else spawn(program(), args, { detached: true, stdio: "ignore" }).unref();
};
const until = async (what, look, seconds = 90) => {
  const from = Date.now();
  let last;
  for (;;) {
    try {
      const found = await look();
      if (found) { log(`${what}: after ${((Date.now() - from) / 1000).toFixed(1)} s`); return found; }
    } catch (error) { last = error; }
    if (Date.now() - from > seconds * 1000) { log(`NEVER: ${what} (${last?.message?.split("\n")[0] ?? ""})`); picture(`never-${Date.now()}`); return undefined; }
    await sleep(200);
  }
};

let browser;
const pages = async () => {
  if (!browser?.isConnected()) browser = await chromium.connectOverCDP("http://127.0.0.1:9222", { timeout: 5000 });
  return browser.contexts().flatMap((context) => context.pages());
};
const pageOf = (isIt, what, seconds) => until(what, async () => (await pages()).find((page) => isIt(page.url())), seconds);
const isLoft = (url) => /^https?:\/\/(localhost|127\.0\.0\.1)/.test(url);
const row = (page) =>
  page.evaluate(() => {
    const title = [...document.querySelectorAll("*")].find((one) => one.children.length === 0 && one.textContent === "Loft on this computer");
    if (title === undefined) return undefined;
    let at = title;
    while (at !== null && at.querySelector("[role=status]") === null) at = at.parentElement;
    const text = at?.querySelector("[role=status]")?.textContent;
    let wide = at;
    for (let i = 0; i < 3 && wide && wide.querySelector("button") === null; i++) wide = wide.parentElement;
    return { text, button: [...(wide?.querySelectorAll("button:not([role=combobox])") ?? [])].map((one) => one.textContent)[0] };
  });
const settle = async (page, what, isSo, seconds = 120) => {
  const found = await until(what, async () => { const now = await row(page); return now && isSo(now) ? now : undefined; }, seconds);
  log("the row says:", JSON.stringify(found ?? (await row(page).catch(() => "no page"))));
  return found;
};
const check = (page) => page.getByRole("button", { name: "Check", exact: true }).click();
const press = (page, name) => page.getByText("Loft on this computer", { exact: true }).locator(`xpath=ancestor::*[.//button[normalize-space()="${name}"]][1]`).getByRole("button", { name, exact: true }).click();

/** Whether Loft's server answers all the time. */
let health;
const watchHealth = (origin) => {
  let [asked, missed, since] = [0, 0, undefined];
  const timer = setInterval(() => {
    asked += 1;
    https.get(`${origin}/api/health`, { rejectUnauthorized: false, timeout: 2000 }, (answer) => { answer.resume(); if (since) { log(`the server answers again, after ${Date.now() - since} ms`); since = undefined; } })
      .on("error", (error) => { missed += 1; if (!since) { since = Date.now(); log(`THE SERVER DOESN'T ANSWER: ${error.message}`); } });
  }, 250);
  return { stop: () => { clearInterval(timer); log(`the server was asked ${asked} times, and was away ${missed} times`); } };
};
const settings = async (page, origin) => { await page.goto(`${origin}/?settings=updates`); await settle(page, "the page of updates", (now) => now.text, 60); };
const shellJson = () => {
  const base = isMac ? `${os.homedir()}/Library/Application Support` : process.env.APPDATA;
  const found = fs.readdirSync(base).map((one) => path.join(base, one, "shell.json")).concat(fs.existsSync(path.join(base, "@loft")) ? [path.join(base, "@loft/desktop/shell.json")] : []).find((one) => fs.existsSync(one));
  return found ? { found, ...JSON.parse(fs.readFileSync(found, "utf8")) } : "none";
};
const left = () => { try { return fs.readdirSync(folder()); } catch (error) { return error.code; } };
const quit = async () => {
  if (isMac) {
    const pid = mains()[0]?.split(" ")[0];
    sh(`osascript -e 'with timeout of 5 seconds' -e 'tell application "${app}" to quit' -e 'end timeout'`);
    await sleep(1500);
    if (mains().some((line) => line.startsWith(pid))) { log("quit by a signal"); sh(`kill -TERM ${pid}`); }
  } else log(ps(`(Get-Process | ? { $_.Path -eq '${program()}' -and $_.MainWindowHandle -ne 0 }).CloseMainWindow()`));
};

const main = async () => {
  log("== install the first version");
  if (isMac) sh(`ditto -xk "${packages}/one/${FILE}" /Applications`);
  else sh(`"${packages}\\one\\${FILE}" /S`);
  log(version());
  offer("two");
  start();
  const first = await pageOf((url) => url.startsWith("loft-shell:"), "the first window");
  await sleep(1000);
  picture("1-first-start");
  await first.getByText("Use this computer").first().click();
  let page = await pageOf(isLoft, "Loft on this computer", 180);
  if (!page) { show("no server"); console.log((await first.locator("body").innerText().catch(() => "")).slice(0, 1500)); return; }
  await sleep(3000);
  const origin = new URL(page.url()).origin;
  log(origin, JSON.stringify(shellJson()));
  await page.evaluate(() => { localStorage.setItem("probe", "kept"); });
  health = watchHealth(origin);
  show("before the update");

  await settings(page, origin);
  await check(page);
  await settle(page, "the newer version is offered", (now) => now.button === "Update");
  await page.screenshot({ path: `${out}/2-offered.png` });
  log("== update");
  const clicked = Date.now();
  await press(page, "Update");
  setTimeout(() => void row(page).then((now) => { log("meanwhile:", JSON.stringify(now)); return page.screenshot({ path: `${out}/3-downloading.png` }); }).catch(() => {}), 700);
  await until("the app has ended", () => !mains().length, 120);
  show("while it's replaced");
  await until("the newer app runs", () => mains().length > 0, 120);
  page = await pageOf(isLoft, "its page is there again", 120);
  log(`from the click to the page: ${((Date.now() - clicked) / 1000).toFixed(1)} s`);
  log(version(), page?.url(), await page?.evaluate(() => localStorage.getItem("probe")).catch((error) => error.message));
  await settle(page, "the page of updates", (now) => now.text, 60);
  await sleep(4000);
  show("after the update");
  log("left beside the app:", JSON.stringify(left()), JSON.stringify(shellJson()));
  picture("4-updated");

  offer("one"); await check(page); await sleep(4000); log("the row says:", JSON.stringify(await row(page)));
  offer("four", true); await check(page); await settle(page, "a wrong signature", (now) => /signed/.test(now.text));

  offer("broken"); await check(page); await settle(page, "the broken one is offered", (now) => now.button === "Update");
  const again = Date.now();
  await press(page, "Update");
  await until("the app has ended", () => !mains().length, 120);
  page = await pageOf(isLoft, "a page is there again", 180);
  log(`from the click to the page: ${((Date.now() - again) / 1000).toFixed(1)} s`, version());
  await settle(page, "why it is the version before", (now) => /before is back/.test(now.text), 60);
  await page?.screenshot({ path: `${out}/5-went-back.png` });
  log("left beside the app:", JSON.stringify(left()));

  offer("four");
  await page.getByRole("combobox", { name: "When there is a newer version of the desktop app" }).click();
  await page.getByRole("option", { name: "Install automatically" }).click();
  await settle(page, "it's downloaded by itself", (now) => /Ready/.test(now.text));
  await page.screenshot({ path: `${out}/6-ready.png` });
  log("== quit"); const quitAt = Date.now();
  await quit();
  await until("the app has ended", () => !mains().length, 30);
  await sleep(500); show("as it's installed");
  await until("the newest is in place", () => version().includes("20270104"), 120);
  await until("all has ended", () => !mains().length && !running().some((line) => /updater|setup/.test(line)), 120);
  log(`from quitting to the end: ${((Date.now() - quitAt) / 1000).toFixed(1)} s`, version(), JSON.stringify(left()));
  picture("7-installed");
  const opened = Date.now();
  start();
  page = await pageOf(isLoft, "the page", 120);
  log(`from its start to the page: ${((Date.now() - opened) / 1000).toFixed(1)} s`);
  await settings(page, origin);
  await page.screenshot({ path: `${out}/8-after-quitting.png` });
  show("at last");
  health.stop();

  log("== a server of another version: a nightly of today");
  const nightly = `${os.tmpdir()}/nightly`; fs.mkdirSync(nightly, { recursive: true });
  const releases = await fetch("https://api.github.com/repos/tarik02-org/loft/releases?per_page=5").then((answer) => answer.json());
  const name = isMac ? "loft-server-macos-arm64.tar.gz" : "loft-server-windows-x64.zip";
  const asset = releases[0]?.assets?.find((one) => one.name === name);
  log(releases[0]?.tag_name, asset?.browser_download_url ?? JSON.stringify(releases[0]?.assets?.map((one) => one.name)));
  if (asset) {
    fs.writeFileSync(`${nightly}/${name}`, Buffer.from(await fetch(asset.browser_download_url).then((answer) => answer.arrayBuffer())));
    sh(`tar -xf "${nightly}/${name}" -C "${nightly}"`);
    const server = spawn(`${nightly}/${isMac ? "loft" : "loft.exe"}`, [], { env: { ...process.env, LOFT_PORT: "4555", LOFT_DATA_DIR: `${nightly}/data` }, stdio: "ignore" });
    await until("the other server is well", async () => (await fetch("http://127.0.0.1:4555/api/health")).ok, 60);
    await quit(); await until("the app has ended", () => !mains().length, 30);
    const kept = shellJson(); const { found, ...rest } = kept;
    fs.writeFileSync(found, JSON.stringify({ ...rest, servers: ["http://127.0.0.1:4555"], local: null, pins: [] }));
    start();
    const other = await pageOf((url) => /4555|loft-shell/.test(url), "a page", 60);
    await sleep(5000);
    log(other?.url(), JSON.stringify((await other?.locator("body").innerText())?.slice(0, 300)));
    picture("9-another-version");
    await quit(); await until("the app has ended", () => !mains().length, 30);
    server.kill();
    fs.writeFileSync(found, JSON.stringify({ ...rest }));
  }
  if (isMac) await macOnly(origin);
};

const macOnly = async (origin) => {
  const source = `${packages}/one/${FILE}`;
  const trial = async (name, at) => {
    app = at; offer("two");
    start();
    const page = await pageOf(isLoft, `${name}: the page`, 60);
    if (!page) { show(name); return; }
    log(mains()[0]);
    await settings(page, origin); await check(page);
    await settle(page, `${name}: offered`, (now) => now.button === "Update");
    await press(page, "Update");
    await settle(page, `${name}: says why not`, (now) => /·/.test(now.text) && now.button === "Try again", 120);
    await page.screenshot({ path: `${out}/mac-${name}.png` });
    log(version());
    await quit(); await until("the app has ended", () => !mains().length, 30);
  };
  log("== a folder that the person can't change");
  sh(`sudo mkdir -p /Locked && sudo ditto -xk "${source}" /Locked && sudo chown -R root:wheel /Locked && sudo chmod -R go-w /Locked`);
  await trial("locked", "/Locked/Loft.app");
  log("== a disk that is full");
  log(sh(`hdiutil create -size 800m -fs APFS -volname Small /tmp/small.dmg && hdiutil attach /tmp/small.dmg | tail -1`));
  sh(`ditto -xk "${source}" /Volumes/Small`); log(sh("df -m /Volumes/Small | tail -1"));
  await trial("full", "/Volumes/Small/Loft.app");
  log(JSON.stringify(left()));
  log("== opened where it was downloaded");
  const downloads = `${os.homedir()}/Downloads`;
  sh(`ditto -xk "${source}" "${downloads}"; xattr -r -w com.apple.quarantine "00c1;65a00000;Safari;" "${downloads}/Loft.app"`);
  await trial("translocated", `${downloads}/Loft.app`);
};

await main().catch((error) => { log("BROKE", error.stack); picture("broke"); show("then"); });
health?.stop();
log("== the end"); log(JSON.stringify(shellJson()));
process.exit(0);
