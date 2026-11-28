# Agent: Бобочон

# AGENTS.md — Касса / склад / бухгалтерия
POS ERP: Electron-only, Dexie, LAN sync :3851.
Run: npm run desktop:dev
Rules: core in src/core, Russian UI, desktop-only, currency TJS (сомони).
Roles: seller, warehouse, accountant, director.

## Переезд Amvera, ночь 11–12 октября 2026

Москва *.amvera.io не отвечает. Новый хост: https://bobojon-koujikin.mia0.amvera.tech.

Регион Miami mia_0. Команду `amvera region select` не запускать. Qatrai-Hayot в Warsaw (waw_0) не трогали: это не часть переезда. api.msk0 не отвечает. Видимые регионы: mia0, msk1 (пустой), waw0. Региона msk_0 нет. Файлы учётных данных (значения не копировать): `~/.config/amvera-credentials` и `~/.config/amvera-mia-db.txt`.

SHA 5faaf9f. Код пушили раньше; пока проект был включён, сайт отвечал HTTP 200. Затем оставлен на 0 реплик. Базу за 9–10 октября не восстанавливали. Не включать, пока пользователь сам не попросит.
