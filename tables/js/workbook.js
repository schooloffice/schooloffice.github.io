// ---- CSV ----
function exportCSV() {
  const b = getBounds();
  const multi = (b.cMin !== b.cMax) || (b.rMin !== b.rMax);

  // used range
  let cMax = 0;
  let rMax = 1;

  if (!multi) {
    for (const key of Object.keys(cellData)) {
      const p = parseCellId(key);
      if (!p) continue;
      if (cellData[key] === undefined || cellData[key] === null || cellData[key] === '') continue;
      cMax = Math.max(cMax, p.cIdx);
      rMax = Math.max(rMax, p.r);
    }
    cMax = Math.max(cMax, 0);
    rMax = Math.max(rMax, 1);
  }

  const out = [];
  const delim = ';'; // зручно для Excel (UA)

  const fromC = multi ? b.cMin : 0;
  const toC   = multi ? b.cMax : Math.min(cMax, COL_COUNT - 1);
  const fromR = multi ? b.rMin : 1;
  const toR   = multi ? b.rMax : Math.min(rMax, ROWS);

  for (let r = fromR; r <= toR; r++) {
    const row = [];
    for (let c = fromC; c <= toC; c++) {
      const id = getCellId(c, r);
      const raw = cellData[id] ?? '';
      // Експортуємо обчислене значення, а не формулу
      let val;
      if (String(raw).startsWith('=')) {
        val = getCalculatedCellValue(id);
      } else {
        val = protectCSVText(raw);
      }
      row.push(escapeCSV(String(val ?? ''), delim));
    }
    // В одній колонці роздільника немає, тож десяткову кому захищаємо лапками.
    const single = row.length === 1 && row[0].includes(',') && !row[0].startsWith('"');
    out.push(single ? `"${row[0]}"` : row.join(delim));
  }

  const csv = out.join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }); // BOM для Excel
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  const dt = new Date();
  const stamp = dt.toISOString().slice(0, 19).replace(/[:T]/g, '-');
  a.href = url;
  a.download = `${normalizeFileName(workbookName)}_${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

function protectCSVText(value) {
  const text = String(value ?? '');
  // Від'ємне число — не формула: без апострофа воно лишається числом після повторного відкриття.
  if (/^-\d/.test(text) && Number.isFinite(Number(normalizeNumberText(text)))) return text;
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

function escapeCSV(val, delim) {
  const s = String(val ?? '');
  if (s.includes('"')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  if (s.includes(delim) || s.includes('\n') || s.includes('\r')) {
    return '"' + s + '"';
  }
  return s;
}

function triggerCSVImport() {
  const inp = document.getElementById('csvFileInput');
  if (!inp) return;
  inp.value = '';
  inp.click();
}

// Роздільник CSV: десяткові коми («1 234,5;2,5») не рахуємо як роздільники.
function detectCSVDelimiter(src) {
  const lines = src.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const firstLine = lines[0];
  const semiCount = (firstLine.match(/;/g) || []).length;
  if (semiCount) {
    const commaCount = (firstLine.match(/,/g) || []).length;
    const decimalCount = (firstLine.match(/\d,(?=\d)/g) || []).length;
    return semiCount > commaCount - decimalCount ? ';' : ',';
  }
  // Заголовок без роздільників, а далі коми лише всередині чисел — це одна колонка.
  const oneColumn = !firstLine.includes(',') && !src.includes(';')
    && lines.every(line => !line.includes(',') || Number.isFinite(Number(normalizeNumberText(line))));
  return oneColumn ? ';' : ',';
}

function parseCSV(text) {
  const src = String(text || '');
  const delim = detectCSVDelimiter(src);

  const rows = [];
  let row = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];

    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }

    if (ch === delim) {
      row.push(cur);
      cur = '';
      continue;
    }

    if (ch === '\n') {
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
      continue;
    }

    if (ch === '\r') {
      // handle CRLF
      if (src[i + 1] === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
      continue;
    }

    cur += ch;
  }

  row.push(cur);
  rows.push(row);

  // trim trailing empty rows
  while (rows.length && rows[rows.length - 1].every(v => v === '')) rows.pop();
  return rows;
}

function importCSVText(text) {
  // Зберігаємо поточний стан ДО перезапису — щоб undo міг відновити
  saveToHistory();

  const rows = parseCSV(text);
  const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const needRows = rows.length;

  ensureGridSize(Math.max(ROWS, needRows), Math.max(COL_COUNT, maxCols));

  // overwrite
  cellData = {};
  cellStyles = {};
  sheetMerges = [];
  freezePanes = { rows: 0, cols: 0 };
  hiddenRows = [];
  hiddenCols = [];

  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      const id = getCellId(c, r + 1);
      const v = rows[r][c];
      if (v !== '') cellData[id] = v;
    }
  }

  rebuildGrid();
  recalculateAll();
  persistStateToStorage();
  initFileNameUi();
  initMenusAndToolbar();
  restoreUiState();
  setSaveBadge();
  saveToHistory();
}

// ---- Data utilities ----
function clearAll() {
  sheets = [makeSheet('Аркуш1')];
  workbookNames = [];
  activeSheet = 0;
  rowFilter = null;
  loadGlobalsFromSheet(0);
  persistStateToStorage();
  rebuildGrid();
  recalculateAll();
  renderSheetTabs();
  window.OfficeShell?.fileOpened?.();
  saveToHistory();
  markWorkbookSaved();
}
