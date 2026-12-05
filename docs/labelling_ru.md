# Разметка точек: форма вместо Excel

## Что открыть
- **Google Earth Pro**: Файл → Открыть → свой KML (`batch3_A.kml` и т. п.), включить историю снимков (часы). Жёлтый квадрат вокруг точки — блок 30 × 30 м.
- **`label_form.html`**: двойной щелчок, откроется в Chrome или Edge. Интернет не нужен. Окно формы можно сузить до половины экрана рядом с Google Earth.
- Приложение Archa и карта потерь закрыты.

## Шаги
1. В форме напишите имя (можно по-русски, форма сама переведёт в латиницу: «Азамат» → `azamat`). Перетащите в форму свой CSV и KML. Enter.
2. На экране одна точка. Найдите метку с этим номером в Google Earth (или «Копировать» и вставьте в поиск). Кнопки Wayback и Google Maps открывают место во втором окне.
3. Ответ: **Y** да, **N** нет, **U** неясно.
4. Даты снимков: **F**, потом Tab. «До» всегда; при «да» ещё «первый снимок без деревьев» и причина (1–5). `loss_year` и `imagery_dates` форма составит сама.
5. Кроны Q W E R, уверенность A S D, где смотрели G V B, комментарий T. Всё подписано на экране, **?** — все клавиши.
6. **Enter** — следующая точка. Красная строка внизу: чего не хватает. Жёлтая: прочитайте правило и нажмите Enter ещё раз, если уверены.
7. В конце «Скачать CSV» (или Ctrl+S). Файл `labels_<имя>_<лист>.csv` в «Загрузках» отправьте **тимлиду** в общий чат файлом. Потом придёт лист второго чтения `second_pass_<имя>.csv` и `.kml`: так же, тем же именем.

Работа сохраняется в браузере после каждого поля: закрыли вкладку — откройте форму снова, она продолжит с той же точки. «Назад» или PageUp — исправить прошлую точку, **L** — список с тем, что не заполнено.

## Три главных правила (из протокола, как есть)
- 3. «Идём по списку сверху вниз, не выбирая „лёгкие“. Если не успели, останавливаемся там, где остановились.»
- 5. «`loss_2018_2025 = yes`: на снимке „до“ кроны закрывают блок 30 × 30 м хотя бы наполовину, на снимке „после“ их нет хотя бы на половине блока.»
- 7. «`unclear`: деревья стоят на последнем снимке, но он старше июля 2024 года; либо тень, облако, сдвиг кадров.»

## Сколько времени
Около 2 минут на точку. Трое (`batch3_A/B/C`, 35–36 точек): ≈ 1 ч 15 мин. Двое (`batch2_A/B`, 51): ≈ 1 ч 45 мин. Плюс 20–30 минут на второе чтение. Один человек на все 82: ≈ 2 ч 45 мин.

## Если людей меньше
- **Двое**: `batch2_A` и `batch2_B` (по 51, 20 общих).
- **Один**: перетащите в форму сразу `batch2_A.csv`, `batch2_B.csv` и оба KML. Получится 82 точки: сначала все точки A в их порядке, потом 31 точка B, которых нет в A. Один файл `labels_<имя>_batch2_A_B.csv`. Если второй не пришёл после того, как вы начали `batch2_A`: перетащите `batch2_B.csv` и `.kml` в форму прямо во время работы, она добавит недостающие точки в конец.
- Что говорит план (`docs/scoring_plan.md`, поправка 8): «A "yes" that got no second reading by the time of scoring is counted and reported as "single label". "No" needs no second reading.» Себя второй раз читать нельзя: второе чтение делает «a second person». Не успели всё — правило 3 выше; подсчёт пишет: «a partly labelled random sample is a random sample only if the points were labelled in the order of the list».

## Если форма сломалась
Работайте как раньше: свой CSV в Excel, 13 столбцов по правилам, сохранить как CSV. Подсчёт читает и Excel (`;`, cp1251, «да/нет»). Что уже сделано в форме, не пропало: откройте её в том же браузере и нажмите «Скачать CSV».

---

## Для разработчика

Файлы формы: первый проход `labels_<имя>_batch3_A.csv` (или `_batch2_A.csv`, один человек `_batch2_A_B.csv`), второе чтение `labels_<имя>_second_pass_<имя>.csv`. Заголовок, порядок строк и UTF-8 с BOM как у листа; `labeler` = то же имя латиницей. `morning_update.py --dir` берёт имя человека из этих имён файлов (проверено), переименовывать не нужно. Все присланные файлы в одну папку `D:\Hackathon\UzSpace\MORNING_SHEETS\`.

```powershell
cd D:\Hackathon\UzSpace\archa
# первый проход: проверка листов и списки второго чтения в ..\FABLE_REVIEW\labelling_kit\out\second_pass\ (STOP - это нормально)
python tools\morning_update.py --dir D:\Hackathon\UzSpace\MORNING_SHEETS
# раздать second_pass_<имя>.csv + .kml; когда вернутся labels_<имя>_second_pass_<имя>.csv, положить в ту же папку и ещё раз:
python tools\morning_update.py --dir D:\Hackathon\UzSpace\MORNING_SHEETS
# второе чтение не успели: непрочитанные "yes" считаются как single label
python tools\morning_update.py --dir D:\Hackathon\UzSpace\MORNING_SHEETS --final
```

То же без обёртки, командами набора (`README_KIT.md`, шаги 3–4); `имя=путь`, чтобы у человека было одно имя в обоих проходах:

```powershell
python tools\tally_blind_batch.py . ..\FABLE_REVIEW\labelling_kit\out asad=D:\Hackathon\UzSpace\MORNING_SHEETS\labels_asad_batch3_A.csv azamat=D:\Hackathon\UzSpace\MORNING_SHEETS\labels_azamat_batch3_B.csv imran=D:\Hackathon\UzSpace\MORNING_SHEETS\labels_imran_batch3_C.csv --second-pass
python tools\tally_blind_batch.py . ..\FABLE_REVIEW\labelling_kit\out asad=D:\Hackathon\UzSpace\MORNING_SHEETS\labels_asad_batch3_A.csv azamat=D:\Hackathon\UzSpace\MORNING_SHEETS\labels_azamat_batch3_B.csv imran=D:\Hackathon\UzSpace\MORNING_SHEETS\labels_imran_batch3_C.csv asad=D:\Hackathon\UzSpace\MORNING_SHEETS\labels_asad_second_pass_asad.csv azamat=D:\Hackathon\UzSpace\MORNING_SHEETS\labels_azamat_second_pass_azamat.csv imran=D:\Hackathon\UzSpace\MORNING_SHEETS\labels_imran_second_pass_imran.csv
```

Заметки:
- С листами `batch2_*` шаг 1 `morning_update.py` печатает WARN «part B, N points without an answer» и «answers for points of another part»: он сверяет только с делением на троих (`split3`). Это не ошибка, подсчёт идёт по номерам R.
- Один человек: `--second-pass` не находит второго читателя, `morning_update.py` сразу идёт к итогу без STOP. Все «yes» будут «single label», согласия двух людей (kappa) не будет.
- `make_blind_batch.py` лист на одного не пишет: деления зашиты (`for k in (2, 3)`, `SHARED` только для 2 и 3), а повторный запуск перезаписал бы `out\`. Он и не нужен: форма собирает `batch2_A` + остаток `batch2_B` — те же 82 точки и те же номера R, ни один файл набора не меняется.
- Точки без метки человека внутри v3 `archa score` возьмёт из меток ИИ, и `morning_update.py` напишет PROBLEM «preliminary». Поэтому при двух людях лучше `batch2`, чем `batch3` без третьего.
