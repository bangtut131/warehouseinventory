import { NextRequest, NextResponse } from 'next/server';
import { fetchAllSalesDataIncremental, fetchAllInventory, fetchWarehouseStock, saveWarehouseStockCache, saveItemSupplierCache, fetchAllPOOutstanding, fetchSOBookedData, syncProgress } from '@/lib/accurate';
import { acquireSyncLock, releaseSyncLock } from '@/lib/sync-lock';

// ─── In-memory sync state ────────────────────────────────────
interface SyncState {
    status: 'idle' | 'running' | 'done' | 'error';
    progress: number;    // 0-100
    phase: string;
    message: string;
    startedAt?: number;
    completedAt?: number;
    elapsedSec?: number;
    error?: string;
    itemCount?: number;
    invoiceCount?: number;
}

let syncState: SyncState = {
    status: 'idle',
    progress: 0,
    phase: '',
    message: 'Idle'
};

// ─── GET: Poll sync status ───────────────────────────────────
export async function GET() {
    // Merge real-time progress from accurate.ts
    if (syncState.status === 'running') {
        const elapsed = syncState.startedAt ? Math.round((Date.now() - syncState.startedAt) / 1000) : 0;
        let progress = 5; // default = listing phase
        if (syncProgress.phase === 'details' && syncProgress.total > 0) {
            // 5-60% = invoice detail fetching
            progress = 5 + Math.round((syncProgress.done / syncProgress.total) * 55);
        } else if (syncProgress.phase === 'aggregating') {
            progress = 62;
        } else if (syncProgress.phase === 'warehouseStock' && syncProgress.total > 0) {
            // 65-95% = warehouse stock fetching
            progress = 65 + Math.round((syncProgress.done / syncProgress.total) * 30);
        } else if (syncProgress.phase === 'poOutstanding' && syncProgress.total > 0) {
            // 68-93% = PO outstanding fetching
            progress = 68 + Math.round((syncProgress.done / syncProgress.total) * 25);
        } else if (syncProgress.phase === 'done') {
            progress = 100;
        }
        return NextResponse.json({
            ...syncState,
            progress,
            message: syncProgress.message || syncState.message,
            phase: syncProgress.phase,
            elapsedSec: elapsed,
        });
    }
    return NextResponse.json(syncState);
}

// ─── POST: Start background sync ─────────────────────────────
export async function POST(request: NextRequest) {
    // Don't start if already running (check both local state and shared cross-scheduler lock)
    if (syncState.status === 'running') {
        return NextResponse.json(
            { error: 'Sync sudah berjalan', state: syncState },
            { status: 409 }
        );
    }

    const lockOwner = 'inventory-force-sync';
    const lock = acquireSyncLock(lockOwner);
    if (!lock.acquired) {
        return NextResponse.json(
            { error: `Sync lain (${lock.holder}) sedang berjalan (${lock.runningMinutes}m). Tunggu hingga selesai.`, state: syncState },
            { status: 409 }
        );
    }
    
    // Set status synchronously to prevent race conditions from double clicks
    syncState.status = 'running';

    const body = await request.json().catch(() => ({}));
    const fromDate = body.from ? new Date(body.from) : new Date(2025, 0, 1);
    const branchId = body.branch ? parseInt(body.branch) : undefined;
    const fullSync = body.fullSync === true;

    // Reset progress tracker
    syncProgress.phase = '';
    syncProgress.done = 0;
    syncProgress.total = 0;
    syncProgress.message = '';

    // Reset state
    syncState = {
        status: 'running',
        progress: 0,
        phase: 'starting',
        message: `Memulai ${fullSync ? 'Full Sync' : 'Sync (Merge 3 Bln)'} dari Accurate API...${branchId ? ` (Branch ${branchId})` : ''}`,
        startedAt: Date.now(),
    };

    // Start background sync (don't await — fire and forget)
    (async () => {
        try {
            // Phase 1+2: Fetch sales data (rolling 3-month merge by default, atomic cache save)
            const result = await fetchAllSalesDataIncremental(fromDate, {
                branchId,
                fullSync,
                rollingMonths: 3,
            });

            // Phase 3: Fetch warehouse stock + sync supplier/principal from Accurate
            syncProgress.phase = 'warehouseStock';
            syncProgress.done = 0;
            syncProgress.message = 'Mengambil stock per gudang & data supplier...';

            // Get active INVENTORY item numbers only (skip 1000+ GROUP/paket & suspended items)
            const allItems = await fetchAllInventory();
            await saveItemSupplierCache(allItems);
            const itemNos = allItems
                .filter(item => !item.suspended && (!item.itemType || item.itemType === 'INVENTORY'))
                .map(item => item.no)
                .filter(Boolean);
            syncProgress.total = itemNos.length;

            const warehouseStockMap = await fetchWarehouseStock(itemNos, 6, (done, total) => {
                syncProgress.done = done;
                syncProgress.total = total;
                syncProgress.message = `Stock gudang: ${done}/${total} items`;
            });

            // Save warehouse stock cache
            await saveWarehouseStockCache(warehouseStockMap);

            // Phase 4: Fetch PO Outstanding (non-critical — if it fails, sync still completes)
            let poItemCount = 0;
            try {
                syncProgress.phase = 'poOutstanding';
                syncProgress.done = 0;
                syncProgress.total = 0;
                syncProgress.message = 'Mengambil PO Outstanding...';

                const poResult = await fetchAllPOOutstanding(true, branchId, (done, total) => {
                    syncProgress.done = done;
                    syncProgress.total = total;
                    syncProgress.message = `PO Outstanding: ${done}/${total} PO`;
                });
                poItemCount = poResult.poMap.size;
            } catch (poErr: any) {
                console.warn('[Sync] PO Outstanding fetch failed (non-critical):', poErr.message);
            }

            // Phase 4b: Fetch SO Approved (belum DO) for Stock Bisa Dijual (non-critical)
            try {
                syncProgress.message = 'Mengambil SO Approved (Stock Bisa Dijual)...';
                const soBooked = await fetchSOBookedData(branchId);
                console.log(`[Sync] SO Booked refreshed: ${soBooked.bookedMap.size} items from ${soBooked.soCount} pending SOs`);
            } catch (soErr: any) {
                console.warn('[Sync] SO Booked fetch failed (non-critical):', soErr.message);
            }

            // Auto-trigger special warehouse snapshot (background, non-blocking)
            try {
              syncProgress.phase = 'snapshot';
              syncProgress.message = 'Mengambil data gudang khusus (snapshot)...';
              const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || process.env.VERCEL_URL || 'http://localhost:3000';
              const snapshotUrl = `${baseUrl.startsWith('http') ? baseUrl : `https://${baseUrl}`}/api/special-warehouse/snapshot`;
              await fetch(snapshotUrl, { method: 'POST' }).catch(() => {});
              console.log('[Sync] Special warehouse snapshot triggered');
            } catch (snapErr: any) {
              console.warn('[Sync] Snapshot auto-trigger failed (non-critical):', snapErr.message);
            }

            syncProgress.phase = 'done';
            syncProgress.message = 'Selesai!';

            const modeLabel = result.mode === 'incremental' ? 'Merge 3 Bln' : 'Full';
            syncState = {
                status: 'done',
                progress: 100,
                phase: 'done',
                message: `Selesai (${modeLabel})! ${result.salesMap.size} item, ${result.invoiceCount} invoice, stock ${warehouseStockMap.size} gudang${poItemCount > 0 ? `, ${poItemCount} PO outstanding` : ''}`,
                startedAt: syncState.startedAt,
                completedAt: Date.now(),
                elapsedSec: syncState.startedAt ? Math.round((Date.now() - syncState.startedAt) / 1000) : 0,
                itemCount: result.salesMap.size,
                invoiceCount: result.invoiceCount,
            };
        } catch (err: any) {
            syncState = {
                status: 'error',
                progress: 0,
                phase: 'error',
                message: `Error: ${err.message}`,
                startedAt: syncState.startedAt,
                error: err.message,
            };
        } finally {
            releaseSyncLock(lockOwner);
        }
    })();

    return NextResponse.json({ message: 'Sync dimulai', state: syncState });
}
