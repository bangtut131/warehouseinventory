'use client';

import React, { useState } from 'react';
import { InventoryItem } from '@/lib/types';
import { useTableControls } from '@/lib/useTableControls';
import { TableToolbar, SortableHead } from '../TableToolbar';
import { UnitToggle, QtyUnit, formatQty, getUnitLabel, getSalesQtyBox } from '../UnitToggle';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";

interface TopItemsViewProps {
    items: InventoryItem[];
}

export const TopItemsView: React.FC<TopItemsViewProps> = ({ items }) => {
    const [qtyUnit, setQtyUnit] = useState<QtyUnit>('pcs');
    const top30 = [...items].sort((a, b) => b.annualRevenue - a.annualRevenue).slice(0, 30);

    const formatIDR = (num: number) =>
        new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(num);

    const fq = (qty: number, item: InventoryItem) => formatQty(qty, item.unitConversion, qtyUnit, item.unit);

    const { search, setSearch, sort, toggleSort, filters, setFilter, clearAll, filtered, activeFilterCount } = useTableControls(
        top30,
        ['itemNo', 'name'],
        [
            { key: 'abcClass', label: 'ABC', options: ['A', 'B', 'C'] },
            { key: 'demandCategory', label: 'Demand', options: ['FAST', 'SLOW', 'NON-MOVING', 'DEAD'] },
        ]
    );

    const totalRevenue = filtered.reduce((s, i) => s + i.annualRevenue, 0);
    const totalUnits = filtered.reduce((s, i) => s + i.totalSalesQty, 0);

    return (
        <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-3">
                <Card className="bg-gradient-to-br from-amber-500 to-amber-600 text-white">
                    <CardContent className="p-4">
                        <div className="text-3xl font-bold">{formatIDR(totalRevenue)}</div>
                        <p className="text-xs opacity-80">🏆 Total Revenue Top 30</p>
                    </CardContent>
                </Card>
                <Card className="bg-gradient-to-br from-green-600 to-green-700 text-white">
                    <CardContent className="p-4">
                        <div className="text-3xl font-bold">{totalUnits.toLocaleString()}</div>
                        <p className="text-xs opacity-80">📦 Total Units Terjual</p>
                    </CardContent>
                </Card>
                <Card className="bg-gradient-to-br from-blue-600 to-blue-700 text-white">
                    <CardContent className="p-4">
                        <div className="text-3xl font-bold">{filtered.filter(i => i.turnoverRate >= 6).length} / {filtered.length}</div>
                        <p className="text-xs opacity-80">🔄 High Turnover (≥6×/yr)</p>
                    </CardContent>
                </Card>
            </div>

            <Card>
                <CardHeader className="pb-3">
                    <div className="flex items-center justify-between">
                        <CardTitle>🏆 Top 30 Items by Revenue</CardTitle>
                        <UnitToggle unit={qtyUnit} onChange={setQtyUnit} />
                    </div>
                </CardHeader>
                <CardContent>
                    <TableToolbar
                        search={search} onSearchChange={setSearch}
                        filterOptions={[
                            { key: 'abcClass', label: 'ABC', options: ['A', 'B', 'C'] },
                            { key: 'demandCategory', label: 'Demand', options: ['FAST', 'SLOW', 'NON-MOVING', 'DEAD'] },
                        ]}
                        filters={filters} onFilterChange={setFilter}
                        onClearAll={clearAll} activeFilterCount={activeFilterCount}
                        totalItems={top30.length} filteredItems={filtered.length}
                    />
                    <div className="freeze-table-wrapper">
                        <Table className="freeze-table">
                            <thead className="bg-amber-600 sticky top-0 z-10">
                                <tr>
                                    <SortableHead label="Rank" sortKey="_index" sort={sort} onSort={toggleSort} className="text-white w-[50px] freeze-col-1 bg-amber-600" />
                                    <SortableHead label="Kode" sortKey="itemNo" sort={sort} onSort={toggleSort} className="text-white freeze-col-2 bg-amber-600" />
                                    <SortableHead label="Nama Barang" sortKey="name" sort={sort} onSort={toggleSort} className="text-white freeze-col-3 bg-amber-600" />
                                    <SortableHead label="ABC" sortKey="abcClass" sort={sort} onSort={toggleSort} className="text-white text-center" />
                                    <SortableHead label="Revenue" sortKey="annualRevenue" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="Terjual" sortKey="totalSalesQty" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="Stock" sortKey="stock" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="Bisa Dijual" sortKey="availableToSell" sort={sort} onSort={toggleSort} className="text-white text-right bg-amber-700" />
                                    <SortableHead label="Turnover" sortKey="turnoverRate" sort={sort} onSort={toggleSort} className="text-white text-right" />
                                    <SortableHead label="Demand" sortKey="demandCategory" sort={sort} onSort={toggleSort} className="text-white text-center" />
                                    <SortableHead label="Status" sortKey="status" sort={sort} onSort={toggleSort} className="text-white text-center" />
                                </tr>
                            </thead>
                            <TableBody>
                                {filtered.map((item, index) => {
                                    const medal = index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : `${index + 1}`;
                                    // Show qty based on selected unit
                                    // getSalesQtyBox fixes: items always sold in base unit
                                    // had totalSalesQtyBox === totalSalesQty (never converted in cache)
                                    const correctedQtyBox = getSalesQtyBox(item.totalSalesQty, item.totalSalesQtyBox, item.unitConversion);
                                    const salesQty = qtyUnit === 'box' && correctedQtyBox > 0
                                        ? correctedQtyBox
                                        : item.totalSalesQty;
                                    const salesLabel = qtyUnit === 'box' && correctedQtyBox > 0
                                        ? (item.salesUnitName || 'Box')
                                        : (item.unit || 'Pcs');

                                    return (
                                        <TableRow key={item.id} className={index < 3 ? 'bg-amber-50' : index % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
                                            <TableCell className="text-center font-bold freeze-col-1">{medal}</TableCell>
                                            <TableCell className="font-medium text-blue-600 freeze-col-2">{item.itemNo}</TableCell>
                                            <TableCell className="max-w-[200px] truncate freeze-col-3" title={item.name}>{item.name}</TableCell>
                                            <TableCell className="text-center">
                                                <span className={`px-2 py-1 rounded text-white font-bold text-xs ${item.abcClass === 'A' ? 'bg-red-600' : item.abcClass === 'B' ? 'bg-orange-500' : 'bg-slate-500'}`}>{item.abcClass}</span>
                                            </TableCell>
                                            <TableCell className="text-right font-bold">{formatIDR(item.annualRevenue)}</TableCell>
                                            <TableCell className="text-right">
                                                <div className="flex flex-col items-end">
                                                    <span>{salesQty.toLocaleString()} {salesLabel}</span>
                                                    {qtyUnit === 'box' && item.unitConversion > 0 && (
                                                        <span className="text-[10px] opacity-70">(@ {item.unitConversion})</span>
                                                    )}
                                                </div>
                                            </TableCell>
                                            <TableCell className="text-right">{fq(item.stock, item)} {getUnitLabel(item, qtyUnit)}</TableCell>
                                            <TableCell
                                                className={`text-right font-bold ${(item.availableToSell ?? item.stock) < 0 ? 'text-red-600 bg-red-50' : (item.soBookedQty || 0) > 0 ? 'text-teal-700' : 'text-gray-700'}`}
                                                title={(item.soBookedQty || 0) > 0 ? `Stock (${fq(item.stock, item)}) - SO Approved (${fq(item.soBookedQty || 0, item)})` : 'Tidak ada SO Approved belum DO'}
                                            >
                                                {fq(item.availableToSell ?? item.stock, item)}
                                            </TableCell>
                                            <TableCell className="text-right">{item.turnoverRate}×</TableCell>
                                            <TableCell className="text-center">
                                                <span className={`px-2 py-0.5 rounded text-xs font-medium ${item.demandCategory === 'FAST' ? 'bg-green-100 text-green-800' : item.demandCategory === 'SLOW' ? 'bg-yellow-100 text-yellow-800' : item.demandCategory === 'DEAD' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-800'}`}>{item.demandCategory}</span>
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <span className={`px-2 py-0.5 rounded text-xs font-medium ${item.status === 'CRITICAL' ? 'bg-red-100 text-red-800' : item.status === 'REORDER' ? 'bg-orange-100 text-orange-800' : item.status === 'OVERSTOCK' ? 'bg-blue-100 text-blue-800' : 'bg-green-100 text-green-800'}`}>{item.status}</span>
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
