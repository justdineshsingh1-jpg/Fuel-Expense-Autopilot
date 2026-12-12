'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { Card, CardBody } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { formatCurrency, formatDate, cn } from '@/lib/utils';
import { VALIDATION_RULES } from '@/lib/constants';
import { 
  Search, CheckSquare, DownloadCloud, Server, DollarSign, 
  CreditCard, RefreshCw, CheckCircle2, ChevronRight, FileSpreadsheet,
  Fuel, X
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabaseAdmin as supabase } from '@/lib/supabaseAdmin';

export default function AccountsPage() {
  const [trips, setTrips] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [settlementFilter, setSettlementFilter] = useState<'pending' | 'settled' | 'all'>('pending');
  const [configuredFuelPrice, setConfiguredFuelPrice] = useState<number>(106);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [savedLogBookModal, setSavedLogBookModal] = useState<{
    isOpen: boolean;
    employeeName: string;
    entriesCount: number;
    totalKm: number;
    pdfUrl: string;
    monthFormatted: string;
    monthKey: string;
  } | null>(null);

  const handleGenerateLogBookPdf = (row: any) => {
    const pdfUrl = `/api/reports/monthly-conveyance?userId=${row.userId}&month=${row.month}&fuelPrice=${configuredFuelPrice}`;
    
    // Format month string e.g. "Nov-2026"
    const dateObj = new Date(`${row.month}-01`);
    const monthName = dateObj.toLocaleString('en-US', { month: 'short' });
    const yearName = dateObj.getFullYear();
    const monthFormatted = `${monthName}-${yearName}`;

    window.open(pdfUrl, '_blank');

    setSavedLogBookModal({
      isOpen: true,
      employeeName: row.employeeName,
      entriesCount: row.tripsCount,
      totalKm: Math.round(row.totalKm),
      pdfUrl,
      monthFormatted,
      monthKey: row.month,
    });
  };

  const handleDownloadMonthwiseZip = async () => {
    const currentMonth = filteredRollups[0]?.month || new Date().toISOString().substring(0, 7);
    const chosenMonth = window.prompt(`Enter Month for Batch Dossiers Export (YYYY-MM):`, currentMonth);
    if (!chosenMonth) return;

    setDownloadingZip(true);
    toast.loading(`Packaging monthwise employee dossiers for ${chosenMonth}...`);
    try {
      const url = `/api/reports/monthwise-zip?month=${chosenMonth.trim()}&fuelPrice=${configuredFuelPrice}`;
      const res = await fetch(url);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to generate monthwise archive');
      }
      const blob = await res.blob();
      const downloadUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = `Conveyance_Reports_${chosenMonth.trim().replace('-', '_')}.zip`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(downloadUrl);
      document.body.removeChild(a);
      toast.dismiss();
      toast.success(`🎉 Downloaded complete monthwise dossiers archive for ${chosenMonth}!`);
    } catch (e: any) {
      toast.dismiss();
      toast.error(e.message || 'Error downloading archive');
    } finally {
      setDownloadingZip(false);
    }
  };

  const fetchTrips = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/trips');
      if (!res.ok) throw new Error('Failed to load trips');
      const data = await res.json();
      if (Array.isArray(data)) {
        setTrips(data);
      }
    } catch (e) {
      toast.error('Failed to load accounting data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTrips();
    fetch('/api/admin/fuel-price')
      .then(res => res.json())
      .then(data => {
        if (data && data.fuel_price) setConfiguredFuelPrice(Number(data.fuel_price));
      })
      .catch(() => {});
  }, []);

  // Aggregate trips by Employee & Month for reconciliation
  const employeeRollups = useMemo(() => {
    const map = new Map<string, any>();

    trips.forEach(t => {
      // Consider approved, manager_approved, md_approved, finance_settled trips
      const status = t.approval_status;
      const isEligible = ['approved', 'md_approved', 'manager_approved', 'finance_settled'].includes(status);
      if (!isEligible) return;

      const userKey = t.user_id || 'unknown';
      const month = (t.log_date || t.created_at || '').substring(0, 7) || new Date().toISOString().substring(0, 7);
      const groupKey = `${userKey}_${month}`;

      const startR = Number(t.start_reading || 0);
      const endR = Number(t.end_reading || startR);
      const appDist = Number(t.osrm_calculated_km || t.osrm_distance_km || 0);
      const dist = t.distance_km !== null ? Number(t.distance_km) : (endR >= startR ? endR - startR : 0);
      const validAppDist = appDist > 0 ? appDist : dist;
      const fuel = Number(t.fuel_amount) || 0;
      const misc = Number(t.misc_amount) || 0;
      const isSettled = status === 'finance_settled';

      if (!map.has(groupKey)) {
        const vType = t.vehicle_type || t.ocr_data?.vehicle_type || t.users?.vehicle_details || '2 Wheeler';
        map.set(groupKey, {
          id: groupKey,
          userId: userKey,
          employeeName: t.users?.full_name || `Executive ${userKey.substring(0, 4)}`,
          employeeCode: t.users?.employee_code || userKey.substring(0, 6).toUpperCase(),
          department: t.users?.department || 'Operations',
          vehicleType: vType,
          month,
          tripIds: [t.id],
          tripsCount: 1,
          totalKm: dist,
          totalAppKm: validAppDist,
          fuelAmount: fuel,
          miscAmount: misc,
          settledCount: isSettled ? 1 : 0,
          pendingCount: isSettled ? 0 : 1,
        });
      } else {
        const item = map.get(groupKey);
        const vType = t.vehicle_type || t.ocr_data?.vehicle_type || t.users?.vehicle_details;
        if (vType && !item.vehicleType.includes(vType)) {
          item.vehicleType = `${item.vehicleType} / ${vType}`;
        }
        item.tripIds.push(t.id);
        item.tripsCount += 1;
        item.totalKm += dist;
        item.totalAppKm += validAppDist;
        item.fuelAmount += fuel;
        item.miscAmount += misc;
        if (isSettled) item.settledCount += 1;
        else item.pendingCount += 1;
      }
    });

    return Array.from(map.values()).map(item => {
      // Dynamic Benchmark fuel price configured from admin panel
      const FUEL_BENCHMARK_PRICE = configuredFuelPrice || 106;
      const petrolUsageLiters = item.fuelAmount > 0 
        ? Number((item.fuelAmount / FUEL_BENCHMARK_PRICE).toFixed(2)) 
        : 0;

      // Odometer Mileage = Total KM / (Fuel Bill / Fuel Price)
      // e.g. 1000 KM / (2500 / 106) = 42.40 KM/L
      const vehicleMileage = (petrolUsageLiters > 0 && item.totalKm > 0)
        ? Number((item.totalKm / (item.fuelAmount / FUEL_BENCHMARK_PRICE)).toFixed(2))
        : 0;

      // App Tracked Mileage = App Total KM / (Fuel Bill / Fuel Price)
      // e.g. 950 KM / (2500 / 106) = 40.27 KM/L
      const appMileage = (petrolUsageLiters > 0 && item.totalAppKm > 0)
        ? Number((item.totalAppKm / (item.fuelAmount / FUEL_BENCHMARK_PRICE)).toFixed(2))
        : 0;

      // If fuel is not claimed directly, apply standard conveyance rate per KM
      // Otherwise conveyance is fuel + misc
      const kmReimbursement = Number((item.totalKm * VALIDATION_RULES.STANDARD_CONVEYANCE_RATE_PER_KM).toFixed(2));
      const totalPayable = item.fuelAmount > 0 
        ? item.fuelAmount + item.miscAmount 
        : kmReimbursement + item.miscAmount;

      return {
        ...item,
        totalKm: Number(item.totalKm.toFixed(1)),
        totalAppKm: Number(item.totalAppKm.toFixed(1)),
        petrolUsageLiters,
        vehicleMileage,
        appMileage,
        kmReimbursement,
        totalPayable: Number(totalPayable.toFixed(2)),
        isFullySettled: item.pendingCount === 0 && item.settledCount > 0
      };
    });
  }, [trips, configuredFuelPrice]);

  // Filtered rows
  const filteredRollups = useMemo(() => {
    return employeeRollups.filter(r => {
      if (settlementFilter === 'pending' && r.isFullySettled) return false;
      if (settlementFilter === 'settled' && !r.isFullySettled) return false;

      if (searchQuery.trim().length > 0) {
        const q = searchQuery.toLowerCase();
        const matchName = r.employeeName.toLowerCase().includes(q);
        const matchCode = r.employeeCode.toLowerCase().includes(q);
        const matchDept = r.department.toLowerCase().includes(q);
        if (!matchName && !matchCode && !matchDept) return false;
      }
      return true;
    });
  }, [employeeRollups, settlementFilter, searchQuery]);

  const toggleSelectAll = () => {
    if (selected.size === filteredRollups.length) setSelected(new Set());
    else setSelected(new Set(filteredRollups.map(i => i.id)));
  };

  const toggleSelect = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  // Record settlement in batch
  const handleProcessSettlement = async () => {
    if (selected.size === 0) return;

    const ref = window.prompt(`Enter Bank / ERP Payment Reference Number (e.g., NEFT-20261014-001):`);
    if (ref === null) return;
    if (!ref.trim()) {
      toast.error('Payment reference is required for audit trail.');
      return;
    }

    // Collect all trip IDs belonging to selected employee rollups
    const tripIdsToSettle: string[] = [];
    employeeRollups.forEach(r => {
      if (selected.has(r.id)) {
        tripIdsToSettle.push(...r.tripIds);
      }
    });

    toast.loading(`Reconciling & settling ${tripIdsToSettle.length} claim logs...`);
    try {
      const { error } = await supabase
        .from('trip_logs')
        .update({
          approval_status: 'finance_settled',
          updated_at: new Date().toISOString()
        })
        .in('id', tripIdsToSettle);

      toast.dismiss();
      if (error) throw error;

      toast.success(`🎉 Settled ${tripIdsToSettle.length} claims under Ref: ${ref.trim()}`);
      setSelected(new Set());
      fetchTrips();
    } catch (e: any) {
      toast.dismiss();
      toast.error(e.message || 'Settlement failed');
    }
  };

  // Export to CSV
  const handleExportCSV = () => {
    if (filteredRollups.length === 0) {
      toast.error('No records available to export.');
      return;
    }

    const headers = [
      'Month', 
      'Employee Code', 
      'Employee Name', 
      'Department', 
      'Vehicle Type',
      'Trips Count', 
      'Odometer Distance (KM)', 
      'App GPS Distance (KM)', 
      'Fuel Expenses (INR)', 
      'Est. Petrol Usage (Liters @ Rs 106/L)', 
      'Odometer Mileage (KM/L)', 
      'App GPS Mileage (KM/L)', 
      'Misc Expenses (INR)', 
      'Total Payable (INR)', 
      'Status'
    ];
    const rows = filteredRollups.map(r => [
      r.month,
      r.employeeCode,
      `"${r.employeeName}"`,
      `"${r.department}"`,
      `"${r.vehicleType}"`,
      r.tripsCount,
      r.totalKm,
      r.totalAppKm,
      r.fuelAmount,
      r.petrolUsageLiters > 0 ? r.petrolUsageLiters : 'N/A',
      r.vehicleMileage > 0 ? r.vehicleMileage : 'N/A',
      r.appMileage > 0 ? r.appMileage : 'N/A',
      r.miscAmount,
      r.totalPayable,
      r.isFullySettled ? 'SETTLED' : 'PENDING SETTLEMENT'
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Fuel_Reconciliation_Settlement_${new Date().toISOString().substring(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('Downloaded reconciliation statement with mileage!');
  };

  // Top KPI calculations
  const pendingSettlementRollups = employeeRollups.filter(r => !r.isFullySettled);
  const totalPayablePending = pendingSettlementRollups.reduce((sum, r) => sum + r.totalPayable, 0);
  const settledCount = employeeRollups.filter(r => r.isFullySettled).length;

  return (
    <div className="space-y-6 pb-16">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-gray-900">Finance Settlement & Reconciliation</h2>
          <p className="text-gray-500 text-sm mt-1">
            Reconcile fully authorized employee claims, apply payment references, and disburse reimbursements.
          </p>
        </div>
        
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/admin/fuel-settings">
            <div className="bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer" title="Update petrol benchmark price in Admin Panel">
              <Fuel className="h-3.5 w-3.5 text-amber-600" />
              <span>Petrol Benchmark: ₹{configuredFuelPrice.toFixed(2)}/L (Update Rate)</span>
            </div>
          </Link>

          {selected.size > 0 && (
            <Button 
              onClick={handleProcessSettlement} 
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs whitespace-nowrap"
            >
              <CheckSquare className="mr-1.5 h-4 w-4" /> Settle Selected ({selected.size})
            </Button>
          )}

          <Link href="/accounts/export">
            <Button variant="outline" size="sm" className="text-xs font-semibold whitespace-nowrap bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100">
              <FileSpreadsheet className="h-4 w-4 mr-1.5 text-emerald-600" /> Billing Excel (.xlsx)
            </Button>
          </Link>

          <Button 
            variant="outline" 
            size="sm" 
            onClick={handleDownloadMonthwiseZip} 
            disabled={downloadingZip}
            className="text-xs font-semibold whitespace-nowrap bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100"
            title="Download all employee dossiers in a monthwise ZIP folder for offline audit & printing"
          >
            <DownloadCloud className={cn("h-4 w-4 mr-1.5 text-blue-600", downloadingZip && "animate-bounce")} />
            {downloadingZip ? 'Packaging ZIP...' : '📦 Download Monthwise Dossiers (ZIP)'}
          </Button>

          <Button variant="outline" size="sm" onClick={handleExportCSV} className="text-xs whitespace-nowrap">
            <FileSpreadsheet className="h-4 w-4 mr-1.5 text-emerald-600" /> Export Reconciliation CSV
          </Button>

          <Button variant="ghost" size="sm" onClick={fetchTrips} disabled={loading}>
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      {/* KPI Ticker */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-5 flex items-center gap-4 border-l-4 border-l-amber-500 shadow-sm">
          <div className="bg-amber-100 p-3 rounded-xl text-amber-700">
            <Server className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-gray-500">Pending Finance Settlement</p>
            <p className="text-2xl font-extrabold text-gray-900">{pendingSettlementRollups.length} Statements</p>
            <p className="text-xs text-amber-700 font-medium">Ready for disbursement</p>
          </div>
        </Card>

        <Card className="p-5 flex items-center gap-4 border-l-4 border-l-emerald-500 shadow-sm">
          <div className="bg-emerald-100 p-3 rounded-xl text-emerald-700">
            <DollarSign className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-gray-500">Total Pending Disbursement</p>
            <p className="text-2xl font-extrabold text-emerald-700">{formatCurrency(totalPayablePending)}</p>
            <p className="text-xs text-gray-400">Total claim liability</p>
          </div>
        </Card>

        <Card className="p-5 flex items-center gap-4 border-l-4 border-l-primary shadow-sm">
          <div className="bg-primary/10 p-3 rounded-xl text-primary">
            <CheckCircle2 className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-gray-500">Settled Statements</p>
            <p className="text-2xl font-extrabold text-gray-900">{settledCount}</p>
            <p className="text-xs text-gray-400">Reconciled with bank vouchers</p>
          </div>
        </Card>
      </div>

      {/* Filter Tabs */}
      <div className="flex border-b border-gray-200 space-x-2">
        <button
          onClick={() => setSettlementFilter('pending')}
          className={cn(
            "pb-3 px-4 font-semibold text-sm border-b-2 transition-colors flex items-center gap-2",
            settlementFilter === 'pending'
              ? "border-primary text-primary"
              : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
          )}
        >
          Pending Settlement
          {pendingSettlementRollups.length > 0 && (
            <span className="bg-amber-100 text-amber-800 text-xs px-2 py-0.5 rounded-full font-bold">
              {pendingSettlementRollups.length}
            </span>
          )}
        </button>

        <button
          onClick={() => setSettlementFilter('settled')}
          className={cn(
            "pb-3 px-4 font-semibold text-sm border-b-2 transition-colors flex items-center gap-2",
            settlementFilter === 'settled'
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
          )}
        >
          Settled / Reconciled
          {settledCount > 0 && (
            <span className="bg-emerald-100 text-emerald-800 text-xs px-2 py-0.5 rounded-full font-bold">
              {settledCount}
            </span>
          )}
        </button>

        <button
          onClick={() => setSettlementFilter('all')}
          className={cn(
            "pb-3 px-4 font-semibold text-sm border-b-2 transition-colors",
            settlementFilter === 'all' ? "border-primary text-primary" : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
          )}
        >
          All Rollups
        </button>
      </div>

      {/* Main Table Card */}
      <Card>
        <div className="p-4 border-b border-gray-200 flex flex-wrap gap-4 items-center bg-gray-50/50 justify-between">
          <div className="relative max-w-sm w-full">
            <Search className="h-4 w-4 text-gray-400 absolute left-3 top-3" />
            <Input 
              placeholder="Search employee by name, code, dept..." 
              className="pl-10 bg-white" 
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
            />
          </div>
          <span className="text-xs text-gray-500">
            Showing <strong>{filteredRollups.length}</strong> monthly statements
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-gray-50 border-b border-gray-200 text-gray-700">
              <tr>
                <th className="px-3 py-3 w-8">
                  <input 
                    type="checkbox" 
                    className="rounded border-gray-300 text-primary focus:ring-primary" 
                    checked={selected.size === filteredRollups.length && filteredRollups.length > 0} 
                    onChange={toggleSelectAll} 
                  />
                </th>
                <th className="px-3 py-3 font-medium">Month</th>
                <th className="px-3 py-3 font-medium">Employee / Code</th>
                <th className="px-3 py-3 font-medium">Department</th>
                <th className="px-3 py-3 font-medium">Vehicle Type</th>
                <th className="px-2 py-3 font-medium text-center">Trips</th>
                <th className="px-3 py-3 font-medium">Distance</th>
                <th className="px-3 py-3 font-medium">Fuel Bill</th>
                <th className="px-3 py-3 font-medium">Petrol Usage</th>
                <th className="px-3 py-3 font-medium text-center">Mileage</th>
                <th className="px-3 py-3 font-medium">Total Payable</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="px-3 py-3 font-medium text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={13} className="py-12 text-center text-gray-500">
                    <div className="animate-spin h-6 w-6 border-2 border-primary border-t-transparent rounded-full mx-auto mb-2"></div>
                    Calculating monthly employee conveyance rollups & vehicle mileages...
                  </td>
                </tr>
              ) : filteredRollups.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-12 text-center text-gray-500">
                    No approved claims pending finance settlement for this filter.
                  </td>
                </tr>
              ) : (
                filteredRollups.map((row) => (
                  <tr key={row.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-3 py-3">
                      <input 
                        type="checkbox" 
                        className="rounded border-gray-300 text-primary focus:ring-primary" 
                        checked={selected.has(row.id)} 
                        onChange={() => toggleSelect(row.id)} 
                        disabled={row.isFullySettled}
                      />
                    </td>
                    <td className="px-3 py-3 font-semibold text-gray-800 whitespace-nowrap">{row.month}</td>
                    <td className="px-3 py-3">
                      <span className="font-bold text-gray-900 block">{row.employeeName}</span>
                      <span className="text-xs text-gray-400 font-mono">{row.employeeCode}</span>
                    </td>
                    <td className="px-3 py-3 text-gray-600 text-xs">{row.department}</td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className={cn(
                        "text-[11px] font-bold px-2 py-0.5 rounded-full border",
                        String(row.vehicleType).toLowerCase().includes('4')
                          ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                          : "bg-sky-50 text-sky-700 border-sky-200"
                      )}>
                        {row.vehicleType}
                      </span>
                    </td>
                    <td className="px-2 py-3 text-center">
                      <span className="bg-slate-100 text-slate-800 text-xs px-2 py-0.5 rounded-full font-bold">
                        {row.tripsCount}
                      </span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className="font-bold text-gray-900">{row.totalKm} KM <span className="text-[10px] text-gray-500 font-normal">(Odo)</span></div>
                      <div className="text-[11px] text-sky-700 font-medium">{row.totalAppKm} KM <span className="text-[10px] text-gray-400 font-normal">(App)</span></div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">{formatCurrency(row.fuelAmount)}</td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {row.petrolUsageLiters > 0 ? (
                        <div>
                          <span className="font-bold text-sky-700">{row.petrolUsageLiters} L</span>
                          <span className="text-[10px] text-gray-400 block">@ ₹106/L</span>
                        </div>
                      ) : (
                        <span className="text-xs text-gray-400">-</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-center whitespace-nowrap">
                      {row.vehicleMileage > 0 ? (
                        <div className="space-y-0.5">
                          <div>
                            <span className={cn(
                              "px-1.5 py-0.5 rounded text-[11px] font-extrabold inline-block",
                              row.vehicleMileage >= 35 ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
                            )}>
                              {row.vehicleMileage} KM/L (Odo)
                            </span>
                          </div>
                          <div>
                            <span className={cn(
                              "px-1.5 py-0.5 rounded text-[11px] font-extrabold inline-block",
                              row.appMileage >= 35 ? "bg-sky-100 text-sky-800" : "bg-amber-100 text-amber-800"
                            )}>
                              {row.appMileage} KM/L (App)
                            </span>
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-gray-400">N/A</span>
                      )}
                    </td>
                    <td className="px-3 py-3 font-extrabold text-emerald-700 whitespace-nowrap">
                      {formatCurrency(row.totalPayable)}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {row.isFullySettled ? (
                        <Badge variant="finance_settled">Settled</Badge>
                      ) : (
                        <Badge variant="warning">Pending Settlement</Badge>
                      )}
                    </td>
                    <td className="px-3 py-3 text-center whitespace-nowrap">
                      <button
                        onClick={() => handleGenerateLogBookPdf(row)}
                        className="text-xs font-semibold px-2.5 py-1 bg-white hover:bg-blue-50 text-blue-700 border border-blue-300 rounded shadow-xs transition-colors inline-flex items-center gap-1 cursor-pointer"
                        title="Generate & Save Log Book PDF"
                      >
                        📄 Log Book PDF
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Log Book PDF Saved Modal (Matching User's Screenshot Exactly) */}
      {savedLogBookModal && savedLogBookModal.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl shadow-2xl border border-gray-100 max-w-sm w-full p-6 relative">
            
            {/* Header */}
            <div className="flex items-center justify-between pb-1">
              <h3 className="text-2xl font-normal text-gray-900 tracking-tight">
                Log Book PDF Saved
              </h3>
              <button 
                onClick={() => setSavedLogBookModal(null)}
                className="text-gray-400 hover:text-gray-700 p-1 rounded-full hover:bg-gray-100 transition-colors"
                title="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Content Body */}
            <div className="mt-4 space-y-4">
              <p className="text-gray-800 text-[15px] leading-relaxed">
                Log Book PDF saved for {savedLogBookModal.employeeName} ({savedLogBookModal.entriesCount} entries, {savedLogBookModal.totalKm} KM).
              </p>

              <div className="pt-2 space-y-2">
                <div>
                  <a 
                    href={savedLogBookModal.pdfUrl} 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="text-[#4F46E5] hover:text-[#4338CA] text-[15px] underline font-medium block cursor-pointer"
                  >
                    Open PDF
                  </a>
                </div>
                <div>
                  <button 
                    onClick={() => {
                      const url = `/api/reports/monthwise-zip?month=${savedLogBookModal.monthKey}&fuelPrice=${configuredFuelPrice}`;
                      window.location.href = url;
                    }}
                    className="text-[#4F46E5] hover:text-[#4338CA] text-[15px] underline font-medium block text-left cursor-pointer"
                  >
                    Open folder ({savedLogBookModal.monthFormatted})
                  </button>
                </div>
              </div>
            </div>

          </div>
        </div>
      )}

    </div>
  );
}
