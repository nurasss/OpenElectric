export type Lang = 'ru' | 'kk' | 'en';
export const LANGS: Record<Lang, string> = { ru: 'Русский', kk: 'Қазақша', en: 'English' };
const LOCALE: Record<Lang, string> = { ru: 'ru-RU', kk: 'kk-KZ', en: 'en-GB' };

/** ключ | русский | қазақша | English */
const TABLE = `
app.sub|Электрические схемы и кабельные журналы|Электр сұлбалары және кабель журналдары|Electrical schematics and cable schedules
skip|К рабочей области|Жұмыс аймағына өту|Skip to workspace
lang|Язык|Тіл|Language
new|Новый проект|Жаңа жоба|New project
demo|Контрольный пример|Бақылау мысалы|Sample project
open|Открыть|Ашу|Open
save|Сохранить|Сақтау|Save
undo|Отменить|Болдырмау|Undo
redo|Вернуть|Қайтару|Redo
projects|Проекты|Жобалар|Projects
delete|Удалить|Жою|Delete
cancel|Отмена|Бас тарту|Cancel
close|Закрыть|Жабу|Close
apply|Применить|Қолдану|Apply
add|Добавить|Қосу|Add
name|Название|Атауы|Name
search|Поиск|Іздеу|Search
more|Показать ещё|Тағы көрсету|Show more
none|Нет|Жоқ|None
reason|Причина|Себебі|Reason
view.scheme|Схема|Сұлба|Schematic
view.plan|План|Жоспар|Plan
view.reports|Ведомости|Тізімдемелер|Reports
view.library|Библиотека|Кітапхана|Library
view.releases|Выпуски|Шығарылымдар|Releases
view.exchange|Обмен|Алмасу|Exchange
view.server|Сервер|Сервер|Server
tree|Объекты проекта|Жоба объектілері|Project objects
props|Свойства|Қасиеттер|Properties
diag|Диагностика|Диагностика|Diagnostics
canvas|Лист схемы. Стрелки двигают выбранный символ, R поворачивает, Delete удаляет.|Сұлба парағы. Бағыттауыштар таңбаны жылжытады, R бұрады, Delete жояды.|Schematic sheet. Arrow keys move the selected symbol, R rotates, Delete removes.
sheet|Лист|Парақ|Sheet
sheets|Листы|Парақтар|Sheets
devices|Устройства|Құрылғылар|Devices
cables|Кабели|Кабельдер|Cables
nets|Цепи|Тізбектер|Nets
ports|Межлистовые порты|Парақаралық порттар|Off-sheet ports
addSheet|Добавить лист|Парақ қосу|Add sheet
title|Заголовок|Тақырып|Title
tool|Инструмент|Құрал|Tool
tool.select|Выбор|Таңдау|Select
tool.wire|Провод|Сым|Wire
tool.junction|Узел|Түйін|Junction
tool.port|Порт|Порт|Port
tool.place|Символ|Таңба|Symbol
catalog|Каталог символов|Таңбалар каталогы|Symbol catalogue
hint.wire|Щёлкните вывод или порт, затем точки трассы и второй вывод. Enter завершает свободный конец, Esc отменяет.|Шықпаны не портты, содан кейін трасса нүктелерін және екінші шықпаны басыңыз. Enter бос ұшты аяқтайды, Esc болдырмайды.|Click a pin or port, then route points and the second pin. Enter ends free, Esc cancels.
hint.junction|Щёлкните отмеченное пересечение, чтобы соединить провода узлом.|Сымдарды түйінмен қосу үшін белгіленген қиылысты басыңыз.|Click a marked crossing to join the wires.
hint.port|Щёлкните место порта на листе.|Парақта порт орнын басыңыз.|Click where the port should go.
hint.place|Щёлкните место символа или нажмите Enter для центра листа.|Таңба орнын басыңыз немесе парақ ортасы үшін Enter басыңыз.|Click where the symbol should go, or press Enter for the sheet centre.
empty.title|Начните с первого устройства|Бірінші құрылғыдан бастаңыз|Start with the first device
empty.text|Выберите реле в каталоге и поставьте катушку на лист. Контакты разместите на других листах из свойств устройства.|Каталогтан релені таңдап, катушканы параққа қойыңыз. Контактілерді құрылғы қасиеттерінен басқа парақтарға орналастырыңыз.|Pick a relay in the catalogue and place its coil. Place its contacts on other sheets from the device properties.
empty.select|Выберите объект на листе или в списке.|Парақтан не тізімнен объектіні таңдаңыз.|Select an object on the sheet or in the list.
tag|Обозначение|Белгілеме|Designation
tagLocked|Номер закреплён вручную|Нөмір қолмен бекітілген|Number is locked manually
unlock|Открепить номер|Нөмірді босату|Unlock number
renumber|Перенумеровать|Қайта нөмірлеу|Renumber
article|Артикул|Артикул|Article
category|Категория|Санат|Category
position|Положение, мм|Орны, мм|Position, mm
rotate|Повернуть|Бұру|Rotate
pins|Выводы|Шықпалар|Pins
pin|Вывод|Шықпа|Pin
net|Цепь|Тізбек|Net
connectTo|Подключить к|Мынаған қосу|Connect to
connect|Подключить|Қосу|Connect
unused|Не используется|Қолданылмайды|Not used
free|Свободен|Бос|Open
core|Жила|Өзек|Core
assign|Назначить жилу|Өзекті тағайындау|Assign core
release|Освободить|Босату|Release
views|Представления|Көріністер|Views
goto|Перейти|Өту|Go to
gotoMain|К катушке|Катушкаға|Go to coil
placeHere|Поставить на текущий лист|Ағымдағы параққа қою|Place on current sheet
replaceSymbol|Заменить символ|Таңбаны ауыстыру|Replace symbol
mapPin|Куда перенести вывод|Шықпаны қайда көшіру|Map pin to
disconnect|Отключить|Ажырату|Disconnect
removeSymbol|Удалить символ|Таңбаны жою|Remove symbol
removeDevice|Удалить устройство|Құрылғыны жою|Remove device
crossings|Пересечения без узла|Түйінсіз қиылыстар|Crossings without a junction
join|Соединить узлом|Түйінмен қосу|Join
label|Метка|Белгі|Label
peer|Парный порт|Жұп порт|Paired port
pair|Связать|Байланыстыру|Pair
wire|Провод|Сым|Wire
junction|Узел|Түйін|Junction
port|Порт|Порт|Port
cable|Кабель|Кабель|Cable
addCable|Добавить кабель|Кабель қосу|Add cable
from|Откуда|Қайдан|From
to|Куда|Қайда|To
reserve|Резерв жил|Өзек қоры|Spare cores
cores|Жилы|Өзектер|Cores
allowance|Запас, %|Қор, %|Allowance, %
route|Длина трассы, м|Трасса ұзындығы, м|Route length, m
route.review|требует пересмотра|қайта қарау қажет|needs review
route.recalc|Пересмотреть|Қайта қарау|Review
purchase|Закупочная длина, м|Сатып алу ұзындығы, м|Purchase length, m
purchase.set|Закрепить вручную|Қолмен бекіту|Set manually
purchase.accept|Принять расчётную|Есептікті қабылдау|Accept calculated
origin.manual|вручную|қолмен|manual
origin.accepted|принята расчётная|есептік қабылданды|calculated, accepted
diag.ok|Ошибок не найдено|Қате табылмады|No issues found
critical|Критично|Сыни|Critical
warning|Внимание|Назар аударыңыз|Warning
col.article|Артикул|Артикул|Article
col.name|Наименование|Атауы|Name
col.category|Категория|Санат|Category
col.qty|Количество|Саны|Quantity
col.unit|Ед.|Өлш.|Unit
col.tags|Обозначения|Белгілемелер|Designations
col.net|Цепь|Тізбек|Net
col.pins|Выводы|Шықпалар|Pins
col.device|Устройство|Құрылғы|Device
col.pin|Вывод|Шықпа|Pin
col.sheet|Лист|Парақ|Sheet
col.cable|Кабель|Кабель|Cable
col.core|Жила|Өзек|Core
col.libraryRev|Рев. библиотеки|Кітапхана рев.|Library rev.
col.from|Откуда|Қайдан|From
col.to|Куда|Қайда|To
col.color|Цвет|Түсі|Colour
col.route|Трасса, м|Трасса, м|Route, m
col.purchase|Закупка, м|Сатып алу, м|Purchase, m
col.origin|Происхождение|Шығу тегі|Origin
col.reserve|Резерв|Қор|Spare
mm|мм|мм|mm
unit.m|м|м|m
unit.pcs|шт.|дана|pcs
cable.reserve|резерв|қор|spare
report.bom|Ведомость по устройствам|Құрылғылар тізімдемесі|Bill of materials
report.nets|Список сетей|Тізбектер тізімі|Net list
report.pins|Матрица выводов|Шықпалар матрицасы|Pin matrix
report.cables|Кабельный журнал|Кабель журналы|Cable schedule
export.csv|Скачать CSV|CSV жүктеу|Download CSV
export.pdf|Скачать PDF|PDF жүктеу|Download PDF
export.json|Скачать граф JSON|JSON графын жүктеу|Download graph JSON
export.pkg|Скачать пакет проекта|Жоба пакетін жүктеу|Download project package
export.folder|Сохранить в папку|Қалтаға сақтау|Save to folder
import.pkg|Открыть файл проекта|Жоба файлын ашу|Open project file
import.folder|Открыть папку|Қалтаны ашу|Open folder
draftStamp|черновик|жоба нұсқасы|draft
rev|Ревизия|Ревизия|Revision
state.draft|Черновик|Жоба нұсқасы|Draft
state.review|На проверке|Тексеруде|In review
state.approved|Утверждён|Бекітілген|Approved
state.published|Опубликован|Жарияланған|Published
state.archived|Архив|Мұрағат|Archived
act.submit|Отправить на проверку|Тексеруге жіберу|Submit for review
act.approve|Утвердить|Бекіту|Approve
act.reject|Отклонить|Қайтару|Reject
act.publish|Опубликовать|Жариялау|Publish
act.withdraw|Отозвать|Қайтарып алу|Withdraw
act.archive|В архив|Мұрағатқа|Archive
rel.create|Создать выпуск из ревизии|Ревизиядан шығарылым жасау|Create release from revision
rel.local|Решения на этом компьютере записываются от имени локального пользователя.|Бұл компьютердегі шешімдер жергілікті пайдаланушы атынан жазылады.|Decisions on this computer are recorded as the local user.
compare|Сравнить с текущей|Ағымдағымен салыстыру|Compare with current
diff.changes|Изменения|Өзгерістер|Changes
diff.impact|Последствия|Салдары|Consequences
diff.none|Различий нет|Айырмашылық жоқ|No differences
before|Было|Бұрын|Before
after|Станет|Кейін|After
object|Объект|Объект|Object
property|Свойство|Қасиет|Property
stage.nets|Цепи|Тізбектер|Nets
stage.bom|Ведомость|Тізімдеме|Bill of materials
stage.cables|Кабели (трасса / закупка)|Кабельдер (трасса / сатып алу)|Cables (route / purchase)
stage.placement|Размещение|Орналасу|Placement
kind.added|добавлен|қосылды|added
kind.removed|удалён|жойылды|removed
kind.changed|изменён|өзгерді|changed
plan.empty|Подложки нет. Откройте DXF или примите план из OpenCad в разделе «Обмен».|Астар жоқ. DXF ашыңыз немесе «Алмасу» бөлімінде OpenCad жоспарын қабылдаңыз.|No underlay. Open a DXF, or accept an OpenCad plan under Exchange.
plan.dxf|Открыть DXF|DXF ашу|Open DXF
plan.export|Сохранить DXF|DXF сақтау|Save DXF
plan.canvas|План этажа. Точное размещение задаётся полями ниже.|Қабат жоспары. Нақты орналасу төмендегі өрістерде беріледі.|Floor plan. Exact placement is set in the fields below.
plan.transform|Трансформация, версия|Түрлендіру, нұсқа|Transform, version
plan.scale|Масштаб|Масштаб|Scale
plan.rot|Поворот, °|Бұрылу, °|Rotation, °
plan.dx|Сдвиг X, мм|X ығысуы, мм|Shift X, mm
plan.dy|Сдвиг Y, мм|Y ығысуы, мм|Shift Y, mm
plan.elev|Уровень этажа, мм|Қабат деңгейі, мм|Floor level, mm
plan.place|Точка подключения|Қосылу нүктесі|Connection point
plan.pick|Щёлкните точку на плане|Жоспардағы нүктені басыңыз|Click a point on the plan
plan.height|Высота, мм|Биіктігі, мм|Height, mm
plan.access|Зона доступа, мм|Қолжетімділік аймағы, мм|Access zone, mm
plan.moved|Сместившиеся устройства|Ығысқан құрылғылар|Shifted devices
plan.clash|Проверить пересечения со стенами|Қабырғалармен қиылысты тексеру|Check wall clashes
plan.assumed|В DXF не указаны единицы, приняты миллиметры.|DXF-те өлшем бірлігі жоқ, миллиметр қабылданды.|The DXF has no units; millimetres assumed.
plan.losses|Не перенесено|Көшірілмеді|Not imported
impact.title|Проверка влияния|Әсерін тексеру|Impact review
impact.none|Размещённые устройства и длины не меняются.|Орналасқан құрылғылар мен ұзындықтар өзгермейді.|Placed devices and lengths do not change.
impact.keep|Закупочная длина и заказ не изменятся.|Сатып алу ұзындығы мен тапсырыс өзгермейді.|Purchase length and the order stay unchanged.
dec.accept|Принять в черновик|Жоба нұсқасына қабылдау|Accept into draft
dec.postpone|Отложить|Кейінге қалдыру|Postpone
dec.pin|Закрепить прошлую версию|Алдыңғы нұсқаны бекіту|Keep previous version
ex.out|Исходящие|Шығыс|Outgoing
ex.in|Входящие|Кіріс|Incoming
ex.file|Сформировать файл|Файл жасау|Create file
ex.send|Отправить|Жіберу|Send
ex.open|Открыть пакет обмена|Алмасу пакетін ашу|Open exchange file
ex.needRelease|Нужен опубликованный выпуск|Жарияланған шығарылым қажет|A published release is required
ex.links|Связи с источниками|Дереккөздермен байланыстар|Source links
ex.quarantine|Сохранено для диагностики|Диагностика үшін сақталды|Kept for diagnostics
ex.replay|Этот пакет уже принят, повтор ничего не меняет.|Бұл пакет қабылданған, қайталау ештеңені өзгертпейді.|This package was already accepted; repeating it changes nothing.
type.binding|Привязка|Байланыстыру|Binding
type.projection|Проекция|Проекция|Projection
type.release|Выпуск|Шығарылым|Release
type.request|Заявка|Өтінім|Request
link.current|Актуальна|Өзекті|Current
link.stale|Устарела|Ескірген|Stale
link.broken|Источник недоступен|Дереккөз қолжетімсіз|Source unavailable
link.pinned|Закреплена|Бекітілген|Pinned
link.detached|Отделена|Бөлінген|Detached
link.restore|Восстановить|Қалпына келтіру|Restore
link.map|Сопоставить вручную|Қолмен сәйкестендіру|Map manually
link.detach|Отделить копию|Көшірмені бөлу|Detach copy
link.break|Отметить недоступным|Қолжетімсіз деп белгілеу|Mark unavailable
values|Расчётные величины|Есептік шамалар|Design values
remarks|Замечания|Ескертулер|Remarks
remark.clash|пересекает стену|қабырғамен қиылысады|intersects a wall
remark.was|Было|Бұрын|Was
remark.now|Сейчас|Қазір|Now
remark.close|Закрыть замечание|Ескертуді жабу|Close remark
remark.view|Прежний ракурс|Бұрынғы көрініс|Original view
srv.url|Адрес сервера|Сервер мекенжайы|Server address
srv.login|Логин|Логин|Login
srv.password|Пароль|Құпиясөз|Password
srv.signIn|Войти|Кіру|Sign in
srv.signOut|Выйти|Шығу|Sign out
srv.offline|Работа без сервера доступна полностью. Вход нужен только для совместных версий.|Серверсіз толық жұмыс істеуге болады. Кіру тек ортақ нұсқалар үшін қажет.|Everything works without a server. Sign in only for shared versions.
srv.queue|Очередь отправки|Жіберу кезегі|Send queue
srv.queueEmpty|Очередь пуста|Кезек бос|Queue is empty
srv.connect|Отправлять ревизии на сервер|Ревизияларды серверге жіберу|Send revisions to the server
srv.create|Создать проект на сервере|Серверде жоба жасау|Create project on server
srv.remote|Документы на сервере|Сервердегі құжаттар|Documents on the server
srv.fetch|Загрузить|Жүктеп алу|Download
srv.retry|Повторить|Қайталау|Retry
srv.conflict|Конфликт версий|Нұсқалар қайшылығы|Version conflict
srv.conflictText|На сервере другая версия. Ваши правки сохранены.|Серверде басқа нұсқа бар. Түзетулеріңіз сақталған.|The server has a different version. Your edits are kept.
srv.mine|Моё|Менікі|Mine
srv.theirs|Серверное|Сервердегі|Server
srv.merge|Объединить|Біріктіру|Merge
srv.copy|Сохранить копией|Көшірме етіп сақтау|Save as copy
srv.roles|Роли|Рөлдер|Roles
srv.pending|ожидает|күтуде|pending
srv.stopped|остановлено|тоқтатылды|stopped
srv.states|Состояния на сервере|Сервердегі күйлер|Server states
team.remark|Текст замечания|Ескерту мәтіні|Remark text
team.members|Участники|Қатысушылар|Members
team.edit|Изменить|Өзгерту|Edit
team.export|Экспорт разрешён|Экспортқа рұқсат бар|Export allowed
team.audit|Журнал действий|Әрекеттер журналы|Audit log
team.time|Время|Уақыты|Time
team.actor|Участник|Қатысушы|Actor
team.action|Действие|Әрекет|Action
team.outcome|Итог|Нәтиже|Outcome
journal|Журнал проекта|Жоба журналы|Project journal
role.reader|Читатель|Оқырман|Reader
role.commenter|Комментатор|Пікір беруші|Commenter
role.editor|Редактор|Редактор|Editor
role.reviewer|Проверяющий|Тексеруші|Reviewer
role.publisher|Издатель|Жариялаушы|Publisher
role.admin|Администратор|Әкімші|Administrator
role.auditor|Аудитор|Аудитор|Auditor
lib.author|Автор|Автор|Author
lib.graphics|Графика (JSON)|Графика (JSON)|Graphics (JSON)
lib.purpose|Назначение|Мақсаты|Purpose
lib.required|Обязательный|Міндетті|Required
lib.addPin|Добавить вывод|Шықпа қосу|Add pin
lib.save|Сохранить новую ревизию|Жаңа ревизияны сақтау|Save new revision
lib.id|Код символа|Таңба коды|Symbol code
lib.new|Новый символ|Жаңа таңба|New symbol
lib.pinned|Ревизия библиотеки, закреплённая в проекте|Жобада бекітілген кітапхана ревизиясы|Library revision pinned in the project
lib.template|Профиль обозначений|Белгілеу профилі|Designation profile
st.saved|Сохранено, ревизия|Сақталды, ревизия|Saved, revision
st.auto|Автосохранено, не выпущено ревизией|Автосақталды, ревизия шығарылмаған|Autosaved, not yet a revision
st.dirty|Есть несохранённые правки|Сақталмаған түзетулер бар|Unsaved edits
st.failed|Запись не удалась. Последняя целая ревизия сохранена|Жазу сәтсіз. Соңғы бүтін ревизия сақталған|Write failed. The last complete revision is kept
st.memory|Хранилище браузера недоступно: скачайте пакет, чтобы не потерять работу|Браузер қоймасы қолжетімсіз: жұмысты жоғалтпау үшін пакетті жүктеп алыңыз|Browser storage unavailable: download a package to keep your work
st.recovered|Восстановлена несохранённая работа|Сақталмаған жұмыс қалпына келтірілді|Unsaved work was recovered
st.units|Единицы: мм на листе, м для длин|Бірліктер: парақта мм, ұзындықта м|Units: mm on sheet, m for lengths
st.tasks|Задачи|Тапсырмалар|Tasks
st.zoom|Масштаб|Масштаб|Zoom
imported|Файл открыт|Файл ашылды|File opened
migrated|Файл прежней версии преобразован|Алдыңғы нұсқадағы файл түрлендірілді|Older file version converted
deleteAsk|Удалить проект с этого компьютера? Все его ревизии и выпуски будут стёрты без возможности восстановления.|Жобаны осы компьютерден жою керек пе? Барлық ревизиялары мен шығарылымдары қайтарымсыз жойылады.|Delete the project from this computer? All its revisions and releases will be erased and cannot be recovered.
i.PIN_OPEN|{tag}: вывод {pin} свободен ({purpose})|{tag}: {pin} шықпасы бос ({purpose})|{tag}: pin {pin} is open ({purpose})
i.DUP_TAG|Повтор обозначения {tag}|{tag} белгілемесі қайталанады|Duplicate designation {tag}
i.PORT_UNPAIRED|Порт {label} не связан с парой|{label} порты жұппен байланыспаған|Port {label} has no pair
i.PORT_BROKEN|Порт {label}: парный порт удалён|{label} порты: жұп порт жойылған|Port {label}: the paired port was removed
i.PORT_NO_WIRE|К порту {label} не подведён провод|{label} портына сым жоқ|No wire at port {label}
i.PIN_UNRESOLVED|Вывод {pin} не найден в символе|{pin} шықпасы таңбада табылмады|Pin {pin} not found in the symbol
i.SYMBOL_UNRESOLVED|Символ {symbol} не найден|{symbol} таңбасы табылмады|Symbol {symbol} not found
i.WIRE_DANGLING|Свободный конец провода|Сымның бос ұшы|Loose wire end
i.WIRE_NO_PORT|Провод ведёт к удалённому порту|Сым жойылған портқа барады|Wire leads to a removed port
i.LIBRARY_REV|Проект требует библиотеку {want}, в файле {have}|Жобаға {want} кітапханасы керек, файлда {have}|Project needs library {want}, file has {have}
i.DEVICE_NO_SYMBOL|{tag}: нет ни одного представления|{tag}: бірде-бір көрінісі жоқ|{tag}: no view on any sheet
i.NO_ARTICLE|{tag}: не указан артикул|{tag}: артикулы көрсетілмеген|{tag}: no article
i.CORE_UNRESOLVED|Назначение жилы ссылается на удалённый объект|Өзек тағайындауы жойылған объектіге сілтейді|Core assignment refers to a removed object
i.CORE_BUSY|{cable}: жила {core} назначена дважды|{cable}: {core} өзегі екі рет тағайындалған|{cable}: core {core} assigned twice
i.PIN_HAS_CORE|К выводу {pin} назначены две жилы|{pin} шықпасына екі өзек тағайындалған|Two cores assigned to pin {pin}
i.CORE_NO_NET|{cable}: жила {core} подключена к выводу без цепи|{cable}: {core} өзегі тізбексіз шықпаға қосылған|{cable}: core {core} is on a pin without a net
i.LENGTH_REVIEW|{cable}: расчётная длина требует пересмотра|{cable}: есептік ұзындықты қайта қарау қажет|{cable}: calculated length needs review
i.NO_PURCHASE_LENGTH|{cable}: не задана закупочная длина|{cable}: сатып алу ұзындығы берілмеген|{cable}: no purchase length
i.LINK_STALE|Связь с {app} устарела|{app} байланысы ескірген|Link to {app} is stale
i.LINK_BROKEN|{app} недоступен, показан последний принятый снимок (рев. {rev})|{app} қолжетімсіз, соңғы қабылданған көшірме көрсетілген (рев. {rev})|{app} is unavailable; showing the last accepted snapshot (rev. {rev})
e.default|Команда не выполнена ({code}). Данные не изменены.|Команда орындалмады ({code}). Деректер өзгерген жоқ.|Command failed ({code}). Data is unchanged.
e.DUP_TAG|Обозначение {tag} уже занято. Выберите другой номер.|{tag} белгілемесі бос емес. Басқа нөмір таңдаңыз.|Designation {tag} is taken. Choose another number.
e.TAG_EMPTY|Введите обозначение.|Белгілемені енгізіңіз.|Enter a designation.
e.BAD_NUMBER|Введите число в допустимых пределах.|Рұқсат етілген шектегі санды енгізіңіз.|Enter a number in the allowed range.
e.PIN_MAPPING_REQUIRED|Сопоставьте потерянные выводы: {pins}.|Жоғалған шықпаларды сәйкестендіріңіз: {pins}.|Map the lost pins first: {pins}.
e.PIN_MAPPING_SHORT|Два вывода нельзя перенести на один: {pin}.|Екі шықпаны біреуіне көшіруге болмайды: {pin}.|Two pins cannot map to one: {pin}.
e.CORE_BUSY|Жила {core} кабеля {cable} уже занята. Сначала освободите её.|{cable} кабелінің {core} өзегі бос емес. Алдымен босатыңыз.|Core {core} of {cable} is in use. Release it first.
e.PIN_HAS_CORE|К выводу {pin} уже назначена жила.|{pin} шықпасына өзек тағайындалған.|Pin {pin} already has a core.
e.PORT_BUSY|Порт {label} уже связан с другой парой.|{label} порты басқа жұппен байланысқан.|Port {label} is already paired.
e.PORT_SELF|Порт нельзя связать с самим собой.|Портты өзімен байланыстыруға болмайды.|A port cannot be paired with itself.
e.PART_PLACED|Эта часть {tag} уже размещена.|{tag} бөлігі орналастырылған.|This part of {tag} is already placed.
e.LAST_SHEET|В проекте должен остаться хотя бы один лист.|Жобада кемінде бір парақ қалуы керек.|The project needs at least one sheet.
e.SHEET_NOT_EMPTY|Сначала удалите или перенесите объекты листа.|Алдымен парақ объектілерін жойыңыз.|Remove the objects on the sheet first.
e.JUNCTION_NEEDS_TWO|Здесь нет пересечения двух проводов.|Мұнда екі сымның қиылысы жоқ.|No two wires cross here.
e.JUNCTION_EXISTS|Узел уже установлен.|Түйін орнатылған.|A junction is already here.
e.WIRE_LOOP|Выберите другой вывод.|Басқа шықпаны таңдаңыз.|Choose a different pin.
e.LENGTH_REVIEW|Сначала пересмотрите расчётную длину {cable}.|Алдымен {cable} есептік ұзындығын қайта қараңыз.|Review the calculated length of {cable} first.
e.ROUTE_NO_POINTS|Для {cable} укажите оба устройства и их точки на плане.|{cable} үшін екі құрылғыны және олардың жоспардағы нүктелерін көрсетіңіз.|Set both devices of {cable} and their points on the plan.
e.CRITICAL_ERRORS|Утверждение запрещено: критических ошибок {count}. Откройте их из диагностики.|Бекітуге тыйым салынған: сыни қателер {count}. Оларды диагностикадан ашыңыз.|Approval is blocked: {count} critical errors. Open them from diagnostics.
e.REASON_REQUIRED|Укажите причину.|Себебін көрсетіңіз.|Enter a reason.
e.BAD_STATE|Состояние уже изменилось. Обновите список.|Күй өзгерген. Тізімді жаңартыңыз.|The state has changed. Refresh the list.
e.BAD_FIELD|Файл повреждён или неполон: {path}. Рабочая версия не изменена.|Файл бүлінген не толық емес: {path}. Жұмыс нұсқасы өзгерген жоқ.|The file is damaged or incomplete: {path}. Your working version is unchanged.
e.SCHEMA_UNSUPPORTED|Версия формата {version} не поддерживается. Обновите приложение.|{version} пішім нұсқасына қолдау жоқ. Қолданбаны жаңартыңыз.|Format version {version} is not supported. Update the application.
e.CHECKSUM|Контрольная сумма не совпала: {path}. Рабочая версия не изменена.|Бақылау қосындысы сәйкес келмеді: {path}. Жұмыс нұсқасы өзгерген жоқ.|Checksum mismatch: {path}. Your working version is unchanged.
e.PKG_DAMAGED|Пакет повреждён. Рабочая версия не изменена.|Пакет бүлінген. Жұмыс нұсқасы өзгерген жоқ.|The package is damaged. Your working version is unchanged.
e.PKG_PATH|В пакете недопустимый путь: {path}.|Пакетте рұқсат етілмеген жол: {path}.|The package has a forbidden path: {path}.
e.PKG_DUPLICATE|В пакете повторяется файл {path}.|Пакетте {path} файлы қайталанады.|The package repeats the file {path}.
e.PKG_MISSING|В пакете нет обязательного файла {path}.|Пакетте міндетті {path} файлы жоқ.|The package lacks the required file {path}.
e.PKG_UNLISTED|В пакете лишний файл {path}.|Пакетте артық {path} файлы бар.|The package has an unlisted file {path}.
e.RELEASE_CONFLICT|Выпуск ревизии {rev} в пакете отличается от сохранённого.|Пакеттегі {rev} ревизиясының шығарылымы сақталғаннан өзгеше.|Release of revision {rev} differs from the stored one.
e.FOLDER_NOT_EMPTY|В папке есть посторонние файлы. Выберите пустую папку или папку проекта.|Қалтада бөгде файлдар бар. Бос қалтаны не жоба қалтасын таңдаңыз.|The folder contains other files. Choose an empty folder or a project folder.
e.LIMIT|Превышен предел размера: {path}.|Өлшем шегінен асты: {path}.|Size limit exceeded: {path}.
e.TIMEOUT|Файл обрабатывался слишком долго и был остановлен.|Файл тым ұзақ өңделіп, тоқтатылды.|The file took too long and was stopped.
e.DXF_DAMAGED|DXF повреждён или обрывается. Прежняя подложка сохранена.|DXF бүлінген не үзілген. Бұрынғы астар сақталған.|The DXF is damaged or truncated. The previous underlay is kept.
e.DXF_BINARY|Двоичный DXF не поддерживается. Сохраните файл как текстовый DXF.|Екілік DXF қолдауы жоқ. Файлды мәтіндік DXF етіп сақтаңыз.|Binary DXF is not supported. Save it as text DXF.
e.UNIT_MISMATCH|Несовместимая единица {unit}. Проект не изменён.|{unit} бірлігі үйлесімсіз. Жоба өзгерген жоқ.|Incompatible unit {unit}. The project is unchanged.
e.PROFILE_UNKNOWN|Неизвестный профиль обмена. Пакет сохранён для диагностики и не применён.|Белгісіз алмасу профилі. Пакет диагностика үшін сақталды, қолданылмады.|Unknown exchange profile. The package is kept for diagnostics and not applied.
e.WRONG_PROJECT|Пакет относится к другому проекту.|Пакет басқа жобаға тиесілі.|The package belongs to another project.
e.LATE_REVISION|Пакет старше принятой ревизии.|Пакет қабылданған ревизиядан ескі.|The package is older than the accepted revision.
e.CROSSREF_BROKEN|Перекрёстная ссылка ведёт к несуществующему листу. Исправьте порты.|Айқас сілтеме жоқ параққа апарады. Порттарды түзетіңіз.|A cross-reference leads to a missing sheet. Fix the ports.
e.SYMBOL_INCOMPLETE|Заполните код, название, автора и хотя бы один вывод.|Кодын, атауын, авторын және кемінде бір шықпаны толтырыңыз.|Fill in the code, name, author and at least one pin.
e.DUP_PIN|Номера выводов не должны повторяться.|Шықпа нөмірлері қайталанбауы керек.|Pin numbers must be unique.
e.LOCKED|Проект открыт в другой вкладке. Закройте её и обновите страницу.|Жоба басқа қойындыда ашық. Оны жауып, бетті жаңартыңыз.|The project is open in another tab. Close it and reload.
e.NETWORK|Сервер недоступен. Правки сохранены на этом компьютере.|Сервер қолжетімсіз. Түзетулер осы компьютерде сақталған.|The server is unreachable. Your edits are saved on this computer.
e.BAD_CREDENTIALS|Неверный логин или пароль.|Логин немесе құпиясөз қате.|Wrong login or password.
e.UNAUTHENTICATED|Сеанс истёк. Войдите снова.|Сеанс мерзімі бітті. Қайта кіріңіз.|Your session has expired. Sign in again.
e.FORBIDDEN|Недостаточно прав. Запросите роль у администратора проекта.|Құқық жеткіліксіз. Рөлді жоба әкімшісінен сұраңыз.|You lack permission. Ask the project administrator for a role.
e.EXPORT_FORBIDDEN|Экспорт требует отдельного разрешения администратора.|Экспортқа әкімшінің бөлек рұқсаты қажет.|Export needs separate permission from an administrator.
e.NOT_RELEASED|Сначала опубликуйте эту ревизию на сервере.|Алдымен осы ревизияны серверде жариялаңыз.|Publish this revision on the server first.
e.RATE_LIMIT|Слишком много запросов. Повторите позже.|Сұрау тым көп. Кейінірек қайталаңыз.|Too many requests. Try again later.
e.BASE_CHANGED|На сервере более новая версия.|Серверде жаңарақ нұсқа бар.|The server has a newer version.
`;
const DICT = new Map(
  TABLE.trim()
    .split('\n')
    .map((l) => {
      const [k, ru, kk, en] = l.split('|');
      return [k, { ru, kk, en }] as const;
    }),
);
export const KEYS = [...DICT.keys()];
export type T = (key: string, args?: Record<string, string | number>) => string;
export const translator =
  (lang: Lang): T =>
  (key, args) =>
    (DICT.get(key)?.[lang] ?? key).replace(/\{(\w+)\}/g, (_, a) => String(args?.[a] ?? ''));
export const hasKey = (k: string) => DICT.has(k);

export interface Fmt {
  num: (n: number, digits?: number) => string;
  /** Миллиметры → метры в записи языка. */
  m: (mm: number | null | undefined) => string;
  date: (iso: string) => string;
}
export const formatter = (lang: Lang): Fmt => {
  // Не во всех сборках браузеров есть данные kk-KZ; обе локали используют десятичную запятую.
  const pick = (l: string) => (Intl.NumberFormat.supportedLocalesOf(l).length ? l : 'ru-RU');
  const loc = pick(LOCALE[lang]);
  const num = (n: number, digits = 3) =>
    new Intl.NumberFormat(loc, { maximumFractionDigits: digits }).format(n);
  const d = new Intl.DateTimeFormat(loc, { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Almaty' });
  return { num, m: (mm) => (mm == null ? '—' : num(mm / 1000)), date: (iso) => d.format(new Date(iso)) };
};
/** Принимает и запятую, и точку. */
export const parseNum = (s: string) => {
  const v = s
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace('−', '-')
    .replace(',', '.');
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(v) ? Number(v) : NaN;
};
