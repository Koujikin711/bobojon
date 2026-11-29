/**
 * Собирает два отдельных Windows-пакета (.ZIP с `"asar": false` + .CMD с CRLF):
 * 1) Ноутбук владельца (Windows Desktop + кнопка «Сделать сервером» у директора + фоновый сервер):
 *    - public/downloads/Bobojon-Windows-Laptop-win64.zip
 *    - public/downloads/Bobojon-Laptop.cmd и Install-Bobojon-Windows.cmd (с CRLF!)
 * 2) Моноблок POS (Двухэкранный кассовый терминал по образцу Kabir POS, без кнопки «Сделать сервером»):
 *    - public/downloads/Bobojon-POS-Terminal-win64.zip
 *    - public/downloads/Bobojon-POS.cmd и Install-Bobojon-POS.cmd (с CRLF!)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const release = path.join(root, "release");
const outDir = path.join(root, "public", "downloads");
const distOutDir = path.join(root, "dist", "downloads");

const laptopZipPath = path.join(outDir, "Bobojon-Windows-Laptop-win64.zip");
const posZipPath = path.join(outDir, "Bobojon-POS-Terminal-win64.zip");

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

function buildVariant({ mode, zipPath, cmdFile, cleanCmdName, readmeLines }) {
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

  fs.rmSync(zipPath, { force: true });
  const z = spawnSync("zip", ["-1", "-r", "-q", zipPath, "."], { cwd: stageDir, stdio: "inherit" });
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

buildVariant({
  mode: "monoblock",
  zipPath: posZipPath,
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
