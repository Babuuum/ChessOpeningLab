import {test,expect} from '@playwright/test';

test('completed PGN stays local and replays the right side before an error',async({page,context})=>{
  await page.goto('/');
  const start = page.getByRole('button',{name:/Разбор своей партии/});
  await start.click();
  const requests:string[]=[];
  page.on('request',req=>{if(req.resourceType()!=='websocket' && /^https?:/.test(req.url())) requests.push(req.url());});
  await context.setOffline(true);
  try {
    const upload=(content:string)=>page.getByLabel('Файл PGN').evaluate((input:HTMLInputElement,data)=>{
      const files=new DataTransfer();
      files.items.add(new File([data],'game.pgn',{type:'text/plain'}));
      input.files=files.files;
      input.dispatchEvent(new Event('change',{bubbles:true}));
    },content);
    const text=page.getByLabel('Или вставьте PGN');
    const color=page.getByLabel('Мой цвет');
    const submit=page.getByRole('button',{name:'Разобрать партию'});
    const line='1. e4 {[%clk 0:05:00]} e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Nxd1 1-0';
    await upload(' '.repeat(32769));
    await expect(page.getByRole('alert')).toContainText('32 КиБ');
    for(const header of ['[Site "Chess.com"]','[Variant "Standard"]']){
      await upload(header+'\n[Result "1-0"]\n\n'+line);
      await expect(text).toHaveValue(/Nxd1/);
      await submit.click();
      await expect(page.getByRole('alert')).toContainText('цвет');
      await color.selectOption('b');
      await submit.click();
      await page.getByRole('button',{name:/Повторить · 10/}).click();
      await expect(page.getByText('Полуход 9 из 11 · Nxe5')).toBeVisible();
      await page.locator('[data-square="g4"]').first().click();
      await page.locator('[data-square="d1"]').first().click();
      await expect(page.locator('p[role=status]')).toContainText('повторяет ошибку');
      expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await color.selectOption('w');
      await expect(page.getByRole('region',{name:'Повтор партии'})).toHaveCount(0);
      await submit.click();
      await expect(page.getByRole('button',{name:/Повторить · 11/})).toBeVisible();
      await text.fill('1. e4 *');
      await submit.click();
      await expect(page.getByRole('alert')).toContainText('завершённая');
    }
    await page.getByText('← На главную').click();
    await start.click();
    await expect(text).toHaveValue('');
    expect(requests).toEqual([]);
  } finally {await context.setOffline(false);}
});
