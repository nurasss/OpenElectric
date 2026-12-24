/** Клиент и сервер вместе. Запуск: OEL_NAME=oel-e2e OEL_PORT=8181 deploy/oel up; OEL_URL=http://localhost:8181 npx playwright test server */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const url = process.env.OEL_URL;
test.skip(!url, 'нужен стенд: OEL_URL и OEL_NAME');
const org = `org-${randomBytes(4).toString('hex')}`;
const pass = randomBytes(12).toString('hex');
const login = (n: string) => `${n}@${org}`;
test.beforeAll(() => {
  for (const [n, extra] of [
    ['admin', ['--admin']],
    ['second', []],
  ] as [string, string[]][])
    execFileSync('deploy/oel', ['user', login(n), '--org', org, ...extra], { input: `${pass}\n` });
});
const tab = (p: Page, name: string) => p.getByRole('navigation').getByRole('button', { name }).click();
const signIn = async (p: Page, who: string) => {
  await p.goto('/');
  await tab(p, 'Сервер');
  await p.getByLabel('Логин').fill(login(who));
  await p.getByLabel('Пароль').fill(pass);
  await p.getByRole('button', { name: 'Войти' }).click();
  await expect(p.getByRole('button', { name: 'Выйти' })).toBeVisible();
};
const empty = (p: Page) => expect(p.getByText('Очередь пуста')).toBeVisible({ timeout: 20_000 });
const name = (p: Page) => p.getByRole('textbox', { name: 'Название' });
const save = (p: Page) => p.getByRole('button', { name: 'Сохранить', exact: true }).click();

test('общая работа: отправка, вне сети, конфликт, объединение, выпуск и обмен', async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await (await browser.newContext()).newPage();
  await signIn(a, 'admin');
  await a.getByText('Проекты', { exact: true }).click();
  await a.getByRole('button', { name: 'Контрольный пример' }).click();
  await a.getByText('Проекты', { exact: true }).click();
  await tab(a, 'Сервер');
  await a.getByRole('button', { name: 'Создать проект на сервере' }).click();
  await a.getByRole('button', { name: 'Отправлять ревизии на сервер' }).click();
  await expect(a.getByRole('heading', { name: 'Состояния на сервере' })).toBeVisible({ timeout: 20_000 });
  await empty(a);

  // Администратор назначает роли в интерфейсе.
  const grant = async (who: string, add: string[]) => {
    await a.locator('form').getByLabel('Логин').fill(login(who));
    for (const r of ['Читатель', 'Редактор', 'Проверяющий', 'Издатель', 'Администратор', 'Аудитор'])
      await a.getByRole('checkbox', { name: r }).setChecked(add.includes(r));
    await a.getByRole('checkbox', { name: 'Экспорт разрешён' }).check();
    await a.getByRole('button', { name: 'Применить' }).click();
    await expect(a.getByRole('listitem').filter({ hasText: login(who) })).toContainText(add.at(-1)!);
  };
  await grant('second', ['Редактор', 'Проверяющий']);
  await grant('admin', ['Администратор', 'Редактор', 'Издатель', 'Аудитор']);

  const b = await (await browser.newContext()).newPage();
  await signIn(b, 'second');
  await b.getByRole('button', { name: 'Загрузить' }).click();
  await expect(name(b)).toHaveValue('Контрольный пример');
  await name(b).fill('Правка Б');
  await save(b);
  await tab(b, 'Сервер');
  await expect(b.getByRole('row', { name: /^2 second/ })).toBeVisible({ timeout: 20_000 });

  // Первый участник работает без сети и не теряет очередь при перезапуске.
  await a.context().setOffline(true);
  await a.getByRole('button', { name: /^QF11/ }).click();
  await a.getByLabel('Обозначение', { exact: true }).fill('QF9');
  await a.keyboard.press('Enter');
  await name(a).fill('Правка А');
  await save(a);
  await tab(a, 'Сервер');
  await expect(a.getByText(/ожидает · NETWORK/)).toBeVisible({ timeout: 20_000 });
  await a.context().setOffline(false);
  await a.reload();
  await expect(name(a)).toHaveValue('Правка А');
  await tab(a, 'Сервер');
  await expect(a.getByRole('heading', { name: 'Конфликт версий' })).toBeVisible({ timeout: 40_000 });
  await expect(a.getByRole('button', { name: 'Объединить' })).toBeDisabled();
  await a.getByRole('radio', { name: /Серверное/ }).check();
  await a.getByRole('button', { name: 'Объединить' }).click();
  await expect(name(a)).toHaveValue('Правка Б');
  await expect(a.getByRole('row', { name: /^3 admin/ })).toBeVisible({ timeout: 20_000 });

  await a
    .getByRole('row', { name: /^3 admin/ })
    .getByRole('button', { name: 'Отправить на проверку' })
    .click();
  await b.reload();
  await tab(b, 'Сервер');
  await b
    .getByRole('row', { name: /^3 admin/ })
    .getByRole('button', { name: 'Утвердить' })
    .click();
  await expect(b.getByRole('row', { name: /^3 admin.*Утверждён/ })).toBeVisible();
  await a.reload();
  await tab(a, 'Сервер');
  await a
    .getByRole('row', { name: /^3 admin/ })
    .getByRole('button', { name: 'Опубликовать' })
    .click();
  await expect(a.getByRole('row', { name: /^3 admin.*Опубликован/ })).toBeVisible();
  await a.getByLabel('Текст замечания').fill('Проверить клемму 3');
  await a.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(a.getByRole('listitem').filter({ hasText: 'Проверить клемму 3' })).toBeVisible();
  const [csv] = await Promise.all([
    a.waitForEvent('download'),
    a.getByRole('button', { name: 'Скачать CSV' }).click(),
  ]);
  expect(readFileSync(await csv.path(), 'utf8')).toContain('state.publish');
  await tab(a, 'Обмен');
  await a.getByRole('button', { name: 'Отправить X23' }).click();
  await expect(a.getByRole('status').filter({ hasText: /X23: trf_/ })).toBeVisible();
});
