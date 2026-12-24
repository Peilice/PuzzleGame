// 選分類 → 選圖片 → 開始。兩頁上方都有片數分頁，完成狀況只顯示目前片數。
import type { Difficulty, PuzzleImage } from '../../core/content';
import { comboKey } from '../../core/save';
import { categoryProgress, computeStats, type Stats } from '../../core/stats';
import { allProgress, deleteProgress, type GameProgress } from '../../core/storage';
import { asset, confirmDialog, el, esc, header, mount, openModal } from '../dom';
import { formatTime } from '../format';
import { nav } from '../nav';
import { content, currentDifficulty, safeWrite, setDifficulty, store } from '../state';
import { S } from '../strings';
import { thumbHtml } from '../shape-thumb';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

/** 片數分頁：原生單選鈕，方向鍵即可切換；切換後呼叫 onChange 更新畫面上的完成狀況 */
function piecesTabs(onChange: () => void) {
  const current = currentDifficulty();
  const node = el(`
    <fieldset class="tabs pieces-tabs">
      <legend class="visually-hidden">${S.choosePieces}</legend>
      ${content.difficulties
        .map((d) => `<label class="tab"><input type="radio" class="visually-hidden" name="pieces" value="${d.id}"${d === current ? ' checked' : ''}>${S.pieces(d.label)}</label>`)
        .join('')}
    </fieldset>`);
  node.addEventListener('change', (e) => {
    setDifficulty((e.target as HTMLInputElement).value);
    onChange();
  });
  return node;
}

export function showCategories() {
  const stats = computeStats(store.save, content);
  const node = el(`<main class="screen"><div class="grid cats"></div></main>`);
  const updates: (() => void)[] = [];
  const update = () => updates.forEach((f) => f());
  node.prepend(header(S.chooseCategory, nav.home), piecesTabs(update));
  const grid = node.querySelector('.grid')!;
  let room = 0;
  for (const cat of content.categories) {
    const imgs = content.images.filter((i) => i.category === cat.id);
    if (!imgs.length) continue;
    room++;
    const card = el(`
      <button class="card cat-card">
        <img src="${asset(imgs[0].thumb)}" alt="" loading="lazy">
        <div class="card-body">
          <span class="room">${S.room(ROMAN[room - 1] ?? String(room))}</span>
          <h2>${esc(cat.name)}</h2>
          <p></p>
          <div class="bar"><i></i></div>
        </div>
      </button>`);
    updates.push(() => {
      const { done, total } = categoryProgress(stats, content, cat.id, currentDifficulty().id);
      card.querySelector('p')!.textContent = S.imagesDone(done, total);
      card.querySelector<HTMLElement>('.bar i')!.style.width = `${(done / total) * 100}%`;
    });
    card.addEventListener('click', () => nav.images(cat.id));
    grid.append(card);
  }
  update();
  mount(node);
}

/** 進行中的完成百分比（已鎖定的拼片） */
const progressPct = (p: GameProgress) => (p.pieces.length ? Math.floor((p.pieces.filter((x) => x[3] === 1).length / p.pieces.length) * 100) : 0);

/** 圖片卡片上的標記：這個片數拼過（✓ 最佳時間）、拼到一半（百分比）；都沒有則為空 */
function marksHtml(stats: Stats, key: string, prog: GameProgress | undefined) {
  const best = store.save.best[key];
  const done = stats.combos.has(key)
    ? `<span class="mark done"><span aria-hidden="true">✓</span><span class="visually-hidden">${S.completedMark}</span>${best !== undefined ? ` ${formatTime(best)}` : ''}</span>`
    : '';
  return done + (prog ? `<span class="mark">${S.inProgress(progressPct(prog))}</span>` : '');
}

export async function showImages(categoryId: string) {
  const cat = content.categories.find((c) => c.id === categoryId);
  if (!cat) return nav.categories();
  const progress = new Map((await allProgress().catch(() => [])).map((p) => [comboKey(p.imageId, p.difficultyId), p]));
  const stats = computeStats(store.save, content);
  const node = el(`<main class="screen"><div class="grid imgs"></div></main>`);
  const updates: (() => void)[] = [];
  const update = () => updates.forEach((f) => f());
  node.prepend(header(cat.name, nav.categories), piecesTabs(update));
  const grid = node.querySelector('.grid')!;
  for (const img of content.images.filter((i) => i.category === categoryId)) {
    const card = el(`
      <button class="card img-card">
        ${thumbHtml(img)}
        <div class="card-body"><h3>${esc(img.name)}</h3></div>
        <div class="marks"></div>
      </button>`);
    updates.push(() => {
      const key = comboKey(img.id, currentDifficulty().id);
      card.querySelector('.marks')!.innerHTML = marksHtml(stats, key, progress.get(key));
    });
    card.addEventListener('click', () => showStartDialog(img, currentDifficulty(), progress));
    grid.append(card);
  }
  update();
  mount(node);
}

/** 開始視窗：只處理目前片數的「開始」或「繼續 / 重新開始」 */
function showStartDialog(img: PuzzleImage, diff: Difficulty, progress: Map<string, GameProgress>) {
  const key = comboKey(img.id, diff.id);
  const best = store.save.best[key];
  const prog = progress.get(key);
  const { modal, close } = openModal(
    `<div class="frame">${thumbHtml(img, 'diff-thumb')}</div>
      <h2>${esc(img.name)}</h2>
      <p class="artist">${[img.artist, img.license].filter(Boolean).map((x) => esc(x!)).join('　·　')}</p>
      <div class="diff-row" data-id="${diff.id}">
        <div class="diff-info">
          <strong>${S.pieces(diff.label)}</strong>
          <small>${S.bestTime}：${best !== undefined ? formatTime(best) : S.noRecord}${prog ? ` · ${S.inProgress(progressPct(prog))}` : ''}</small>
        </div>
        <div class="diff-actions">
          ${prog ? `<button class="btn ghost restart">${S.restart}</button><button class="btn primary resume">${S.resume}</button>` : `<button class="btn primary go">${S.start}</button>`}
        </div>
      </div>
      <div class="row end"><button class="btn ghost close">${S.cancel}</button></div>`,
    { cls: 'diff-modal' },
  );
  const play = () => {
    close();
    nav.game(img, diff);
  };
  modal.querySelector('.close')!.addEventListener('click', close);
  modal.querySelector('.go, .resume')!.addEventListener('click', play);
  modal.querySelector('.restart')?.addEventListener('click', async () => {
    if (!(await confirmDialog(S.confirmRestart))) return;
    await safeWrite(() => deleteProgress(img.id, diff.id));
    play();
  });
}
