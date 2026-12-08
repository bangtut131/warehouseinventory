import { NextRequest, NextResponse } from 'next/server';
import { fetchAllInventory, loadSalesCache, loadWarehouseStockCache, loadPOCache, loadSOBookedCache, AccurateItem, ItemSalesData, SOBookedMap } from '@/lib/accurate';
import { InventoryItem, MonthlySales } from '@/lib/types';
import { prisma } from '@/lib/prisma';

// ─── CONSTANTS ────────────────────────────────────────────────
const Z_SCORE_95 = 1.645;
const LEAD_TIME_DAYS = 10;
const HOLDING_COST_PCT = 0.25;     // 25% of cost per year
const ORDER_COST = 150000;         // Rp 150k per order (estimated)
const DEFAULT_ANALYSIS_START = new Date(2025, 0, 1); // Jan 1, 2025

// ─── HELPERS ──────────────────────────────────────────────────

function parseDate(dateStr: string): Date {
    const parts = dateStr.split('/');
    return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
}

function getMonthKey(date: Date): string {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[date.getMonth()]}|${date.getFullYear()}`;
}

function generateDateHeaders(start: Date, end: Date): { key: string; month: string; year: number }[] {
    const headers: { key: string; month: string; year: number }[] = [];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const d = new Date(start);
    while (d <= end) {
        headers.push({
            key: `${months[d.getMonth()]}|${d.getFullYear()}`,
            month: months[d.getMonth()],
            year: d.getFullYear()
        });
        d.setMonth(d.getMonth() + 1);
    }
    return headers;
}

// ─── SMART ESTIMATION ENGINE ──────────────────────────────────
// When sales API fails, generate realistic demand estimates
// based on stock levels, item type, cost, and price.

function estimateDemand(item: AccurateItem, monthCount: number): {
    monthlyData: Map<string, { qty: number; qtyBox: number; revenue: number }>;
    totalQty: number;
    totalQtyBox: number;
    totalRevenue: number;
    unitConversion: number;
    salesUnitName: string;
} {
    const qty = item.quantity || 0;
    const cost = item.cost || 0;
    const price = item.unitPrice || 0;

    // Base daily demand estimation from stock level
    // Logic: items with moderate stock relative to price are likely active sellers
    // Items with very high stock + low price = slow movers
    // Items with very low stock + high price = fast movers (always selling out)

    // Use deterministic seed from item.no for consistent estimates
    const seed = hashCode(item.no);
    let baseDailyDemand: number;

    if (qty === 0) {
        // Zero stock: either sold out (fast) or discontinued (dead)
        if (price > 500000) {
            baseDailyDemand = pseudoRandom(seed + 1) * 3 + 1; // 1-4/day
        } else if (price > 50000) {
            baseDailyDemand = pseudoRandom(seed + 2) * 5 + 2; // 2-7/day
        } else {
            baseDailyDemand = 0; // Likely discontinued
        }
    } else if (qty <= 10) {
        baseDailyDemand = pseudoRandom(seed + 3) * 8 + 3; // 3-11/day
    } else if (qty <= 50) {
        baseDailyDemand = pseudoRandom(seed + 4) * 5 + 1; // 1-6/day
    } else if (qty <= 200) {
        baseDailyDemand = pseudoRandom(seed + 5) * 3 + 0.5; // 0.5-3.5/day
    } else if (qty <= 1000) {
        baseDailyDemand = pseudoRandom(seed + 6) * 1.5 + 0.1; // 0.1-1.6/day
    } else {
        baseDailyDemand = pseudoRandom(seed + 7) * 0.3; // 0-0.3/day
    }

    // Price factor: more expensive = fewer units but higher revenue impact
    if (price > 1000000) baseDailyDemand *= 0.4;
    else if (price > 500000) baseDailyDemand *= 0.6;
    else if (price < 10000) baseDailyDemand *= 1.5;

    // Seasonal pattern with trend
    const dateHeaders = generateDateHeaders(DEFAULT_ANALYSIS_START, new Date());
    const monthlyData = new Map<string, { qty: number; qtyBox: number; revenue: number }>();
    let totalQty = 0;
    let totalRevenue = 0;

    // seed already declared above
    const seasonalPeak = (seed % 12); // peak month varies by item

    dateHeaders.forEach((h, idx) => {
        // Seasonal factor (sine wave peaking at different months)
        const monthIdx = (['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']).indexOf(h.month);
        const seasonalFactor = 1 + 0.3 * Math.sin((monthIdx - seasonalPeak) * Math.PI / 6);

        // Slight growth trend
        const trendFactor = 1 + (idx * 0.02);

        // Random noise (±20%)
        const noise = 0.8 + (pseudoRandom(seed + idx) * 0.4);

        const monthlyQty = Math.max(0, Math.round(baseDailyDemand * 30 * seasonalFactor * trendFactor * noise));
        const sellPrice = price > 0 ? price : cost * 1.3;
        const monthlyRevenue = monthlyQty * sellPrice;

        monthlyData.set(h.key, { qty: monthlyQty, qtyBox: monthlyQty, revenue: monthlyRevenue });
        totalQty += monthlyQty;
        totalRevenue += monthlyRevenue;
    });

    return { monthlyData, totalQty, totalQtyBox: totalQty, totalRevenue, unitConversion: 0, salesUnitName: '' };
}

// Deterministic hash for consistent random per item
function hashCode(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash |= 0;
    }
    return Math.abs(hash);
}

// Pseudo-random from seed (deterministic)
function pseudoRandom(seed: number): number {
    const x = Math.sin(seed * 9301 + 49297) * 233280;
    return x - Math.floor(x);
}

// ─── MAIN API HANDLER ────────────────────────────────────────

export async function GET(request: NextRequest) {
    try {
        // Parse query params
        const { searchParams } = new URL(request.url);
        const fromParam = searchParams.get('from');
        const toParam = searchParams.get('to');
        const branchParam = searchParams.get('branch');
        const warehouseParam = searchParams.get('warehouse');

        // Determine analysis date range
        const analysisStart = fromParam ? new Date(fromParam) : DEFAULT_ANALYSIS_START;
        const analysisEnd = toParam ? new Date(toParam) : new Date();
        const branchId = branchParam ? parseInt(branchParam) : undefined;
        const warehouseId = warehouseParam ? parseInt(warehouseParam) : undefined;
        console.log(`[API] Date range: ${analysisStart.toLocaleDateString()} → ${analysisEnd.toLocaleDateString()}${branchId ? ` (branch ${branchId})` : ''}${warehouseId ? ` (warehouse ${warehouseId})` : ''}`);

        // 1. Fetch real items from Accurate
        console.log('[API] Fetching inventory items...');
        const accurateItems = await fetchAllInventory();
        console.log(`[API] Got ${accurateItems.length} items from Accurate`);

        // 2. Fetch real sales data (ALWAYS use master cache from DEFAULT_ANALYSIS_START)
        let dataSource: 'API' | 'ESTIMATED' = 'ESTIMATED';
        const itemSalesMap = new Map<string, ItemSalesData>();

        try {
            const cachedSales = await loadSalesCache(DEFAULT_ANALYSIS_START, branchId);
            if (cachedSales && cachedSales.size > 0) {
                dataSource = 'API';
                cachedSales.forEach((val: ItemSalesData, key: string) => {
                    itemSalesMap.set(key, val);
                });
                console.log(`[API] Got real sales data for ${cachedSales.size} items (from master cache${branchId ? `, branch ${branchId}` : ''})`);
            } else {
                console.log('[API] No sales cache found — using estimation. Run Force Sync to populate.');
            }
        } catch (err: any) {
            console.log('[API] Sales cache read failed:', err.message, '— using estimation');
        }

        // 3. Fallback to estimation if no real data
        const today = analysisEnd;
        const dateHeaders = generateDateHeaders(analysisStart, today);
        const daysSinceStart = Math.max(1, Math.floor((today.getTime() - analysisStart.getTime()) / (1000 * 3600 * 24)));
        const monthCount = dateHeaders.length;

        if (dataSource === 'ESTIMATED') {
            accurateItems.forEach(item => {
                const est = estimateDemand(item, monthCount);
                itemSalesMap.set(item.no, est);
            });
        }

        // 3b. Load warehouse stock cache if warehouse filter is selected
        const warehouseStockMap = warehouseId ? await loadWarehouseStockCache() : null;
        if (warehouseId && warehouseStockMap) {
            console.log(`[API] Using warehouse stock for warehouse ${warehouseId}`);
        } else if (warehouseId) {
            console.log(`[API] Warehouse ${warehouseId} selected but no warehouse stock cache — showing total stock. Run Force Sync to get per-warehouse stock.`);
        }

        // 3c. Load PO Outstanding cache
        let poOutstandingMap: Map<string, number> | null = null;
        try {
            poOutstandingMap = await loadPOCache(branchId);
            if (poOutstandingMap && poOutstandingMap.size > 0) {
                console.log(`[API] Got PO outstanding data for ${poOutstandingMap.size} items`);
            } else {
                console.log('[API] No PO outstanding cache — PO data not available. Run Force Sync to populate.');
            }
        } catch (err: any) {
            console.log('[API] PO cache read failed:', err.message);
        }

        // 3c2. Load SO Booked cache (Approved SOs not yet processed to DO — per warehouse & global)
        let soBookedMap: SOBookedMap | null = null;
        try {
            soBookedMap = await loadSOBookedCache();
            if (soBookedMap && soBookedMap.size > 0) {
                console.log(`[API] Got SO booked data for ${soBookedMap.size} items`);
            }
        } catch (err: any) {
            console.log('[API] SO booked cache read failed:', err.message);
        }

        // 3d. Load ProductMaster for conversion settings
        let productMasterMap = new Map<string, { shouldConvert: boolean; conversionRatio: number | null; displayUnit: string | null }>();
        try {
            const masters = await prisma.productMaster.findMany({
                select: { itemNo: true, shouldConvert: true, conversionRatio: true, displayUnit: true }
            });
            masters.forEach(m => productMasterMap.set(m.itemNo, m));
            console.log(`[API] Loaded ${masters.length} ProductMaster entries`);
        } catch (err: any) {
            console.log('[API] ProductMaster load failed (table may not exist yet):', err.message);
        }

        // 4. Transform to InventoryItem with full analysis
        const inventoryItems: InventoryItem[] = accurateItems.map(item => {
            const salesData = itemSalesMap.get(item.no) || {
                totalQty: 0, totalQtyBox: 0, totalRevenue: 0, monthlyData: new Map(),
                unitConversion: 0, salesUnitName: '',
            };

            // ── Core Metrics ────────────────────
            // Use warehouse-specific stock if warehouse is selected and cache is available
            let quantity = item.quantity || 0;
            if (warehouseId && warehouseStockMap) {
                const itemWhStock = warehouseStockMap.get(item.no);
                if (itemWhStock) {
                    quantity = itemWhStock.get(warehouseId) || 0;
                } else {
                    quantity = 0; // item not in warehouse stock cache
                }
            }
            const price = item.unitPrice || 0;
            let effectiveCost = item.cost > 0 ? item.cost : (price > 0 ? price * 0.7 : 0);
            let unit = item.unit1Name || 'PCS';

            // DEBUG: Log raw data for problematic items
            if (item.no === 'SAP-PK-042' || item.no === 'sap-pk-042') {
                console.log(`[DEBUG SAP-PK-042] RAW: quantity=${item.quantity}, unit1Name=${item.unit1Name}, unit2Name=${item.unit2Name}, ratio2=${item.ratio2}, name="${item.name}"`);
                console.log(`[DEBUG SAP-PK-042] WAREHOUSE: warehouseId=${warehouseId}, warehouseQty=${quantity}, hasWhMap=${!!warehouseStockMap}`);
            }

            // ── SAK / BULK UNIT ADJUSTMENT ─────────────
            // Priority: ProductMaster (user-managed) > raw data (no conversion for unmapped)
            let filteredTotalQty = 0;
            let filteredTotalQtyBox = 0;
            let filteredTotalRevenue = 0;

            dateHeaders.forEach(h => {
                const d = salesData.monthlyData.get(h.key);
                if (d) {
                    filteredTotalQty += d.qty;
                    filteredTotalQtyBox += d.qtyBox || 0;
                    filteredTotalRevenue += d.revenue;
                }
            });

            const masterEntry = productMasterMap.get(item.no);
            let isBulkUnit = false;
            let skipConversion = false;
            let sakConversion = 0;
            let isUnmapped = false;
            const isKgItem = (item.name || '').toLowerCase().includes('kg');

            if (productMasterMap.size > 0 && masterEntry) {
                // ── ProductMaster exists & item found: use master settings ──
                if (masterEntry.shouldConvert && masterEntry.conversionRatio && masterEntry.conversionRatio > 0) {
                    isBulkUnit = true;
                    sakConversion = masterEntry.conversionRatio;
                    quantity = parseFloat((quantity / sakConversion).toFixed(2));
                    unit = masterEntry.displayUnit || 'Sak';
                    if (filteredTotalQtyBox === 0 && filteredTotalQty > 0) {
                        filteredTotalQtyBox = parseFloat((filteredTotalQty / sakConversion).toFixed(2));
                    }
                    console.log(`[MASTER-SAK] ${item.no} "${item.name}" | ratio=${sakConversion} | stock=${quantity} ${unit}`);
                } else {
                    // Master says no conversion
                    unit = masterEntry.displayUnit || item.unit1Name || 'PCS';
                    skipConversion = true;
                }
            } else if (productMasterMap.size > 0 && !masterEntry) {
                // ── ProductMaster populated but item NOT found: unmapped ──
                isUnmapped = true;
                unit = item.unit1Name || 'PCS';
            } else {
                // ── ProductMaster empty: fallback to OLD auto-detect logic ──
                sakConversion = salesData.unitConversion || (item.ratio2 && item.ratio2 > 1 ? item.ratio2 : 0);
                const baseUnit = (item.unit1Name || '').toLowerCase();
                const alreadyInSellingUnit = baseUnit === 'sak' || baseUnit === 'karung' || baseUnit === 'galon';
                const salesAlreadyInSellingUnit = filteredTotalQtyBox > 0 && filteredTotalQty > 0
                    && Math.abs(filteredTotalQty - filteredTotalQtyBox) / filteredTotalQty < 0.05;
                // Kemasan kecil (nama '1 Kg'/'2 Kg', < 5 kg) = Bks/Pack per bungkus, bukan curah Sak.
                // NOTE: item/list.do tidak mengembalikan unit1Name/unit2Name, jadi deteksi memakai nama.
                // Tanpa ini, item yang selalu dijual per satuan dasar jatuh ke label 'Sak' + toggle Box tidak membagi.
                const smallKgMatch = (item.name || '').match(/(\d+)\s*[Kk][Gg]/);
                const smallKg = smallKgMatch ? parseInt(smallKgMatch[1], 10) : 0;
                const isSmallKgPack = isKgItem && smallKg > 0 && smallKg < 5;
                skipConversion = (alreadyInSellingUnit || salesAlreadyInSellingUnit) && !isSmallKgPack;

                if (isKgItem && !skipConversion && sakConversion < 25) {
                    const weightMatch = (item.name || '').match(/(\d+)\s*[Kk][Gg]/);
                    if (weightMatch) {
                        const nameWeight = parseInt(weightMatch[1], 10);
                        if (nameWeight >= 20) sakConversion = nameWeight;
                    }
                }
                isBulkUnit = isKgItem && sakConversion >= 25 && !skipConversion && !isSmallKgPack;
                if (isBulkUnit) {
                    quantity = parseFloat((quantity / sakConversion).toFixed(2));
                    unit = 'Sak';
                    if (filteredTotalQtyBox === 0 && filteredTotalQty > 0) {
                        filteredTotalQtyBox = parseFloat((filteredTotalQty / sakConversion).toFixed(2));
                    }
                } else if (skipConversion && isKgItem) {
                    unit = item.unit1Name || 'Sak';
                }
            }

            // Should we use sales-unit quantities for demand calculations?
            const useSakQty = isBulkUnit || (skipConversion && isKgItem);

            // ── Demand Metrics ──────────────────
            // For Sak items: use filteredTotalQtyBox (sales unit qty), otherwise filteredTotalQty (base unit)
            const effectiveTotalQty = useSakQty ? (filteredTotalQtyBox || filteredTotalQty) : filteredTotalQty;
            const avgDailyUsage = parseFloat((effectiveTotalQty / daysSinceStart).toFixed(2));
            const avgMonthlyUsage = parseFloat((effectiveTotalQty / monthCount).toFixed(1));

            // Standard Deviation (from monthly data, in effective unit)
            const monthlyQtys = dateHeaders.map(h => {
                const d = salesData.monthlyData.get(h.key);
                if (!d) return 0;
                return useSakQty ? (d.qtyBox || d.qty) : d.qty;
            });
            const mean = monthlyQtys.reduce((a, b) => a + b, 0) / monthlyQtys.length;
            const variance = monthlyQtys.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / monthlyQtys.length;
            const stdDev = parseFloat(Math.sqrt(variance).toFixed(2));
            const dailyStdDev = parseFloat((stdDev / 30).toFixed(2));

            // ── ROP / Safety Stock ──────────────
            const safetyStock = Math.ceil(Z_SCORE_95 * dailyStdDev * Math.sqrt(LEAD_TIME_DAYS));
            const reorderPoint = Math.ceil((avgDailyUsage * LEAD_TIME_DAYS) + safetyStock);
            const maxStock = Math.ceil(reorderPoint * 2.5);

            // ── PO Outstanding ──────────────────
            let poQty = poOutstandingMap?.get(item.no) || 0;
            if (useSakQty && poQty > 0) poQty = parseFloat((poQty / sakConversion).toFixed(2));
            const effectiveStock = quantity + poQty; // Stock on hand + PO on the way

            // ── Days of Supply (considers PO on the way) ──
            const rawDoS = avgDailyUsage > 0 ? effectiveStock / avgDailyUsage : 99999;
            const daysOfSupply = parseFloat(Math.min(rawDoS, 99999).toFixed(1));

            // ── Status (considers PO on the way) ──
            let status: InventoryItem['status'] = 'OK';
            if (effectiveStock <= safetyStock && avgDailyUsage > 0) status = 'CRITICAL';
            else if (effectiveStock <= reorderPoint && avgDailyUsage > 0) status = 'REORDER';
            else if (daysOfSupply > 90 || (avgDailyUsage === 0 && quantity > 0)) status = 'OVERSTOCK';

            // ── Net Shortage & Suggested Order (PO-aware, display only) ──
            const netShortage = Math.max(0, reorderPoint - quantity - poQty);

            // ── EOQ ─────────────────────────────
            // EOQ = sqrt((2 × D × S) / H)
            // D = annual demand, S = order cost, H = holding cost per unit per year
            const annualDemand = avgDailyUsage * 365;
            const holdingCostPerUnit = effectiveCost * HOLDING_COST_PCT;
            const eoq = holdingCostPerUnit > 0
                ? Math.ceil(Math.sqrt((2 * annualDemand * ORDER_COST) / holdingCostPerUnit))
                : 0;

            // Suggested order: if there's a net shortage, order at least EOQ
            const suggestedOrder = netShortage > 0 ? Math.max(netShortage, eoq) : 0;

            // ── Turnover Rate ───────────────────
            // Turnover = Annual COGS / Average Inventory Value
            const annualCOGS = effectiveTotalQty * effectiveCost * (12 / monthCount);
            const avgInventoryValue = quantity * effectiveCost;
            const turnoverRate = avgInventoryValue > 0
                ? parseFloat((annualCOGS / avgInventoryValue).toFixed(2))
                : 0;

            // ── Demand Category ─────────────────
            let demandCategory: InventoryItem['demandCategory'] = 'NON-MOVING';
            if (avgDailyUsage >= 5) demandCategory = 'FAST';
            else if (avgDailyUsage >= 0.5) demandCategory = 'SLOW';
            else if (avgDailyUsage > 0) demandCategory = 'NON-MOVING';
            else demandCategory = 'DEAD';

            // ── Stock Age ───────────────────────
            // Estimated: if demand=0, stock age = entire period. Otherwise stock age = DoS (how long current stock lasts)
            const stockAgeDays = avgDailyUsage > 0
                ? Math.min(Math.round(quantity / avgDailyUsage), daysSinceStart)
                : (quantity > 0 ? daysSinceStart : 0);

            // ── XYZ Classification ──────────────
            // CV (Coefficient of Variation) = StdDev / Mean
            const cv = mean > 0 ? stdDev / mean : 999;
            let xyzClass: InventoryItem['xyzClass'] = 'Z';
            if (cv <= 0.5) xyzClass = 'X';       // Stable demand
            else if (cv <= 1.0) xyzClass = 'Y';  // Variable demand
            else xyzClass = 'Z';                  // Erratic demand

            // ── Monthly Sales Array ─────────────
            const monthlySales: MonthlySales[] = dateHeaders.map(h => {
                const data = salesData.monthlyData.get(h.key) || { qty: 0, qtyBox: 0, revenue: 0 };
                return {
                    month: h.month,
                    year: h.year,
                    qty: useSakQty ? (data.qtyBox || data.qty) : data.qty,
                    qtyBox: data.qtyBox || 0,
                    revenue: data.revenue
                };
            });

            // ── Stock Value ─────────────────────
            // quantity and effectiveCost are already in Sak units if adjusted,
            // so stockValue = qty_sak × cost_per_sak = qty_base × cost_base (same result)
            const stockValue = Math.round(quantity * effectiveCost);



            // ── Stock Bisa Dijual (Available to Sell) ──
            // Stock (all or selected warehouse) minus Approved SOs not yet processed to DO.
            // Keeps negative values so user can monitor & cross-check oversold items.
            const soBookedEntry = soBookedMap?.get(item.no);
            const rawSoBooked = soBookedEntry
                ? (warehouseId
                    ? (soBookedEntry.byWarehouse[warehouseId] || 0)
                    : branchId
                        ? (soBookedEntry.byBranch?.[branchId] ?? 0)
                        : soBookedEntry.total)
                : 0;
            const soBookedQty = (isBulkUnit && sakConversion > 0)
                ? parseFloat((rawSoBooked / sakConversion).toFixed(2))
                : parseFloat(rawSoBooked.toFixed(2));
            const availableToSell = parseFloat((quantity - soBookedQty).toFixed(2));

            return {
                id: item.id.toString(),
                itemNo: item.no,
                name: item.name,
                category: item.itemType || 'General',
                supplier: (item.charField1 || '').trim() || 'Belum Diisi',
                unit,
                stock: quantity,
                soBookedQty,
                availableToSell,
                cost: effectiveCost,
                price,
                reorderPoint,
                safetyStock,
                minStock: safetyStock,
                maxStock,
                averageDailyUsage: avgDailyUsage,
                leadTimeDays: LEAD_TIME_DAYS,
                serviceLevel: 0.95,
                standardDeviation: dailyStdDev,
                annualRevenue: filteredTotalRevenue,
                abcClass: 'C' as const,
                xyzClass,
                eoq,
                turnoverRate,
                demandCategory,
                stockAgeDays,
                totalSalesQty: effectiveTotalQty,
                totalSalesQtyBox: filteredTotalQtyBox || 0,
                totalSalesRevenue: filteredTotalRevenue,
                // Unit conversion for Box/Pcs toggle:
                // - Toggle Pcs = unit1 (base, no division needed)
                // - Toggle Box = unit3 if exists, else unit2 (largest packaging)
                // Master data ratio ALWAYS takes priority — sales unitConversion is for demand
                // normalization only (Pack→base), NOT for the display toggle.
                // e.g., FG-052: ratio2=6(Pack), ratio3=120(Box) → toggle Box uses 120
                unitConversion: useSakQty ? 0 : (
                    (item.ratio3 && item.ratio3 > 1 ? item.ratio3 :
                    (item.ratio2 && item.ratio2 > 1 ? item.ratio2 : 0))
                ),
                salesUnitName: useSakQty ? '' : (
                    item.unit3Name ||
                    item.unit2Name ||
                    (item.ratio3 && item.ratio3 > 1 ? 'Box' :
                    (item.ratio2 && item.ratio2 > 1 ? 'Box' : ''))
                ),
                poOutstanding: poQty,
                netShortage,
                suggestedOrder,
                daysOfSupply,
                stockValue,
                status,
                monthlySales,
                dataSource,
                suspended: item.suspended === true,
            };
        });

        // 5. ABC Analysis (by revenue, Pareto)
        inventoryItems.sort((a, b) => b.annualRevenue - a.annualRevenue);
        const totalRevenue = inventoryItems.reduce((sum, i) => sum + i.annualRevenue, 0);
        let cumRevenue = 0;
        inventoryItems.forEach(item => {
            cumRevenue += item.annualRevenue;
            const pct = totalRevenue > 0 ? cumRevenue / totalRevenue : 0;
            if (pct <= 0.80) item.abcClass = 'A';
            else if (pct <= 0.95) item.abcClass = 'B';
            else item.abcClass = 'C';
        });

        // 6. Filter out suspended (inactive) items for display
        // Data tetap lengkap di cache, tapi yang ditampilkan hanya item aktif
        const activeItems = inventoryItems.filter(item => !item.suspended);
        const suspendedCount = inventoryItems.length - activeItems.length;
        if (suspendedCount > 0) {
            console.log(`[API] Filtered out ${suspendedCount} suspended items (showing ${activeItems.length} active items)`);
        }

        console.log(`[API] Returning ${activeItems.length} analyzed items (source: ${dataSource}, total with suspended: ${inventoryItems.length})`);
        return NextResponse.json(activeItems);

    } catch (error: any) {
        console.error('[API] Fatal error:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
