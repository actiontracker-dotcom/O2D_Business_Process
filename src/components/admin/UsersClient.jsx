'use client';

import { useEffect, useState, useCallback } from 'react';
import { Users, Plus, Pencil, X, Save, Loader2, AlertTriangle, Mail, MailX } from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import { MODULES, getDefaultModulesForRole } from '@/lib/permissions';

const ROLES = ['Admin', 'Accounts', 'Logistics', 'Invoice', 'Order'];
const STATUSES = ['Active', 'Inactive'];

const ROLE_COLORS = {
  Admin: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400',
  Accounts: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400',
  Logistics: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400',
  Invoice: 'bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-400',
  Order: 'bg-cyan-50 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-400',
};

const MODULE_KEYS = Object.keys(MODULES);

const emptyForm = {
  username: '',
  password: '',
  fullName: '',
  email: '',
  role: 'Order',
  status: 'Active',
  department: '',
  moduleAccess: [],
  allModules: false,
  allModulesPlusUser: false,
  emailNotification: true,
};

function getInitialModuleAccess(role) {
  const defaults = getDefaultModulesForRole(role);
  if (defaults === 'all') return { allModules: true, moduleAccess: [] };
  return { allModules: false, moduleAccess: defaults };
}

export default function UsersClient() {
  const { isAdmin, moduleAccess } = useSession();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showModal, setShowModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);

  const canManageUsers = hasUserManagementAccess({ moduleAccess });

  const fetchUsers = useCallback(async () => {
    if (!canManageUsers) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/users');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load users');
      setUsers(json.users);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [canManageUsers]);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const openCreate = () => {
    if (!canManageUsers) return;
    setEditingUser(null);
    setForm({
      ...emptyForm,
      ...getInitialModuleAccess('Order'),
      role: 'Order',
    });
    setSaveError(null);
    setShowModal(true);
  };

  const openEdit = (user) => {
    if (!canManageUsers) return;
    setEditingUser(user);
    const modAccess = user.moduleAccess || [];
    setForm({
      username: user.username,
      password: '',
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      status: user.status,
      department: user.department || '',
      moduleAccess: modAccess === 'all' || modAccess === 'all+user' ? [] : (Array.isArray(modAccess) ? modAccess : []),
      allModules: modAccess === 'all',
      allModulesPlusUser: modAccess === 'all+user',
      emailNotification: user.emailNotification !== false,
    });
    setSaveError(null);
    setShowModal(true);
  };

  const handleModuleChange = (moduleKey) => {
    setForm(prev => {
      if (prev.allModules || prev.allModulesPlusUser) return prev;
      const newAccess = prev.moduleAccess.includes(moduleKey)
        ? prev.moduleAccess.filter(m => m !== moduleKey)
        : [...prev.moduleAccess, moduleKey];
      return { ...prev, moduleAccess: newAccess };
    });
  };

  const handleAllModulesChange = () => {
    setForm(prev => {
      if (prev.allModules) {
        return { ...prev, allModules: false, allModulesPlusUser: true, moduleAccess: [] };
      }
      if (prev.allModulesPlusUser) {
        return { ...prev, allModulesPlusUser: false, moduleAccess: [] };
      }
      return { ...prev, allModules: true, moduleAccess: [] };
    });
  };

  const handleRoleChange = (newRole) => {
    setForm(prev => {
      const modAccess = getInitialModuleAccess(newRole);
      return { ...prev, role: newRole, ...modAccess };
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!canManageUsers) return;

    setSaving(true);
    setSaveError(null);
    try {
      const body = { ...form };
      if (form.allModules) {
        body.moduleAccess = 'all';
      } else if (form.allModulesPlusUser) {
        body.moduleAccess = 'all+user';
      } else {
        body.moduleAccess = form.moduleAccess;
      }
      delete body.allModules;
      delete body.allModulesPlusUser;

      if (editingUser) {
        if (!body.password) delete body.password;
        const res = await fetch(`/api/admin/users/${editingUser.userId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to update user');
      } else {
        if (!body.password) {
          setSaveError('Password is required for new users.');
          setSaving(false);
          return;
        }
        const res = await fetch('/api/admin/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to create user');
      }
      setShowModal(false);
      fetchUsers();
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (user) => {
    if (!canManageUsers) return;
    const newStatus = user.status === 'Active' ? 'Inactive' : 'Active';
    try {
      const res = await fetch(`/api/admin/users/${user.userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      if (!res.ok) {
        const json = await res.json();
        throw new Error(json.error || 'Failed to update status');
      }
      fetchUsers();
    } catch (err) {
      alert(err.message);
    }
  };

  const handleToggleEmailNotification = async (user) => {
    if (!canManageUsers) return;
    const nextValue = user.emailNotification === false;
    try {
      const res = await fetch(`/api/admin/users/${user.userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emailNotification: nextValue }),
      });
      if (!res.ok) {
        const json = await res.json();
        throw new Error(json.error || 'Failed to update email notification setting');
      }
      fetchUsers();
    } catch (err) {
      alert(err.message);
    }
  };

  if (!canManageUsers) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <AlertTriangle size={40} className="mb-4 text-amber-500" />
        <h2 className="text-lg font-semibold text-slate-800 dark:text-slate-100">Access Denied</h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">You do not have permission to manage users.</p>
      </div>
    );
  }

  const renderModuleAccess = (modAccess) => {
    if (!modAccess) return <span className="text-slate-400">—</span>;
    if (modAccess === 'all') {
      return <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 rounded">All Modules</span>;
    }
    if (modAccess === 'all+user') {
      return <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 rounded">All Modules + User Mgmt</span>;
    }
    if (modAccess === 'user') {
      return <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-400 rounded">User Management</span>;
    }
    if (Array.isArray(modAccess) && modAccess.length > 0) {
      return (
        <span className="inline-flex flex-wrap gap-1">
          {modAccess.map(m => (
            <span key={m} className="px-1.5 py-0.5 text-[10px] font-medium bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400 rounded">
              {MODULES[m]?.label || m}
            </span>
          ))}
        </span>
      );
    }
    return <span className="text-slate-400">—</span>;
  };

  const getAllModulesLabel = () => {
    if (form.allModulesPlusUser) return 'All Modules + User Mgmt';
    if (form.allModules) return 'All Modules';
    return 'All Modules';
  };

  const getAllModulesDescription = () => {
    if (form.allModulesPlusUser) return 'Grants access to all business modules and User Management';
    if (form.allModules) return 'Grants access to all business modules';
    return 'Grants access to all business modules';
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500 dark:text-slate-400">{users.length} user(s)</p>
        {canManageUsers && (
          <button
            onClick={openCreate}
            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Plus size={16} />
            Add User
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-400">{error}</div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 size={24} className="animate-spin text-slate-400" />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-800/80 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Username</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Department</th>
                <th className="px-4 py-3">Module Access</th>
                <th className="px-4 py-3">Email Alert</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-left">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {users.map((user) => (
                <tr key={user.userId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-200">{user.fullName}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{user.username}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{user.email}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${ROLE_COLORS[user.role] || 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>
                      {user.role}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{user.department || '-'}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                    {renderModuleAccess(user.moduleAccess)}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => handleToggleEmailNotification(user)}
                      title={user.emailNotification === false ? 'Email alerts OFF — click to enable' : 'Email alerts ON — click to disable'}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium cursor-pointer transition-colors ${
                        user.emailNotification !== false
                          ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-400 dark:hover:bg-emerald-900/80'
                          : 'bg-rose-50 text-rose-700 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-400 dark:hover:bg-rose-900/80'
                      }`}
                    >
                      {user.emailNotification !== false ? <Mail size={12} /> : <MailX size={12} />}
                      {user.emailNotification !== false ? 'TRUE' : 'FALSE'}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => handleToggleStatus(user)}
                      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium cursor-pointer ${
                        user.status === 'Active'
                          ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-400 dark:hover:bg-emerald-900/80'
                          : 'bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700'
                      }`}
                    >
                      {user.status}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-left">
                    <button
                      onClick={() => openEdit(user)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <Pencil size={12} />
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
              {users.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-left text-sm text-slate-400">
                    No users found. Create one to get started.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/75 p-4">
          <div className="w-full max-w-2xl rounded-xl bg-white dark:bg-slate-900 dark:border dark:border-slate-800 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4 sticky top-0 bg-white dark:bg-slate-900 z-10">
              <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                {editingUser ? 'Edit User' : 'Create User'}
              </h2>
              <button onClick={() => setShowModal(false)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSave} className="px-6 py-4 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Username *</label>
                  <input
                    type="text"
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    required
                    disabled={!!editingUser}
                    className="w-full rounded-lg border border-slate-200 bg-white text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Password {editingUser ? '(leave blank to keep)' : '*'}
                  </label>
                  <input
                    type="password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    required={!editingUser}
                    className="w-full rounded-lg border border-slate-200 bg-white text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Full Name *</label>
                  <input
                    type="text"
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    required
                    className="w-full rounded-lg border border-slate-200 bg-white text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Email *</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    required
                    className="w-full rounded-lg border border-slate-200 bg-white text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Role *</label>
                  <select
                    value={form.role}
                    onChange={(e) => handleRoleChange(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Status *</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Department</label>
                  <input
                    type="text"
                    value={form.department}
                    onChange={(e) => setForm({ ...form, department: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                  />
                </div>
              </div>

              <fieldset className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
                <legend className="text-sm font-medium text-slate-800 dark:text-slate-200">Module Access</legend>
                
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-2 cursor-pointer flex-1">
                    <input
                      type="checkbox"
                      checked={form.allModules || form.allModulesPlusUser}
                      onChange={handleAllModulesChange}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="text-sm font-medium text-slate-700 dark:text-slate-300">{getAllModulesLabel()}</span>
                  </label>
                  {(form.allModules || form.allModulesPlusUser) && (
                    <span className="text-xs text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 dark:text-emerald-400 px-2 py-0.5 rounded">{getAllModulesDescription()}</span>
                  )}
                </div>
                
                {!form.allModules && !form.allModulesPlusUser && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 ml-6">
                    {MODULE_KEYS.map((key) => {
                      const mod = MODULES[key];
                      const checked = form.moduleAccess.includes(key);
                      return (
                        <label key={key} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleModuleChange(key)}
                            className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                          <span className="text-sm text-slate-700 dark:text-slate-300">{mod.label}</span>
                        </label>
                      );
                    })}
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.moduleAccess.includes('user')}
                        onChange={() => handleModuleChange('user')}
                        className="w-4 h-4 rounded border-slate-300 text-purple-600 focus:ring-purple-500"
                      />
                      <span className="text-sm text-slate-700 dark:text-slate-300">User Management</span>
                    </label>
                  </div>
                )}
              </fieldset>

              <div className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-100">Email Notifications</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    When enabled (TRUE), this user receives O2D workflow email alerts. When disabled (FALSE), emails are skipped.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 ml-4">
                  <input
                    type="checkbox"
                    checked={form.emailNotification !== false}
                    onChange={(e) => setForm({ ...form, emailNotification: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span className={`text-xs font-bold ${form.emailNotification !== false ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {form.emailNotification !== false ? 'TRUE' : 'FALSE'}
                  </span>
                </label>
              </div>

              {saveError && <p className="text-xs text-rose-600 dark:text-rose-400">{saveError}</p>}

              <div className="flex justify-end gap-3 border-t border-slate-200 dark:border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  {editingUser ? 'Update' : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function hasUserManagementAccess(user) {
  if (!user || !user.moduleAccess) return false;
  const access = user.moduleAccess;
  if (access === 'all+user') return true;
  if (access === 'user') return true;
  if (Array.isArray(access)) return access.includes('user');
  return false;
}
