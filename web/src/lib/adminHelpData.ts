export interface HelpStep {
  title: string;
  detail: string;
}

export interface HelpSectionItem {
  id: string;
  number: string;
  title: string;
  shortDesc: string;
  href: string;
  roles: Array<'developer' | 'managing_director' | 'manager' | 'team_leader' | 'accounts'>;
  roleLabel: string;
  category: 'tracking' | 'approvals' | 'attendance' | 'accounts' | 'admin';
  visualType:
    | 'navigation'
    | 'live_map'
    | 'approvals'
    | 'executive_dashboard'
    | 'attendance'
    | 'flags'
    | 'billing_export'
    | 'fuel_settings'
    | 'users'
    | 'storage_backup'
    | 'profile';
  whatItIsFor: string;
  steps: HelpStep[];
  goodToKnow: string[];
  keywords: string[];
}

export interface ManualChangelogEntry {
  date: string;
  title: string;
  summary: string;
  sectionHref: string;
}

export const MANUAL_VERSION = '2026.12.28';

/**
 * Living Update Log: Whenever a new feature or workflow update is deployed,
 * add the latest summary here so the Help Center reflects it immediately.
 */
export const MANUAL_CHANGELOG: ManualChangelogEntry[] = [
  {
    date: '28 Dec 2026',
    title: 'Weekly Off (WO) Clarity & Instant Attendance Policy Sync',
    summary:
      'Fixed Monthly Calendar showing Weekly Off on Sundays only (WO) and Working Days as Present/Absent, plus added clear "WO • Off" vs "Work" labels and safeguards in Attendance Corrections & Policy.',
    sectionHref: '/attendance/corrections',
  },
  {
    date: '28 Dec 2026',
    title: 'Auto-Backup Watchdog (80% Alert) & Database #2 Active',
    summary:
      'Connected Secondary Database #2 (Fuelapp DB2) to double capacity to 2,000 MB. Added automatic 80% capacity alerts, cloud backup snapshots, 100-user/day days-remaining forecast, and portable .zip backup/offline viewer/restore.',
    sectionHref: '/admin/storage-failover',
  },
  {
    date: '26 Dec 2026',
    title: 'Full GPS Polyline Priority & Zero-Drift Tracking',
    summary:
      'Live Location & Trip Details now highlight actual GPS Polyline distance as primary KM, preserve routes even if phone goes offline/closed, and show Start/End markers clearly.',
    sectionHref: '/tracking',
  },
  {
    date: '23 Dec 2026',
    title: 'Flexible Shifts, Excel Roster Upload & Date-Range Attendance Reports',
    summary:
      'Added weekly rotating shift templates (Shift A/B/C), bulk Excel roster importer, and custom From–To date-range downloads across Daily Attendance and Reports (Excel & PDF).',
    sectionHref: '/attendance/shifts',
  },
  {
    date: '22 Dec 2026',
    title: 'Office Biometric + Field Shift Unified Attendance Module',
    summary:
      'Added 10 Attendance sub-pages supporting eSSL/ZKTeco ADMS cloud push, PC LAN sync script, USB/CSV/DAT uploads, leaves, holidays, and manual corrections with audit log.',
    sectionHref: '/attendance/biometric',
  },
  {
    date: '19 Dec 2026',
    title: 'Agent-Wise & Monthly Billing Excel Export + Multi-TL Sharing',
    summary:
      'Fast .xlsx export by Selected Agent or All Agents (Whole Month or Date Range) and ability to assign the same field executive to multiple Team Leaders.',
    sectionHref: '/accounts/export',
  },
];

export const HELP_SECTIONS: HelpSectionItem[] = [
  {
    id: 'top-bar-navigation',
    number: '0',
    title: 'Top Header Bar, Alerts & Sidebar Menu',
    shortDesc: 'How to move around the portal, read live agent alerts, and use quick shortcuts.',
    href: '/dashboard',
    roles: ['developer', 'managing_director', 'manager', 'team_leader', 'accounts'],
    roleLabel: 'Everyone',
    category: 'tracking',
    visualType: 'navigation',
    whatItIsFor:
      'The Top Bar stays pinned at the top of every page so you can jump straight to Live Location, Billing Excel, or read live notifications whenever a field agent closes the app or goes offline.',
    steps: [
      {
        title: 'Left Sidebar Menu',
        detail:
          'Pick any module from the dark menu on the left. Only the tabs allowed for your job role appear automatically.',
      },
      {
        title: 'Quick Blue & Green Pills',
        detail:
          'Click "Live Location" (blue) anytime to check active field agents, or "Billing Excel (.xlsx)" (green) for quick monthly reports.',
      },
      {
        title: 'Red Bell (Agent Status Alerts)',
        detail:
          'A red badge appears if a field agent turns off GPS, loses internet, or closes the mobile app during an active shift. Click "Mark read" after reviewing.',
      },
      {
        title: 'Yellow Capacity Alert Banner (80%+)',
        detail:
          'Appears automatically at the top for Admin/Accounts if storage or database space reaches 80%, offering a 1-click full backup download.',
      },
    ],
    goodToKnow: [
      'On small screens or tablets, tap the 3-line menu icon in the top-left to show or hide the sidebar.',
      'Clicking Logout safely signs you out without affecting any active mobile shifts.',
    ],
    keywords: ['sidebar', 'menu', 'bell', 'notification', 'offline', 'app closed', 'alert', 'logout', 'navigation'],
  },
  {
    id: 'live-location',
    number: '1',
    title: 'Live Location & Route Playback',
    shortDesc: 'Track field executives live on Map or Satellite view and replay their full journey up to 10x speed.',
    href: '/tracking',
    roles: ['developer', 'managing_director', 'manager', 'team_leader', 'accounts'],
    roleLabel: 'All Staff Roles (TL sees assigned team)',
    category: 'tracking',
    visualType: 'live_map',
    whatItIsFor:
      'See where each field executive is right now, verify which roads and by-lanes they actually traveled, check their speed and odometer vs GPS distance, or replay any past day shift.',
    steps: [
      {
        title: 'Choose Team, Agent, or Date',
        detail:
          'Use the top dropdowns to view All Logged-In Agents or pick one person. Change the Date picker to inspect any past date, or click "Jump to Live Today".',
      },
      {
        title: 'Switch Street Map / Satellite / Full Screen',
        detail:
          'Use "Map" or "Satellite" inside the top-left of the map to inspect real buildings and lanes. Click "Full Screen" for a wall-display view (press Esc to exit).',
      },
      {
        title: 'Replay Route (1x to 10x Speed)',
        detail:
          'Use the bottom Play bar to watch how the executive moved from green START to blue LIVE/END. Click any blue route line to see exact GPS KM vs Odometer KM.',
      },
      {
        title: 'Check Fleet Status Card (Right Side)',
        detail:
          'Use the search box on the bottom-right to find any executive quickly and check their signal status, expenses, and GPS point count.',
      },
    ],
    goodToKnow: [
      'Green LIVE = actively tracking; Amber BG = app closed/backgrounded mid-shift; Red OFFLINE = signal lost; Blue ENDED = shift finished.',
      'When "LIVE 15s" is green on today\'s date, positions refresh automatically every 15 seconds without reloading the page.',
    ],
    keywords: ['live location', 'map', 'gps', 'satellite', 'playback', '10x', 'polyline', 'start', 'end', 'tracking', 'fleet'],
  },
  {
    id: 'pending-approvals',
    number: '2',
    title: 'Pending Approvals & Claim Verification',
    shortDesc: 'Check submitted odometer photos, fuel receipts, and approve, return, escalate, or reject claims.',
    href: '/approvals',
    roles: ['developer', 'managing_director', 'manager', 'team_leader'],
    roleLabel: 'Team Leader / Manager / MD / Developer',
    category: 'approvals',
    visualType: 'approvals',
    whatItIsFor:
      'Review daily trips completed by field executives. The system automatically separates smooth, clean claims from claims that need careful checking.',
    steps: [
      {
        title: 'Start with "Clean" vs "Exceptions" Tabs',
        detail:
          '"Clean" trips have valid odometer photos, fuel receipts, and GPS vs odometer match within normal limits — select checkboxes and click Batch Approve to save time.',
      },
      {
        title: 'Inspect "Exceptions" Carefully',
        detail:
          'Click any flagged row (or open full Claim Details) to view Start/End odometer photos side by side, check the GPS route map, and read any automatic warning.',
      },
      {
        title: 'Approve, Escalate, Return, or Reject',
        detail:
          'Approve within your spending limit (or Escalate higher claims). When Returning or Rejecting, type a clear reason so the agent knows what to correct.',
      },
    ],
    goodToKnow: [
      'Team Leaders approve claims up to their delegation limit; higher-value claims automatically move up to Manager or MD/Developer.',
      'Never approve a claim if the fuel amount is entered without a clear bill photo.',
    ],
    keywords: ['approvals', 'pending', 'clean', 'exception', 'odometer', 'approve', 'reject', 'return', 'escalate', 'batch'],
  },
  {
    id: 'flag-review',
    number: '3',
    title: 'Flag Review (Audit & Discrepancies)',
    shortDesc: 'Investigate mismatched distances, excessive daily KM, fuel slip mismatches, and missing bills.',
    href: '/flags',
    roles: ['developer', 'managing_director', 'manager', 'team_leader'],
    roleLabel: 'Team Leader / Manager / MD / Developer',
    category: 'approvals',
    visualType: 'flags',
    whatItIsFor:
      'Focus solely on unusual claims flagged by automatic audit rules so managers never have to hunt through hundreds of normal trips.',
    steps: [
      {
        title: 'Filter by Severity or Issue Type',
        detail:
          'Start with "Critical" or "High" severity, or filter by Route Variance, Fuel Slip OCR Discrepancy, Excessive Distance, or Missing Receipt.',
      },
      {
        title: 'Verify Evidence Before Decision',
        detail:
          'Open the flagged trip to compare the GPS map distance against the odometer photo reading and fuel slip amount.',
      },
      {
        title: 'Resolve or Return',
        detail:
          'If genuine (e.g., detour or GPS gap), approve with a short note; otherwise Return or Reject with an explanation.',
      },
    ],
    goodToKnow: [
      'Claims above 30% distance difference are marked Critical automatically; above 18% are marked High.',
    ],
    keywords: ['flag', 'fraud', 'variance', 'critical', 'high', 'audit', 'mismatch', 'missing receipt'],
  },
  {
    id: 'executive-summary-dashboard',
    number: '4',
    title: 'Executive Summary & Dashboard',
    shortDesc: 'High-level management overview of total claims, savings, and per-agent performance.',
    href: '/executive-summary',
    roles: ['developer', 'managing_director', 'team_leader', 'manager', 'accounts'],
    roleLabel: 'Dashboard: Everyone | Exec Summary: TL / MD / Dev',
    category: 'approvals',
    visualType: 'executive_dashboard',
    whatItIsFor:
      'Gives management and supervisors a one-glance count of pending money value, clean vs flagged claims, potential audit savings, and agent totals without digging into individual trips.',
    steps: [
      {
        title: 'Review Top KPI Cards',
        detail:
          'See Total Pending Claims, Pending Amount (₹), Clean Claims vs Flagged Claims, and Estimated Savings at a glance.',
      },
      {
        title: 'Compare Agent Totals',
        detail:
          'Check the Executive Breakdown table to spot which agents submit clean logs vs frequent flagged claims.',
      },
      {
        title: 'Export Summary Report',
        detail:
          'Use the PDF or Excel export buttons on Executive Summary when sharing weekly management updates.',
      },
    ],
    goodToKnow: [
      'Team Leaders see numbers only for their assigned executives; MD and Developer see the entire company.',
    ],
    keywords: ['dashboard', 'executive summary', 'kpi', 'savings', 'pdf', 'excel', 'management'],
  },
  {
    id: 'attendance-management',
    number: '5',
    title: 'Attendance Management (Office Biometric + Field Shifts)',
    shortDesc: 'Complete 10-part attendance suite: live duty board, rotating shifts, biometric sync, leaves, corrections, and payroll reports.',
    href: '/attendance',
    roles: ['developer', 'managing_director', 'accounts'],
    roleLabel: 'Developer / MD / Accounts',
    category: 'attendance',
    visualType: 'attendance',
    whatItIsFor:
      'Tracks daily attendance for BOTH Office Staff (fingerprint/face biometric machines) and Field Executives (automatic Check-In on Start Shift and Check-Out on End Shift) in one unified calendar and payroll register.',
    steps: [
      {
        title: 'Daily Monitoring (Overview, Live, Daily & Field Tabs)',
        detail:
          'Use "Overview" for Present/Late/Absent/Leave/On-Duty cards, "Live Attendance" for real-time check-ins (auto-updates every 15s), "Daily Attendance" for any custom From–To date range, and "Field Executives" for GPS-linked shift hours.',
      },
      {
        title: 'Office Staff (Biometric) Setup — 3 Easy Ways',
        detail:
          'Enroll office staff with their Biometric ID, then sync via (1) Direct Cloud ADMS URL on eSSL/ZKTeco machines, (2) "biometric_lan_sync.py" on an office PC, or (3) Upload .csv / .dat / .xlsx files exported from any device.',
      },
      {
        title: 'Shifts & Weekly Roster (Rotating Timings)',
        detail:
          'Create shift templates (Shift A / B / C, overnight, or flexible), assign weekly patterns, or import an entire Excel Roster (.xlsx) sheet in seconds.',
      },
      {
        title: 'Monthly Calendar, Leaves, Corrections & Reports',
        detail:
          'View color-coded monthly attendance grids, approve Casual/Sick/Earned leaves, add company holidays, fix missed punches with a reason in "Corrections & Policy", and export Daily/Range/Monthly Excel or Landscape PDF in "Reports".',
      },
    ],
    goodToKnow: [
      'Field attendance is calculated purely from Start Shift & End Shift time — standing at one office or survey site for 7 hours still gives full 7 hours attendance!',
      'Forgot to End Shift on an earlier day? The system marks it "Incomplete" instead of guessing — HR/Admin can fix it safely in Corrections & Policy.',
    ],
    keywords: [
      'attendance',
      'biometric',
      'essl',
      'zkteco',
      'fingerprint',
      'shift',
      'roster',
      'leave',
      'holiday',
      'correction',
      'monthly calendar',
      'overtime',
      'late',
    ],
  },
  {
    id: 'billing-export-accounts',
    number: '6',
    title: 'Billing Data Export & Reconciliation Queue',
    shortDesc: 'Download fast Excel (.xlsx) billing sheets, Monthly Log Book PDFs, and Finance settlement packs.',
    href: '/accounts/export',
    roles: ['developer', 'managing_director', 'manager', 'accounts'],
    roleLabel: 'Accounts / Manager / MD / Developer',
    category: 'accounts',
    visualType: 'billing_export',
    whatItIsFor:
      'Prepares ready-to-pay Excel spreadsheets and monthly log book PDFs for Accounts without manual copy-pasting.',
    steps: [
      {
        title: 'Select Download Scope',
        detail:
          'Pick "Selected Agent" (with agent name dropdown) OR "All Agents" to export everyone together.',
      },
      {
        title: 'Pick Whole Month or Custom Date Range',
        detail:
          'Use "Whole Month" (e.g., Dec 2026) for monthly payroll/billing, or switch to "Date Range" for any custom From–To dates.',
      },
      {
        title: 'Preview & Download Instant Excel (.xlsx)',
        detail:
          'Check live totals (Odometer KM, App GPS KM, Fuel ₹, Misc ₹, Mobile Recharge, Total Payable), then click Download. File names include agent name, period, and date automatically.',
      },
      {
        title: 'Reconciliation Queue (/accounts)',
        detail:
          'Accounts can mark approved trips as Settled, open individual Monthly Conveyance Log Book PDFs, or download a Batch Monthwise .zip dossier of all employees.',
      },
    ],
    goodToKnow: [
      'Examples of automatic filenames: "Agent_Rahul_Dec_2026.xlsx", "All_Agents_Dec_2026.xlsx", or "Agent_Rahul_01-Dec-2026_To_15-Dec-2026.xlsx".',
    ],
    keywords: ['billing', 'excel', 'xlsx', 'export', 'accounts', 'reconciliation', 'settlement', 'pdf', 'log book', 'zip'],
  },
  {
    id: 'fuel-rate-settings',
    number: '7',
    title: 'Fuel & Rate Settings',
    shortDesc: 'Set official Petrol benchmark price per liter and Conveyance rate per KM with audit history.',
    href: '/admin/fuel-settings',
    roles: ['developer', 'managing_director', 'manager', 'accounts'],
    roleLabel: 'Developer / MD / Manager / Accounts',
    category: 'admin',
    visualType: 'fuel_settings',
    whatItIsFor:
      'Controls the standard Petrol Price (₹/L) and Conveyance Rate (₹/KM) used across mileage estimation and billing calculations.',
    steps: [
      {
        title: 'Update Petrol Price or KM Rate',
        detail:
          'Enter the current Petrol Benchmark Price (₹/Liter) and Conveyance Rate (₹/KM).',
      },
      {
        title: 'Test with Live Calculator Simulator',
        detail:
          'Type sample bill amount and distance in the simulator to preview estimated liters and cost before saving.',
      },
      {
        title: 'Click Save & Check History',
        detail:
          'Every price change is saved with your name and date in the Rate Change History table.',
      },
    ],
    goodToKnow: [
      'Update this whenever city petrol prices change significantly so Accounts reports stay accurate.',
    ],
    keywords: ['fuel price', 'petrol', 'rate', 'conveyance', 'calculator', 'mileage', 'settings'],
  },
  {
    id: 'user-management',
    number: '8',
    title: 'User Management (Staff & Team Assignments)',
    shortDesc: 'Create logins, assign Vehicle Type (2W/4W), share executives across multiple Team Leaders, and reset passwords.',
    href: '/admin/users',
    roles: ['developer', 'managing_director'],
    roleLabel: 'Developer / Managing Director',
    category: 'admin',
    visualType: 'users',
    whatItIsFor:
      'Central directory to add new staff, set roles, choose vehicle types, link executives to one or more Team Leaders, and manage account access.',
    steps: [
      {
        title: 'Add New Staff (+ Add New Agent)',
        detail:
          'Fill Name, Employee Code, Email, Password, Role, Department, and Vehicle Type (2 Wheeler / 4 Wheeler).',
      },
      {
        title: 'Assign Team Leaders (Multi-Leader Supported)',
        detail:
          'Select one OR multiple Team Leaders who should see an agent. The same 5 agents can safely be assigned to 2 or more Team Leaders at once.',
      },
      {
        title: 'Edit or Reset Password',
        detail:
          'Click the Edit pencil to change role/vehicle/team assignments, or click the Key icon to reset a forgotten password back to "password123".',
      },
    ],
    goodToKnow: [
      'Developer and Managing Director automatically have visibility to ALL field executives without manual team assignment.',
      'Remember to click "Sync Users" in Storage & DB Failover (or simply save config) if you add a brand-new overflow database later.',
    ],
    keywords: ['user', 'staff', 'add agent', 'team leader', 'assign', 'vehicle', '2 wheeler', '4 wheeler', 'password', 'reset'],
  },
  {
    id: 'storage-failover-backup',
    number: '9',
    title: 'Storage & DB Failover + Portable Backup & Auto-Backup (80%)',
    shortDesc: 'Monitor database capacity, connect up to 3 storage nodes, download offline .zip backups, and configure 80% Auto-Backup.',
    href: '/admin/storage-failover',
    roles: ['developer', 'managing_director', 'accounts'],
    roleLabel: 'Developer / MD / Accounts',
    category: 'admin',
    visualType: 'storage_backup',
    whatItIsFor:
      'Keeps the system running smoothly without running out of free database/storage space. Automatically switches new trips & photos to backup Node #2/#3 when full, warns you at 80%, and lets you save/view/restore full portable .zip backups anytime.',
    steps: [
      {
        title: 'Check Node Health & 100-User Forecast',
        detail:
          'Top cards show live space used on Primary (#1), Fuelapp DB2 (#2), and #3. Below, the Capacity Forecast tells you exact free MB and how many days remain at 100 users/day.',
      },
      {
        title: 'Tab 1 — Download Full Backup (.zip) & Free Space',
        detail:
          'Pick a date range (e.g., "Older than 30d") and click "Download Full Backup (.zip)" to save trips, photos, GPS routes, and attendance to your PC. Only AFTER downloading can you unlock Step 2 ("Delete Backed-Up Data" by typing DELETE) to free cloud space safely.',
      },
      {
        title: 'Auto-Backup Watchdog (@ 80% Capacity)',
        detail:
          'When enabled (default 80%), the system checks daily and on portal open. At 80%+, it automatically saves a cloud backup snapshot onto Node #2, shows a yellow Alert Banner, and can auto-download the full .zip to your PC.',
      },
      {
        title: 'Tab 2 — View Backup Offline & Tab 3 — Restore to DB',
        detail:
          'Load any saved .zip file in "View Backup Offline" to browse trips, view odometer/bill photos, or export Excel using ZERO live database space. Use "Restore to DB" if you ever want old archived trips pushed back into the live database.',
      },
    ],
    goodToKnow: [
      'Deleting backed-up data NEVER removes employee accounts or currently active shifts.',
      'Use "Clean Obsolete APKs" anytime to delete leftover old Android APK installer files from storage.',
    ],
    keywords: [
      'storage',
      'database',
      'failover',
      'backup',
      'zip',
      'restore',
      'offline',
      'delete',
      'purge',
      '80%',
      'auto backup',
      'capacity',
      'days',
    ],
  },
  {
    id: 'profile-settings',
    number: '10',
    title: 'Settings & My Profile',
    shortDesc: 'View your account details, role badge, and change your own login password securely.',
    href: '/profile',
    roles: ['developer', 'managing_director', 'manager', 'accounts'],
    roleLabel: 'Manager / Accounts / MD / Developer',
    category: 'admin',
    visualType: 'profile',
    whatItIsFor:
      'Lets logged-in portal users check their employee code, department, and update their password anytime.',
    steps: [
      {
        title: 'Verify Your Account Card',
        detail: 'Confirm your Name, Employee Code, Department, and Role badge.',
      },
      {
        title: 'Change Password',
        detail:
          'Enter your Current Password and a New Password (at least 8 characters), confirm it, and click Save.',
      },
    ],
    goodToKnow: [
      'If a staff member forgets their current password completely, a Developer/MD can reset it to "password123" from User Management.',
    ],
    keywords: ['profile', 'settings', 'password', 'change password', 'account'],
  },
];
