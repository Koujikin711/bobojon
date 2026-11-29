import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
);

// Глобальная поддержка сенсорных экранов POS-моноблоков Windows (USB HID Touch / Pen / пальцевый ввод с микродрожанием):
// На многих сенсорных моноблоках лёгкое смещение пальца (3–25px) при касании или задержка между touchstart и touchend
// отменяет стандартный `click` в Chromium/Electron. Этот обработчик гарантирует мгновенный клик и фокус полей ввода.
if (typeof window !== "undefined") {
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let startTarget: EventTarget | null = null;
  let lastNativeClickTime = 0;

  window.addEventListener(
    "click",
    () => {
      lastNativeClickTime = Date.now();
    },
    { capture: true, passive: true },
  );

  window.addEventListener(
    "pointerdown",
    (e: PointerEvent) => {
      if (e.pointerType !== "touch" && e.pointerType !== "pen") return;
      startX = e.clientX;
      startY = e.clientY;
      startTime = Date.now();
      startTarget = e.target;
    },
    { capture: true, passive: true },
  );

  window.addEventListener(
    "pointerup",
    (e: PointerEvent) => {
      if (e.pointerType !== "touch" && e.pointerType !== "pen") return;
      const dt = Date.now() - startTime;
      const dx = Math.abs(e.clientX - startX);
      const dy = Math.abs(e.clientY - startY);
      if (dt > 700 || dx > 32 || dy > 32) return;

      const rawEl = (document.elementFromPoint(e.clientX, e.clientY) || e.target || startTarget) as HTMLElement | null;
      if (!rawEl) return;

      const inputEl = rawEl.closest("input, textarea, select") as
        | HTMLInputElement
        | HTMLTextAreaElement
        | HTMLSelectElement
        | null;
      if (inputEl && !inputEl.disabled) {
        inputEl.focus();
      }

      const clickable = rawEl.closest(
        'button, a, label, summary, [role="button"], .btn, .product-tile, tr.clickable',
      ) as HTMLElement | null;

      if (clickable) {
        const triggerTime = Date.now();
        setTimeout(() => {
          if (lastNativeClickTime < triggerTime - 10) {
            lastNativeClickTime = Date.now();
            clickable.click();
          }
        }, 35);
      }
    },
    { capture: true, passive: true },
  );
}

if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => regs.forEach((r) => r.update()))
    .catch(() => undefined);

  if (import.meta.env.PROD) {
    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register("./sw.js")
        .then((reg) => reg.update())
        .catch(() => undefined);
    });
  }
}
