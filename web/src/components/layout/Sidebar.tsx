'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuthStore, useUIStore } from '@/lib/store';
import { canAccessAttendance, isFullAdminRole } from '@/lib/constants';
import { cn } from '@/lib/utils';
import { 
  LayoutDashboard, 
  CheckSquare, 
  Flag, 
  PieChart, 
  Briefcase, 
  DownloadCloud,
  Users,
  Settings,
  ChevronLeft,
  ChevronDown,
  History,
  Fuel,
  Database,
  MapPin,
  CalendarCheck2,
  HelpCircle
} from 'lucide-react';

export function Sidebar() {
  const pathname = usePathname();
  const { user } = useAuthStore();
  const { sidebarOpen, toggleSidebar } = useUIStore();
  const [attendanceOpen, setAttendanceOpen] = useState(true);
  const closeSidebar = () => { if (sidebarOpen) toggleSidebar(); };

  if (!user) return null;

  const attendanceSubItems = [
    { name: 'Attendance Dashboard', href: '/attendance' },
    { name: 'Live Attendance', href: '/attendance/live' },
    { name: 'Daily Attendance', href: '/attendance/daily' },
    { name: 'Monthly Attendance', href: '/attendance/monthly' },
    { name: 'Shifts & Weekly Roster', href: '/attendance/shifts' },
    { name: 'Office (Biometric) Logs', href: '/attendance/biometric' },
    { name: 'Field Staff Attendance', href: '/attendance/field' },
    { name: 'Leave Management', href: '/attendance/leaves' },
    { name: 'Attendance Corrections', href: '/attendance/corrections' },
    { name: 'Reports (Excel / PDF)', href: '/attendance/reports' },
  ];

  const isAttendancePath = pathname === '/attendance' || pathname.startsWith('/attendance/');

  const roleMenus: Record<string, Array<{ name: string; href: string; icon: any }>> = {
    field_agent: [
      { name: 'My Dashboard', href: '/dashboard', icon: LayoutDashboard },
      { name: 'My History', href: '/history', icon: History },
    ],
    team_leader: [
      { name: 'Live Location', href: '/tracking', icon: MapPin },
      { name: 'Pending Approvals', href: '/approvals', icon: CheckSquare },
      { name: 'Executive Summary', href: '/executive-summary', icon: PieChart },
      { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
      { name: 'Flag Review', href: '/flags', icon: Flag },
    ],
    manager: [
      { name: 'Live Location', href: '/tracking', icon: MapPin },
      { name: 'Pending Approvals', href: '/approvals', icon: CheckSquare },
      { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
      { name: 'Flag Review', href: '/flags', icon: Flag },
      { name: 'Billing Data Export', href: '/accounts/export', icon: DownloadCloud },
    ],
    managing_director: [
      { name: 'Live Location', href: '/tracking', icon: MapPin },
      { name: 'Pending Approvals', href: '/approvals', icon: CheckSquare },
      { name: 'Executive Summary', href: '/executive-summary', icon: PieChart },
      { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
      { name: 'Flag Review', href: '/flags', icon: Flag },
      { name: 'Billing Data Export', href: '/accounts/export', icon: DownloadCloud },
    ],
    developer: [
      { name: 'Live Location', href: '/tracking', icon: MapPin },
      { name: 'Pending Approvals', href: '/approvals', icon: CheckSquare },
      { name: 'Executive Summary', href: '/executive-summary', icon: PieChart },
      { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
      { name: 'Flag Review', href: '/flags', icon: Flag },
      { name: 'Billing Data Export', href: '/accounts/export', icon: DownloadCloud },
    ],
    accounts: [
      { name: 'Live Location', href: '/tracking', icon: MapPin },
      { name: 'Reconciliation Queue', href: '/accounts', icon: Briefcase },
      { name: 'Billing Data Export', href: '/accounts/export', icon: DownloadCloud },
      { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    ]
  };

  const baseItems = roleMenus[user.role] || [];
  const menuItems = [...baseItems];

  if (user.role !== 'team_leader') {
    if (isFullAdminRole(user.role) || user.role === 'accounts' || user.role === 'manager') {
      menuItems.push({ name: 'Fuel & Rate Settings', href: '/admin/fuel-settings', icon: Fuel });
    }

    if (isFullAdminRole(user.role)) {
      menuItems.push({ name: 'User Management', href: '/admin/users', icon: Users });
    }

    if (isFullAdminRole(user.role) || user.role === 'accounts') {
      menuItems.push({ name: 'Storage & DB Failover', href: '/admin/storage-failover', icon: Database });
    }

    menuItems.push({ name: 'Settings', href: '/profile', icon: Settings });
  }

  if (user.role !== 'field_agent') {
    menuItems.push({ name: 'Help & User Manual', href: '/help', icon: HelpCircle });
  }

  return (
    <div className={cn(
      "fixed inset-y-0 left-0 z-40 bg-slate-900 text-slate-300 transition-all duration-300 ease-in-out lg:static flex flex-col overflow-hidden",
      sidebarOpen ? "w-64 translate-x-0" : "w-0 -translate-x-full lg:translate-x-0"
    )}>
      <div className="flex h-16 shrink-0 items-center justify-between px-6 bg-slate-950">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded bg-primary flex items-center justify-center font-bold text-white">
            FA
          </div>
          <span className="font-semibold text-white tracking-tight">Fuel Autopilot</span>
        </div>
        <button className="lg:hidden text-slate-400 hover:text-white" onClick={toggleSidebar}>
          <ChevronLeft className="h-6 w-6" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4 overflow-y-auto">
        {menuItems.map((item) => {
          const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const insertAttendanceAfter =
            canAccessAttendance(user.role) && item.href === '/dashboard';
          return (
            <React.Fragment key={item.name}>
              <Link
                onClick={closeSidebar}
                href={item.href}
                className={cn(
                  "group flex items-center rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-primary text-white"
                    : "hover:bg-slate-800 hover:text-white"
                )}
              >
                <item.icon className={cn("mr-3 h-5 w-5 shrink-0", isActive ? "text-white" : "text-slate-400 group-hover:text-white")} />
                {item.name}
              </Link>

              {insertAttendanceAfter && (
                <div className="pt-1 pb-1">
                  <button
                    type="button"
                    onClick={() => setAttendanceOpen((o) => !o)}
                    className={cn(
                      "w-full flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium transition-colors",
                      isAttendancePath
                        ? "bg-blue-600 text-white"
                        : "text-slate-300 hover:bg-slate-800 hover:text-white"
                    )}
                  >
                    <span className="flex items-center">
                      <CalendarCheck2 className={cn("mr-3 h-5 w-5 shrink-0", isAttendancePath ? "text-white" : "text-slate-400")} />
                      Attendance Management
                    </span>
                    <ChevronDown className={cn("h-4 w-4 transition-transform", attendanceOpen ? "rotate-180" : "")} />
                  </button>
                  {attendanceOpen && (
                    <div className="mt-1 ml-3 pl-3 border-l border-slate-700/80 space-y-0.5">
                      {attendanceSubItems.map((sub) => {
                        const subActive = pathname === sub.href;
                        return (
                          <Link
                            key={sub.href}
                            href={sub.href}
                            onClick={closeSidebar}
                            className={cn(
                              "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                              subActive
                                ? "bg-slate-800 text-white font-semibold"
                                : "text-slate-400 hover:bg-slate-800/60 hover:text-white"
                            )}
                          >
                            <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", subActive ? "bg-blue-400" : "bg-slate-600")} />
                            {sub.name}
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </React.Fragment>
          );
        })}
      </nav>

      <div className="p-4 bg-slate-950/50 mt-auto">
        {user.role === 'team_leader' ? (
          <div className="flex items-center gap-3 p-2 rounded-md">
            <div className="h-10 w-10 rounded-full bg-slate-700 flex items-center justify-center font-bold text-white uppercase shrink-0">
              {user.name.charAt(0)}
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-sm font-medium text-white truncate">{user.name}</span>
              <span className="text-xs text-slate-400 truncate">Team Leader</span>
            </div>
          </div>
        ) : (
          <Link href="/profile" onClick={closeSidebar} className="flex items-center gap-3 hover:bg-slate-800 p-2 rounded-md transition-colors cursor-pointer">
            <div className="h-10 w-10 rounded-full bg-slate-700 flex items-center justify-center font-bold text-white uppercase shrink-0">
              {user.name.charAt(0)}
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-sm font-medium text-white truncate">{user.name}</span>
              <span className="text-xs text-slate-400 truncate hover:text-white transition-colors">View Profile & Settings</span>
            </div>
          </Link>
        )}
      </div>
    </div>
  );
}




