import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { translator, type Lang } from '../src/ui/i18n';

const open = async (page: Page, lang: Lang = 'ru') => {
  await page.addInitScript((l) => localStorage.setItem('lang', l), lang);
  await page.goto('/');
  await expect(page.getByTestId('save-state')).toBeVisible();
};
const demo = async (page: Page, lang: Lang = 'ru') => {
  const t = translator(lang);
  await page.getByText(t('projects'), { exact: true }).click();
  await page.getByRole('button', { name: t('demo') }).click();
  await page.getByText(t('projects'), { exact: true }).click();
};
const pressTo = async (page: Page, name: string | RegExp) => {
  const target = page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  await target.focus();
  await page.keyboard.press('Enter');
};

for (const lang of ['ru', 'kk', 'en'] as Lang[])
  test(`S01 с клавиатуры, масштаб 200%: ${lang}`, async ({ page }) => {
    // 1920×1080 при масштабе 200% — это 960×540 CSS-пикселей.
    await page.setViewportSize({ width: 960, height: 540 });
    await open(page, lang);
    const t = translator(lang);
    await pressTo(page, t('add'));
    await page.keyboard.press('Enter');
    const tag = page.getByLabel(t('tag'), { exact: true });
    await tag.focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('K17');
    await page.keyboard.press('Enter');
    await pressTo(page, t('addSheet'));
    await pressTo(page, new RegExp(`^${t('sheet')} 2`));
    await pressTo(page, /^K17/);
    for (const part of ['13/14', '23/24']) {
      await pressTo(page, new RegExp(`^${t('sheet')} 2`));
      // Устройство остаётся доступным из дерева, лист назначения выбирается вкладкой.
      await pressTo(page, /^K17/);
      const place = page.getByRole('button', { name: `${t('placeHere')}: ${part}` });
      await expect(place).toBeVisible();
      await page
        .getByRole('group', { name: t('sheets') })
        .getByRole('button', { name: /^2/ })
        .focus();
      await page.keyboard.press('Enter');
      await page.evaluate(() => window.scrollTo(0, 0));
      await pressTo(page, /^K17/);
      await place.focus();
      await page.keyboard.press('Enter');
    }
    await expect(page.getByRole('button', { name: `${t('gotoMain')} K17` })).toBeVisible();
    await pressTo(page, t('view.reports'));
    const row = page.getByRole('row').filter({ hasText: 'REL-24-2NO' });
    await expect(row).toHaveCount(1);
    await expect(row.getByRole('cell').nth(3)).toHaveText('1');
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(over).toBeLessThanOrEqual(0);
  });

test('S01 переход от каждого контакта к катушке', async ({ page }) => {
  await open(page);
  await demo(page);
  const tabs = page.getByRole('group', { name: 'Листы' });
  for (const i of [0, 1]) {
    await tabs.getByRole('button', { name: /^2/ }).click();
    await page
      .locator('[data-symbol]')
      .filter({ hasText: 'K17' })
      .nth(i)
      .locator('.hit')
      .click({ force: true });
    await page.getByRole('button', { name: 'К катушке K17' }).click();
    await expect(tabs.getByRole('button', { name: /^1/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.symbol.on')).toContainText('A1');
  }
});

test('S02 мышью: пересечение, узел, удаление узла, перенос символа', async ({ page }) => {
  await open(page);
  await demo(page);
  await page.getByRole('button', { name: 'Добавить лист' }).click();
  await page.getByRole('group', { name: 'Листы' }).getByRole('button', { name: /^3/ }).click();
  const svg = page.getByRole('application');
  const click = async (x: number, y: number) => {
    const p = await svg.evaluate(
      (el, q) => {
        const r = new DOMPoint(q.x, q.y).matrixTransform((el as unknown as SVGSVGElement).getScreenCTM()!);
        return { x: r.x, y: r.y };
      },
      { x, y },
    );
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y);
  };
  const line = async (a: [number, number], b: [number, number]) => {
    await page.getByRole('button', { name: 'Провод', exact: true }).click();
    await click(...a);
    await click(...b);
    await svg.focus();
    await page.keyboard.press('Enter');
  };
  await line([100, 100], [200, 100]);
  await line([150, 50], [150, 150]);
  await expect(page.locator('[data-wire]')).toHaveCount(2);
  const nets = async () => {
    const out: string[] = [];
    for (const x of [120, 0]) {
      await page.getByRole('button', { name: 'Выбор', exact: true }).click();
      await (x ? click(120, 100) : click(150, 70));
      out.push(await page.getByRole('heading', { name: /Провод · Цепь/ }).innerText());
    }
    return new Set(out).size;
  };
  expect(await nets()).toBe(2);
  await page.getByRole('button', { name: 'Узел', exact: true }).click();
  await click(150, 100);
  await expect(page.locator('[data-junction]')).toHaveCount(1);
  expect(await nets()).toBe(1);
  await click(150, 100);
  await svg.focus();
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-junction]')).toHaveCount(0);
  expect(await nets()).toBe(2);
});

test('N01 удаление порта блокирует утверждение, восстановление снимает блокировку', async ({ page }) => {
  await open(page);
  await demo(page);
  const tree = page.getByRole('complementary', { name: 'Объекты проекта' });
  await tree.getByRole('button', { name: '+24V Лист 2' }).click();
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();
  await page.getByRole('button', { name: 'Выпуски' }).click();
  await page.getByRole('button', { name: 'Создать выпуск из ревизии' }).click();
  await page.getByRole('button', { name: 'Отправить на проверку' }).click();
  await page.getByRole('button', { name: 'Утвердить' }).click();
  await expect(page.getByRole('alert')).toContainText('Утверждение запрещено');
  await page.getByRole('button', { name: /парный порт удалён/ }).click();
  await expect(
    page.getByRole('group', { name: 'Листы' }).getByRole('button', { name: /^1/ }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Отменить' }).click();
  await expect(page.locator('footer')).toContainText('Критично: 0');
  await page.getByRole('button', { name: 'Выпуски' }).click();
  await page.getByRole('button', { name: 'Создать выпуск из ревизии' }).click();
  const second = page
    .locator('section.card')
    .filter({ has: page.getByRole('heading', { name: /^Ревизия 2/ }) });
  await second.getByRole('button', { name: 'Отправить на проверку' }).click();
  await second.getByRole('button', { name: 'Утвердить' }).click();
  await expect(page.getByRole('heading', { name: /Утверждён/ })).toBeVisible();
  await expect(tree.getByRole('button', { name: /^K17/ })).toHaveCount(1);
});

test('S03 кабель, ручная длина и сдвиг плана', async ({ page }) => {
  await open(page);
  await demo(page);
  await page.getByRole('button', { name: /^W1/ }).click();
  await expect(page.getByTestId('reserve')).toHaveText('1');
  await expect(page.getByLabel('Закупочная длина, м')).toHaveValue('15');
  await page.getByRole('button', { name: 'План', exact: true }).click();
  await page.getByLabel('Масштаб', { exact: true }).fill('1,5');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Проверка влияния' })).toContainText('W1');
  await page.getByRole('button', { name: 'Принять в черновик' }).click();
  await expect(page.getByText('(требует пересмотра)')).toBeVisible();
  await expect(page.getByLabel('Закупочная длина, м')).toHaveValue('15');
});

test('автосохранение переживает перезагрузку, пакет открывается заново', async ({ page }) => {
  await open(page);
  await demo(page);
  await expect(page.getByTestId('save-state')).toContainText('Автосохранено', { timeout: 10_000 });
  await page.reload();
  await expect(page.getByText('Устройства (7)')).toBeVisible();
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByTestId('save-state')).toHaveText('Сохранено, ревизия 1');
  await page.getByRole('textbox', { name: 'Название' }).fill('Ә Ғ Қ Ң Ө Ұ Ү Һ І');
  await expect(page.getByTestId('save-state')).toContainText('Автосохранено', { timeout: 10_000 });
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Название' })).toHaveValue('Ә Ғ Қ Ң Ө Ұ Ү Һ І');
  await page.getByText('Проекты', { exact: true }).click();
  const [d] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Скачать пакет проекта' }).click(),
  ]);
  const path = await d.path();
  const bytes = readFileSync(path);
  const input = page.locator('header input[type=file]');
  bytes[Math.floor(bytes.length / 3)] ^= 255;
  await input.setInputFiles({ name: 'bad.oelz', mimeType: 'application/zip', buffer: bytes });
  await expect(page.getByRole('alert')).toContainText('не изменена');
  await input.setInputFiles({ name: 'ok.oelz', mimeType: 'application/zip', buffer: readFileSync(path) });
  await expect(page.getByRole('status').filter({ hasText: 'Файл открыт' })).toBeVisible();
  await expect(page.getByTestId('save-state')).toHaveText('Сохранено, ревизия 2');
});

test('PDF, DXF и пакеты обмена', async ({ page }) => {
  await open(page);
  await demo(page);
  await page.getByRole('button', { name: 'Ведомости' }).click();
  const [pdf] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Скачать PDF' }).click(),
  ]);
  expect(
    readFileSync(await pdf.path())
      .subarray(0, 5)
      .toString(),
  ).toBe('%PDF-');
  await page.getByRole('button', { name: 'План', exact: true }).click();
  await page
    .locator('.page-view input[type=file]')
    .setInputFiles({ name: 'x.dxf', mimeType: 'text/plain', buffer: Buffer.from('0\nSECTION') });
  await expect(page.getByRole('alert')).toContainText('DXF повреждён');
  await page.getByRole('button', { name: 'Обмен' }).click();
  const env = JSON.parse(readFileSync('fixtures/exchange/X28.json', 'utf8'));
  const input = page.locator('.page-view input[type=file]');
  await input.setInputFiles({
    name: 'a.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(env)),
  });
  await expect(page.getByRole('alert')).toContainText('другому проекту');
  await expect(page.getByText('Сохранено для диагностики')).toBeVisible();
  const [out] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Сформировать файл X22' }).click(),
  ]);
  const sent = JSON.parse(readFileSync(await out.path(), 'utf8'));
  await input.setInputFiles({
    name: 'b.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...env, projectId: sent.projectId })),
  });
  await page.getByRole('button', { name: 'Принять в черновик' }).click();
  await expect(page.getByRole('region', { name: 'Расчётные величины' }).last()).toContainText('0,25 A');
});

test('доступность: axe WCAG 2.2 AA во всех разделах', async ({ page }) => {
  await open(page);
  await demo(page);
  for (const v of ['Схема', 'План', 'Ведомости', 'Библиотека', 'Выпуски', 'Обмен', 'Сервер']) {
    await page.getByRole('navigation').getByRole('button', { name: v }).click();
    const r = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(r.violations.map((x) => `${v}: ${x.id} ${x.nodes[0].target}`)).toEqual([]);
  }
});
