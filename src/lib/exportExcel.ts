import ExcelJS from 'exceljs';
import { InventoryItem } from './types';

export interface ExportMeta {
    branchName?: string;
    warehouseName?: string;
    supplierName?: string;
    fromDate?: string;
    toDate?: string;
}

const MONTH_NAMES_ID: Record<string, string> = {
    Jan: 'Januari', Feb: 'Februari', Mar: 'Maret', Apr: 'April',
    May: 'Mei', Jun: 'Juni', Jul: 'Juli', Aug: 'Agustus',
    Sep: 'September', Oct: 'Oktober', Nov: 'November', Dec: 'Desember',
};

const FONT_FAMILY = 'Calibri';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
};

const HEADER_BORDER: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF0F172A' } },
    left: { style: 'thin', color: { argb: 'FF334155' } },
    bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
    right: { style: 'thin', color: { argb: 'FF334155' } },
};

const TOTAL_BORDER: Partial<ExcelJS.Borders> = {
    top: { style: 'medium', color: { argb: 'FF1E293B' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'double', color: { argb: 'FF1E293B' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const NUM_FMT_IDR = '"Rp "#,##0';
const NUM_FMT_INT = '#,##0';
const NUM_FMT_DEC1 = '#,##0.0';
const NUM_FMT_DEC2 = '#,##0.00';
const NUM_FMT_PCT = '0.00"%"';

const round0 = (n: number) => Math.round(n || 0);
const round1 = (n: number) => parseFloat((n || 0).toFixed(1));
const round2 = (n: number) => parseFloat((n || 0).toFixed(2));

/** Compute indices of the last 2 complete months (excluding current month) — matches MonthlyTrendView */
function getLast2CompleteMonthIndices(items: InventoryItem[]): number[] {
    const sample = items.find(i => i.monthlySales && i.monthlySales.length > 0);
    if (!sample || sample.monthlySales.length < 2) return [];
    const headers = sample.monthlySales;
    const now = new Date();
    const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const indices: number[] = [];
    for (let i = headers.length - 1; i >= 0 && indices.length < 2; i--) {
        const h = headers[i];
        const mIdx = new Date(`${h.month} 1, ${h.year}`).getMonth() + 1;
        const mKey = `${h.year}-${String(mIdx).padStart(2, '0')}`;
        if (mKey !== currentMonthKey) {
            indices.unshift(i);
        }
    }
    return indices;
}

function computeAvg2m(item: InventoryItem, last2Indices: number[]): number {
    if (last2Indices.length < 2) return 0;
    const sum = last2Indices.reduce((s, idx) => s + (item.monthlySales?.[idx]?.qty || 0), 0);
    return round1(sum / 2);
}

function getAvg2mHeaderLabel(items: InventoryItem[], last2Indices: number[]): string {
    const sample = items.find(i => i.monthlySales && i.monthlySales.length > 0);
    if (!sample || last2Indices.length < 2) return 'Avg 2 Bln';
    const m1 = sample.monthlySales[last2Indices[0]];
    const m2 = sample.monthlySales[last2Indices[1]];
    const n1 = MONTH_NAMES_ID[m1?.month] || m1?.month || '?';
    const n2 = MONTH_NAMES_ID[m2?.month] || m2?.month || '?';
    return `Avg ${n1} & ${n2}`;
}

interface ColumnDef {
    header: string;
    key: string;
    width?: number;
    align?: 'left' | 'center' | 'right';
    numFmt?: string;
    headerFill?: string; // optional override per column (e.g. amber for Avg 2 Bln)
}

function buildSubtitle(items: InventoryItem[], meta?: ExportMeta): string {
    const now = new Date();
    const printedAt = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const parts: string[] = [
        `Cabang: ${meta?.branchName || 'Semua Cabang'}`,
        `Gudang: ${meta?.warehouseName || 'Semua Gudang'}`,
        `Supplier: ${meta?.supplierName || 'Semua Supplier'}`,
    ];
    if (meta?.fromDate && meta?.toDate) {
        parts.push(`Periode: ${meta.fromDate} s/d ${meta.toDate}`);
    }
    parts.push(`Total SKU: ${items.length.toLocaleString('id-ID')}`);
    parts.push(`Dicetak: ${printedAt}`);
    return parts.join('  |  ');
}

function styleStatusCell(cell: ExcelJS.Cell, status: string) {
    const s = (status || '').toUpperCase();
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    if (s === 'CRITICAL' || s.startsWith('MERAH')) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
        cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFB91C1C' } };
    } else if (s === 'REORDER' || s.startsWith('WASPADA')) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEDD5' } };
        cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFC2410C' } };
    } else if (s === 'OK' || s === 'AMAN') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
        cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FF15803D' } };
    } else if (s === 'OVERSTOCK') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
        cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FF1D4ED8' } };
    } else if (s === 'DEAD') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
        cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FF475569' } };
    }
}

function styleAbcCell(cell: ExcelJS.Cell, abc: string) {
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    if (abc === 'A') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
        cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FF166534' } };
    } else if (abc === 'B') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
        cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFB45309' } };
    } else if (abc === 'C') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
        cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FF475569' } };
    }
}

interface SheetBuilderOptions {
    wb: ExcelJS.Workbook;
    sheetName: string;
    title: string;
    subtitle: string;
    headerColor: string; // hex without #, e.g. '1E3A8A'
    columns: ColumnDef[];
    rows: Record<string, any>[];
    freezeCols?: number;
    sumKeys?: string[];
    onRowStyled?: (row: ExcelJS.Row, data: Record<string, any>, rowIndex: number) => void;
}

function createStyledSheet(opts: SheetBuilderOptions): ExcelJS.Worksheet {
    const {
        wb,
        sheetName,
        title,
        subtitle,
        headerColor,
        columns,
        rows,
        freezeCols = 3,
        sumKeys = [],
        onRowStyled,
    } = opts;

    const ws = wb.addWorksheet(sheetName, {
        views: [{ state: 'frozen', ySplit: 4, xSplit: Math.min(freezeCols, columns.length) }],
    });

    const colCount = columns.length;

    // Row 1: Title Banner
    ws.mergeCells(1, 1, 1, colCount);
    const titleCell = ws.getCell(1, 1);
    titleCell.value = title;
    titleCell.font = { name: FONT_FAMILY, size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${headerColor}` } };
    titleCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
    ws.getRow(1).height = 28;

    // Row 2: Subtitle / Filter Metadata
    ws.mergeCells(2, 1, 2, colCount);
    const subCell = ws.getCell(2, 1);
    subCell.value = subtitle;
    subCell.font = { name: FONT_FAMILY, size: 9.5, italic: true, color: { argb: 'FF334155' } };
    subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    subCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
    ws.getRow(2).height = 20;

    // Row 3: Spacer
    ws.getRow(3).height = 8;

    // Row 4: Table Header
    const headerRow = ws.getRow(4);
    headerRow.height = 28;
    columns.forEach((col, idx) => {
        const cell = headerRow.getCell(idx + 1);
        cell.value = col.header;
        cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: `FF${col.headerFill || headerColor}` },
        };
        cell.alignment = { horizontal: col.align || 'center', vertical: 'middle', wrapText: true };
        cell.border = HEADER_BORDER;
    });

    // Enable AutoFilter on Row 4
    ws.autoFilter = {
        from: { row: 4, column: 1 },
        to: { row: 4 + rows.length, column: colCount },
    };

    // Data Rows (Row 5+)
    rows.forEach((data, rIdx) => {
        const row = ws.getRow(5 + rIdx);
        row.height = 20;
        const isZebra = rIdx % 2 === 1;

        columns.forEach((col, cIdx) => {
            const cell = row.getCell(cIdx + 1);
            cell.value = data[col.key] ?? '';
            cell.font = { name: FONT_FAMILY, size: 10, color: { argb: 'FF0F172A' } };
            cell.alignment = {
                horizontal: col.align || (col.numFmt ? 'right' : 'left'),
                vertical: 'middle',
            };
            if (col.numFmt && typeof data[col.key] === 'number') {
                cell.numFmt = col.numFmt;
            }
            if (isZebra) {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
            }
            cell.border = THIN_BORDER;
        });

        if (onRowStyled) {
            onRowStyled(row, data, rIdx);
        }
    });

    // Optional Totals Row
    if (sumKeys.length > 0 && rows.length > 0) {
        const totalRowIdx = 5 + rows.length;
        const totalRow = ws.getRow(totalRowIdx);
        totalRow.height = 24;
        const sumSet = new Set(sumKeys);

        columns.forEach((col, cIdx) => {
            const cell = totalRow.getCell(cIdx + 1);
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
            cell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FF0F172A' } };
            cell.border = TOTAL_BORDER;

            if (cIdx === 0) {
                cell.value = 'TOTAL';
                cell.alignment = { horizontal: 'center', vertical: 'middle' };
            } else if (sumSet.has(col.key)) {
                const sumVal = rows.reduce((s, r) => s + (typeof r[col.key] === 'number' ? r[col.key] : 0), 0);
                cell.value = col.numFmt === NUM_FMT_DEC1 ? round1(sumVal) : round0(sumVal);
                cell.alignment = { horizontal: 'right', vertical: 'middle' };
                if (col.numFmt) cell.numFmt = col.numFmt;
            } else {
                cell.value = '';
            }
        });
    }

    // Smart Auto-Fit Column Widths
    columns.forEach((col, cIdx) => {
        if (col.width) {
            ws.getColumn(cIdx + 1).width = col.width;
            return;
        }
        let maxLen = col.header.length;
        const sampleRows = rows.slice(0, 300);
        for (const r of sampleRows) {
            const val = r[col.key];
            if (val === null || val === undefined) continue;
            let len = String(val).length;
            if (col.numFmt === NUM_FMT_IDR && typeof val === 'number') {
                len = `Rp ${Math.round(val).toLocaleString('id-ID')}`.length;
            }
            if (len > maxLen) maxLen = len;
        }
        ws.getColumn(cIdx + 1).width = Math.min(Math.max(maxLen + 3, 8), 38);
    });

    return ws;
}

export async function exportAllAnalysis(items: InventoryItem[], meta?: ExportMeta): Promise<void> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Inventory Intelligence — Gama Agro Sejati';
    wb.created = new Date();

    const subtitle = buildSubtitle(items, meta);
    const last2Indices = getLast2CompleteMonthIndices(items);
    const avg2mLabel = getAvg2mHeaderLabel(items, last2Indices);

    // ===== Sheet 1: Dashboard Summary =====
    {
        const totalValue = items.reduce((s, i) => s + i.stockValue, 0);
        const totalRevenue = items.reduce((s, i) => s + i.annualRevenue, 0);
        const totalStock = items.reduce((s, i) => s + i.stock, 0);
        const avgTurnoverList = items.filter(i => i.turnoverRate > 0);
        const avgTurnover = avgTurnoverList.length > 0
            ? round2(avgTurnoverList.reduce((s, i) => s + i.turnoverRate, 0) / avgTurnoverList.length)
            : 0;
        const redStockItems = items.filter(i => {
            const avg = computeAvg2m(i, last2Indices);
            return avg > 0 && i.stock / avg < 1;
        });

        const summaryRows: Record<string, any>[] = [
            { kategori: 'RINGKASAN UTAMA', metrik: 'Total SKU', nilai: items.length, keterangan: 'Jumlah item aktif terfilter' },
            { kategori: 'RINGKASAN UTAMA', metrik: 'Total Qty Stock', nilai: round1(totalStock), keterangan: 'Total kuantitas stok gudang' },
            { kategori: 'RINGKASAN UTAMA', metrik: 'Total Nilai Stock (Rp)', nilai: round0(totalValue), keterangan: 'Valuasi persediaan saat ini' },
            { kategori: 'RINGKASAN UTAMA', metrik: 'Total Revenue (Rp)', nilai: round0(totalRevenue), keterangan: 'Total penjualan pada periode aktif' },
            { kategori: 'RINGKASAN UTAMA', metrik: 'Rata-rata Turnover', nilai: avgTurnover, keterangan: 'Perputaran persediaan rata-rata' },
            { kategori: 'RINGKASAN UTAMA', metrik: `Item Stock Merah (< ${avg2mLabel})`, nilai: redStockItems.length, keterangan: 'Stok kurang dari rata-rata 2 bulan terakhir' },
            { kategori: 'STATUS STOK', metrik: 'CRITICAL', nilai: items.filter(i => i.status === 'CRITICAL').length, keterangan: 'Stok <= Safety Stock (segera order)' },
            { kategori: 'STATUS STOK', metrik: 'REORDER', nilai: items.filter(i => i.status === 'REORDER').length, keterangan: 'Stok <= Reorder Point' },
            { kategori: 'STATUS STOK', metrik: 'OK', nilai: items.filter(i => i.status === 'OK').length, keterangan: 'Stok dalam batas aman' },
            { kategori: 'STATUS STOK', metrik: 'OVERSTOCK', nilai: items.filter(i => i.status === 'OVERSTOCK').length, keterangan: 'Stok berlebih (> 90 hari supply)' },
            { kategori: 'KATEGORI DEMAND', metrik: 'FAST Moving', nilai: items.filter(i => i.demandCategory === 'FAST').length, keterangan: 'Avg penjualan >= 5/hari' },
            { kategori: 'KATEGORI DEMAND', metrik: 'SLOW Moving', nilai: items.filter(i => i.demandCategory === 'SLOW').length, keterangan: 'Avg penjualan 0.5 - 5/hari' },
            { kategori: 'KATEGORI DEMAND', metrik: 'NON-MOVING', nilai: items.filter(i => i.demandCategory === 'NON-MOVING').length, keterangan: 'Avg penjualan < 0.5/hari' },
            { kategori: 'KATEGORI DEMAND', metrik: 'DEAD Stock', nilai: items.filter(i => i.demandCategory === 'DEAD').length, keterangan: 'Tidak ada penjualan' },
        ];

        // Supplier breakdown appended cleanly below
        const supMap = new Map<string, { sku: number; value: number; rev: number }>();
        for (const it of items) {
            const sup = (it.supplier || '').trim() || 'Belum Diisi';
            const cur = supMap.get(sup) || { sku: 0, value: 0, rev: 0 };
            cur.sku++;
            cur.value += it.stockValue;
            cur.rev += it.annualRevenue;
            supMap.set(sup, cur);
        }
        const sortedSups = Array.from(supMap.entries()).sort((a, b) => b[1].value - a[1].value);
        for (const [supName, stat] of sortedSups) {
            summaryRows.push({
                kategori: 'PER SUPPLIER',
                metrik: `${supName} (${stat.sku} SKU)`,
                nilai: round0(stat.value),
                keterangan: `Revenue: Rp ${round0(stat.rev).toLocaleString('id-ID')}`,
            });
        }

        createStyledSheet({
            wb,
            sheetName: 'Dashboard Summary',
            title: '📊 RINGKASAN ANALISA INVENTORY',
            subtitle,
            headerColor: '1E3A8A',
            freezeCols: 0,
            columns: [
                { header: 'Bagian', key: 'kategori', width: 20, align: 'center' },
                { header: 'Metrik / Supplier', key: 'metrik', width: 38, align: 'left' },
                { header: 'Nilai', key: 'nilai', width: 22, align: 'right', numFmt: NUM_FMT_INT },
                { header: 'Keterangan', key: 'keterangan', width: 44, align: 'left' },
            ],
            rows: summaryRows,
            onRowStyled: (row, data) => {
                const metrik = String(data.metrik || '');
                const valCell = row.getCell(3);
                if (metrik.includes('(Rp)') || data.kategori === 'PER SUPPLIER') {
                    valCell.numFmt = NUM_FMT_IDR;
                } else if (metrik === 'Rata-rata Turnover') {
                    valCell.numFmt = NUM_FMT_DEC2;
                }
                const catCell = row.getCell(1);
                catCell.font = { name: FONT_FAMILY, size: 9.5, bold: true, color: { argb: 'FF1E3A8A' } };
                if (['CRITICAL', 'REORDER', 'OK', 'OVERSTOCK'].includes(metrik)) {
                    styleStatusCell(row.getCell(2), metrik);
                }
                if (metrik.startsWith('Item Stock Merah')) {
                    row.getCell(2).font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFB91C1C' } };
                    valCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                    valCell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFB91C1C' } };
                }
            },
        });
    }

    // ===== Sheet 2: Monthly Trends (Lengkap: Monthly + Total + Stock Merah + Avg 2 Bln!) =====
    {
        const trendItems = [...items].sort((a, b) => b.totalSalesQty - a.totalSalesQty);
        const sample = trendItems.find(i => i.monthlySales && i.monthlySales.length > 0);
        if (sample) {
            const monthHeaders = sample.monthlySales.map(m => `${m.month} ${m.year}`);
            const last2Set = new Set(last2Indices);

            const columns: ColumnDef[] = [
                { header: 'No', key: 'no', width: 6, align: 'center', numFmt: NUM_FMT_INT },
                { header: 'Kode', key: 'itemNo', width: 15, align: 'left' },
                { header: 'Nama Barang', key: 'name', width: 34, align: 'left' },
                { header: 'Supplier', key: 'supplier', width: 24, align: 'left' },
                { header: 'Unit', key: 'unit', width: 8, align: 'center' },
                { header: 'Trend', key: 'trend', width: 10, align: 'center' },
                ...monthHeaders.map((mh, idx) => ({
                    header: mh,
                    key: `m_${idx}`,
                    width: 11,
                    align: 'right' as const,
                    numFmt: NUM_FMT_DEC1,
                    headerFill: last2Set.has(idx) ? '065F46' : undefined,
                })),
                { header: 'Total Terjual', key: 'totalSalesQty', width: 14, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0F766E' },
                { header: 'Stock', key: 'stock', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '064E3B' },
                { header: 'Bisa Dijual', key: 'availableToSell', width: 14, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0D9488' },
                { header: avg2mLabel, key: 'avg2m', width: 18, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: 'D97706' },
                { header: 'Status Stock', key: 'stockFlag', width: 18, align: 'center', headerFill: 'B45309' },
            ];

            const rows = trendItems.map((item, i) => {
                const salesArr = item.monthlySales.map(m => m.qty);
                const firstHalf = salesArr.slice(0, 3).reduce((s, v) => s + v, 0);
                const lastHalf = salesArr.slice(-3).reduce((s, v) => s + v, 0);
                const trend = lastHalf > firstHalf * 1.1 ? 'Naik ↑' : lastHalf < firstHalf * 0.9 ? 'Turun ↓' : 'Stabil →';
                const avg2m = computeAvg2m(item, last2Indices);
                const stockRatio = avg2m > 0 ? item.stock / avg2m : 999;
                const stockFlag = avg2m <= 0
                    ? 'NO SALES'
                    : stockRatio < 1
                        ? 'MERAH (< Avg)'
                        : stockRatio < 2
                            ? 'WASPADA (< 2x)'
                            : 'AMAN';

                const row: Record<string, any> = {
                    no: i + 1,
                    itemNo: item.itemNo,
                    name: item.name,
                    supplier: (item.supplier || '').trim() || 'Belum Diisi',
                    unit: item.unit,
                    trend,
                    totalSalesQty: round1(item.totalSalesQty),
                    stock: round1(item.stock),
                    availableToSell: round1(item.availableToSell ?? item.stock),
                    avg2m,
                    stockFlag,
                    _stockRatio: stockRatio,
                };
                item.monthlySales.forEach((m, idx) => {
                    row[`m_${idx}`] = round1(m.qty);
                });
                return row;
            });

            const stockColIndex = 6 + monthHeaders.length + 2; // 1-based: 6 fixed + months + totalSalesQty + stock
            const availColIndex = stockColIndex + 1;
            const avgColIndex = stockColIndex + 2;
            const flagColIndex = stockColIndex + 3;

            createStyledSheet({
                wb,
                sheetName: 'Monthly Trends',
                title: '📈 MONTHLY SALES TREND, STOCK & AVG 2 BULAN',
                subtitle,
                headerColor: '047857',
                freezeCols: 3,
                columns,
                rows,
                sumKeys: [...monthHeaders.map((_, idx) => `m_${idx}`), 'totalSalesQty', 'stock', 'availableToSell', 'avg2m'],
                onRowStyled: (row, data) => {
                    // Highlight last 2 months softly
                    last2Indices.forEach(mIdx => {
                        const cell = row.getCell(7 + mIdx);
                        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEFCE8' } };
                    });

                    // Stock cell conditional color — exact match with MonthlyTrendView UI!
                    const stockCell = row.getCell(stockColIndex);
                    const ratio = data._stockRatio as number;
                    if (ratio < 1) {
                        stockCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                        stockCell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFB91C1C' } };
                    } else if (ratio < 2) {
                        stockCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEDD5' } };
                        stockCell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFC2410C' } };
                    } else {
                        stockCell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FF0F172A' } };
                    }

                    // Bisa Dijual cell — red bold if negative (oversold control)
                    const availCell = row.getCell(availColIndex);
                    if ((data.availableToSell as number) < 0) {
                        availCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                        availCell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFB91C1C' } };
                    } else {
                        availCell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FF0F766E' } };
                    }

                    // Avg 2 Bln warm amber highlight
                    const avgCell = row.getCell(avgColIndex);
                    avgCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
                    avgCell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FF92400E' } };

                    // Status Stock badge
                    styleStatusCell(row.getCell(flagColIndex), data.stockFlag);
                },
            });
        }
    }

    // ===== Sheet 3: All Inventory =====
    {
        const rows = items.map((item, i) => ({
            no: i + 1,
            itemNo: item.itemNo,
            name: item.name,
            supplier: (item.supplier || '').trim() || 'Belum Diisi',
            category: item.category,
            stock: round1(item.stock),
            soBooked: round1(item.soBookedQty || 0),
            availableToSell: round1(item.availableToSell ?? item.stock),
            unit: item.unit,
            price: round0(item.price),
            cost: round0(item.cost),
            stockValue: round0(item.stockValue),
            reorderPoint: round1(item.reorderPoint),
            safetyStock: round1(item.safetyStock),
            minStock: round1(item.minStock),
            maxStock: round1(item.maxStock),
            poOutstanding: round1(item.poOutstanding),
            netShortage: round1(item.netShortage),
            suggestedOrder: round1(item.suggestedOrder),
            avgDaily: round2(item.averageDailyUsage),
            avg2m: computeAvg2m(item, last2Indices),
            stdDev: round2(item.standardDeviation),
            dos: isFinite(item.daysOfSupply) ? Math.min(Math.round(item.daysOfSupply), 99999) : 99999,
            status: item.status,
            abcClass: item.abcClass,
            xyzClass: item.xyzClass,
            eoq: round1(item.eoq),
            turnover: round2(item.turnoverRate),
            demand: item.demandCategory,
            stockAge: item.stockAgeDays,
            totalSalesQty: round1(item.totalSalesQty),
            revenue: round0(item.annualRevenue),
        }));

        createStyledSheet({
            wb,
            sheetName: 'All Inventory',
            title: '📦 ALL INVENTORY — DATA LENGKAP',
            subtitle,
            headerColor: '1E3A8A',
            freezeCols: 3,
            columns: [
                { header: 'No', key: 'no', width: 6, align: 'center', numFmt: NUM_FMT_INT },
                { header: 'Kode', key: 'itemNo', width: 15, align: 'left' },
                { header: 'Nama Barang', key: 'name', width: 34, align: 'left' },
                { header: 'Supplier', key: 'supplier', width: 24, align: 'left' },
                { header: 'Kategori', key: 'category', width: 14, align: 'center' },
                { header: 'Stock', key: 'stock', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'SO Approved', key: 'soBooked', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0F766E' },
                { header: 'Bisa Dijual', key: 'availableToSell', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0D9488' },
                { header: 'Unit', key: 'unit', width: 8, align: 'center' },
                { header: 'Harga Jual', key: 'price', width: 15, align: 'right', numFmt: NUM_FMT_IDR },
                { header: 'Harga Pokok', key: 'cost', width: 15, align: 'right', numFmt: NUM_FMT_IDR },
                { header: 'Nilai Stock', key: 'stockValue', width: 18, align: 'right', numFmt: NUM_FMT_IDR },
                { header: 'ROP', key: 'reorderPoint', width: 10, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Safety Stock', key: 'safetyStock', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Min Stock', key: 'minStock', width: 11, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Max Stock', key: 'maxStock', width: 11, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'PO Outst.', key: 'poOutstanding', width: 11, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Net Shortage', key: 'netShortage', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Saran Order', key: 'suggestedOrder', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Avg/Hari', key: 'avgDaily', width: 11, align: 'right', numFmt: NUM_FMT_DEC2 },
                { header: avg2mLabel, key: 'avg2m', width: 17, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: 'D97706' },
                { header: 'Std Dev', key: 'stdDev', width: 10, align: 'right', numFmt: NUM_FMT_DEC2 },
                { header: 'DoS (hr)', key: 'dos', width: 11, align: 'right', numFmt: NUM_FMT_INT },
                { header: 'Status', key: 'status', width: 13, align: 'center' },
                { header: 'ABC', key: 'abcClass', width: 7, align: 'center' },
                { header: 'XYZ', key: 'xyzClass', width: 7, align: 'center' },
                { header: 'EOQ', key: 'eoq', width: 10, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Turnover', key: 'turnover', width: 10, align: 'right', numFmt: NUM_FMT_DEC2 },
                { header: 'Demand', key: 'demand', width: 13, align: 'center' },
                { header: 'Umur Stock (hr)', key: 'stockAge', width: 14, align: 'right', numFmt: NUM_FMT_INT },
                { header: 'Total Terjual', key: 'totalSalesQty', width: 14, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Total Revenue', key: 'revenue', width: 18, align: 'right', numFmt: NUM_FMT_IDR },
            ],
            rows,
            sumKeys: ['stock', 'soBooked', 'availableToSell', 'stockValue', 'poOutstanding', 'netShortage', 'suggestedOrder', 'totalSalesQty', 'revenue'],
            onRowStyled: (row, data) => {
                if ((data.availableToSell as number) < 0) {
                    const c = row.getCell(8);
                    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                    c.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFB91C1C' } };
                }
                styleStatusCell(row.getCell(24), data.status);
                styleAbcCell(row.getCell(25), data.abcClass);
            },
        });
    }

    // ===== Sheet 4: ROP Analysis =====
    {
        const order: Record<string, number> = { CRITICAL: 0, REORDER: 1, OK: 2, OVERSTOCK: 3 };
        const rows = [...items]
            .sort((a, b) => (order[a.status] ?? 2) - (order[b.status] ?? 2))
            .map((item, i) => ({
                no: i + 1,
                itemNo: item.itemNo,
                name: item.name,
                supplier: (item.supplier || '').trim() || 'Belum Diisi',
                stock: round1(item.stock),
                soBooked: round1(item.soBookedQty || 0),
                availableToSell: round1(item.availableToSell ?? item.stock),
                unit: item.unit,
                rop: round1(item.reorderPoint),
                safety: round1(item.safetyStock),
                po: round1(item.poOutstanding),
                shortage: round1(item.netShortage),
                suggested: round1(item.suggestedOrder),
                avgDaily: round2(item.averageDailyUsage),
                dos: isFinite(item.daysOfSupply) ? Math.min(Math.round(item.daysOfSupply), 99999) : 99999,
                stockValue: round0(item.stockValue),
                status: item.status,
            }));

        createStyledSheet({
            wb,
            sheetName: 'ROP Analysis',
            title: '🎯 REORDER POINT (ROP) ANALYSIS',
            subtitle,
            headerColor: '1D4ED8',
            freezeCols: 3,
            columns: [
                { header: 'No', key: 'no', width: 6, align: 'center', numFmt: NUM_FMT_INT },
                { header: 'Kode', key: 'itemNo', width: 15, align: 'left' },
                { header: 'Nama Barang', key: 'name', width: 34, align: 'left' },
                { header: 'Supplier', key: 'supplier', width: 24, align: 'left' },
                { header: 'Stock', key: 'stock', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'SO Approved', key: 'soBooked', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0F766E' },
                { header: 'Bisa Dijual', key: 'availableToSell', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0D9488' },
                { header: 'Unit', key: 'unit', width: 8, align: 'center' },
                { header: 'ROP', key: 'rop', width: 10, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Safety Stock', key: 'safety', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'PO Outst.', key: 'po', width: 11, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Net Shortage', key: 'shortage', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Saran Order', key: 'suggested', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Avg/Hari', key: 'avgDaily', width: 11, align: 'right', numFmt: NUM_FMT_DEC2 },
                { header: 'DoS (hr)', key: 'dos', width: 11, align: 'right', numFmt: NUM_FMT_INT },
                { header: 'Nilai Stock', key: 'stockValue', width: 18, align: 'right', numFmt: NUM_FMT_IDR },
                { header: 'Status', key: 'status', width: 13, align: 'center' },
            ],
            rows,
            sumKeys: ['stock', 'soBooked', 'availableToSell', 'po', 'shortage', 'suggested', 'stockValue'],
            onRowStyled: (row, data) => {
                if ((data.availableToSell as number) < 0) {
                    const c = row.getCell(7);
                    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                    c.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFB91C1C' } };
                }
                styleStatusCell(row.getCell(17), data.status);
            },
        });
    }

    // ===== Sheet 5: ABC-XYZ Matrix =====
    {
        const totalRev = items.reduce((s, x) => s + x.annualRevenue, 0);
        const rows = [...items]
            .sort((a, b) => b.annualRevenue - a.annualRevenue)
            .map((item, i) => ({
                no: i + 1,
                itemNo: item.itemNo,
                name: item.name,
                supplier: (item.supplier || '').trim() || 'Belum Diisi',
                abc: item.abcClass,
                xyz: item.xyzClass,
                matrix: `${item.abcClass}${item.xyzClass}`,
                revenue: round0(item.annualRevenue),
                revPct: totalRev > 0 ? round2((item.annualRevenue / totalRev) * 100) : 0,
                totalSalesQty: round1(item.totalSalesQty),
                stock: round1(item.stock),
                soBooked: round1(item.soBookedQty || 0),
                availableToSell: round1(item.availableToSell ?? item.stock),
                unit: item.unit,
                stockValue: round0(item.stockValue),
                turnover: round2(item.turnoverRate),
                demand: item.demandCategory,
            }));

        createStyledSheet({
            wb,
            sheetName: 'ABC-XYZ Matrix',
            title: '🔠 ABC-XYZ MATRIX ANALYSIS',
            subtitle,
            headerColor: '4338CA',
            freezeCols: 3,
            columns: [
                { header: 'No', key: 'no', width: 6, align: 'center', numFmt: NUM_FMT_INT },
                { header: 'Kode', key: 'itemNo', width: 15, align: 'left' },
                { header: 'Nama Barang', key: 'name', width: 34, align: 'left' },
                { header: 'Supplier', key: 'supplier', width: 24, align: 'left' },
                { header: 'ABC', key: 'abc', width: 7, align: 'center' },
                { header: 'XYZ', key: 'xyz', width: 7, align: 'center' },
                { header: 'Matrix', key: 'matrix', width: 9, align: 'center' },
                { header: 'Revenue', key: 'revenue', width: 18, align: 'right', numFmt: NUM_FMT_IDR },
                { header: 'Revenue %', key: 'revPct', width: 12, align: 'right', numFmt: NUM_FMT_PCT },
                { header: 'Total Terjual', key: 'totalSalesQty', width: 14, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Stock', key: 'stock', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'SO Approved', key: 'soBooked', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0F766E' },
                { header: 'Bisa Dijual', key: 'availableToSell', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0D9488' },
                { header: 'Unit', key: 'unit', width: 8, align: 'center' },
                { header: 'Nilai Stock', key: 'stockValue', width: 18, align: 'right', numFmt: NUM_FMT_IDR },
                { header: 'Turnover', key: 'turnover', width: 10, align: 'right', numFmt: NUM_FMT_DEC2 },
                { header: 'Demand', key: 'demand', width: 13, align: 'center' },
            ],
            rows,
            sumKeys: ['revenue', 'totalSalesQty', 'stock', 'stockValue'],
            onRowStyled: (row, data) => {
                styleAbcCell(row.getCell(5), data.abc);
            },
        });
    }

    // ===== Sheet 6: EOQ Analysis =====
    {
        const rows = [...items]
            .sort((a, b) => b.eoq - a.eoq)
            .map((item, i) => {
                const annualDemand = Math.round(item.averageDailyUsage * 365);
                const ordersPerYear = item.eoq > 0 ? round1(annualDemand / item.eoq) : 0;
                return {
                    no: i + 1,
                    itemNo: item.itemNo,
                    name: item.name,
                    supplier: (item.supplier || '').trim() || 'Belum Diisi',
                    stock: round1(item.stock),
                    soBooked: round1(item.soBookedQty || 0),
                    availableToSell: round1(item.availableToSell ?? item.stock),
                    unit: item.unit,
                    avgDaily: round2(item.averageDailyUsage),
                    annualDemand,
                    eoq: round1(item.eoq),
                    ordersPerYear,
                    cost: round0(item.cost),
                    turnover: round2(item.turnoverRate),
                    status: item.status,
                };
            });

        createStyledSheet({
            wb,
            sheetName: 'EOQ Analysis',
            title: '📐 ECONOMIC ORDER QUANTITY (EOQ)',
            subtitle,
            headerColor: '4F46E5',
            freezeCols: 3,
            columns: [
                { header: 'No', key: 'no', width: 6, align: 'center', numFmt: NUM_FMT_INT },
                { header: 'Kode', key: 'itemNo', width: 15, align: 'left' },
                { header: 'Nama Barang', key: 'name', width: 34, align: 'left' },
                { header: 'Supplier', key: 'supplier', width: 24, align: 'left' },
                { header: 'Stock', key: 'stock', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'SO Approved', key: 'soBooked', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0F766E' },
                { header: 'Bisa Dijual', key: 'availableToSell', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0D9488' },
                { header: 'Unit', key: 'unit', width: 8, align: 'center' },
                { header: 'Avg/Hari', key: 'avgDaily', width: 11, align: 'right', numFmt: NUM_FMT_DEC2 },
                { header: 'Annual Demand', key: 'annualDemand', width: 15, align: 'right', numFmt: NUM_FMT_INT },
                { header: 'EOQ', key: 'eoq', width: 11, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Order/Tahun', key: 'ordersPerYear', width: 13, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Harga Pokok', key: 'cost', width: 16, align: 'right', numFmt: NUM_FMT_IDR },
                { header: 'Turnover', key: 'turnover', width: 10, align: 'right', numFmt: NUM_FMT_DEC2 },
                { header: 'Status', key: 'status', width: 13, align: 'center' },
            ],
            rows,
            sumKeys: ['stock', 'soBooked', 'availableToSell', 'annualDemand', 'eoq'],
            onRowStyled: (row, data) => {
                if ((data.availableToSell as number) < 0) {
                    const c = row.getCell(7);
                    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                    c.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFB91C1C' } };
                }
                styleStatusCell(row.getCell(15), data.status);
            },
        });
    }

    // ===== Sheet 7: Alerts =====
    {
        const rows = items
            .filter(i => i.status === 'CRITICAL' || i.status === 'REORDER')
            .sort((a, b) => {
                if (a.status === 'CRITICAL' && b.status !== 'CRITICAL') return -1;
                if (a.status !== 'CRITICAL' && b.status === 'CRITICAL') return 1;
                return a.daysOfSupply - b.daysOfSupply;
            })
            .map((item, i) => ({
                no: i + 1,
                alert: item.status,
                itemNo: item.itemNo,
                name: item.name,
                supplier: (item.supplier || '').trim() || 'Belum Diisi',
                stock: round1(item.stock),
                soBooked: round1(item.soBookedQty || 0),
                availableToSell: round1(item.availableToSell ?? item.stock),
                unit: item.unit,
                safety: round1(item.safetyStock),
                rop: round1(item.reorderPoint),
                po: round1(item.poOutstanding),
                shortage: round1(item.netShortage),
                suggested: round1(item.suggestedOrder),
                dos: isFinite(item.daysOfSupply) ? Math.min(Math.round(item.daysOfSupply), 99999) : 0,
                avgDaily: round2(item.averageDailyUsage),
                avg2m: computeAvg2m(item, last2Indices),
                abc: item.abcClass,
                demand: item.demandCategory,
            }));

        createStyledSheet({
            wb,
            sheetName: 'Alerts',
            title: '🚨 STOCK ALERTS — CRITICAL & REORDER',
            subtitle,
            headerColor: 'B91C1C',
            freezeCols: 4,
            columns: [
                { header: 'No', key: 'no', width: 6, align: 'center', numFmt: NUM_FMT_INT },
                { header: 'Alert', key: 'alert', width: 12, align: 'center' },
                { header: 'Kode', key: 'itemNo', width: 15, align: 'left' },
                { header: 'Nama Barang', key: 'name', width: 34, align: 'left' },
                { header: 'Supplier', key: 'supplier', width: 24, align: 'left' },
                { header: 'Stock', key: 'stock', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'SO Approved', key: 'soBooked', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0F766E' },
                { header: 'Bisa Dijual', key: 'availableToSell', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0D9488' },
                { header: 'Unit', key: 'unit', width: 8, align: 'center' },
                { header: 'Safety', key: 'safety', width: 10, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'ROP', key: 'rop', width: 10, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'PO Outst.', key: 'po', width: 11, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Net Shortage', key: 'shortage', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Saran Order', key: 'suggested', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'DoS (hr)', key: 'dos', width: 10, align: 'right', numFmt: NUM_FMT_INT },
                { header: 'Avg/Hari', key: 'avgDaily', width: 10, align: 'right', numFmt: NUM_FMT_DEC2 },
                { header: avg2mLabel, key: 'avg2m', width: 17, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: 'D97706' },
                { header: 'ABC', key: 'abc', width: 7, align: 'center' },
                { header: 'Demand', key: 'demand', width: 13, align: 'center' },
            ],
            rows,
            sumKeys: ['stock', 'soBooked', 'availableToSell', 'po', 'shortage', 'suggested'],
            onRowStyled: (row, data) => {
                styleStatusCell(row.getCell(2), data.alert);
                if ((data.availableToSell as number) < 0) {
                    const c = row.getCell(8);
                    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                    c.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFB91C1C' } };
                }
                styleAbcCell(row.getCell(18), data.abc);
            },
        });
    }

    // ===== Sheet 8: Overstock =====
    {
        const rows = items
            .filter(i => i.status === 'OVERSTOCK' || (i.daysOfSupply > 90 && i.stock > 0))
            .sort((a, b) => b.stockValue - a.stockValue)
            .map((item, i) => ({
                no: i + 1,
                itemNo: item.itemNo,
                name: item.name,
                supplier: (item.supplier || '').trim() || 'Belum Diisi',
                stock: round1(item.stock),
                soBooked: round1(item.soBookedQty || 0),
                availableToSell: round1(item.availableToSell ?? item.stock),
                unit: item.unit,
                maxStock: round1(item.maxStock),
                excess: round1(Math.max(0, item.stock - item.maxStock)),
                dos: isFinite(item.daysOfSupply) ? Math.min(Math.round(item.daysOfSupply), 99999) : 99999,
                avgDaily: round2(item.averageDailyUsage),
                stockValue: round0(item.stockValue),
                demand: item.demandCategory,
                rekomendasi: item.demandCategory === 'DEAD' ? 'Liquidasi' : item.daysOfSupply > 365 ? 'Promo' : 'Monitor',
            }));

        createStyledSheet({
            wb,
            sheetName: 'Overstock',
            title: '📦 OVERSTOCK ANALYSIS',
            subtitle,
            headerColor: '0F766E',
            freezeCols: 3,
            columns: [
                { header: 'No', key: 'no', width: 6, align: 'center', numFmt: NUM_FMT_INT },
                { header: 'Kode', key: 'itemNo', width: 15, align: 'left' },
                { header: 'Nama Barang', key: 'name', width: 34, align: 'left' },
                { header: 'Supplier', key: 'supplier', width: 24, align: 'left' },
                { header: 'Stock', key: 'stock', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'SO Approved', key: 'soBooked', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0F766E' },
                { header: 'Bisa Dijual', key: 'availableToSell', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0D9488' },
                { header: 'Unit', key: 'unit', width: 8, align: 'center' },
                { header: 'Max Stock', key: 'maxStock', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Excess', key: 'excess', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'DoS (hr)', key: 'dos', width: 11, align: 'right', numFmt: NUM_FMT_INT },
                { header: 'Avg/Hari', key: 'avgDaily', width: 11, align: 'right', numFmt: NUM_FMT_DEC2 },
                { header: 'Nilai Stock', key: 'stockValue', width: 18, align: 'right', numFmt: NUM_FMT_IDR },
                { header: 'Demand', key: 'demand', width: 13, align: 'center' },
                { header: 'Rekomendasi', key: 'rekomendasi', width: 14, align: 'center' },
            ],
            rows,
            sumKeys: ['stock', 'excess', 'stockValue'],
        });
    }

    // ===== Sheet 9: Dead Stock =====
    {
        const rows = items
            .filter(i => i.demandCategory === 'DEAD' && i.stock > 0)
            .sort((a, b) => b.stockValue - a.stockValue)
            .map((item, i) => ({
                no: i + 1,
                itemNo: item.itemNo,
                name: item.name,
                supplier: (item.supplier || '').trim() || 'Belum Diisi',
                stock: round1(item.stock),
                soBooked: round1(item.soBookedQty || 0),
                availableToSell: round1(item.availableToSell ?? item.stock),
                unit: item.unit,
                stockValue: round0(item.stockValue),
                stockAge: item.stockAgeDays,
                abc: item.abcClass,
            }));

        createStyledSheet({
            wb,
            sheetName: 'Dead Stock',
            title: '⚠️ DEAD STOCK (ADA STOK, TANPA PENJUALAN)',
            subtitle,
            headerColor: '475569',
            freezeCols: 3,
            columns: [
                { header: 'No', key: 'no', width: 6, align: 'center', numFmt: NUM_FMT_INT },
                { header: 'Kode', key: 'itemNo', width: 15, align: 'left' },
                { header: 'Nama Barang', key: 'name', width: 34, align: 'left' },
                { header: 'Supplier', key: 'supplier', width: 24, align: 'left' },
                { header: 'Stock', key: 'stock', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'SO Approved', key: 'soBooked', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0F766E' },
                { header: 'Bisa Dijual', key: 'availableToSell', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0D9488' },
                { header: 'Unit', key: 'unit', width: 8, align: 'center' },
                { header: 'Nilai Stock', key: 'stockValue', width: 18, align: 'right', numFmt: NUM_FMT_IDR },
                { header: 'Umur Stock (hr)', key: 'stockAge', width: 15, align: 'right', numFmt: NUM_FMT_INT },
                { header: 'ABC', key: 'abc', width: 7, align: 'center' },
            ],
            rows,
            sumKeys: ['stock', 'stockValue'],
            onRowStyled: (row, data) => {
                styleAbcCell(row.getCell(11), data.abc);
            },
        });
    }

    // ===== Sheet 10: Top 30 Revenue =====
    {
        const rows = [...items]
            .sort((a, b) => b.annualRevenue - a.annualRevenue)
            .slice(0, 30)
            .map((item, i) => ({
                rank: i + 1,
                itemNo: item.itemNo,
                name: item.name,
                supplier: (item.supplier || '').trim() || 'Belum Diisi',
                abc: item.abcClass,
                revenue: round0(item.annualRevenue),
                totalSalesQty: round1(item.totalSalesQty),
                stock: round1(item.stock),
                soBooked: round1(item.soBookedQty || 0),
                availableToSell: round1(item.availableToSell ?? item.stock),
                unit: item.unit,
                avg2m: computeAvg2m(item, last2Indices),
                turnover: round2(item.turnoverRate),
                demand: item.demandCategory,
                status: item.status,
            }));

        createStyledSheet({
            wb,
            sheetName: 'Top 30 Revenue',
            title: '🏆 TOP 30 ITEMS BY REVENUE',
            subtitle,
            headerColor: 'B45309',
            freezeCols: 3,
            columns: [
                { header: 'Rank', key: 'rank', width: 7, align: 'center', numFmt: NUM_FMT_INT },
                { header: 'Kode', key: 'itemNo', width: 15, align: 'left' },
                { header: 'Nama Barang', key: 'name', width: 34, align: 'left' },
                { header: 'Supplier', key: 'supplier', width: 24, align: 'left' },
                { header: 'ABC', key: 'abc', width: 7, align: 'center' },
                { header: 'Revenue', key: 'revenue', width: 18, align: 'right', numFmt: NUM_FMT_IDR },
                { header: 'Total Terjual', key: 'totalSalesQty', width: 14, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'Stock', key: 'stock', width: 12, align: 'right', numFmt: NUM_FMT_DEC1 },
                { header: 'SO Approved', key: 'soBooked', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0F766E' },
                { header: 'Bisa Dijual', key: 'availableToSell', width: 13, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: '0D9488' },
                { header: 'Unit', key: 'unit', width: 8, align: 'center' },
                { header: avg2mLabel, key: 'avg2m', width: 17, align: 'right', numFmt: NUM_FMT_DEC1, headerFill: 'D97706' },
                { header: 'Turnover', key: 'turnover', width: 10, align: 'right', numFmt: NUM_FMT_DEC2 },
                { header: 'Demand', key: 'demand', width: 13, align: 'center' },
                { header: 'Status', key: 'status', width: 13, align: 'center' },
            ],
            rows,
            sumKeys: ['revenue', 'totalSalesQty', 'stock', 'soBooked', 'availableToSell'],
            onRowStyled: (row, data) => {
                styleAbcCell(row.getCell(5), data.abc);
                if ((data.availableToSell as number) < 0) {
                    const c = row.getCell(10);
                    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                    c.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: 'FFB91C1C' } };
                }
                styleStatusCell(row.getCell(15), data.status);
            },
        });
    }

    // Download file in browser
    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const now = new Date();
    const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const supTag = meta?.supplierName ? `_${meta.supplierName.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 20)}` : '';
    const fileName = `Inventory_Analysis_${dateStr}${supTag}.xlsx`;

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}
