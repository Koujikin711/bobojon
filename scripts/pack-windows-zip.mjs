/**
 * Собирает два отдельных Windows-пакета (с `asar: true` по образцу SkladAvto / Rizvon):
 * 1) Ноутбук владельца (Windows Desktop + кнопка «Сделать сервером» у директора + фоновый сервер):
 *    - public/downloads/Bobojon-Laptop-Setup.exe (NSIS Setup.exe)
 *    - public/downloads/Bobojon-Windows-Laptop-win64.zip
 * 2) Моноблок POS (Двухэкранный кассовый терминал по образцу Kabir POS, без кнопки «Сделать сервером»):
 *    - public/downloads/Bobojon-POS-Setup.exe (NSIS Setup.exe)
 *    - public/downloads/Bobojon-POS-Terminal-win64.zip
 * 3) Также формирует компактный пакет обновления для Amvera:
 *    - public/downloads/Bobojon-App-Update.zip и dist/downloads/Bobojon-App-Update.zip (с resources/app.asar)
 *    - server/clean-pe-rsrc.bin (99 336 байт — точная секция .rsrc из Bobojon.exe под текущий app.asar)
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
const posZipPath = path.join(outDir, "Bobojon-POS-Terminal-win64.zip");
const laptopSetupExePath = path.join(outDir, "Bobojon-Laptop-Setup.exe");
const posSetupExePath = path.join(outDir, "Bobojon-POS-Setup.exe");
const appUpdateZipOut = path.join(outDir, "Bobojon-App-Update.zip");
const appUpdateZipDist = path.join(distOutDir, "Bobojon-App-Update.zip");
const peRsrcBinPath = path.join(root, "server", "clean-pe-rsrc.bin");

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

function findMakensis() {
  const candidates = [
    path.join(os.homedir(), ".cache/electron-builder/nsis/nsis-3.0.4.1/linux/makensis"),
    path.join(os.homedir(), ".cache/electron-builder/nsis/nsis-3.0.4.1-nsis-3.0.4.1/linux/makensis"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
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

// 1) Сохраняем точную секцию .rsrc + поля размера из Bobojon.exe (под текущий resources/app.asar)
const exePath = path.join(unpacked, "Bobojon.exe");
const exeBuf = fs.readFileSync(exePath);
if (exeBuf.length === 190557184) {
  const patchRecord = Buffer.alloc(8 + 99328);
  exeBuf.subarray(276, 280).copy(patchRecord, 0);
  exeBuf.subarray(912, 916).copy(patchRecord, 4);
  exeBuf.subarray(189453824, 189453824 + 99328).copy(patchRecord, 8);
  fs.writeFileSync(peRsrcBinPath, patchRecord);
  console.log("Сохранена PE .rsrc запись для Amvera:", peRsrcBinPath, patchRecord.length, "bytes");
}

// 2) Собираем Bobojon-App-Update.zip (содержит resources/app.asar, resources/app.asar.unpacked, resources/server, resources/dist)
const updateStage = path.join(release, "bobojon-update-stage");
fs.rmSync(updateStage, { recursive: true, force: true });
fs.mkdirSync(path.join(updateStage, "resources"), { recursive: true });
spawnSync("cp", ["-a", `${path.join(unpacked, "resources")}/.`, path.join(updateStage, "resources")], {
  stdio: "inherit",
});
fs.mkdirSync(path.join(updateStage, "resources", "dist"), { recursive: true });
spawnSync("cp", ["-a", `${path.join(root, "dist")}/.`, path.join(updateStage, "resources", "dist")], {
  stdio: "inherit",
});
// Удаляем любые .tar.gz / .bin / .cmd / .zip / .exe из resources внутри пакета, чтобы не раздувать архив и не триггерить SmartScreen
for (const sub of ["server", "dist/downloads"]) {
  const dir = path.join(updateStage, "resources", sub);
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      if (
        f.endsWith(".tar.gz") ||
        f.endsWith(".bin") ||
        f.endsWith(".zip") ||
        f.endsWith(".exe") ||
        f.endsWith(".cmd")
      ) {
        fs.rmSync(path.join(dir, f), { force: true });
      }
    }
  }
}
spawnSync("chmod", ["-R", "a+rX", updateStage], { stdio: "inherit" });
fs.rmSync(appUpdateZipOut, { force: true });
const upZip = spawnSync("zip", ["-9", "-r", "-q", appUpdateZipOut, "resources"], {
  cwd: updateStage,
  stdio: "inherit",
});
if (upZip.status === 0) {
  fs.copyFileSync(appUpdateZipOut, appUpdateZipDist);
  console.log(
    "Собран Bobojon-App-Update.zip:",
    `${(fs.statSync(appUpdateZipOut).size / 1024).toFixed(1)} KB`,
  );
}
fs.rmSync(updateStage, { recursive: true, force: true });

const makensis = findMakensis();

function buildVariant({ mode, zipPath, setupExePath, appTitle, shortcutName, flagArg, installFolderName, readmeLines }) {
  const stageDir = path.join(release, `bobojon-${mode}-stage`);
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });
  spawnSync("cp", ["-a", `${unpacked}/.`, stageDir], { stdio: "inherit" });

  // Удаляем случайные .cmd / не-ASCII файлы из корня stageDir (как в SkladAvto / Rizvon)
  for (const f of fs.readdirSync(stageDir)) {
    if (f.endsWith(".cmd") || /[^\x00-\x7f]/.test(f)) {
      fs.rmSync(path.join(stageDir, f), { force: true });
    }
  }

  const resDir = path.join(stageDir, "resources");
  fs.mkdirSync(path.join(resDir, "dist"), { recursive: true });
  spawnSync("cp", ["-a", `${path.join(root, "dist")}/.`, path.join(resDir, "dist")], {
    stdio: "inherit",
  });
  const dlDir = path.join(resDir, "dist", "downloads");
  if (fs.existsSync(dlDir)) {
    for (const f of fs.readdirSync(dlDir)) {
      if (f.endsWith(".zip") || f.endsWith(".exe") || f.endsWith(".cmd")) {
        fs.rmSync(path.join(dlDir, f), { force: true });
      }
    }
  }
  fs.writeFileSync(
    path.join(resDir, "app-mode.json"),
    JSON.stringify({ appMode: mode, mode }, null, 2),
    "utf8",
  );
  fs.writeFileSync(path.join(stageDir, "README-BOBOJON.txt"), readmeLines.join("\r\n"), "utf8");

  // Даём права +x всем .exe и .dll (как в Rizvon-Windows-Portable-1.0.0.zip)
  spawnSync("chmod", ["-R", "a+rwx", stageDir], { stdio: "inherit" });

  fs.rmSync(zipPath, { force: true });
  const z = spawnSync("zip", ["-1", "-r", "-q", zipPath, "."], { cwd: stageDir, stdio: "inherit" });
  if (z.status !== 0) {
    console.error("Ошибка упаковки zip:", zipPath);
    process.exit(1);
  }
  console.log(
    `Успешно собрано ZIP [${mode}]:`,
    zipPath,
    `${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB`,
  );

  if (makensis && setupExePath) {
    const nsisRoot = path.dirname(path.dirname(makensis));
    const nsiFile = path.join(release, `installer-${mode}.nsi`);
    const nsiContent = [
      "Unicode true",
      "SetCompressor /FINAL zlib",
      `Name "${appTitle}"`,
      `OutFile "${setupExePath}"`,
      `InstallDir "$LOCALAPPDATA\\Programs\\${installFolderName}"`,
      "RequestExecutionLevel user",
      "AutoCloseWindow true",
      "ShowInstDetails show",
      "",
      "Page instfiles",
      "",
      'LoadLanguageFile "${NSISDIR}\\Contrib\\Language files\\Russian.nlf"',
      "",
      'Section "Install"',
      '  DetailPrint "Остановка предыдущих процессов Бобочон..."',
      '  nsExec::ExecToLog \'taskkill /F /IM "Bobojon.exe"\'',
      "  SetOverwrite on",
      `  DetailPrint "Установка и запуск ${appTitle}..."`,
      '  SetOutPath "$INSTDIR"',
      `  File /r "${stageDir}/*.*"`,
      `  CreateDirectory "$SMPROGRAMS\\${shortcutName}"`,
      `  CreateShortCut "$SMPROGRAMS\\${shortcutName}\\${shortcutName}.lnk" "$INSTDIR\\Bobojon.exe" "${flagArg}" "$INSTDIR\\Bobojon.exe" 0`,
      `  CreateShortCut "$DESKTOP\\${shortcutName}.lnk" "$INSTDIR\\Bobojon.exe" "${flagArg}" "$INSTDIR\\Bobojon.exe" 0`,
      `  Exec '"$INSTDIR\\Bobojon.exe" ${flagArg}'`,
      "SectionEnd",
      "",
    ].join("\n");
    fs.writeFileSync(nsiFile, nsiContent, "utf8");
    fs.rmSync(setupExePath, { force: true });
    const ns = spawnSync(makensis, ["-V2", nsiFile], {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        NSISDIR: fs.existsSync(path.join(nsisRoot, "Stubs")) ? nsisRoot : process.env.NSISDIR,
      },
    });
    if (ns.status === 0 && fs.existsSync(setupExePath)) {
      console.log(
        `Успешно собрано Setup.exe [${mode}]:`,
        setupExePath,
        `${(fs.statSync(setupExePath).size / 1024 / 1024).toFixed(1)} MB`,
      );
    }
  }

  fs.rmSync(stageDir, { recursive: true, force: true });
}

buildVariant({
  mode: "laptop",
  zipPath: laptopZipPath,
  setupExePath: laptopSetupExePath,
  appTitle: "Бобочон — Ноутбук владельца",
  shortcutName: "Бобочон",
  flagArg: "--laptop",
  installFolderName: "Bobojon",
  readmeLines: [
    "Бобочон — Программа для Ноутбука владельца (Windows x64)",
    "========================================================",
    "",
    "1) Запустите Bobojon.exe.",
    "2) Войдите под логином директора (director / 1234).",
    "3) Нажмите кнопку «Сделать сервером» в левом меню или в Настройках.",
    "4) Ноутбук автоматически сохранит все данные с Amvera и запустит скрытый фоновый сервер + интернет-туннель.",
    "5) Окно программы на ноутбуке можно закрывать! Пока ноутбук включён и подключён к интернету,",
    "   кассовый Моноблок и все Android-телефоны будут работать с этим ноутбуком удалённо через интернет.",
    "",
  ],
});

buildVariant({
  mode: "monoblock",
  zipPath: posZipPath,
  setupExePath: posSetupExePath,
  appTitle: "Бобочон POS — Моноблок",
  shortcutName: "Бобочон POS",
  flagArg: "--monoblock",
  installFolderName: "BobojonPOS",
  readmeLines: [
    "Бобочон POS — Программа для кассового Моноблока (2 экрана, Windows x64)",
    "=======================================================================",
    "",
    "1) Запустите Bobojon.exe.",
    "2) Программа откроется на весь экран; второй экран покупателя откроется автоматически.",
    "3) Чтобы поменять экраны кассира и покупателя местами — нажмите F8 или кнопку «Поменять экраны (F8)».",
    "4) Моноблок автоматически подключается через интернет к серверу на ноутбуке владельца!",
    "",
  ],
});
