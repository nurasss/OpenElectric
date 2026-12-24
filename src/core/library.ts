import type { Library, PartDef, PinDef, Prim, SymbolDef } from './model';

const line = (x1: number, y1: number, x2: number, y2: number): Prim => ({ t: 'line', x1, y1, x2, y2 });
const pin = (id: string, purpose: string, x: number, y: number, required = true): PinDef => ({
  id,
  purpose,
  x,
  y,
  required,
});
const sym = (id: string, name: string, article: string, pins: PinDef[], graphics: Prim[]): SymbolDef => ({
  id,
  name,
  author: 'NURAS LABS',
  rev: 1,
  article,
  pins,
  graphics,
});
const one = (symbolId: string, pins: Record<string, string>): PartDef[] => [{ id: 'main', symbolId, pins }];
const top = (p: string, x = 0) => pin('1', p, x, -10);
const bot = (p: string, x = 0) => pin('2', p, x, 10);
const leads = [line(0, -10, 0, -5), line(0, 5, 0, 10)];
const terminals = (n: number): SymbolDef =>
  sym(
    `terminal-${n}`,
    `Клеммник ${n}`,
    '',
    Array.from({ length: n }, (_, i) => pin(String(i + 1), `Клемма ${i + 1}`, i * 10, -10)),
    Array.from({ length: n }, (_, i): Prim[] => [
      line(i * 10, -10, i * 10, -5),
      { t: 'rect', x: i * 10 - 5, y: -5, w: 10, h: 10 },
      { t: 'text', x: i * 10, y: 1, s: String(i + 1), size: 3 },
    ]).flat(),
  );

/** Начальная библиотека. Состав и обязательность контактов утверждает владелец (docs/decisions.md). */
export const defaultLibrary = (): Library => ({
  id: 'nuras-base',
  rev: 1,
  designation: { template: '{prefix}{sheet}{n}' },
  symbols: [
    sym(
      'coil',
      'Катушка реле',
      '',
      [top('Питание катушки +'), bot('Питание катушки −')],
      [...leads, { t: 'rect', x: -10, y: -5, w: 20, h: 10 }],
    ),
    sym(
      'contact-no',
      'Контакт замыкающий',
      '',
      [top('Общий'), bot('Выход НО')],
      [...leads, line(0, 5, -5, -4)],
    ),
    sym(
      'contact-nc',
      'Контакт размыкающий',
      '',
      [top('Общий'), bot('Выход НЗ')],
      [...leads, line(0, 5, 5, -5), line(0, -5, 6, -5)],
    ),
    sym(
      'breaker',
      'Автоматический выключатель',
      '',
      [top('Ввод'), bot('Нагрузка')],
      [...leads, line(0, 5, -5, -4), line(-2, -7, 2, -3), line(2, -7, -2, -3)],
    ),
    sym(
      'button',
      'Кнопка',
      '',
      [top('Ввод'), bot('Выход')],
      [...leads, line(0, 5, -5, -4), line(-3, 0, -9, 0), line(-9, -3, -9, 3)],
    ),
    sym(
      'lamp',
      'Лампа сигнальная',
      '',
      [top('Питание +'), bot('Питание −')],
      [...leads, { t: 'circle', x: 0, y: 0, r: 5 }, line(-3.5, -3.5, 3.5, 3.5), line(-3.5, 3.5, 3.5, -3.5)],
    ),
    sym(
      'supply-4',
      'Источник питания, 4 вывода',
      '',
      [
        pin('L', 'Фаза', -10, -15),
        pin('N', 'Нейтраль', 10, -15),
        pin('+', 'Выход 24 В', -10, 15),
        pin('-', 'Общий 0 В', 10, 15),
      ],
      [
        { t: 'rect', x: -15, y: -10, w: 30, h: 20 },
        line(-10, -15, -10, -10),
        line(10, -15, 10, -10),
        line(-10, 15, -10, 10),
        line(10, 15, 10, 10),
        line(-15, 10, 15, -10),
      ],
    ),
    sym(
      'supply-3',
      'Источник питания, 3 вывода',
      '',
      [pin('L', 'Фаза', -10, -15), pin('N', 'Нейтраль', 10, -15), pin('+', 'Выход 24 В', 0, 15)],
      [
        { t: 'rect', x: -15, y: -10, w: 30, h: 20 },
        line(-10, -15, -10, -10),
        line(10, -15, 10, -10),
        line(0, 15, 0, 10),
        line(-15, 10, 15, -10),
      ],
    ),
    terminals(4),
  ],
  types: [
    {
      id: 'relay-2no',
      name: 'Реле промежуточное 24 В, 2 НО',
      prefix: 'K',
      article: 'REL-24-2NO',
      category: 'Реле',
      parts: [
        { id: 'coil', symbolId: 'coil', pins: { '1': 'A1', '2': 'A2' } },
        { id: 'c1', symbolId: 'contact-no', pins: { '1': '13', '2': '14' } },
        { id: 'c2', symbolId: 'contact-no', pins: { '1': '23', '2': '24' } },
      ],
    },
    {
      id: 'relay-1no1nc',
      name: 'Реле промежуточное 24 В, 1 НО + 1 НЗ',
      prefix: 'K',
      article: 'REL-24-1NO1NC',
      category: 'Реле',
      parts: [
        { id: 'coil', symbolId: 'coil', pins: { '1': 'A1', '2': 'A2' } },
        { id: 'c1', symbolId: 'contact-no', pins: { '1': '13', '2': '14' } },
        { id: 'c2', symbolId: 'contact-nc', pins: { '1': '21', '2': '22' } },
      ],
    },
    {
      id: 'breaker-1p',
      name: 'Выключатель автоматический 1P C6',
      prefix: 'QF',
      article: 'MCB-1P-C6',
      category: 'Коммутация',
      parts: one('breaker', { '1': '1', '2': '2' }),
    },
    {
      id: 'button-no',
      name: 'Кнопка НО 22 мм',
      prefix: 'SB',
      article: 'PB-22-NO',
      category: 'Управление',
      parts: one('button', { '1': '3', '2': '4' }),
    },
    {
      id: 'lamp-24',
      name: 'Лампа сигнальная 24 В',
      prefix: 'HL',
      article: 'LMP-24-G',
      category: 'Индикация',
      parts: one('lamp', { '1': 'X1', '2': 'X2' }),
    },
    {
      id: 'psu-24',
      name: 'Источник питания 230/24 В 5 А',
      prefix: 'G',
      article: 'PSU-24-5',
      category: 'Питание',
      parts: one('supply-4', { L: 'L', N: 'N', '+': '+', '-': '-' }),
    },
    {
      id: 'terminal-4',
      name: 'Клеммник 4×2,5',
      prefix: 'XT',
      article: 'TB-4-2.5',
      category: 'Клеммы',
      parts: one('terminal-4', { '1': '1', '2': '2', '3': '3', '4': '4' }),
    },
  ],
});
export const CABLE_TYPES = [
  { article: 'CBL-3x1.5', name: 'Кабель 3×1,5', section: 1.5, colors: ['BN', 'BU', 'GNYE'] },
  { article: 'CBL-4x1.5', name: 'Кабель 4×1,5', section: 1.5, colors: ['BN', 'BK', 'GY', 'BU'] },
  { article: 'CBL-7x1.0', name: 'Кабель 7×1,0', section: 1, colors: ['1', '2', '3', '4', '5', '6', '7'] },
];
