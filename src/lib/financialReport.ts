import { AD_COST_CATEGORY } from '../features/marketing/adsReport';

export type FinancialSale = {
    id: string;
    date: string;
    staffName?: string;
    customer?: string;
    product?: string;
    amount: number;
    source?: string | null;
    campaign?: string | null;
    noCommission?: boolean;
    notes?: string;
};

export type FinancialExpense = {
    id: string;
    date: string;
    category?: string;
    notes?: string;
    amount: number;
    recurring?: boolean;
};

export type CashFlowRow = {
    key: string;
    label: string;
    revenue: number;
    opExpenses: number;
    commissionExpenses: number;
    expenses: number;
    profit: number;
};

export type FinancialReportContext = {
    subTab: 'cash_flow' | 'sales' | 'expenses';
    cashFlowPeriod: 'daily' | 'monthly';
    monthFilter: string;
    staffFilter: string;
    expenseCategoryFilter: string;
    sales: FinancialSale[];
    expenses: FinancialExpense[];
    cashFlowRows: CashFlowRow[];
};

const BRAND_NAME = 'SOBAT GURU DIGITAL';
const BRAND_SHORT = 'SGD';
const COMMISSION_RATE = 0.1;
const DAILY_BONUS_THRESHOLD = 1_000_000;
const DAILY_BONUS_AMOUNT = 50_000;
const RULE_TEXT = 'Komisi 10% Omzet + Bonus Rp 50.000 / kelipatan Rp 1.000.000 harian';

export const safeNum = (value: unknown): number => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
};

export const localIsoDate = (date: Date = new Date()): string => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

export const calcSaleBaseCommission = (sale: { amount?: unknown; noCommission?: boolean }): number => {
    if (sale.noCommission) return 0;
    return safeNum(sale.amount) * COMMISSION_RATE;
};

export const calcCommissionAndBonus = (
    sales: Array<{ date?: string; staffName?: string; amount?: unknown; noCommission?: boolean }>,
): { commission: number; bonus: number; total: number } => {
    let commission = 0;
    let bonus = 0;
    const staffDaily = new Map<string, number>();

    for (const sale of sales) {
        if (sale.noCommission) continue;
        const amt = safeNum(sale.amount);
        if (amt <= 0) continue;
        commission += amt * COMMISSION_RATE;
        const key = `${sale.staffName || '__unknown__'}_${sale.date || ''}`;
        staffDaily.set(key, (staffDaily.get(key) ?? 0) + amt);
    }

    for (const dailyTotal of staffDaily.values()) {
        if (dailyTotal >= DAILY_BONUS_THRESHOLD) {
            bonus += DAILY_BONUS_AMOUNT * Math.floor(dailyTotal / DAILY_BONUS_THRESHOLD);
        }
    }

    return { commission, bonus, total: commission + bonus };
};

const formatRp = (value: number): string => {
    const rounded = Math.round(safeNum(value));
    const sign = rounded < 0 ? '-' : '';
    return `${sign}Rp ${Math.abs(rounded).toLocaleString('id-ID')}`;
};

const formatPct = (profit: number, revenue: number): string => {
    if (!revenue) return '0,0%';
    return `${((profit / revenue) * 100).toFixed(1).replace('.', ',')}%`;
};

const escapeHtml = (value: unknown): string =>
    String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

function formatPeriodLabel(monthFilter: string): string {
    if (!monthFilter) return 'Semua Periode';
    const [year, month] = monthFilter.split('-');
    if (!year || !month) return monthFilter;
    const date = new Date(Number(year), Number(month) - 1, 1);
    return date.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
}

function getExpenseTypeLabel(e: FinancialExpense): string {
    if (String(e.id).startsWith('meta_')) return 'Otomatis (Meta Ads)';
    if (e.recurring) return 'Berulang Bulanan';
    return 'Manual';
}

function buildReportSummary(ctx: FinancialReportContext) {
    const totalRevenue = ctx.sales.reduce((acc, s) => acc + safeNum(s.amount), 0);
    const totalOpExpenses = ctx.expenses.reduce((acc, e) => acc + safeNum(e.amount), 0);
    const commStats = calcCommissionAndBonus(ctx.sales);
    const totalCommission = commStats.total;
    const totalExpenses = totalOpExpenses + totalCommission;
    const netProfit = totalRevenue - totalExpenses;
    const marginRatio = totalRevenue > 0 ? netProfit / totalRevenue : 0;
    const marginPct = formatPct(netProfit, totalRevenue);

    const categoryMap: Record<string, number> = {
        'Komisi & Bonus Staff': Math.round(totalCommission),
        Operasional: 0,
        Marketing: 0,
        [AD_COST_CATEGORY]: 0,
        Gaji: 0,
        'Lain-lain': 0,
    };

    for (const exp of ctx.expenses) {
        const cat = exp.category || 'Lain-lain';
        if (categoryMap[cat] !== undefined) {
            categoryMap[cat] += Math.round(safeNum(exp.amount));
        } else {
            categoryMap['Lain-lain'] += Math.round(safeNum(exp.amount));
        }
    }

    const categories = Object.entries(categoryMap).filter(([, amount]) => amount > 0);

    return {
        totalRevenue: Math.round(totalRevenue),
        totalOpExpenses: Math.round(totalOpExpenses),
        totalCommission: Math.round(totalCommission),
        commissionBase: Math.round(commStats.commission),
        commissionBonus: Math.round(commStats.bonus),
        totalExpenses: Math.round(totalExpenses),
        netProfit: Math.round(netProfit),
        marginRatio,
        marginPct,
        categories,
    };
}

const RP_NUMFMT = '"Rp "#,##0;-"Rp "#,##0;"Rp "0';
const PCT_NUMFMT = '0.0%';

const THIN_BORDER = {
    top: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
};

const TOTAL_BORDER = {
    top: { style: 'medium' as const, color: { argb: 'FF0F2942' } },
    left: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'double' as const, color: { argb: 'FF0F2942' } },
    right: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
};

/**
 * Generates a Corporate-formatted multi-sheet Excel workbook (.xlsx)
 * with native Rp formatting, live Excel SUM formulas, styling, freeze panes, and print setup.
 */
export async function exportCorporateExcel(ctx: FinancialReportContext): Promise<void> {
    const ExcelJSModule = await import('exceljs');
    const ExcelJS = ExcelJSModule.default ?? ExcelJSModule;
    const workbook = new ExcelJS.Workbook();

    const now = new Date();
    const dateStamp = localIsoDate(now);
    const docNo = `FIN-${dateStamp.replace(/-/g, '')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
    const printedAt = now.toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short' });
    const periodLabel = formatPeriodLabel(ctx.monthFilter);
    const summary = buildReportSummary(ctx);

    workbook.creator = BRAND_NAME;
    workbook.created = now;
    workbook.modified = now;

    // =========================================================================
    // SHEET 1: RINGKASAN EKSEKUTIF
    // =========================================================================
    const wsSummary = workbook.addWorksheet('Ringkasan Eksekutif', {
        views: [{ showGridLines: false }],
        pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
    });

    wsSummary.columns = [
        { width: 4 },
        { width: 38 },
        { width: 24 },
        { width: 16 },
        { width: 28 },
    ];

    // Top Corporate Banner
    wsSummary.mergeCells('B2:E2');
    const titleCell = wsSummary.getCell('B2');
    titleCell.value = BRAND_NAME;
    titleCell.font = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2942' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    wsSummary.getRow(2).height = 30;

    wsSummary.mergeCells('B3:E3');
    const subCell = wsSummary.getCell('B3');
    subCell.value = 'LAPORAN KEUANGAN KORPORAT — RINGKASAN EKSEKUTIF (LABA & RUGI)';
    subCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFDBEAFE' } };
    subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
    subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    wsSummary.getRow(3).height = 22;

    // Metadata block
    const metaRows: [string, string, string, string][] = [
        ['Nomor Dokumen', docNo, 'Tanggal Cetak', printedAt],
        ['Periode Laporan', periodLabel, 'Mode Arus Kas', ctx.cashFlowPeriod === 'monthly' ? 'Bulanan' : 'Harian'],
        ['Filter Staff Sales', ctx.staffFilter || 'Semua Staff', 'Filter Kategori Biaya', ctx.expenseCategoryFilter || 'Semua Kategori'],
        ['Skema Komisi Aktif', RULE_TEXT, 'Total Transaksi', `${ctx.sales.length} Sales / ${ctx.expenses.length} Biaya`],
    ];

    metaRows.forEach((m, i) => {
        const rIdx = 5 + i;
        const row = wsSummary.getRow(rIdx);
        row.height = 20;
        wsSummary.getCell(`B${rIdx}`).value = m[0];
        wsSummary.getCell(`B${rIdx}`).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF475569' } };
        wsSummary.getCell(`C${rIdx}`).value = m[1];
        wsSummary.getCell(`C${rIdx}`).font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
        wsSummary.getCell(`D${rIdx}`).value = m[2];
        wsSummary.getCell(`D${rIdx}`).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF475569' } };
        wsSummary.getCell(`E${rIdx}`).value = m[3];
        wsSummary.getCell(`E${rIdx}`).font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
        ['B', 'C', 'D', 'E'].forEach((col) => {
            const c = wsSummary.getCell(`${col}${rIdx}`);
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i % 2 === 0 ? 'FFF8FAFC' : 'FFFFFFFF' } };
            c.border = THIN_BORDER;
            c.alignment = { vertical: 'middle', wrapText: true };
        });
    });

    // Section 1: Executive P&L Table
    wsSummary.mergeCells('B10:E10');
    const sec1 = wsSummary.getCell('B10');
    sec1.value = 'I. IKHTISAR LABA RUGI (PROFIT & LOSS SUMMARY)';
    sec1.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F2942' } };
    wsSummary.getRow(10).height = 22;

    const pnlHeader = wsSummary.getRow(11);
    pnlHeader.height = 24;
    ['B', 'C', 'D', 'E'].forEach((col, idx) => {
        const labels = ['Komponen Keuangan', 'Nominal (IDR)', 'Porsi Omzet', 'Keterangan'];
        const c = wsSummary.getCell(`${col}11`);
        c.value = labels[idx];
        c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2942' } };
        c.alignment = { vertical: 'middle', horizontal: idx === 1 || idx === 2 ? 'right' : 'left' };
        c.border = THIN_BORDER;
    });

    const pnlItems: { label: string; value: number; pct: number | null; note: string; highlight?: 'profit' | 'loss' | 'total' }[] = [
        { label: 'Total Pemasukan (Omzet Bruto)', value: summary.totalRevenue, pct: summary.totalRevenue > 0 ? 1 : 0, note: `${ctx.sales.length} transaksi closing` },
        { label: 'Pengeluaran Operasional & Iklan', value: summary.totalOpExpenses, pct: summary.totalRevenue > 0 ? summary.totalOpExpenses / summary.totalRevenue : 0, note: `${ctx.expenses.length} pos biaya tercatat` },
        { label: 'Komisi 10% & Bonus Target Harian Staff', value: summary.totalCommission, pct: summary.totalRevenue > 0 ? summary.totalCommission / summary.totalRevenue : 0, note: `Komisi ${formatRp(summary.commissionBase)} + Bonus ${formatRp(summary.commissionBonus)}` },
        { label: 'Total Pengeluaran Keseluruhan', value: summary.totalExpenses, pct: summary.totalRevenue > 0 ? summary.totalExpenses / summary.totalRevenue : 0, note: 'Operasional + Iklan + Komisi Staff', highlight: 'total' },
        {
            label: 'LABA BERSIH (NET PROFIT)',
            value: summary.netProfit,
            pct: summary.marginRatio,
            note: summary.netProfit >= 0 ? 'STATUS: UNTUNG (SURPLUS)' : 'STATUS: RUGI (DEFISIT)',
            highlight: summary.netProfit >= 0 ? 'profit' : 'loss',
        },
    ];

    pnlItems.forEach((item, idx) => {
        const rIdx = 12 + idx;
        const row = wsSummary.getRow(rIdx);
        row.height = item.highlight === 'profit' || item.highlight === 'loss' ? 26 : 21;

        const cLabel = wsSummary.getCell(`B${rIdx}`);
        const cVal = wsSummary.getCell(`C${rIdx}`);
        const cPct = wsSummary.getCell(`D${rIdx}`);
        const cNote = wsSummary.getCell(`E${rIdx}`);

        cLabel.value = item.label;
        cVal.value = item.value;
        cVal.numFmt = RP_NUMFMT;
        cPct.value = item.pct ?? 0;
        cPct.numFmt = PCT_NUMFMT;
        cNote.value = item.note;

        const bg =
            item.highlight === 'profit'
                ? 'FFDCFCE7'
                : item.highlight === 'loss'
                    ? 'FFFEE2E2'
                    : item.highlight === 'total'
                        ? 'FFF1F5F9'
                        : idx % 2 === 1
                            ? 'FFF8FAFC'
                            : 'FFFFFFFF';

        const textColor =
            item.highlight === 'profit'
                ? 'FF166534'
                : item.highlight === 'loss'
                    ? 'FF991B1B'
                    : 'FF0F172A';

        const isBold = Boolean(item.highlight) || idx === 0;
        [cLabel, cVal, cPct, cNote].forEach((cell, ci) => {
            cell.font = { name: 'Calibri', size: item.highlight === 'profit' || item.highlight === 'loss' ? 11 : 10, bold: isBold, color: { argb: textColor } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
            cell.border = item.highlight === 'profit' || item.highlight === 'loss' ? TOTAL_BORDER : THIN_BORDER;
            cell.alignment = { vertical: 'middle', horizontal: ci === 1 || ci === 2 ? 'right' : 'left' };
        });
    });

    // Section 2: Expense Allocation by Category
    const catStartRow = 19;
    wsSummary.mergeCells(`B${catStartRow}:E${catStartRow}`);
    const sec2 = wsSummary.getCell(`B${catStartRow}`);
    sec2.value = 'II. ALOKASI PENGELUARAN PER KATEGORI';
    sec2.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F2942' } };
    wsSummary.getRow(catStartRow).height = 22;

    const catHeaderRow = catStartRow + 1;
    wsSummary.getRow(catHeaderRow).height = 24;
    ['Kategori Biaya', 'Nominal (IDR)', 'Proporsi (%)', 'Keterangan'].forEach((label, idx) => {
        const col = ['B', 'C', 'D', 'E'][idx];
        const c = wsSummary.getCell(`${col}${catHeaderRow}`);
        c.value = label;
        c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2942' } };
        c.alignment = { vertical: 'middle', horizontal: idx === 1 || idx === 2 ? 'right' : 'left' };
        c.border = THIN_BORDER;
    });

    const catDataStart = catHeaderRow + 1;
    const catList = summary.categories.length > 0 ? summary.categories : [['Belum ada pengeluaran', 0] as [string, number]];
    catList.forEach(([catName, amount], idx) => {
        const rIdx = catDataStart + idx;
        wsSummary.getRow(rIdx).height = 20;
        const cName = wsSummary.getCell(`B${rIdx}`);
        const cAmt = wsSummary.getCell(`C${rIdx}`);
        const cShare = wsSummary.getCell(`D${rIdx}`);
        const cDesc = wsSummary.getCell(`E${rIdx}`);

        cName.value = catName;
        cAmt.value = amount;
        cAmt.numFmt = RP_NUMFMT;
        cShare.value = summary.totalExpenses > 0 ? amount / summary.totalExpenses : 0;
        cShare.numFmt = PCT_NUMFMT;
        cDesc.value =
            catName === 'Komisi & Bonus Staff'
                ? 'Otomatis dari transaksi sales berhak komisi'
                : catName === AD_COST_CATEGORY
                    ? 'Sinkronisasi otomatis Meta Ads'
                    : 'Pengeluaran operasional tercatat';

        [cName, cAmt, cShare, cDesc].forEach((cell, ci) => {
            cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF' } };
            cell.border = THIN_BORDER;
            cell.alignment = { vertical: 'middle', horizontal: ci === 1 || ci === 2 ? 'right' : 'left' };
        });
    });

    const catTotalRow = catDataStart + catList.length;
    wsSummary.getRow(catTotalRow).height = 24;
    wsSummary.getCell(`B${catTotalRow}`).value = 'TOTAL PENGELUARAN';
    wsSummary.getCell(`C${catTotalRow}`).value = { formula: `SUM(C${catDataStart}:C${catTotalRow - 1})` };
    wsSummary.getCell(`C${catTotalRow}`).numFmt = RP_NUMFMT;
    wsSummary.getCell(`D${catTotalRow}`).value = { formula: `SUM(D${catDataStart}:D${catTotalRow - 1})` };
    wsSummary.getCell(`D${catTotalRow}`).numFmt = PCT_NUMFMT;
    wsSummary.getCell(`E${catTotalRow}`).value = '100% Alokasi Biaya Periode';
    ['B', 'C', 'D', 'E'].forEach((col, ci) => {
        const c = wsSummary.getCell(`${col}${catTotalRow}`);
        c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F2942' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        c.border = TOTAL_BORDER;
        c.alignment = { vertical: 'middle', horizontal: ci === 1 || ci === 2 ? 'right' : 'left' };
    });

    // =========================================================================
    // SHEET 2: BUKU ARUS KAS
    // =========================================================================
    const wsCash = workbook.addWorksheet('Buku Arus Kas', {
        views: [{ state: 'frozen', ySplit: 4 }],
        pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });

    wsCash.columns = [
        { width: 6 },
        { width: 20 },
        { width: 20 },
        { width: 22 },
        { width: 22 },
        { width: 22 },
        { width: 20 },
        { width: 13 },
        { width: 14 },
    ];

    wsCash.mergeCells('A1:I1');
    wsCash.getCell('A1').value = `${BRAND_NAME} — BUKU ARUS KAS (${ctx.cashFlowPeriod === 'monthly' ? 'BULANAN' : 'HARIAN'})`;
    wsCash.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
    wsCash.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2942' } };
    wsCash.getCell('A1').alignment = { vertical: 'middle', indent: 1 };
    wsCash.getRow(1).height = 28;

    wsCash.mergeCells('A2:I2');
    wsCash.getCell('A2').value = `Periode: ${periodLabel}  |  Dicetak: ${printedAt}  |  No. Dokumen: ${docNo}`;
    wsCash.getCell('A2').font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF475569' } };
    wsCash.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    wsCash.getCell('A2').alignment = { vertical: 'middle', indent: 1 };
    wsCash.getRow(2).height = 20;

    const cfHeaders = [
        'No',
        ctx.cashFlowPeriod === 'monthly' ? 'Periode Bulan' : 'Tanggal',
        'Pemasukan / Omzet',
        'Operasional & Iklan',
        'Komisi & Bonus Staff',
        'Total Pengeluaran',
        'Laba Bersih',
        'Margin (%)',
        'Status',
    ];
    const cfHeadRow = wsCash.getRow(4);
    cfHeadRow.height = 25;
    cfHeaders.forEach((h, i) => {
        const c = cfHeadRow.getCell(i + 1);
        c.value = h;
        c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2942' } };
        c.alignment = { vertical: 'middle', horizontal: i === 0 || i === 8 ? 'center' : i >= 2 && i <= 7 ? 'right' : 'left' };
        c.border = THIN_BORDER;
    });

    const cfStart = 5;
    ctx.cashFlowRows.forEach((r, idx) => {
        const rowNum = cfStart + idx;
        const row = wsCash.getRow(rowNum);
        row.height = 20;
        row.getCell(1).value = idx + 1;
        row.getCell(2).value = r.label;
        row.getCell(3).value = Math.round(r.revenue);
        row.getCell(4).value = Math.round(r.opExpenses);
        row.getCell(5).value = Math.round(r.commissionExpenses);
        row.getCell(6).value = { formula: `D${rowNum}+E${rowNum}` };
        row.getCell(7).value = { formula: `C${rowNum}-F${rowNum}` };
        row.getCell(8).value = { formula: `IF(C${rowNum}=0,0,G${rowNum}/C${rowNum})` };
        row.getCell(9).value = r.profit >= 0 ? 'UNTUNG' : 'RUGI';

        const zebra = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
        for (let col = 1; col <= 9; col++) {
            const cell = row.getCell(col);
            cell.border = THIN_BORDER;
            cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
            if (col === 1 || col === 9) cell.alignment = { vertical: 'middle', horizontal: 'center' };
            else if (col >= 3 && col <= 8) cell.alignment = { vertical: 'middle', horizontal: 'right' };
            else cell.alignment = { vertical: 'middle', horizontal: 'left' };
            if (col >= 3 && col <= 7) cell.numFmt = RP_NUMFMT;
            if (col === 8) cell.numFmt = PCT_NUMFMT;
        }
        row.getCell(7).font = { name: 'Calibri', size: 10, bold: true, color: { argb: r.profit >= 0 ? 'FF15803D' : 'FFB91C1C' } };
        row.getCell(9).font = { name: 'Calibri', size: 9, bold: true, color: { argb: r.profit >= 0 ? 'FF166534' : 'FF991B1B' } };
        row.getCell(9).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: r.profit >= 0 ? 'FFDCFCE7' : 'FFFEE2E2' } };
    });

    const cfEnd = cfStart + ctx.cashFlowRows.length - 1;
    const cfTotalRowNum = ctx.cashFlowRows.length > 0 ? cfEnd + 1 : cfStart;
    const cfTotalRow = wsCash.getRow(cfTotalRowNum);
    cfTotalRow.height = 24;
    cfTotalRow.getCell(1).value = '';
    cfTotalRow.getCell(2).value = `GRAND TOTAL (${ctx.cashFlowRows.length} Periode)`;
    if (ctx.cashFlowRows.length > 0) {
        cfTotalRow.getCell(3).value = { formula: `SUM(C${cfStart}:C${cfEnd})` };
        cfTotalRow.getCell(4).value = { formula: `SUM(D${cfStart}:D${cfEnd})` };
        cfTotalRow.getCell(5).value = { formula: `SUM(E${cfStart}:E${cfEnd})` };
        cfTotalRow.getCell(6).value = { formula: `SUM(F${cfStart}:F${cfEnd})` };
        cfTotalRow.getCell(7).value = { formula: `SUM(G${cfStart}:G${cfEnd})` };
        cfTotalRow.getCell(8).value = { formula: `IF(C${cfTotalRowNum}=0,0,G${cfTotalRowNum}/C${cfTotalRowNum})` };
    } else {
        for (let c = 3; c <= 8; c++) cfTotalRow.getCell(c).value = 0;
    }
    cfTotalRow.getCell(9).value = summary.netProfit >= 0 ? 'UNTUNG' : 'RUGI';
    for (let col = 1; col <= 9; col++) {
        const cell = cfTotalRow.getCell(col);
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F2942' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.border = TOTAL_BORDER;
        cell.alignment = { vertical: 'middle', horizontal: col === 1 || col === 9 ? 'center' : col >= 3 && col <= 8 ? 'right' : 'left' };
        if (col >= 3 && col <= 7) cell.numFmt = RP_NUMFMT;
        if (col === 8) cell.numFmt = PCT_NUMFMT;
    }
    wsCash.autoFilter = { from: 'A4', to: `I${Math.max(cfEnd, 4)}` };

    // =========================================================================
    // SHEET 3: PEMASUKAN (SALES)
    // =========================================================================
    const wsSales = workbook.addWorksheet('Pemasukan (Sales)', {
        views: [{ state: 'frozen', ySplit: 4 }],
        pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });

    wsSales.columns = [
        { width: 6 },
        { width: 13 },
        { width: 18 },
        { width: 26 },
        { width: 32 },
        { width: 18 },
        { width: 18 },
        { width: 15 },
        { width: 20 },
        { width: 18 },
        { width: 28 },
    ];

    wsSales.mergeCells('A1:K1');
    wsSales.getCell('A1').value = `${BRAND_NAME} — RINCIAN PEMASUKAN (SALES)`;
    wsSales.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
    wsSales.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2942' } };
    wsSales.getCell('A1').alignment = { vertical: 'middle', indent: 1 };
    wsSales.getRow(1).height = 28;

    wsSales.mergeCells('A2:K2');
    wsSales.getCell('A2').value = `Periode: ${periodLabel}  |  Filter Staff: ${ctx.staffFilter || 'Semua Staff'}  |  Dicetak: ${printedAt}`;
    wsSales.getCell('A2').font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF475569' } };
    wsSales.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    wsSales.getCell('A2').alignment = { vertical: 'middle', indent: 1 };
    wsSales.getRow(2).height = 20;

    const salesHeaders = [
        'No',
        'Tanggal',
        'Staff Sales',
        'Kustomer / Instansi',
        'Produk / Paket Modul',
        'Nominal (Rp)',
        'Est. Komisi 10%',
        'Sumber',
        'Kampanye',
        'Status Komisi',
        'Catatan',
    ];
    const salesHeadRow = wsSales.getRow(4);
    salesHeadRow.height = 25;
    salesHeaders.forEach((h, i) => {
        const c = salesHeadRow.getCell(i + 1);
        c.value = h;
        c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2942' } };
        c.alignment = { vertical: 'middle', horizontal: i === 0 ? 'center' : i === 5 || i === 6 ? 'right' : 'left' };
        c.border = THIN_BORDER;
    });

    const salesStart = 5;
    ctx.sales.forEach((s, idx) => {
        const rowNum = salesStart + idx;
        const row = wsSales.getRow(rowNum);
        row.height = 20;
        row.getCell(1).value = idx + 1;
        row.getCell(2).value = s.date || '-';
        row.getCell(3).value = s.staffName || '-';
        row.getCell(4).value = s.customer || '-';
        row.getCell(5).value = s.product || '-';
        row.getCell(6).value = Math.round(safeNum(s.amount));
        row.getCell(7).value = Math.round(calcSaleBaseCommission(s));
        row.getCell(8).value = s.source || '-';
        row.getCell(9).value = s.campaign || '-';
        row.getCell(10).value = s.noCommission ? 'Tanpa Komisi (Admin)' : 'Berhak Komisi 10%';
        row.getCell(11).value = s.notes || '-';

        const zebra = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
        for (let col = 1; col <= 11; col++) {
            const cell = row.getCell(col);
            cell.border = THIN_BORDER;
            cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
            cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'center' : col === 6 || col === 7 ? 'right' : 'left' };
            if (col === 6 || col === 7) cell.numFmt = RP_NUMFMT;
        }
        row.getCell(6).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF15803D' } };
    });

    const salesEnd = salesStart + ctx.sales.length - 1;
    const salesTotalRowNum = ctx.sales.length > 0 ? salesEnd + 1 : salesStart;
    const salesTotalRow = wsSales.getRow(salesTotalRowNum);
    salesTotalRow.height = 24;
    salesTotalRow.getCell(2).value = 'TOTAL';
    salesTotalRow.getCell(3).value = `${ctx.sales.length} Transaksi`;
    salesTotalRow.getCell(6).value = ctx.sales.length > 0 ? { formula: `SUM(F${salesStart}:F${salesEnd})` } : 0;
    salesTotalRow.getCell(7).value = ctx.sales.length > 0 ? { formula: `SUM(G${salesStart}:G${salesEnd})` } : 0;
    for (let col = 1; col <= 11; col++) {
        const cell = salesTotalRow.getCell(col);
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F2942' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.border = TOTAL_BORDER;
        cell.alignment = { vertical: 'middle', horizontal: col === 6 || col === 7 ? 'right' : 'left' };
        if (col === 6 || col === 7) cell.numFmt = RP_NUMFMT;
    }
    wsSales.autoFilter = { from: 'A4', to: `K${Math.max(salesEnd, 4)}` };

    // =========================================================================
    // SHEET 4: PENGELUARAN
    // =========================================================================
    const wsExp = workbook.addWorksheet('Pengeluaran', {
        views: [{ state: 'frozen', ySplit: 4 }],
        pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });

    wsExp.columns = [
        { width: 6 },
        { width: 14 },
        { width: 18 },
        { width: 22 },
        { width: 46 },
        { width: 20 },
    ];

    wsExp.mergeCells('A1:F1');
    wsExp.getCell('A1').value = `${BRAND_NAME} — RINCIAN PENGELUARAN OPERASIONAL & IKLAN`;
    wsExp.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
    wsExp.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2942' } };
    wsExp.getCell('A1').alignment = { vertical: 'middle', indent: 1 };
    wsExp.getRow(1).height = 28;

    wsExp.mergeCells('A2:F2');
    wsExp.getCell('A2').value = `Periode: ${periodLabel}  |  Filter Kategori: ${ctx.expenseCategoryFilter || 'Semua Kategori'}  |  Dicetak: ${printedAt}`;
    wsExp.getCell('A2').font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF475569' } };
    wsExp.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    wsExp.getCell('A2').alignment = { vertical: 'middle', indent: 1 };
    wsExp.getRow(2).height = 20;

    const expHeaders = ['No', 'Tanggal', 'Kategori', 'Sumber / Tipe', 'Keterangan', 'Nominal (Rp)'];
    const expHeadRow = wsExp.getRow(4);
    expHeadRow.height = 25;
    expHeaders.forEach((h, i) => {
        const c = expHeadRow.getCell(i + 1);
        c.value = h;
        c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2942' } };
        c.alignment = { vertical: 'middle', horizontal: i === 0 ? 'center' : i === 5 ? 'right' : 'left' };
        c.border = THIN_BORDER;
    });

    const expStart = 5;
    ctx.expenses.forEach((e, idx) => {
        const rowNum = expStart + idx;
        const row = wsExp.getRow(rowNum);
        row.height = 20;
        row.getCell(1).value = idx + 1;
        row.getCell(2).value = e.date || '-';
        row.getCell(3).value = e.category || 'Lain-lain';
        row.getCell(4).value = getExpenseTypeLabel(e);
        row.getCell(5).value = e.notes || '-';
        row.getCell(6).value = Math.round(safeNum(e.amount));

        const zebra = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
        for (let col = 1; col <= 6; col++) {
            const cell = row.getCell(col);
            cell.border = THIN_BORDER;
            cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
            cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'center' : col === 6 ? 'right' : 'left' };
            if (col === 6) cell.numFmt = RP_NUMFMT;
        }
        row.getCell(6).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFB91C1C' } };
    });

    const expEnd = expStart + ctx.expenses.length - 1;
    const expTotalRowNum = ctx.expenses.length > 0 ? expEnd + 1 : expStart;
    const expTotalRow = wsExp.getRow(expTotalRowNum);
    expTotalRow.height = 24;
    expTotalRow.getCell(2).value = 'TOTAL';
    expTotalRow.getCell(3).value = `${ctx.expenses.length} Item`;
    expTotalRow.getCell(6).value = ctx.expenses.length > 0 ? { formula: `SUM(F${expStart}:F${expEnd})` } : 0;
    for (let col = 1; col <= 6; col++) {
        const cell = expTotalRow.getCell(col);
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F2942' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.border = TOTAL_BORDER;
        cell.alignment = { vertical: 'middle', horizontal: col === 6 ? 'right' : 'left' };
        if (col === 6) cell.numFmt = RP_NUMFMT;
    }
    wsExp.autoFilter = { from: 'A4', to: `F${Math.max(expEnd, 4)}` };

    // Download .xlsx
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Laporan-Keuangan-${BRAND_SHORT}-${ctx.monthFilter || dateStamp}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

/**
 * Opens a dedicated Corporate A4 Print-to-PDF document with official letterhead,
 * KPI summary cards, expense breakdown, complete unpaginated tables, and sign-off block.
 */
export function printCorporateFinancialPdf(ctx: FinancialReportContext): boolean {
    const win = window.open('', '_blank', 'width=1024,height=780');
    if (!win) return false;

    const now = new Date();
    const dateStamp = localIsoDate(now);
    const docNo = `FIN-${dateStamp.replace(/-/g, '')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
    const printedAt = now.toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short' });
    const periodLabel = formatPeriodLabel(ctx.monthFilter);
    const summary = buildReportSummary(ctx);

    const reportTitle =
        ctx.subTab === 'sales'
            ? 'LAPORAN RINCIAN PEMASUKAN (SALES)'
            : ctx.subTab === 'expenses'
                ? 'LAPORAN RINCIAN PENGELUARAN OPERASIONAL & IKLAN'
                : `LAPORAN ARUS KAS & LABA RUGI (${ctx.cashFlowPeriod === 'monthly' ? 'BULANAN' : 'HARIAN'})`;

    const cfRevenue = ctx.cashFlowRows.reduce((acc, r) => acc + r.revenue, 0);
    const cfOp = ctx.cashFlowRows.reduce((acc, r) => acc + r.opExpenses, 0);
    const cfComm = ctx.cashFlowRows.reduce((acc, r) => acc + r.commissionExpenses, 0);
    const cfTotalExp = ctx.cashFlowRows.reduce((acc, r) => acc + r.expenses, 0);
    const cfProfit = ctx.cashFlowRows.reduce((acc, r) => acc + r.profit, 0);

    const categoryBreakdownHtml = `
        <section class="section">
            <h2 class="section-title">Alokasi Pengeluaran per Kategori</h2>
            <table class="compact-table">
                <thead>
                    <tr>
                        <th>Kategori Biaya</th>
                        <th class="num">Nominal (IDR)</th>
                        <th class="num">Proporsi</th>
                    </tr>
                </thead>
                <tbody>
                    ${summary.categories.length === 0
                        ? `<tr><td colspan="3" class="empty">Belum ada pengeluaran pada periode ini.</td></tr>`
                        : summary.categories.map(([cat, amt]) => `
                            <tr>
                                <td><strong>${escapeHtml(cat)}</strong></td>
                                <td class="num">${formatRp(amt)}</td>
                                <td class="num">${formatPct(amt, summary.totalExpenses)}</td>
                            </tr>
                        `).join('')}
                </tbody>
                <tfoot>
                    <tr>
                        <td>TOTAL PENGELUARAN</td>
                        <td class="num">${formatRp(summary.totalExpenses)}</td>
                        <td class="num">100,0%</td>
                    </tr>
                </tfoot>
            </table>
        </section>
    `;

    const cashFlowTableHtml = `
        <section class="section">
            <h2 class="section-title">Buku Arus Kas (${ctx.cashFlowPeriod === 'monthly' ? 'Bulanan' : 'Harian'})</h2>
            <table>
                <thead>
                    <tr>
                        <th class="center" style="width:36px">No</th>
                        <th>${ctx.cashFlowPeriod === 'monthly' ? 'Periode Bulan' : 'Tanggal'}</th>
                        <th class="num">Pemasukan</th>
                        <th class="num">Operasional &amp; Iklan</th>
                        <th class="num">Komisi &amp; Bonus</th>
                        <th class="num">Total Keluar</th>
                        <th class="num">Laba Bersih</th>
                        <th class="num">Margin</th>
                        <th class="center">Status</th>
                    </tr>
                </thead>
                <tbody>
                    ${ctx.cashFlowRows.length === 0
                        ? `<tr><td colspan="9" class="empty">Belum ada data arus kas pada periode ini.</td></tr>`
                        : ctx.cashFlowRows.map((r, idx) => `
                            <tr>
                                <td class="center muted">${idx + 1}</td>
                                <td><strong>${escapeHtml(r.label)}</strong></td>
                                <td class="num blue">${formatRp(r.revenue)}</td>
                                <td class="num">${formatRp(r.opExpenses)}</td>
                                <td class="num">${formatRp(r.commissionExpenses)}</td>
                                <td class="num red">${formatRp(r.expenses)}</td>
                                <td class="num ${r.profit >= 0 ? 'green' : 'red'}"><strong>${formatRp(r.profit)}</strong></td>
                                <td class="num muted">${formatPct(r.profit, r.revenue)}</td>
                                <td class="center"><span class="badge ${r.profit >= 0 ? 'badge-profit' : 'badge-loss'}">${r.profit >= 0 ? 'UNTUNG' : 'RUGI'}</span></td>
                            </tr>
                        `).join('')}
                </tbody>
                <tfoot>
                    <tr>
                        <td colspan="2">GRAND TOTAL (${ctx.cashFlowRows.length} Periode)</td>
                        <td class="num">${formatRp(cfRevenue)}</td>
                        <td class="num">${formatRp(cfOp)}</td>
                        <td class="num">${formatRp(cfComm)}</td>
                        <td class="num">${formatRp(cfTotalExp)}</td>
                        <td class="num">${formatRp(cfProfit)}</td>
                        <td class="num">${formatPct(cfProfit, cfRevenue)}</td>
                        <td class="center">${cfProfit >= 0 ? 'UNTUNG' : 'RUGI'}</td>
                    </tr>
                </tfoot>
            </table>
        </section>
    `;

    const totalBaseComm = ctx.sales.reduce((acc, s) => acc + calcSaleBaseCommission(s), 0);
    const salesTableHtml = `
        <section class="section">
            <h2 class="section-title">Rincian Transaksi Pemasukan (${ctx.sales.length} Transaksi)</h2>
            <table>
                <thead>
                    <tr>
                        <th class="center" style="width:32px">No</th>
                        <th style="width:82px">Tanggal</th>
                        <th>Staff Sales</th>
                        <th>Kustomer</th>
                        <th>Produk / Paket Modul</th>
                        <th>Sumber</th>
                        <th class="num">Nominal</th>
                        <th class="num">Est. Komisi 10%</th>
                    </tr>
                </thead>
                <tbody>
                    ${ctx.sales.length === 0
                        ? `<tr><td colspan="8" class="empty">Tidak ada transaksi pemasukan pada filter ini.</td></tr>`
                        : ctx.sales.map((s, idx) => `
                            <tr>
                                <td class="center muted">${idx + 1}</td>
                                <td class="nowrap">${escapeHtml(s.date)}</td>
                                <td><strong>${escapeHtml(s.staffName || '-')}</strong></td>
                                <td>${escapeHtml(s.customer || '-')}</td>
                                <td>${escapeHtml(s.product || '-')}</td>
                                <td class="muted">${escapeHtml(s.source || '-')}</td>
                                <td class="num green"><strong>${formatRp(safeNum(s.amount))}</strong></td>
                                <td class="num muted">${s.noCommission ? 'Tanpa Komisi' : formatRp(calcSaleBaseCommission(s))}</td>
                            </tr>
                        `).join('')}
                </tbody>
                <tfoot>
                    <tr>
                        <td colspan="6">GRAND TOTAL (${ctx.sales.length} Transaksi)</td>
                        <td class="num">${formatRp(summary.totalRevenue)}</td>
                        <td class="num">${formatRp(totalBaseComm)}</td>
                    </tr>
                </tfoot>
            </table>
        </section>
    `;

    const expensesTableHtml = `
        <section class="section">
            <h2 class="section-title">Rincian Pengeluaran Operasional &amp; Iklan (${ctx.expenses.length} Item)</h2>
            <table>
                <thead>
                    <tr>
                        <th class="center" style="width:32px">No</th>
                        <th style="width:86px">Tanggal</th>
                        <th>Kategori</th>
                        <th>Sumber / Tipe</th>
                        <th>Keterangan</th>
                        <th class="num">Nominal</th>
                    </tr>
                </thead>
                <tbody>
                    ${ctx.expenses.length === 0
                        ? `<tr><td colspan="6" class="empty">Tidak ada pengeluaran tercatat pada filter ini.</td></tr>`
                        : ctx.expenses.map((e, idx) => `
                            <tr>
                                <td class="center muted">${idx + 1}</td>
                                <td class="nowrap">${escapeHtml(e.date)}</td>
                                <td><strong>${escapeHtml(e.category || 'Lain-lain')}</strong></td>
                                <td class="muted">${escapeHtml(getExpenseTypeLabel(e))}</td>
                                <td>${escapeHtml(e.notes || '-')}</td>
                                <td class="num red"><strong>${formatRp(safeNum(e.amount))}</strong></td>
                            </tr>
                        `).join('')}
                </tbody>
                <tfoot>
                    <tr>
                        <td colspan="5">TOTAL PENGELUARAN OPERASIONAL &amp; IKLAN (${ctx.expenses.length} Item)</td>
                        <td class="num">${formatRp(summary.totalOpExpenses)}</td>
                    </tr>
                </tfoot>
            </table>
        </section>
    `;

    const mainContentHtml =
        ctx.subTab === 'sales'
            ? salesTableHtml
            : ctx.subTab === 'expenses'
                ? `${categoryBreakdownHtml}${expensesTableHtml}`
                : `${categoryBreakdownHtml}${cashFlowTableHtml}`;

    const html = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(reportTitle)} — ${BRAND_NAME}</title>
<style>
    @page { size: A4 portrait; margin: 14mm 12mm 16mm 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; color: #0f172a; margin: 0; padding: 0; font-size: 10.5px; line-height: 1.45; background: #fff; }
    .page { max-width: 960px; margin: 0 auto; padding: 16px; }
    .letterhead { background: linear-gradient(135deg, #0f2942 0%, #1e3a5f 100%); color: #fff; padding: 18px 22px; border-radius: 10px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 4px solid #2563eb; }
    .brand-title { font-size: 18px; font-weight: 800; letter-spacing: 0.6px; margin: 0; }
    .brand-sub { font-size: 10px; color: #bfdbfe; margin: 3px 0 0; font-weight: 600; letter-spacing: 0.4px; }
    .doc-meta { text-align: right; font-size: 9.5px; color: #e2e8f0; }
    .doc-meta strong { color: #fff; }
    .doc-badge { display: inline-block; background: rgba(255,255,255,0.14); border: 1px solid rgba(255,255,255,0.28); padding: 2px 8px; border-radius: 4px; font-weight: 700; font-size: 9px; margin-bottom: 4px; letter-spacing: 0.5px; }
    .filter-bar { margin-top: 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 12px; display: flex; flex-wrap: wrap; gap: 14px; font-size: 9.5px; color: #475569; }
    .filter-bar strong { color: #0f172a; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 14px; }
    .kpi-card { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #fff; border-top: 3px solid #0f2942; }
    .kpi-card.income { border-top-color: #2563eb; }
    .kpi-card.expense { border-top-color: #e11d48; }
    .kpi-card.profit { border-top-color: #16a34a; background: #f0fdf4; }
    .kpi-card.loss { border-top-color: #dc2626; background: #fef2f2; }
    .kpi-label { font-size: 8.5px; text-transform: uppercase; letter-spacing: 0.5px; font-weight: 700; color: #64748b; }
    .kpi-value { font-size: 14px; font-weight: 800; margin-top: 3px; font-variant-numeric: tabular-nums; color: #0f172a; }
    .kpi-sub { font-size: 8.5px; color: #64748b; margin-top: 2px; }
    .section { margin-top: 16px; }
    .section-title { font-size: 11.5px; font-weight: 800; color: #0f2942; text-transform: uppercase; letter-spacing: 0.4px; margin: 0 0 7px; padding-bottom: 4px; border-bottom: 2px solid #e2e8f0; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5px; font-variant-numeric: tabular-nums; }
    .compact-table { max-width: 520px; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    th { background: #0f2942; color: #fff; text-align: left; padding: 6px 7px; font-weight: 700; font-size: 9px; border: 1px solid #0f2942; }
    td { padding: 5px 7px; border: 1px solid #e2e8f0; vertical-align: top; }
    tbody tr:nth-child(even) { background: #f8fafc; }
    tfoot td { background: #e2e8f0; font-weight: 800; color: #0f2942; border-top: 2px solid #0f2942; padding: 6px 7px; }
    .num { text-align: right; white-space: nowrap; }
    .center { text-align: center; }
    .nowrap { white-space: nowrap; }
    .muted { color: #64748b; }
    .blue { color: #1d4ed8; }
    .green { color: #15803d; }
    .red { color: #b91c1c; }
    .empty { text-align: center; color: #94a3b8; padding: 14px; font-style: italic; }
    .badge { display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 8px; font-weight: 800; }
    .badge-profit { background: #dcfce7; color: #166534; }
    .badge-loss { background: #fee2e2; color: #991b1b; }
    .notes-box { margin-top: 14px; padding: 8px 12px; border-left: 3px solid #2563eb; background: #f8fafc; font-size: 9px; color: #475569; }
    .signatures { margin-top: 24px; display: grid; grid-template-columns: 1fr 1fr; gap: 40px; page-break-inside: avoid; }
    .sig-box { text-align: center; font-size: 9.5px; color: #334155; }
    .sig-line { margin: 48px auto 6px; width: 190px; border-bottom: 1px solid #475569; }
    .footer-note { margin-top: 18px; padding-top: 8px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 8.5px; color: #94a3b8; }
    .print-toolbar { position: sticky; top: 0; background: #0f172a; color: #fff; padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; font-size: 12px; }
    .print-toolbar button { background: #2563eb; color: #fff; border: none; padding: 7px 14px; border-radius: 6px; font-weight: 700; cursor: pointer; font-size: 12px; }
    @media print {
        .print-toolbar { display: none !important; }
        .page { padding: 0; max-width: none; }
    }
</style>
</head>
<body>
    <div class="print-toolbar">
        <span>Pratinjau Laporan Keuangan Resmi — ${BRAND_NAME}</span>
        <button onclick="window.print()">Cetak / Simpan sebagai PDF</button>
    </div>
    <div class="page">
        <header class="letterhead">
            <div>
                <h1 class="brand-title">${BRAND_NAME}</h1>
                <p class="brand-sub">${escapeHtml(reportTitle)}</p>
            </div>
            <div class="doc-meta">
                <div class="doc-badge">DOKUMEN INTERNAL KEUANGAN</div><br/>
                No. Dokumen: <strong>${escapeHtml(docNo)}</strong><br/>
                Periode: <strong>${escapeHtml(periodLabel)}</strong><br/>
                Dicetak: ${escapeHtml(printedAt)}
            </div>
        </header>

        <div class="filter-bar">
            <span>Skema Komisi: <strong>${escapeHtml(RULE_TEXT)}</strong></span>
            <span>Filter Staff: <strong>${escapeHtml(ctx.staffFilter || 'Semua Staff')}</strong></span>
            <span>Filter Kategori: <strong>${escapeHtml(ctx.expenseCategoryFilter || 'Semua Kategori')}</strong></span>
        </div>

        <div class="kpi-grid">
            <div class="kpi-card income">
                <div class="kpi-label">Total Pemasukan (Omzet)</div>
                <div class="kpi-value blue">${formatRp(summary.totalRevenue)}</div>
                <div class="kpi-sub">${ctx.sales.length} transaksi closing</div>
            </div>
            <div class="kpi-card expense">
                <div class="kpi-label">Total Pengeluaran</div>
                <div class="kpi-value red">${formatRp(summary.totalExpenses)}</div>
                <div class="kpi-sub">Ops/Ads: ${formatRp(summary.totalOpExpenses)} · Komisi: ${formatRp(summary.totalCommission)}</div>
            </div>
            <div class="kpi-card ${summary.netProfit >= 0 ? 'profit' : 'loss'}">
                <div class="kpi-label">Laba Bersih (Net Profit)</div>
                <div class="kpi-value ${summary.netProfit >= 0 ? 'green' : 'red'}">${formatRp(summary.netProfit)}</div>
                <div class="kpi-sub">${summary.netProfit >= 0 ? 'Surplus (Untung)' : 'Defisit (Rugi)'}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">Margin Laba Bersih</div>
                <div class="kpi-value">${summary.marginPct}</div>
                <div class="kpi-sub">Rasio Laba terhadap Omzet</div>
            </div>
        </div>

        ${mainContentHtml}

        <div class="notes-box">
            <strong>Catatan Akuntansi:</strong> Komisi &amp; bonus staff (${escapeHtml(RULE_TEXT)}) dihitung otomatis dari transaksi closing berhak komisi dan masuk sebagai beban pengeluaran pada Ringkasan Eksekutif &amp; Buku Arus Kas. Biaya iklan Meta sejak 1 November 2026 disinkronkan otomatis ke kategori <em>${escapeHtml(AD_COST_CATEGORY)}</em>.
        </div>

        <div class="signatures">
            <div class="sig-box">
                <div>Disiapkan oleh,</div>
                <div class="sig-line"></div>
                <div><strong>Admin Keuangan</strong></div>
                <div class="muted">${BRAND_NAME}</div>
            </div>
            <div class="sig-box">
                <div>Diperiksa &amp; Disetujui oleh,</div>
                <div class="sig-line"></div>
                <div><strong>Owner / Pimpinan</strong></div>
                <div class="muted">${BRAND_NAME}</div>
            </div>
        </div>

        <div class="footer-note">
            <span>${BRAND_NAME} — Sistem Manajemen Keuangan Internal</span>
            <span>Ref: ${escapeHtml(docNo)} · Rahasia Perusahaan</span>
        </div>
    </div>
    <script>
        window.addEventListener('load', () => {
            setTimeout(() => { window.print(); }, 250);
        });
    </script>
</body>
</html>`;

    win.document.open();
    win.document.write(html);
    win.document.close();
    return true;
}

const TERBILANG_UNITS = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];

function terbilangCore(n: number): string {
    if (n < 12) return TERBILANG_UNITS[n];
    if (n < 20) return `${terbilangCore(n - 10)} Belas`;
    if (n < 100) return `${terbilangCore(Math.floor(n / 10))} Puluh${n % 10 ? ` ${terbilangCore(n % 10)}` : ''}`;
    if (n < 200) return `Seratus${n - 100 ? ` ${terbilangCore(n - 100)}` : ''}`;
    if (n < 1000) return `${terbilangCore(Math.floor(n / 100))} Ratus${n % 100 ? ` ${terbilangCore(n % 100)}` : ''}`;
    if (n < 2000) return `Seribu${n - 1000 ? ` ${terbilangCore(n - 1000)}` : ''}`;
    if (n < 1_000_000) return `${terbilangCore(Math.floor(n / 1000))} Ribu${n % 1000 ? ` ${terbilangCore(n % 1000)}` : ''}`;
    if (n < 1_000_000_000) return `${terbilangCore(Math.floor(n / 1_000_000))} Juta${n % 1_000_000 ? ` ${terbilangCore(n % 1_000_000)}` : ''}`;
    return `${terbilangCore(Math.floor(n / 1_000_000_000))} Miliar${n % 1_000_000_000 ? ` ${terbilangCore(n % 1_000_000_000)}` : ''}`;
}

export function terbilangRupiah(value: unknown): string {
    const amount = Math.floor(Math.abs(safeNum(value)));
    if (amount === 0) return 'Nol Rupiah';
    return `${terbilangCore(amount).replace(/\s+/g, ' ').trim()} Rupiah`;
}

function formatLongIndonesianDate(isoDate?: string): string {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
        return new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
    }
    const [y, m, d] = isoDate.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * Opens a Corporate-grade Indonesian SPJ Official Receipt (Kuitansi Pembayaran Resmi)
 * with Terbilang, itemized details, digital LUNAS stamp, Print/Save PDF, and WA text copy.
 */
export function printSpjReceiptPdf(
    sale: FinancialSale,
    signer?: { name?: string; role?: string },
): boolean {
    const win = window.open('', '_blank', 'width=900,height=740');
    if (!win) return false;

    const amount = Math.round(safeNum(sale.amount));
    const txCode = (sale.id || '000000').replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase().padEnd(6, '0');
    const ym = (sale.date || localIsoDate()).slice(0, 7).replace('-', '');
    const receiptNo = `KW/${BRAND_SHORT}/${ym}/${txCode}`;
    const longDate = formatLongIndonesianDate(sale.date);
    const terbilang = terbilangRupiah(amount);
    const customerName = sale.customer || '-';
    const productName = sale.product || 'Paket Perangkat Ajar & Modul Pembelajaran Digital';
    const notesText = sale.notes?.trim() ? sale.notes.trim() : 'Pembayaran Lunas (Transfer Bank / Non-Tunai)';
    const printedAt = new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
    const signerName = (signer?.name || sale.staffName || 'Admin Keuangan').trim();
    const signerRole = (signer?.role || (sale.staffName && !sale.noCommission ? 'Staff Layanan & Sales' : 'Admin Keuangan')).trim();

    const waPlainText = [
        `*KUITANSI PEMBAYARAN RESMI (SPJ)*`,
        `*${BRAND_NAME}*`,
        `━━━━━━━━━━━━━━━━━━━━━━`,
        `No. Kuitansi : ${receiptNo}`,
        `Tanggal      : ${longDate}`,
        `Diterima Dari: ${customerName}`,
        `Uraian       : ${productName}`,
        `Format Berkas: Microsoft Word (Editable DOCX)`,
        `Nominal      : Rp ${amount.toLocaleString('id-ID')},-`,
        `Terbilang    : _${terbilang}_`,
        `Status       : *LUNAS & SAH*`,
        `Penerima     : ${signerName} (${signerRole})`,
        `━━━━━━━━━━━━━━━━━━━━━━`,
        `Terima kasih atas kepercayaan Bapak/Ibu bersama ${BRAND_NAME}.`,
    ].join('\n');

    const html = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8" />
<title>Kuitansi SPJ ${escapeHtml(receiptNo)} — ${escapeHtml(customerName)}</title>
<style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; margin: 0; padding: 0; background: #f1f5f9; color: #0f172a; font-size: 12px; line-height: 1.5; }
    .toolbar { position: sticky; top: 0; z-index: 10; background: #0f172a; color: #fff; padding: 10px 18px; display: flex; justify-content: space-between; align-items: center; gap: 12px; }
    .toolbar-actions { display: flex; gap: 8px; }
    .btn { border: none; border-radius: 7px; padding: 7px 14px; font-size: 12px; font-weight: 700; cursor: pointer; }
    .btn-primary { background: #2563eb; color: #fff; }
    .btn-wa { background: #16a34a; color: #fff; }
    .sheet { max-width: 780px; margin: 22px auto; background: #fff; border: 1px solid #cbd5e1; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 28px rgba(15, 41, 66, 0.08); }
    .header { background: linear-gradient(135deg, #0f2942 0%, #1e3a5f 100%); color: #fff; padding: 20px 26px; display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 4px solid #d97706; }
    .brand-name { font-size: 20px; font-weight: 800; letter-spacing: 0.7px; margin: 0; }
    .brand-desc { font-size: 10.5px; color: #bfdbfe; margin: 3px 0 0; }
    .doc-box { text-align: right; }
    .doc-title { display: inline-block; background: #d97706; color: #fff; font-size: 10px; font-weight: 800; letter-spacing: 0.8px; padding: 3px 10px; border-radius: 4px; margin-bottom: 6px; }
    .doc-no { font-size: 12px; font-weight: 800; color: #fff; }
    .doc-date { font-size: 10.5px; color: #cbd5e1; }
    .body { padding: 24px 26px; }
    .receipt-meta { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
    .receipt-meta td { padding: 7px 4px; vertical-align: top; border-bottom: 1px dashed #cbd5e1; }
    .receipt-meta td.label { width: 175px; font-weight: 700; color: #475569; font-size: 11px; text-transform: uppercase; letter-spacing: 0.3px; }
    .receipt-meta td.colon { width: 14px; font-weight: 700; color: #64748b; }
    .receipt-meta td.val { font-weight: 600; color: #0f172a; font-size: 12.5px; }
    .terbilang-box { background: #f8fafc; border-left: 3.5px solid #1d4ed8; padding: 7px 12px; font-style: italic; font-weight: 700; color: #1e3a8a; border-radius: 0 6px 6px 0; }
    .items-table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 11.5px; font-variant-numeric: tabular-nums; }
    .items-table th { background: #0f2942; color: #fff; padding: 8px 10px; text-align: left; font-size: 10.5px; border: 1px solid #0f2942; }
    .items-table td { padding: 9px 10px; border: 1px solid #cbd5e1; vertical-align: top; }
    .items-table tfoot td { background: #f1f5f9; font-weight: 800; color: #0f2942; border-top: 2px solid #0f2942; }
    .num { text-align: right; white-space: nowrap; }
    .center { text-align: center; }
    .bottom-grid { display: flex; justify-content: space-between; align-items: flex-end; gap: 20px; margin-top: 22px; }
    .amount-box { flex: 1; }
    .amount-pill { display: inline-block; background: linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%); border: 2px solid #1d4ed8; border-radius: 8px; padding: 10px 18px; min-width: 240px; }
    .amount-pill .lbl { font-size: 9.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.6px; color: #1e40af; }
    .amount-pill .val { font-size: 20px; font-weight: 900; color: #0f2942; margin-top: 2px; font-variant-numeric: tabular-nums; }
    .note-small { margin-top: 10px; font-size: 10px; color: #64748b; max-width: 340px; }
    .sign-area { width: 250px; text-align: center; position: relative; }
    .sign-date { font-size: 11px; color: #334155; margin-bottom: 4px; }
    .stamp-wrap { position: relative; height: 76px; display: flex; align-items: center; justify-content: center; }
    .stamp { display: inline-block; border: 2.5px solid #15803d; color: #15803d; padding: 5px 14px; border-radius: 6px; font-weight: 900; font-size: 13px; letter-spacing: 1.5px; transform: rotate(-6deg); background: rgba(220, 252, 231, 0.55); box-shadow: inset 0 0 0 1px #15803d; }
    .stamp small { display: block; font-size: 8px; letter-spacing: 0.6px; font-weight: 700; margin-top: 1px; }
    .sign-line { border-bottom: 1px solid #334155; width: 200px; margin: 0 auto 5px; }
    .sign-name { font-weight: 800; font-size: 12px; color: #0f2942; }
    .sign-role { font-size: 10px; color: #64748b; }
    .footer { background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 10px 26px; display: flex; justify-content: space-between; font-size: 9.5px; color: #64748b; }
    @media print {
        body { background: #fff; }
        .toolbar { display: none !important; }
        .sheet { margin: 0; border: 1px solid #94a3b8; box-shadow: none; max-width: none; }
    }
</style>
</head>
<body>
    <div class="toolbar">
        <span>Kuitansi SPJ Resmi — ${escapeHtml(receiptNo)}</span>
        <div class="toolbar-actions">
            <button class="btn btn-wa" id="copyWaBtn">Salin Teks WA</button>
            <button class="btn btn-primary" onclick="window.print()">Cetak / Simpan PDF</button>
        </div>
    </div>

    <div class="sheet">
        <header class="header">
            <div>
                <h1 class="brand-name">${BRAND_NAME}</h1>
                <p class="brand-desc">Penyedia Perangkat Ajar, Administrasi &amp; Modul Pembelajaran Digital</p>
            </div>
            <div class="doc-box">
                <div class="doc-title">KUITANSI PEMBAYARAN (SPJ)</div>
                <div class="doc-no">${escapeHtml(receiptNo)}</div>
                <div class="doc-date">Tanggal: ${escapeHtml(longDate)}</div>
            </div>
        </header>

        <main class="body">
            <table class="receipt-meta">
                <tr>
                    <td class="label">Telah Diterima Dari</td>
                    <td class="colon">:</td>
                    <td class="val">${escapeHtml(customerName)}</td>
                </tr>
                <tr>
                    <td class="label">Uang Sejumlah</td>
                    <td class="colon">:</td>
                    <td class="val"><div class="terbilang-box"># ${escapeHtml(terbilang)} #</div></td>
                </tr>
                <tr>
                    <td class="label">Untuk Pembayaran</td>
                    <td class="colon">:</td>
                    <td class="val">Pengadaan Perangkat Ajar / Modul Pembelajaran Digital — ${escapeHtml(productName)}</td>
                </tr>
                <tr>
                    <td class="label">Keterangan / Metode</td>
                    <td class="colon">:</td>
                    <td class="val" style="font-weight:500;color:#334155">${escapeHtml(notesText)}</td>
                </tr>
            </table>

            <table class="items-table">
                <thead>
                    <tr>
                        <th class="center" style="width:42px">No</th>
                        <th>Uraian Paket / Produk Digital</th>
                        <th style="width:170px">Format Berkas</th>
                        <th class="center" style="width:60px">Qty</th>
                        <th class="num" style="width:140px">Jumlah (Rp)</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td class="center">1</td>
                        <td><strong>${escapeHtml(productName)}</strong></td>
                        <td>Microsoft Word (Editable DOCX)</td>
                        <td class="center">1 Paket</td>
                        <td class="num"><strong>Rp ${amount.toLocaleString('id-ID')}</strong></td>
                    </tr>
                </tbody>
                <tfoot>
                    <tr>
                        <td colspan="4" class="num">TOTAL PEMBAYARAN (LUNAS)</td>
                        <td class="num">Rp ${amount.toLocaleString('id-ID')}</td>
                    </tr>
                </tfoot>
            </table>

            <div class="bottom-grid">
                <div class="amount-box">
                    <div class="amount-pill">
                        <div class="lbl">Jumlah Diterima</div>
                        <div class="val">Rp ${amount.toLocaleString('id-ID')},-</div>
                    </div>
                    <p class="note-small">
                        Bukti pembayaran ini diterbitkan secara resmi oleh sistem <strong>${BRAND_NAME}</strong> dan sah digunakan sebagai dokumen pendukung pertanggungjawaban (SPJ).
                    </p>
                </div>

                <div class="sign-area">
                    <div class="sign-date">Indonesia, ${escapeHtml(longDate)}</div>
                    <div class="stamp-wrap">
                        <div class="stamp">
                            LUNAS &amp; SAH
                            <small>${BRAND_NAME}</small>
                        </div>
                    </div>
                    <div class="sign-line"></div>
                    <div class="sign-name">${escapeHtml(signerName)}</div>
                    <div class="sign-role">${escapeHtml(signerRole)} · ${BRAND_NAME}</div>
                </div>
            </div>
        </main>

        <footer class="footer">
            <span>No. Referensi: ${escapeHtml(receiptNo)}</span>
            <span>Dicetak pada: ${escapeHtml(printedAt)}</span>
        </footer>
    </div>

    <script>
        const waText = ${JSON.stringify(waPlainText)};
        const btn = document.getElementById('copyWaBtn');
        if (btn) {
            btn.addEventListener('click', async () => {
                try {
                    await navigator.clipboard.writeText(waText);
                    btn.textContent = 'Teks WA Tersalin ✓';
                    setTimeout(() => { btn.textContent = 'Salin Teks WA'; }, 2200);
                } catch {
                    alert('Gagal menyalin teks otomatis.');
                }
            });
        }
    </script>
</body>
</html>`;

    win.document.open();
    win.document.write(html);
    win.document.close();
    return true;
}

