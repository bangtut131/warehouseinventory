'use client';

import React, { useState } from 'react';
import { InventoryItem } from '@/lib/types';
import { useTableControls } from '@/lib/useTableControls';
import { TableToolbar, SortableHead } from '../TableToolbar';
import { UnitToggle, QtyUnit, formatQty, getUnitLabel } from '../UnitToggle';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";

interface ROPAnalysisViewProps {
    items: InventoryItem[];
}

export const ROPAnalysisView: React.FC<ROPAnalysisViewProps> = ({ items }) => {
    const [qtyUnit, setQtyUnit] = useState<QtyUnit>('pcs');
    const [showAll, setShowAll] = useState(true); // toggle: include items with no sales history

    // By default only show items with sales data (avgDailyUsage > 0)
    // When showAll=true: include all items (including those with stock but no sales in selected period)
    const ropItems = showAll ? items : items.filter(i => i.averageDailyUsage > 0);

    const { search, setSearch, sort, toggleSort, filters, setFilter, clearAll, filtered, activeFilterCount } = useTableControls(
        ropItems,
        ['itemNo', 'name'],
        [
            { key: 'status', label: 'Status', options: ['CRITICAL', 'REORDER', 'OK', 'OVERSTOCK'] },
            { key: 'demandCategory', label: 'Demand', options: ['FAST', 'SLOW', 'NON-MOVING', 'DEAD'] },
        ]
    );

    const formatIDR = (num: number) =>
        new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(num);

    // Shorthand for formatting qty
    const fq = (qty: number, item: InventoryItem) => formatQty(qty, item.unitConversion, qtyUnit, item.unit);

    // Summary cards
    const critical = filtered.filter(i => i.status === 'CRITICAL').length;
    const reorder = filtered.filter(i => i.status === 'REORDER').length;
    const ok = filtered.filter(i => i.status === 'OK').length;
    const overstock = filtered.filter(i => i.status === 'OVERSTOCK').length;

    return (
        <div className="space-y-4">
            {/* Summary */}
            <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
                <Card className="bg-gradient-to-br from-red-600 to-red-700 text-white">
                    <CardContent className="p-4">
                        <div className="text-2xl font-bold">{critical}</div>
                        <p className="text-xs opacity-80">🚨 CRITICAL</p>
                    </CardContent>
                </Card>
                <Card className="bg-gradient-to-br from-orange-500 to-orange-600 text-white">
                    <CardContent className="p-4">
                        <div className="text-2xl font-bold">{reorder}</div>
                        <p className="text-xs opacity-80">⚠️ REORDER</p>
                    </CardContent>
                </Card>
                <Card className="bg-gradient-to-br from-green-600 to-green-700 text-white">
                    <CardContent className="p-4">
                        <div className="text-2xl font-bold">{ok}</div>
                        <p className="text-xs opacity-80">✅ OK</p>
                    </CardContent>
                </Card>
                <Card className="bg-gradient-to-br from-blue-600 to-blue-700 text-white">
                    <CardContent className="p-4">
                        <div className="text-2xl font-bold">{overstock}</div>
                        <p className="text-xs opacity-80">📦 OVERSTOCK</p>
                    </CardContent>
                </Card>
            </div>

            {/* Table */}
            <Card>
                <CardHeader className="pb-3">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                        <CardTitle>ROP Analysis Table</CardTitle>
                        <div className="flex items-center gap-3 flex-wrap">
                            <button
                                onClick={() => setShowAll(v => !v)}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                                    showAll
                                        ? 'bg-amber-100 border-amber-400 text-amber-800'
                                        : 'bg-gray-100 border-gray-300 text-gray-600 hover:bg-gray-200'
                                }`}
                                title={showAll ? 'Sembunyikan item tanpa penjualan' : 'Tampilkan semua item termasuk yang belum ada penjualan'}
                            >
                                {showAll ? '👁 Semua Item' : '👁 Ada Penjualan'}
                            </button>
                            <UnitToggle unit={qtyUnit} onChange={setQtyUnit} />
                        </div>
                    </div>
                </CardHeader>
                <CardContent>
                    <TableToolbar
                        search={search} onSearchChange={setSearch}
                        filterOptions={[
                            { key: 'status', label: 'Status', options: ['CRITICAL', 'REORDER', 'OK', 'OVERSTOCK'] },
                            { key: 'demandCategory', label: 'Demand', options: ['FAST', 'SLOW', 'NON-MOVING', 'DEAD'] },
                        ]}
                        filters={filters} onFilterChange={setFilter}
                        onClearAll={clearAll} activeFilterCount={activeFilterCount}
                        totalItems={ropItems.length} filteredItems={filtered.length}
                    />
                    <div className="freeze-table-wrapper">
                        <Table className="freeze-table">
                            <thead className="bg-blue-600 sticky top-0 z-10">
                                <tr>
                                    <SortableHead label="No" sortKey="_index" sort={sort} onSort={toggleSort} className="text-white w-[50px] freeze-col-1 bg-blue-600" />
                                    <SortableHead label="Kode" sortKey="itemNo" sort={sort} onSort={toggleSort} className="text-white freeze-col-2 bg-blue-600" />
                                    <SortableHead label="Nama Barang" sortKey="name" sort={sort} onSort={toggleSort} className="text-white freeze-col-3 bg-blue-600" />
                                    <SortableHead label="Stock" sortKey="stock" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="Bisa Dijual" sortKey="availableToSell" sort={sort} onSort={toggleSort} className="text-white text-right bg-blue-700" />
                                    <th className="h-12 px-4 text-white font-bold">Unit</th>
                                    <SortableHead label="ROP" sortKey="reorderPoint" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="Safety" sortKey="safetyStock" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="PO Outst." sortKey="poOutstanding" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="Net Shortage" sortKey="netShortage" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="Min" sortKey="minStock" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="Max" sortKey="maxStock" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="Avg/Hari" sortKey="averageDailyUsage" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="DoS" sortKey="daysOfSupply" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="Status" sortKey="status" sort={sort} onSort={toggleSort} className="text-white text-center" />
                                </tr>
                            </thead>
                            <TableBody>
                                {filtered.map((item, index) => {
                                    const rowColor = item.status === 'CRITICAL' ? 'bg-red-50' :
                                        item.status === 'REORDER' ? 'bg-orange-50' :
                                            item.status === 'OVERSTOCK' ? 'bg-blue-50' : index % 2 === 0 ? 'bg-white' : 'bg-slate-50';
                                    return (
                                        <TableRow key={item.id} className={rowColor}>
                                            <TableCell className="freeze-col-1">{index + 1}</TableCell>
                                            <TableCell className="font-medium text-blue-600 freeze-col-2">{item.itemNo}</TableCell>
                                            <TableCell className="max-w-[200px] truncate freeze-col-3" title={item.name}>{item.name}</TableCell>
                                            <TableCell className={`text-right font-bold ${item.stock <= item.safetyStock ? 'text-red-600' : ''}`}>
                                                {fq(item.stock, item)}
                                            </TableCell>
                                            <TableCell
                                                className={`text-right font-bold ${(item.availableToSell ?? item.stock) < 0 ? 'text-red-600 bg-red-50' : (item.soBookedQty || 0) > 0 ? 'text-teal-700' : 'text-gray-700'}`}
                                                title={(item.soBookedQty || 0) > 0 ? `Stock (${fq(item.stock, item)}) - SO Approved (${fq(item.soBookedQty || 0, item)})` : 'Tidak ada SO Approved belum DO'}
                                            >
                                                {fq(item.availableToSell ?? item.stock, item)}
                                            </TableCell>
                                            <TableCell>{getUnitLabel(item, qtyUnit)}</TableCell>
                                            <TableCell className="text-right font-bold text-blue-700">{fq(item.reorderPoint, item)}</TableCell>
                                            <TableCell className="text-right">{fq(item.safetyStock, item)}</TableCell>
                                            <TableCell className={`text-right font-medium ${item.poOutstanding > 0 ? 'text-purple-700' : 'text-gray-400'}`}>
                                                {item.poOutstanding > 0 ? `+${fq(item.poOutstanding, item)}` : '-'}
                                            </TableCell>
                                            <TableCell className="text-right font-bold">
                                                {item.netShortage > 0 ? (
                                                    <span className="text-red-600">-{fq(item.netShortage, item)}</span>
                                                ) : (
                                                    <span className="text-green-600">0</span>
                                                )}
                                            </TableCell>
                                            <TableCell className="text-right">{fq(item.minStock, item)}</TableCell>
                                            <TableCell className="text-right">{fq(item.maxStock, item)}</TableCell>
                                            <TableCell className="text-right">{fq(item.averageDailyUsage, item)}</TableCell>
                                            <TableCell className="text-right">{isFinite(item.daysOfSupply) ? `${Math.min(Math.round(item.daysOfSupply), 99999)} d` : '∞'}</TableCell>
                                            <TableCell className="text-center">
                                                <span className={`px-2 py-0.5 rounded text-xs font-bold ${item.status === 'CRITICAL' ? 'bg-red-600 text-white' :
                                                    item.status === 'REORDER' ? 'bg-orange-500 text-white' :
                                                        item.status === 'OVERSTOCK' ? 'bg-blue-500 text-white' :
                                                            'bg-green-500 text-white'
                                                    }`}>{item.status}</span>
                                            </TableCell>
                                        </TableRow>
                                    );
                                })}
                            </TableBody>
                        </Table>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
};
