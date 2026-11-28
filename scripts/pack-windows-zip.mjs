/**
 * Собирает:
 * - public/downloads/Bobojon-POS-Terminal-win64.zip (как Kabir-POS-Terminal-win64.zip — файлы в корне + Install-Bobojon-POS.cmd)
 * - public/downloads/Bobojon-Windows.zip (симлинк/копия для совместимости)
 * - public/downloads/Install-Bobojon-POS.cmd (автономный 1-клик установщик)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const release = path.join(root, "release");
const outDir = path.join(root, "public", "downloads");
const staging = path.join(release, "bobojon-pos-stage");
const posZipPath = path.join(outDir, "Bobojon-POS-Terminal-win64.zip");
const winZipPath = path.join(outDir, "Bobojon-Windows.zip");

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
fs.copyFileSync(
  path.join(root, "desktop", "Install-Bobojon-POS.cmd"),
  path.join(outDir, "Install-Bobojon-POS.cmd"),
);
fs.copyFileSync(
  path.join(root, "desktop", "Install-Bobojon.cmd"),
  path.join(outDir, "Install-Bobojon.cmd"),
);

const unpacked = findUnpacked();
if (!unpacked) {
  console.error("Нет win-unpacked. Сначала запустите: npm run desktop:win");
  process.exit(1);
}

fs.rmSync(staging, { recursive: true, force: true });
fs.mkdirSync(staging, { recursive: true });
spawnSync("cp", ["-a", `${unpacked}/.`, staging], { stdio: "inherit" });
fs.copyFileSync(path.join(root, "desktop", "Install-Bobojon-POS.cmd"), path.join(staging, "Install-Bobojon-POS.cmd"));
fs.copyFileSync(path.join(root, "desktop", "Install-Bobojon.cmd"), path.join(staging, "Install-Bobojon.cmd"));
fs.writeFileSync(
  path.join(staging, "ПРОЧИТАЙ-МЕНЯ.txt"),
  [
    "Бобочон POS — Программа для моноблока Windows (x64)",
    "===================================================",
    "",
    "1) Запустите Install-Bobojon-POS.cmd (или Bobojon.exe).",
    "2) На Рабочем столе и в меню «Пуск» появится ярлык «Бобочон POS».",
    "3) Программа откроется на весь экран; если к моноблоку подключён второй экран покупателя — он откроется автоматически.",
    "4) Чтобы поменять экраны кассира и покупателя местами — нажмите F8 или кнопку «Поменять экраны (F8)».",
    "5) Нажмите кнопку «Сделать сервером» в левом меню, в кассе или в Настройках — моноблок станет сервером магазина,",
    "   сохранит все данные с облака Amvera и автоматически переключит все Android-телефоны на этот моноблок!",
    "",
  ].join("\r\n"),
  "utf8",
);

fs.rmSync(posZipPath, { force: true });
fs.rmSync(winZipPath, { force: true });

const z = spawnSync("zip", ["-r", "-q", posZipPath, "."], { cwd: staging, stdio: "inherit" });
if (z.status !== 0) {
  console.error("Ошибка упаковки zip");
  process.exit(1);
}
fs.rmSync(staging, { recursive: true, force: true });
console.log("Успешно собрано:", posZipPath, `${(fs.statSync(posZipPath).size / 1024 / 1024).toFixed(1)} MB`);
