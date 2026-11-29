/**
 * Собирает два отдельных Windows-пакета (и в виде одиночных 1-клик .EXE через makensis, и в виде .ZIP + .CMD):
 * 1) Ноутбук владельца (Windows Desktop + кнопка «Сделать сервером» у директора + фоновый сервер):
 *    - public/downloads/Bobojon-Laptop.exe (одиночный .exe в 1 клик без UAC и без распаковки!)
 *    - public/downloads/Bobojon-Windows-Laptop-win64.zip (и Bobojon-Windows.zip)
 *    - public/downloads/Bobojon-Laptop.cmd и Install-Bobojon-Windows.cmd (с CRLF!)
 * 2) Моноблок POS (Двухэкранный кассовый терминал по образцу Kabir POS, без кнопки «Сделать сервером»):
 *    - public/downloads/Bobojon-POS.exe (одиночный .exe в 1 клик без UAC и без распаковки!)
 *    - public/downloads/Bobojon-POS-Terminal-win64.zip
 *    - public/downloads/Bobojon-POS.cmd и Install-Bobojon-POS.cmd (с CRLF!)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const release = path.join(root, "release");
const outDir = path.join(root, "public", "downloads");
const distOutDir = path.join(root, "dist", "downloads");

const laptopZipPath = path.join(outDir, "Bobojon-Windows-Laptop-win64.zip");
const laptopLegacyZipPath = path.join(outDir, "Bobojon-Windows.zip");
const posZipPath = path.join(outDir, "Bobojon-POS-Terminal-win64.zip");
const laptopExePath = path.join(outDir, "Bobojon-Laptop.exe");
const posExePath = path.join(outDir, "Bobojon-POS.exe");

function findMakensis() {
  const candidates = [
    path.join(os.homedir(), ".cache/electron-builder/nsis/nsis-3.0.4.1/linux/makensis"),
    path.join(os.homedir(), ".cache/electron-builder/nsis/nsis-3.0.4.1-nsis-3.0.4.1/linux/makensis"),
    "makensis",
  ];
  for (const c of candidates) {
    if (c === "makensis" || fs.existsSync(c)) return c;
  }
  return null;
}

function writeCrlfCmd(srcPath, destPaths) {
  const raw = fs.readFileSync(srcPath, "utf8").replace(/\r?\n/g, "\r\n");
  for (const dest of destPaths) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, raw, "utf8");
  }
}

function findUnpacked() {
  if (!fs.existsSync(release)) return null;
  const candidates = [
    path.join(release, "win-unpacked"),
    path.join(release, "Bobojon-win32-x64"),
    ...fs
      .readdirSync(release, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /win/i.test(d.name))
      .map((d) => path.join(release, d.name)),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, "Bobojon.exe")) || fs.existsSync(path.join(c, "bobojon.exe"))) return c;
  }
  return null;
}

fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(distOutDir, { recursive: true });
writeCrlfCmd(path.join(root, "desktop", "Install-Bobojon-Windows.cmd"), [
  path.join(outDir, "Install-Bobojon-Windows.cmd"),
  path.join(outDir, "Bobojon-Laptop.cmd"),
  path.join(outDir, "Install-Bobojon.cmd"),
  path.join(distOutDir, "Install-Bobojon-Windows.cmd"),
  path.join(distOutDir, "Bobojon-Laptop.cmd"),
  path.join(distOutDir, "Install-Bobojon.cmd"),
  path.join(root, "desktop", "Install-Bobojon-Windows.cmd"),
  path.join(root, "desktop", "Install-Bobojon.cmd"),
]);
writeCrlfCmd(path.join(root, "desktop", "Install-Bobojon-POS.cmd"), [
  path.join(outDir, "Install-Bobojon-POS.cmd"),
  path.join(outDir, "Bobojon-POS.cmd"),
  path.join(distOutDir, "Install-Bobojon-POS.cmd"),
  path.join(distOutDir, "Bobojon-POS.cmd"),
  path.join(root, "desktop", "Install-Bobojon-POS.cmd"),
]);

const unpacked = findUnpacked();
if (!unpacked) {
  console.error("Нет win-unpacked. Сначала запустите: npm run desktop:win");
  process.exit(1);
}

function buildVariant({ mode, zipPath, exePath, installSubdir, shortcutTitle, cliFlag, cmdFile, cleanCmdName, readmeLines }) {
  const stageDir = path.join(release, `bobojon-${mode}-stage`);
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });
  spawnSync("cp", ["-a", `${unpacked}/.`, stageDir], { stdio: "inherit" });

  const resDir = path.join(stageDir, "resources");
  fs.mkdirSync(resDir, { recursive: true });
  fs.writeFileSync(path.join(resDir, "app-mode.json"), JSON.stringify({ appMode: mode }, null, 2), "utf8");

  const appElectronDir = path.join(resDir, "app", "electron");
  if (fs.existsSync(appElectronDir)) {
    fs.writeFileSync(path.join(appElectronDir, "app-mode.json"), JSON.stringify({ appMode: mode }, null, 2), "utf8");
  }

  writeCrlfCmd(path.join(root, "desktop", cmdFile), [
    path.join(stageDir, cmdFile),
    path.join(stageDir, cleanCmdName),
  ]);
  fs.writeFileSync(path.join(stageDir, "ПРОЧИТАЙ-МЕНЯ.txt"), readmeLines.join("\r\n"), "utf8");

  // 1) Собираем одиночный 1-клик .exe через makensis (без UAC, автораспаковка и мгновенный запуск!)
  const makensis = findMakensis();
  if (makensis && exePath) {
    fs.rmSync(exePath, { force: true });
    const nsiPath = path.join(release, `installer-${mode}.nsi`);
    const nsiContent = [
      "Unicode true",
      'SetCompressor /SOLID zlib',
      `Name "${shortcutTitle}"`,
      `OutFile "${exePath}"`,
      `InstallDir "$LOCALAPPDATA\\Programs\\${installSubdir}"`,
      "RequestExecutionLevel user",
      "AutoCloseWindow true",
      "ShowInstDetails show",
      "",
      "Page instfiles",
      "",
      'Section "Install"',
      '  SetOverwrite try',
      '  DetailPrint "Подготовка и запуск программы..."',
      `  SetOutPath "$INSTDIR"`,
      `  File /r "${stageDir}/*.*"`,
      `  CreateDirectory "$SMPROGRAMS\\${shortcutTitle}"`,
      `  CreateShortCut "$SMPROGRAMS\\${shortcutTitle}\\${shortcutTitle}.lnk" "$INSTDIR\\Bobojon.exe" "${cliFlag}" "$INSTDIR\\Bobojon.exe" 0`,
      `  CreateShortCut "$DESKTOP\\${shortcutTitle}.lnk" "$INSTDIR\\Bobojon.exe" "${cliFlag}" "$INSTDIR\\Bobojon.exe" 0`,
      `  Exec '"$INSTDIR\\Bobojon.exe" ${cliFlag}'`,
      "SectionEnd",
      "",
    ].join("\n");
    fs.writeFileSync(nsiPath, nsiContent, "utf8");
    const nsisDir = path.dirname(path.dirname(makensis));
    const ns = spawnSync(makensis, ["-V2", nsiPath], {
      stdio: "inherit",
      env: { ...process.env, NSISDIR: nsisDir },
    });
    if (ns.status === 0 && fs.existsSync(exePath)) {
      console.log(
        `Успешно собран 1-клик EXE [${mode}]:`,
        exePath,
        `${(fs.statSync(exePath).size / 1024 / 1024).toFixed(1)} MB`,
      );
    } else {
      console.warn(`makensis вернул код ${ns.status} для ${mode}`);
    }
  }

  // 2) Собираем .zip архив
  fs.rmSync(zipPath, { force: true });
  const z = spawnSync("zip", ["-r", "-q", zipPath, "."], { cwd: stageDir, stdio: "inherit" });
  if (z.status !== 0) {
    console.error("Ошибка упаковки zip:", zipPath);
    process.exit(1);
  }
  fs.rmSync(stageDir, { recursive: true, force: true });
  console.log(
    `Успешно собрано ZIP [${mode}]:`,
    zipPath,
    `${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB`,
  );
}

buildVariant({
  mode: "laptop",
  zipPath: laptopZipPath,
  exePath: laptopExePath,
  installSubdir: "Bobojon",
  shortcutTitle: "Бобочон",
  cliFlag: "--laptop",
  cmdFile: "Install-Bobojon-Windows.cmd",
  cleanCmdName: "Bobojon-Laptop.cmd",
  readmeLines: [
    "Бобочон — Программа для Ноутбука владельца (Windows x64)",
    "========================================================",
    "",
    "1) Запустите Bobojon.exe (или Bobojon-Laptop.cmd).",
    "2) Войдите под логином директора (director / 1234).",
    "3) Нажмите кнопку «Сделать сервером» в левом меню или в Настройках.",
    "4) Ноутбук автоматически сохранит все данные с Amvera и запустит скрытый фоновый сервер + интернет-туннель.",
    "5) Окно программы на ноутбуке можно закрывать! Пока ноутбук включён и подключён к интернету,",
    "   кассовый Моноблок и все Android-телефоны будут работать с этим ноутбуком удалённо через интернет.",
    "",
  ],
});

if (fs.existsSync(laptopZipPath)) {
  fs.copyFileSync(laptopZipPath, laptopLegacyZipPath);
}

buildVariant({
  mode: "monoblock",
  zipPath: posZipPath,
  exePath: posExePath,
  installSubdir: "BobojonPOS",
  shortcutTitle: "Бобочон POS",
  cliFlag: "--monoblock",
  cmdFile: "Install-Bobojon-POS.cmd",
  cleanCmdName: "Bobojon-POS.cmd",
  readmeLines: [
    "Бобочон POS — Программа для кассового Моноблока (2 экрана, Windows x64)",
    "=======================================================================",
    "",
    "1) Запустите Bobojon.exe (или Bobojon-POS.cmd).",
    "2) Программа откроется на весь экран; второй экран покупателя откроется автоматически.",
    "3) Чтобы поменять экраны кассира и покупателя местами — нажмите F8 или кнопку «Поменять экраны (F8)».",
    "4) Моноблок автоматически подключается через интернет к серверу на ноутбуке владельца!",
    "",
  ],
});
