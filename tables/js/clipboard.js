// ---- Clipboard / paste ----
// Внутрішній буфер тримає СИРІ значення (включно з формулами), стилі клітинок і
// походження виділення. В ОС-буфер пишемо обчислені значення (зручно для зовнішніх програм).
// При вставці, якщо текст збігається з нашим буфером, відновлюємо формули зі
// зсувом відносних посилань і формат; інакше — звичайна вставка тексту.
let internalClipboard = null;   // { startC, startR, cells: string[][], styles: string[][], merges }
let internalClipboardKey = '';  // нормалізований TSV, записаний в ОС-буфер при копіюванні
// Мітка нашого копіювання: порожні, але оформлені клітинки за текстом упізнати не можна.
const CLIPBOARD_TOKEN_TYPE = 'application/x-office-plus-tables';
let internalClipboardToken = '';

function normalizeTsv(text) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n+$/, '');
}

// Якщо передано clipboardData з нативної події copy/cut, пишемо в нього (без дозволу
// navigator.clipboard); інакше — navigator.clipboard з запасним варіантом.
function copySelectionToClipboard(clipboardData) {
  const b = getBounds();
  const cells = [];
  const styles = [];
  for (let r = b.rMin; r <= b.rMax; r++) {
    const row = [];
    const rowStyles = [];
    for (let c = b.cMin; c <= b.cMax; c++) {
      const id = getCellId(c, r);
      row.push(String(cellData[id] ?? ''));
      rowStyles.push(cellStyles[id] || '');
    }
    cells.push(row);
    styles.push(rowStyles);
  }
  // Об'єднання всередині виділення копіюються відносно його лівого верхнього кута.
  const merges = sheetMerges
    .filter(merge => merge[0] >= b.cMin && merge[2] <= b.cMax && merge[1] >= b.rMin && merge[3] <= b.rMax)
    .map(merge => [merge[0] - b.cMin, merge[1] - b.rMin, merge[2] - b.cMin, merge[3] - b.rMin]);
  internalClipboard = { startC: b.cMin, startR: b.rMin, cells, styles, merges };

  const tsv = serializeSelectionToTsv();
  internalClipboardKey = normalizeTsv(tsv);
  internalClipboardToken = `${Date.now()}-${Math.random()}`;

  if (clipboardData?.setData) {
    clipboardData.setData('text/plain', tsv);
    clipboardData.setData(CLIPBOARD_TOKEN_TYPE, internalClipboardToken);
  } else if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(tsv).catch(() => fallbackCopyText(tsv));
  } else {
    fallbackCopyText(tsv);
  }
}

// Нативні події copy/cut: клітинки (не текст усередині клітинки чи іншого поля).
// Відкрите модальне вікно або текст, виділений мишею деінде на сторінці (довідка,
// повідомлення), лишаються браузеру: копіюється й вставляється саме те, що бачить учень.
function clipboardBelongsElsewhere() {
  if (document.querySelector('.modal-overlay.active, .modal.active')) return true;
  const selection = window.getSelection?.();
  if (!selection || selection.isCollapsed || !selection.toString().trim()) return false;
  const node = selection.anchorNode;
  const el = node && (node.nodeType === 1 ? node : node.parentElement);
  return !el?.closest?.('.cell-input');
}

function isCellClipboardTarget() {
  if (clipboardBelongsElsewhere()) return false;
  const el = document.activeElement;
  if (!el || el === document.body || !(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return true;
  if (!el.classList.contains('cell-input')) return false;
  return el.selectionStart === el.selectionEnd;
}

// Формат клітинки в моделі та, якщо вона намальована, у сітці.
function setCellStyle(c, r, style) {
  const id = getCellId(c, r);
  if (style) cellStyles[id] = style;
  else delete cellStyles[id];
  const td = cellTd[r]?.[c];
  if (!td) return;
  td.classList.remove(...styleStringToClassList(td.className));
  td.classList.add(...styleStringToClassList(style));
}

// Вирізані клітинки забирають із собою й формат (Delete лишає його на місці).
function clearCutSelection() {
  const b = getBounds();
  for (let r = b.rMin; r <= b.rMax; r++) {
    for (let c = b.cMin; c <= b.cMax; c++) setCellStyle(c, r, '');
  }
  deleteSelection();
}

function handleNativeClipboardEvent(e, cut) {
  if (e.defaultPrevented || !isCellClipboardTarget()) return;
  e.preventDefault();
  copySelectionToClipboard(e.clipboardData);
  if (cut) clearCutSelection();
  nativeClipboardHandled = true;
}

// Меню: execCommand запускає ту саму нативну подію; navigator.clipboard — лише запасний шлях.
let nativeClipboardHandled = false;
function runClipboardCommand(kind) {
  nativeClipboardHandled = false;
  try { document.execCommand(kind); } catch (_) { /* запасний шлях нижче */ }
  if (nativeClipboardHandled) return;
  copySelectionToClipboard();
  if (kind === 'cut') clearCutSelection();
}

function initNativeClipboard() {
  document.addEventListener('copy', e => handleNativeClipboardEvent(e, false));
  document.addEventListener('cut', e => handleNativeClipboardEvent(e, true));
  // Вставка поза клітинкою (у клітинках працює її власний обробник paste).
  document.addEventListener('paste', e => {
    if (e.defaultPrevented || clipboardBelongsElsewhere()) return;
    const el = document.activeElement;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
    const text = e.clipboardData?.getData('text/plain');
    const internal = isInternalClipboardData(e.clipboardData);
    if (!text && !internal) return;
    e.preventDefault();
    pasteToGrid(text, active.c, active.r, { internal });
  });
}

function serializeSelectionToTsv() {
  const b = getBounds();
  const rows = [];
  for (let r = b.rMin; r <= b.rMax; r++) {
    const cols = [];
    for (let c = b.cMin; c <= b.cMax; c++) {
      const id = getCellId(c, r);
      const raw = cellData[id] ?? '';
      // Copy computed results, not raw formulas.
      let val;
      if (String(raw).startsWith('=')) {
        // Прихованих і далеких клітинок у DOM немає — їхній результат рахуємо з моделі.
        val = cellInp[r]?.[c]?.value ?? (window.TablesCalculation ? cellDisplayText(id) : raw);
      } else {
        val = raw;
      }
      cols.push(String(val));
    }
    rows.push(cols.join('\t'));
  }
  return rows.join('\n');
}

function fallbackCopyText(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch (_) { }
  ta.remove();
}

// Чи збігається текст для вставки з нашим внутрішнім буфером (копіювали в застосунку).
function isInternalPaste(text) {
  return internalClipboard !== null
    && internalClipboardKey !== ''
    && normalizeTsv(text) === internalClipboardKey;
}

function isInternalClipboardData(clipboardData) {
  return internalClipboardToken !== ''
    && clipboardData?.getData?.(CLIPBOARD_TOKEN_TYPE) === internalClipboardToken;
}

// recalculateAll не чіпає клітинку з фокусом, тож вставлене в неї показуємо окремо.
function showPastedValueInFocusedCell() {
  const input = document.activeElement;
  if (!input?.classList?.contains('cell-input')) return;
  const td = input.closest('td');
  const value = getCalculatedCellValue(td.dataset.id);
  input.value = formatDisplayValue(value, td);
  applyCellType(td, value);
}

function pasteToGrid(text, startC, startR, opts = {}) {
  const mergesBefore = JSON.stringify(sheetMerges);
  applyTsvToGridData(text, startC, startR, opts);
  if (JSON.stringify(sheetMerges) !== mergesBefore) rebuildGrid();

  recalculateAll();
  showPastedValueInFocusedCell();
  persistStateToStorage();
  setSaveBadge();
  saveToHistory();
}

function applyTsvToGridData(text, startC, startR, { internal = false } = {}) {
  if (internal || isInternalPaste(text)) {
    applyInternalClipboard(startC, startR);
    return;
  }

  const lines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();

  const data = lines.map(line => line.split('\t'));
  const rowCount = data.length;
  const colCount = Math.max(...data.map(r => r.length));

  ensureGridSize(startR + rowCount - 1, startC + colCount);

  for (let rr = 0; rr < rowCount; rr++) {
    for (let cc = 0; cc < data[rr].length; cc++) {
      const r = startR + rr;
      const c = startC + cc;
      // Приховані клітинки об'єднань лишаються порожніми.
      if (r < 1 || r > ROWS || c < 0 || c >= COL_COUNT || isMergeCovered(sheetMerges, c, r)) continue;
      cellData[getCellId(c, r)] = data[rr][cc];
    }
  }
}

// Внутрішня вставка: формули зі зсувом відносних посилань і формат клітинок.
function applyInternalClipboard(startC, startR) {
  const clip = internalClipboard;
  const rowDelta = startR - clip.startR;
  const colDelta = startC - clip.startC;
  const rowCount = clip.cells.length;
  const colCount = Math.max(...clip.cells.map(r => r.length));

  ensureGridSize(startR + rowCount - 1, startC + colCount);

  // Вставлений діапазон замінює об'єднання, які зачіпає, скопійованими.
  const area = [startC, startR, startC + colCount - 1, startR + rowCount - 1];
  const pastedMerges = (clip.merges || [])
    .map(merge => [merge[0] + startC, merge[1] + startR, merge[2] + startC, merge[3] + startR])
    .filter(merge => merge[2] < COL_COUNT && merge[3] <= ROWS);
  if (pastedMerges.length || sheetMerges.some(merge => mergesIntersect(merge, area))) {
    sheetMerges = [...sheetMerges.filter(merge => !mergesIntersect(merge, area)), ...pastedMerges];
  }

  for (let rr = 0; rr < rowCount; rr++) {
    const cols = clip.cells[rr];
    for (let cc = 0; cc < cols.length; cc++) {
      const r = startR + rr;
      const c = startC + cc;
      if (r < 1 || r > ROWS || c < 0 || c >= COL_COUNT) continue;
      // Під об'єднанням нічого не лишається: інакше приховане значення рахувалося б у формулах.
      if (isMergeCovered(sheetMerges, c, r)) {
        delete cellData[getCellId(c, r)];
        setCellStyle(c, r, '');
        continue;
      }
      setCellStyle(c, r, clip.styles[rr][cc]);
      const raw = cols[cc];
      cellData[getCellId(c, r)] = String(raw).startsWith('=')
        ? offsetFormulaRefs(raw, rowDelta, colDelta)
        : raw;
    }
  }
}

window.TablesClipboard = {
  applyTsvToGridData,
  copySelectionToClipboard,
  fallbackCopyText,
  initNativeClipboard,
  isInternalClipboardData,
  isInternalPaste,
  pasteToGrid,
  runClipboardCommand,
  serializeSelectionToTsv
};
