// 端對端測試：片數分頁（完成標記、分類進度、記住片數），以及舊版存檔更新後紀錄都還在。
// 用法：npm run e2e -- pieces
import fs from 'node:fs';
import { DEV_URL, launch, newPage, report, sleep } from './lib.mjs';

const OUT = process.argv[2] ?? 'e2e-shots';
fs.mkdirSync(OUT, { recursive: true });
const browser = await launch();
const checks = {};
const { page, errors } = await newPage(browser);

// 片數分頁推出前的存檔格式：settings 沒有 difficultyId
const done = (imageId, difficultyId, pieces, timeMs) => ({ imageId, difficultyId, pieces, timeMs, at: 1, assistsUsed: [] });
const oldSave = {
  version: 1,
  profile: { id: 'default', equippedTitle: 'cat-landscape-1' },
  completions: [done('landscape-01', 'd150', 154, 872000), done('landscape-03', 'd150', 154, 600000), done('landscape-02', 'd400', 408, 1800000)],
  best: { 'landscape-01|d150': 872000, 'landscape-03|d150': 600000, 'landscape-02|d400': 1800000 },
  unlockedTitles: { 'progress-0': 1, 'cat-landscape-1': 2 },
  totalPlayMs: 3272000,
  settings: { sound: false, table: 'ink', showHints: false, startInTray: true, toolsCollapsed: false },
};
// 154 片中鎖定 77 片 → 50%
const oldProgress = { imageId: 'landscape-04', difficultyId: 'd150', seed: 7, elapsedMs: 5000, pieces: Array.from({ length: 154 }, (_, i) => [i, i, i, i < 77 ? 1 : 0]), updatedAt: 3 };

const db = (write) =>
  page.evaluate(
    (w) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('puzzle-game', 1);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const t = req.result.transaction(['kv', 'progress'], w ? 'readwrite' : 'readonly');
          if (w) {
            t.objectStore('kv').put(w.save, 'save');
            t.objectStore('progress').put(w.progress, w.key);
          }
          const save = t.objectStore('kv').get('save');
          const progress = t.objectStore('progress').getAll();
          t.oncomplete = () => resolve({ save: save.result, progress: progress.result });
          t.onerror = () => reject(t.error);
        };
      }),
    write,
  );
const marks = () => page.$$eval('.img-card', (cards) => cards.map((c) => c.querySelector('.marks').innerText.trim()));
const landscapeCount = () => page.$eval('.cat-card p', (p) => p.textContent);
const checkedPieces = () => page.$eval('.pieces-tabs input:checked', (i) => i.value);
const pick = (id) => page.click(`.pieces-tabs .tab:has([value="${id}"])`);

await page.goto(DEV_URL, { waitUntil: 'networkidle0' });
await db({ save: oldSave, progress: oldProgress, key: 'landscape-04|d150' });
await page.reload({ waitUntil: 'networkidle0' });

// ---------------------------------------------------------------- 分類頁：進度只算目前片數
await page.click('.play');
await page.waitForSelector('.cat-card');
checks.oldSaveDefaultsTo150 = (await checkedPieces()) === 'd150';
checks.categoryCount150 = (await landscapeCount()) === '已完成 2 / 20 幅';
await pick('d400');
checks.categoryCount400 = (await landscapeCount()) === '已完成 1 / 20 幅';
await pick('d150');
await page.screenshot({ path: OUT + '/pieces-categories.png' });

// ---------------------------------------------------------------- 圖片頁：標記隨片數切換
await page.click('.cat-card');
await page.waitForSelector('.img-card');
const m150 = await marks();
checks.doneMarked = m150[0].includes('14:32') && m150[0].includes('✓') && m150[2].includes('10:00');
checks.otherPiecesNotMarked = m150[1] === '';
checks.inProgressMarked = m150[3].includes('50%') && !m150[3].includes('✓');
checks.untouchedNotMarked = m150.slice(4).every((t) => t === '');
await page.screenshot({ path: OUT + '/pieces-images.png' });
// 方向鍵切換，焦點留在分頁上
await page.focus('.pieces-tabs input:checked');
await page.keyboard.press('ArrowRight');
await page.keyboard.press('ArrowRight');
checks.arrowKeysSwitch = (await checkedPieces()) === 'd400' && (await page.evaluate(() => document.activeElement.value)) === 'd400';
const m400 = await marks();
checks.marksFollowPieces = m400[1].includes('30:00') && m400.filter(Boolean).length === 1;

// ---------------------------------------------------------------- 開始視窗：只有目前片數
await page.click('.img-card:nth-child(2)');
await page.waitForSelector('.diff-modal');
const rows = await page.$$eval('.diff-row', (r) => r.map((x) => x.innerText));
checks.dialogOnlyCurrentPieces = rows.length === 1 && rows[0].includes('400 片') && rows[0].includes('30:00');
await page.keyboard.press('Escape');

// ---------------------------------------------------------------- 記住片數，且舊紀錄一筆都沒少
await sleep(300);
await page.reload({ waitUntil: 'networkidle0' });
const now = await db();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
checks.completionsKept = same(now.save.completions, oldSave.completions);
checks.bestKept = same(now.save.best, oldSave.best);
checks.titlesKept = Object.entries(oldSave.unlockedTitles).every(([k, v]) => now.save.unlockedTitles[k] === v) && now.save.profile.equippedTitle === 'cat-landscape-1';
checks.settingsKept = Object.entries(oldSave.settings).every(([k, v]) => now.save.settings[k] === v) && now.save.totalPlayMs === oldSave.totalPlayMs;
checks.progressKept = same(now.progress, [oldProgress]);
await page.click('.play');
await page.waitForSelector('.cat-card');
checks.piecesRemembered = (await checkedPieces()) === 'd400';

// ---------------------------------------------------------------- 續玩其他片數後，選圖頁停在那個片數
await page.click('.topbar .back');
await page.waitForSelector('.continue:not(.hidden)');
await page.click('.continue');
await page.waitForFunction(() => window.__game, { timeout: 20000 });
await page.click('.back');
await page.waitForSelector('.img-card');
checks.returnsToPlayedPieces = (await checkedPieces()) === 'd150';

// ---------------------------------------------------------------- 手機直式：四個分頁同一列、不超出畫面
await page.setViewport({ width: 360, height: 740 });
await sleep(200);
const boxes = await page.$$eval('.pieces-tabs .tab', (t) => t.map((x) => x.getBoundingClientRect()).map((r) => ({ top: r.top, right: r.right, h: r.height })));
checks.phoneTabsOneRow = boxes.length === 4 && boxes.every((b) => b.top === boxes[0].top && b.right <= 360 && b.h >= 44);
await page.screenshot({ path: OUT + '/pieces-phone.png' });

checks.noPageErrors = errors.length === 0;
await report(browser, checks, { m150: m150.slice(0, 5), errors });
