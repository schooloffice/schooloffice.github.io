# Контекст і правила для агента

Перед змінами прочитай:

1. `PROJECT_DIRECTION.md` — продуктова мета, незмінні рішення, матриця редакторів, ризики й дорожня карта.
2. `README.md` — карта репозиторію та команди перевірки.
3. `ARCHITECTURE.md` — межі shared і service layers.
4. `UI_INTEGRATION_GUIDE.md` — технічний контракт shared shell.
5. Локальні `UI_STANDARD.md` та `UI_MIGRATION_TO_STANDARD.md` редактора, який змінюється.

## Продуктові правила

- Це локальний офлайн-пакет редакторів для шкільної інформатики.
- Не додавати вправи, акаунти, cloud storage або collaboration.
- Не переписувати пакет на великий сторонній SDK без окремого пілота й рішення.
- Зберігати власний UI і shared shell.
- Спершу шукати готове: відкриту бібліотеку, можливість браузера або код у репозиторії. У звіті писати, що знайдено й чому взято чи ні.
- Основна адреса — `plus.itnauka.org`, `schooloffice.github.io` — друга. Чернетки браузера в кожної свої.
- Розвивати редактори через типові учнівські сценарії, надійність і сумісність файлів.

Де спинилися роботи й що взяти далі — `SCHOOL_READINESS_PLAN.md`, розділ «Поточний стан», і `COMPETITOR_GAP_ANALYSIS.md`, розділ 7.

## Технічні правила

- Стандартні команди проводити через `OfficeShell.registerCommands` / `OfficeShell.runCommand`.
- File picker проводити через `OfficeShell.openFilePicker`; відкриття й збереження проєкту — через `OfficeShell.openFile` і `OfficeShell.saveFile`. Після кожної заміни документа викликати `OfficeShell.fileOpened`, інакше Ctrl+S затре попередній файл.
- Не вставляти недовірені project/file дані через `innerHTML` без валідації та escaping.
- Для імпорту додавати schema validation, ліміти й негативні тести.
- Нову залежність додавати лише після перевірки ліцензії, офлайн-роботи, bundle size і плану підтримки.
- Новий runtime-файл додавати до `sw.js` і тестового контракту. Після зміни файлів прекешу запускати `tests/update-cache-version.ps1`.
- Не робити механічне дроблення модулів без чіткої доменної межі.

## Обов'язкова перевірка

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests\run-tests.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests\run-browser-smoke.ps1 -Parallel 4
git diff --check
```

Якщо стратегія або архітектурні правила суперечать одне одному, спочатку онови активне джерело правди або попроси продуктове рішення.
