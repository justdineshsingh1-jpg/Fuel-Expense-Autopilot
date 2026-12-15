'use client';

import React, { useState, useEffect } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ROLE_LABELS, isFullAdminRole } from '@/lib/constants';
import { Plus, UserCog, Edit, Trash, X, AlertTriangle, Key } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/lib/store';
import { useRouter } from 'next/navigation';

export default function UsersPage() {
  const { user } = useAuthStore();
  const router = useRouter();

  // ALL state must be before any early return
  const [users, setUsers] = useState<any[]>([]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingUser, setEditingUser] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);

  // Add form state
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserCode, setNewUserCode] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState('field_agent');
  const [newUserDept, setNewUserDept] = useState('Sales');
  const [newUserVehicle, setNewUserVehicle] = useState('2 Wheeler');
  const [newUserLeaderIds, setNewUserLeaderIds] = useState<string[]>([]);
  const [assignedLeaderIds, setAssignedLeaderIds] = useState<string[]>([]);
  const [assignedExecIds, setAssignedExecIds] = useState<string[]>([]);

  const managerUsers = users.filter((u) =>
    ['team_leader', 'manager'].includes(u.role)
  );
  const userById = new Map<string, any>(users.map((u) => [u.id, u]));

  // ALL effects must be before any early return
  useEffect(() => {
    fetchUsers();
  }, []);

  // ALL functions must be before any early return
  const fetchUsers = async () => {
    try {
      const res = await fetch('/api/users', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setUsers(data);
      }
    } catch (e) {}
  };

  const handleResetPassword = async (userId: string, userName: string) => {
    if (!confirm(`Reset password for ${userName} to: password123?`)) return;
    const promise = fetch('/api/users/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId, new_password: 'password123' })
    }).then(async (res) => {
      if (!res.ok) throw new Error('Failed to reset');
      return res.json();
    });
    toast.promise(promise, {
      loading: 'Resetting password...',
      success: 'Password reset to: password123',
      error: 'Failed to reset password'
    });
  };

  const openEditModal = (u: any) => {
    setEditingUser({ ...u });
    const existingExecs = Array.isArray(u.assigned_executive_ids)
      ? u.assigned_executive_ids
      : users.filter((x) => x.reporting_to === u.id).map((x) => x.id);
    const existingLeaders = Array.isArray(u.assigned_team_leader_ids)
      ? u.assigned_team_leader_ids
      : u.reporting_to
        ? [u.reporting_to]
        : [];
    setAssignedExecIds(existingExecs);
    setAssignedLeaderIds(existingLeaders);
    setShowEditModal(true);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setIsLoading(true);
    toast.loading('Updating agent...');
    try {
      const res = await fetch('/api/users', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingUser.id,
          full_name: editingUser.full_name,
          email: editingUser.email,
          employee_code: editingUser.employee_code,
          role: editingUser.role,
          department: editingUser.department,
          vehicle_details: editingUser.vehicle_details || '2 Wheeler',
          assigned_team_leader_ids: assignedLeaderIds,
          ...(editingUser.role === 'team_leader' || editingUser.role === 'manager'
            ? { assigned_executive_ids: assignedExecIds }
            : {}),
        })
      });
      if (!res.ok) throw new Error('Failed to update user');
      await fetchUsers();
      toast.dismiss();
      toast.success('Agent updated successfully!');
      setShowEditModal(false);
      setEditingUser(null);
    } catch (err) {
      toast.dismiss();
      toast.error('Error updating user');
    } finally {
      setIsLoading(false);
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    toast.loading('Creating user...');
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: newUserName,
          email: newUserEmail,
          employee_code: newUserCode,
          password: newUserPassword,
          role: newUserRole,
          department: newUserDept,
          vehicle_details: newUserVehicle,
          assigned_team_leader_ids: newUserLeaderIds,
        })
      });
      if (!res.ok) throw new Error('Failed to create user');
      await fetchUsers();
      toast.dismiss();
      toast.success('Agent created successfully!');
      setShowAddModal(false);
      setNewUserName(''); setNewUserEmail(''); setNewUserCode(''); setNewUserPassword(''); setNewUserLeaderIds([]);
    } catch (err) {
      toast.dismiss();
      toast.error('Error creating user');
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeleteUser = async (id: string) => {
    if (!confirm('Are you sure you want to delete this agent?')) return;
    toast.error('Delete disabled in this demo');
  };

  // Early return AFTER all hooks and functions
  if (!isFullAdminRole(user?.role)) {
    return (
      <div className="flex flex-col items-center justify-center h-[60vh] text-center space-y-4">
        <AlertTriangle className="h-16 w-16 text-yellow-500" />
        <h1 className="text-2xl font-bold text-gray-900">Access Denied</h1>
        <p className="text-gray-500">Only the Managing Director or Developer Admin can access User Management.</p>
        <Button onClick={() => router.push('/dashboard')}>Return to Dashboard</Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <UserCog className="h-7 w-7 text-primary" /> Master Agent Control
          </h1>
          <p className="text-gray-500">Manage all field agents, managers, and access permissions.</p>
        </div>
        <Button onClick={() => setShowAddModal(true)} className="flex items-center gap-2">
          <Plus className="h-5 w-5" /> Add New Agent
        </Button>
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
              <tr>
                <th className="px-6 py-4">Employee</th>
                <th className="px-6 py-4">Contact</th>
                <th className="px-6 py-4">Role / Dept</th>
                <th className="px-6 py-4">Reports To / Team</th>
                <th className="px-6 py-4">Vehicle Type</th>
                <th className="px-6 py-4">Status</th>
                <th className="px-6 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {users.length === 0 ? (
                <tr><td colSpan={7} className="text-center py-10 text-gray-500">No agents found.</td></tr>
              ) : users.map((u) => (
                <tr key={u.id} className="hover:bg-gray-50/50">
                  <td className="px-6 py-4">
                    <div className="font-semibold text-gray-900">{u.full_name}</div>
                    <div className="text-xs text-gray-500">{u.employee_code}</div>
                  </td>
                  <td className="px-6 py-4 text-gray-600">{u.email}</td>
                  <td className="px-6 py-4">
                    <Badge variant={
                      isFullAdminRole(u.role) ? 'rejected' :
                      u.role === 'team_leader' ? 'pending' :
                      u.role === 'accounts' ? 'approved' : 'default'
                    }>
                      {ROLE_LABELS[u.role as keyof typeof ROLE_LABELS] || u.role}
                    </Badge>
                    <div className="text-xs text-gray-500 mt-1">{u.department}</div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex flex-wrap gap-1 max-w-[240px]">
                      {(() => {
                        const leaderIds: string[] = Array.isArray(u.assigned_team_leader_ids)
                          ? u.assigned_team_leader_ids
                          : u.reporting_to
                            ? [u.reporting_to]
                            : [];
                        const execIds: string[] = Array.isArray(u.assigned_executive_ids)
                          ? u.assigned_executive_ids
                          : users.filter((x) => x.reporting_to === u.id).map((x) => x.id);
                        const hasTeamRole = u.role === 'team_leader' || u.role === 'manager';

                        if (isFullAdminRole(u.role)) {
                          return (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                              All Agents (Default)
                            </span>
                          );
                        }
                        if (leaderIds.length === 0 && !hasTeamRole) {
                          return <span className="text-xs text-gray-400">Admin / Developer Only</span>;
                        }
                        return (
                          <>
                            {leaderIds.map((lid) => {
                              const ldr = userById.get(lid);
                              if (!ldr) return null;
                              return (
                                <span key={lid} className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                  TL: {ldr.full_name}
                                </span>
                              );
                            })}
                            {hasTeamRole && (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                Team: {execIds.length} Executives
                              </span>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${
                      String(u.vehicle_details || '').toLowerCase().includes('4')
                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                        : 'bg-sky-50 text-sky-700 border-sky-200'
                    }`}>
                      {u.vehicle_details || '2 Wheeler'}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <Badge variant={u.is_active ? 'approved' : 'draft'}>
                      {u.is_active ? 'Active' : 'Inactive'}
                    </Badge>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <button
                      onClick={() => handleResetPassword(u.id, u.full_name)}
                      className="text-orange-500 hover:text-orange-700 p-2 inline-flex items-center gap-1 font-bold text-xs bg-orange-50 rounded-md border border-orange-200 mr-2"
                      title="Reset Password to password123"
                    >
                      <Key className="h-4 w-4" /> Reset Pwd
                    </button>
                    <button
                      onClick={() => openEditModal(u)}
                      className="text-blue-600 hover:text-blue-800 p-2 inline-flex items-center gap-1 bg-blue-50 rounded-md border border-blue-200 mr-2"
                      title="Edit Agent"
                    >
                      <Edit className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => handleDeleteUser(u.id)}
                      className="text-red-500 hover:text-red-700 p-2 inline-flex items-center gap-1 bg-red-50 rounded-md border border-red-200"
                      title="Delete Agent"
                    >
                      <Trash className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Add Agent Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-slate-900 p-4 text-white flex justify-between items-center shrink-0">
              <h3 className="font-bold text-lg">Onboard New Agent</h3>
              <button onClick={() => setShowAddModal(false)} className="text-gray-400 hover:text-white"><X className="h-6 w-6" /></button>
            </div>
            <form onSubmit={handleAddUser} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Full Name</label>
                  <input type="text" required value={newUserName} onChange={e => setNewUserName(e.target.value)} className="w-full border rounded-lg px-3 py-2" placeholder="Rahul Sharma" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Employee Code</label>
                  <input type="text" required value={newUserCode} onChange={e => setNewUserCode(e.target.value)} className="w-full border rounded-lg px-3 py-2" placeholder="EMP123" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Email Address</label>
                <input type="email" required value={newUserEmail} onChange={e => setNewUserEmail(e.target.value)} className="w-full border rounded-lg px-3 py-2" placeholder="agent@company.com" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Initial Password</label>
                <input type="text" required value={newUserPassword} onChange={e => setNewUserPassword(e.target.value)} className="w-full border rounded-lg px-3 py-2" placeholder="Assign a secure password" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">System Role</label>
                  <select value={newUserRole} onChange={e => setNewUserRole(e.target.value)} className="w-full border rounded-lg px-3 py-2">
                    <option value="field_agent">Field Agent</option>
                    <option value="team_leader">Team Leader</option>
                    <option value="accounts">Accounts</option>
                    <option value="manager">Manager</option>
                    <option value="managing_director">Managing Director</option>
                    <option value="developer">Developer (Full Admin)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Department</label>
                  <select value={newUserDept} onChange={e => setNewUserDept(e.target.value)} className="w-full border rounded-lg px-3 py-2">
                    <option value="Sales">Sales</option>
                    <option value="Operations">Operations</option>
                    <option value="Service">Service</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Default Vehicle Type</label>
                <select value={newUserVehicle} onChange={e => setNewUserVehicle(e.target.value)} className="w-full border rounded-lg px-3 py-2 bg-white">
                  <option value="2 Wheeler">2 Wheeler</option>
                  <option value="4 Wheeler">4 Wheeler</option>
                </select>
              </div>
              {managerUsers.length > 0 && (
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">
                    Visible to Team Leader(s) <span className="text-xs font-normal text-gray-500">(Developer &amp; Admin always see all)</span>
                  </label>
                  <div className="max-h-28 overflow-y-auto border rounded-lg p-2 space-y-1 bg-slate-50">
                    {managerUsers.map((m) => {
                      const checked = newUserLeaderIds.includes(m.id);
                      return (
                        <label key={m.id} className="flex items-center gap-2 text-xs text-gray-800 cursor-pointer hover:bg-white px-2 py-1 rounded">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setNewUserLeaderIds((prev) =>
                                checked ? prev.filter((id) => id !== m.id) : [...prev, m.id]
                              )
                            }
                            className="rounded border-gray-300 text-primary focus:ring-primary"
                          />
                          <span className="font-semibold">{m.full_name}</span>
                          <span className="text-gray-400">({m.role.replace('_', ' ')})</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="pt-4 flex justify-end gap-3">
                <Button type="button" variant="outline" onClick={() => setShowAddModal(false)}>Cancel</Button>
                <Button type="submit" disabled={isLoading}>{isLoading ? 'Saving...' : 'Create Agent Account'}</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Agent Modal */}
      {showEditModal && editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-slate-900 p-4 text-white flex justify-between items-center shrink-0">
              <h3 className="font-bold text-lg">Edit Agent Profile</h3>
              <button onClick={() => setShowEditModal(false)} className="text-gray-400 hover:text-white"><X className="h-6 w-6" /></button>
            </div>
            <form onSubmit={handleEditSubmit} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Full Name</label>
                  <input type="text" required value={editingUser.full_name || ''} onChange={e => setEditingUser({ ...editingUser, full_name: e.target.value })} className="w-full border rounded-lg px-3 py-2" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Employee Code</label>
                  <input type="text" required value={editingUser.employee_code || ''} onChange={e => setEditingUser({ ...editingUser, employee_code: e.target.value })} className="w-full border rounded-lg px-3 py-2" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Email Address</label>
                <input type="email" required value={editingUser.email || ''} onChange={e => setEditingUser({ ...editingUser, email: e.target.value })} className="w-full border rounded-lg px-3 py-2" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Role</label>
                  <select value={editingUser.role || ''} onChange={e => setEditingUser({ ...editingUser, role: e.target.value })} className="w-full border rounded-lg px-3 py-2 bg-white">
                    <option value="field_agent">Field Agent</option>
                    <option value="team_leader">Team Leader</option>
                    <option value="accounts">Accounts</option>
                    <option value="manager">Manager</option>
                    <option value="managing_director">Managing Director</option>
                    <option value="developer">Developer (Full Admin)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Department</label>
                  <select value={editingUser.department || ''} onChange={e => setEditingUser({ ...editingUser, department: e.target.value })} className="w-full border rounded-lg px-3 py-2 bg-white">
                    <option value="Sales">Sales</option>
                    <option value="Operations">Operations</option>
                    <option value="Service">Service</option>
                    <option value="Executive">Executive</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Vehicle Type</label>
                <select value={editingUser.vehicle_details || '2 Wheeler'} onChange={e => setEditingUser({ ...editingUser, vehicle_details: e.target.value })} className="w-full border rounded-lg px-3 py-2 bg-white">
                  <option value="2 Wheeler">2 Wheeler</option>
                  <option value="4 Wheeler">4 Wheeler</option>
                  <option value="Own Bike">Own Bike</option>
                </select>
              </div>
              {managerUsers.filter((m) => m.id !== editingUser.id).length > 0 && (
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">
                    Visible to Team Leader(s) <span className="text-xs font-normal text-gray-500">(Developer &amp; Admin always see all)</span>
                  </label>
                  <div className="max-h-28 overflow-y-auto border rounded-lg p-2 space-y-1 bg-slate-50">
                    {managerUsers
                      .filter((m) => m.id !== editingUser.id)
                      .map((m) => {
                        const checked = assignedLeaderIds.includes(m.id);
                        return (
                          <label key={m.id} className="flex items-center gap-2 text-xs text-gray-800 cursor-pointer hover:bg-white px-2 py-1 rounded">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setAssignedLeaderIds((prev) =>
                                  checked ? prev.filter((id) => id !== m.id) : [...prev, m.id]
                                )
                              }
                              className="rounded border-gray-300 text-primary focus:ring-primary"
                            />
                            <span className="font-semibold">{m.full_name}</span>
                            <span className="text-gray-400">({m.role.replace('_', ' ')})</span>
                          </label>
                        );
                      })}
                  </div>
                </div>
              )}
              {(editingUser.role === 'team_leader' || editingUser.role === 'manager') && (
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">
                    Assigned Executives (Visible in {editingUser.full_name}&apos;s Portal)
                  </label>
                  <div className="max-h-36 overflow-y-auto border rounded-lg p-2.5 space-y-1.5 bg-slate-50">
                    {users
                      .filter((x) => x.id !== editingUser.id && x.is_active !== false)
                      .map((candidate) => {
                        const checked = assignedExecIds.includes(candidate.id);
                        return (
                          <label key={candidate.id} className="flex items-center gap-2 text-xs text-gray-800 cursor-pointer hover:bg-white px-2 py-1 rounded">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setAssignedExecIds((prev) =>
                                  checked ? prev.filter((id) => id !== candidate.id) : [...prev, candidate.id]
                                )
                              }
                              className="rounded border-gray-300 text-primary focus:ring-primary"
                            />
                            <span className="font-semibold">{candidate.full_name}</span>
                            <span className="text-gray-400">({candidate.employee_code} • {candidate.role.replace('_', ' ')})</span>
                          </label>
                        );
                      })}
                  </div>
                </div>
              )}
              <div className="pt-4 flex justify-end gap-3">
                <Button type="button" variant="outline" onClick={() => setShowEditModal(false)}>Cancel</Button>
                <Button type="submit" disabled={isLoading}>{isLoading ? 'Saving...' : 'Update Agent'}</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
