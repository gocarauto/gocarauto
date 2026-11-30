import React, { useState, useEffect, useMemo } from 'react';
import api from '../utils/api';
import { Link } from 'react-router-dom';
import WhatsAppButton from './WhatsAppButton';
import { openWhatsApp, generatePortalInviteMessage, formatWhatsAppNumber } from '../utils/whatsapp';
import { Search, ChevronRight, ShieldCheck, CheckCircle2, Clock, MessageCircle, Send, Loader2, X } from 'lucide-react';

const CustomerList = () => {
    const [customers, setCustomers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [inviteFilter, setInviteFilter] = useState('all'); // 'all' | 'uninvited' | 'invited'
    const [selectedIds, setSelectedIds] = useState([]);

    // Bulk WhatsApp Invite Queue state
    const [showBulkModal, setShowBulkModal] = useState(false);
    const [bulkQueue, setBulkQueue] = useState([]);
    const [currentQueueIndex, setCurrentQueueIndex] = useState(0);
    const [bulkMessage, setBulkMessage] = useState('');
    const [bulkLoadingLink, setBulkLoadingLink] = useState(false);

    useEffect(() => {
        const timer = setTimeout(async () => {
            try {
                const response = await api.get(`/clients?search=${encodeURIComponent(searchTerm)}`);
                setCustomers(response.data.data || []);
            } catch (error) {
                console.error('Error fetching customers:', error);
            } finally {
                setLoading(false);
            }
        }, 300);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    const counts = useMemo(() => {
        const invited = customers.filter(c => Boolean(c.whatsapp_invite_sent_at)).length;
        return {
            all: customers.length,
            invited,
            uninvited: customers.length - invited
        };
    }, [customers]);

    const filteredCustomers = useMemo(() => {
        if (inviteFilter === 'invited') {
            return customers.filter(c => Boolean(c.whatsapp_invite_sent_at));
        }
        if (inviteFilter === 'uninvited') {
            return customers.filter(c => !c.whatsapp_invite_sent_at);
        }
        return customers;
    }, [customers, inviteFilter]);

    const selectableVisibleIds = useMemo(
        () => filteredCustomers.filter(c => Boolean(c.phone)).map(c => c.id),
        [filteredCustomers]
    );

    const allVisibleSelected =
        selectableVisibleIds.length > 0 &&
        selectableVisibleIds.every(id => selectedIds.includes(id));

    const handleInviteSent = (customerId, sentAt) => {
        setCustomers(prev =>
            prev.map(c => (c.id === customerId ? { ...c, whatsapp_invite_sent_at: sentAt } : c))
        );
    };

    const toggleSelect = (id) => {
        setSelectedIds(prev =>
            prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
        );
    };

    const toggleSelectAllVisible = () => {
        if (allVisibleSelected) {
            setSelectedIds(prev => prev.filter(id => !selectableVisibleIds.includes(id)));
        } else {
            setSelectedIds(prev => Array.from(new Set([...prev, ...selectableVisibleIds])));
        }
    };

    const prepareQueueItem = async (customer) => {
        if (!customer) return;
        setBulkLoadingLink(true);
        let magicLink = null;
        try {
            const response = await api.get(`/clients/${customer.id}/magic-link`);
            if (response.data?.data?.url) {
                magicLink = response.data.data.url;
            }
        } catch (err) {
            console.error('Failed to generate magic link for bulk invite:', err);
        } finally {
            setBulkLoadingLink(false);
        }
        setBulkMessage(generatePortalInviteMessage(customer.full_name, customer.phone, magicLink));
    };

    const handleStartBulkWhatsApp = async () => {
        const queue = customers.filter(c => selectedIds.includes(c.id) && c.phone);
        if (queue.length === 0) return;
        setBulkQueue(queue);
        setCurrentQueueIndex(0);
        setShowBulkModal(true);
        await prepareQueueItem(queue[0]);
    };

    const advanceOrFinishBulk = async (nextIndex, queue) => {
        if (nextIndex < queue.length) {
            setCurrentQueueIndex(nextIndex);
            await prepareQueueItem(queue[nextIndex]);
        } else {
            setShowBulkModal(false);
            setBulkQueue([]);
            setSelectedIds([]);
        }
    };

    const handleSendBulkCurrent = async () => {
        const customer = bulkQueue[currentQueueIndex];
        if (!customer) return;

        openWhatsApp(customer.phone, bulkMessage);

        try {
            const res = await api.post(`/clients/${customer.id}/mark-invite-sent`, { sent: true });
            handleInviteSent(customer.id, res.data?.data?.whatsapp_invite_sent_at || new Date().toISOString());
        } catch (err) {
            console.error('Failed to mark invite sent:', err);
        }

        await advanceOrFinishBulk(currentQueueIndex + 1, bulkQueue);
    };

    const handleSkipBulkCurrent = async () => {
        await advanceOrFinishBulk(currentQueueIndex + 1, bulkQueue);
    };

    const renderInviteBadge = (customer) => {
        if (customer.whatsapp_invite_sent_at) {
            return (
                <span
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-green-500/15 text-green-700 dark:text-green-400 border border-green-500/30"
                    title={`WhatsApp invite sent on ${new Date(customer.whatsapp_invite_sent_at).toLocaleString()}`}
                >
                    <CheckCircle2 size={12} />
                    <span>Invited · {new Date(customer.whatsapp_invite_sent_at).toLocaleDateString()}</span>
                </span>
            );
        }
        return (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/25">
                <Clock size={12} />
                <span>Not Invited</span>
            </span>
        );
    };

    return (
        <div className="space-y-8 pb-20">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div>
                    <h1 className="text-3xl font-display font-black text-slate-900 dark:text-white uppercase tracking-tighter">Client Registry</h1>
                    <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium mt-1">Management of registered service partners</p>
                </div>
                <div className="flex items-center gap-4">
                    <div className="badge badge-success px-4 py-2">
                        <ShieldCheck size={14} className="mr-2 inline" />
                        {customers.length} REGISTERED
                    </div>
                    <Link to="/customers/new" className="btn btn-primary btn-md">
                        + Register New Client
                    </Link>
                </div>
            </div>

            {/* High-Tech Search Bar + Invite Filter Tabs */}
            <div className="glass-card p-4 space-y-4">
                <div className="relative">
                    <Search className="absolute left-6 top-1/2 -translate-y-1/2 text-slate-400 dark:text-gray-500" size={20} />
                    <input
                        type="text"
                        className="input-glass pl-14 h-14 text-base"
                        placeholder="SEARCH CLIENTS BY NAME, EMAIL, OR PHONE..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                    />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                        {[
                            { key: 'all', label: `All (${counts.all})` },
                            { key: 'uninvited', label: `Not Invited (${counts.uninvited})` },
                            { key: 'invited', label: `Invited (${counts.invited})` }
                        ].map(tab => (
                            <button
                                key={tab.key}
                                type="button"
                                onClick={() => setInviteFilter(tab.key)}
                                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${
                                    inviteFilter === tab.key
                                        ? 'bg-slate-900 text-white dark:bg-primary dark:text-black shadow-sm'
                                        : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-white/10'
                                }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {selectedIds.length > 0 && (
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={handleStartBulkWhatsApp}
                                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#25D366] text-black font-black text-xs uppercase tracking-wider hover:bg-[#20bd5a] transition-all shadow-sm cursor-pointer"
                            >
                                <MessageCircle size={14} />
                                Bulk WhatsApp Invite ({selectedIds.length})
                            </button>
                            <button
                                type="button"
                                onClick={() => setSelectedIds([])}
                                className="p-2 rounded-xl bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                                title="Clear selection"
                            >
                                <X size={16} />
                            </button>
                        </div>
                    )}
                </div>
            </div>

            <div className="glass-card overflow-hidden">
                <div className="p-8 border-b border-slate-200/80 dark:border-white/5 flex gap-4 items-center">
                    <UsersIcon />
                    <h3 className="text-xl font-display font-black text-slate-900 dark:text-white uppercase tracking-tighter">Mission Partners</h3>
                    <div className="ml-auto animate-pulse badge badge-success flex items-center gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-green-400"></span>
                        STABLE
                    </div>
                </div>

                {loading ? (
                    <div className="p-20 text-center animate-glow text-slate-500 dark:text-slate-400 font-bold tracking-widest text-xs uppercase">
                        LOADING RECORDS...
                    </div>
                ) : (
                    <>
                        {/* Mobile Select All Bar */}
                        {selectableVisibleIds.length > 0 && (
                            <div className="md:hidden px-4 py-3 border-b border-slate-200/80 dark:border-white/5 bg-slate-50/50 dark:bg-white/[0.02] flex items-center justify-between">
                                <label className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={allVisibleSelected}
                                        onChange={toggleSelectAllVisible}
                                        className="w-4 h-4 rounded border-slate-300 accent-green-500"
                                    />
                                    Select All Visible ({selectableVisibleIds.length})
                                </label>
                            </div>
                        )}

                        {/* Mobile Responsive Cards (< md screens) */}
                        <div className="md:hidden divide-y divide-slate-200/80 dark:divide-white/5">
                            {filteredCustomers.length === 0 ? (
                                <div className="p-12 text-center text-slate-500 dark:text-slate-400 font-bold tracking-widest text-xs uppercase">
                                    NO CLIENTS MATCH THIS FILTER.
                                </div>
                            ) : (
                                filteredCustomers.map((customer) => (
                                    <div key={customer.id} className="p-4 space-y-3">
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="flex items-start gap-3">
                                                {customer.phone && (
                                                    <input
                                                        type="checkbox"
                                                        checked={selectedIds.includes(customer.id)}
                                                        onChange={() => toggleSelect(customer.id)}
                                                        className="mt-1 w-4 h-4 rounded border-slate-300 accent-green-500"
                                                    />
                                                )}
                                                <div>
                                                    <div className="font-bold text-slate-900 dark:text-white text-base">
                                                        {customer.full_name}
                                                    </div>
                                                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                                                        ID: #{String(customer.id).padStart(4, '0')}
                                                    </div>
                                                    <div className="mt-1.5">{renderInviteBadge(customer)}</div>
                                                </div>
                                            </div>
                                            <div className="text-right">
                                                <span className="text-xs text-slate-500 dark:text-slate-400 uppercase font-semibold block">Total Spent</span>
                                                <span className="font-bold text-slate-900 dark:text-white text-sm font-mono tabular-nums">
                                                    {customer.total_spent ? `${parseFloat(customer.total_spent).toLocaleString()} EGP` : '0 EGP'}
                                                </span>
                                            </div>
                                        </div>

                                        <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-200/80 dark:border-white/5">
                                            <div>
                                                <div className="text-sm font-semibold font-mono text-slate-900 dark:text-white tabular-nums">{customer.phone}</div>
                                                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{customer.email || '—'}</div>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                {customer.phone && (
                                                    <WhatsAppButton
                                                        phone={customer.phone}
                                                        customerName={customer.full_name}
                                                        customerId={customer.id}
                                                        onInviteSent={handleInviteSent}
                                                    />
                                                )}
                                                <Link to={`/customers/${customer.id}`} className="btn btn-primary btn-sm gap-1">
                                                    <span>Profile</span>
                                                    <ChevronRight size={14} />
                                                </Link>
                                            </div>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>

                        {/* Desktop Master Table (md+ screens) */}
                        <div className="hidden md:block overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="border-b border-slate-200/80 dark:border-white/5 bg-slate-50/50 dark:bg-white/[0.02]">
                                        <th className="pl-8 pr-3 py-4 w-10">
                                            <input
                                                type="checkbox"
                                                checked={allVisibleSelected}
                                                onChange={toggleSelectAllVisible}
                                                disabled={selectableVisibleIds.length === 0}
                                                title="Select all visible customers"
                                                className="w-4 h-4 rounded border-slate-300 accent-green-500 cursor-pointer"
                                            />
                                        </th>
                                        <th className="px-5 py-4 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">Client Name</th>
                                        <th className="px-5 py-4 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">Contact</th>
                                        <th className="px-5 py-4 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">Portal Invite</th>
                                        <th className="px-5 py-4 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">Total Spent</th>
                                        <th className="px-8 py-4 text-right text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200/80 dark:divide-white/5">
                                    {filteredCustomers.length === 0 ? (
                                        <tr>
                                            <td colSpan="6" className="text-center p-20 text-slate-400 dark:text-slate-500 font-bold tracking-widest text-xs uppercase">
                                                NO CLIENTS MATCH THIS FILTER.
                                            </td>
                                        </tr>
                                    ) : (
                                        filteredCustomers.map((customer) => (
                                            <tr key={customer.id} className="hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition-colors group">
                                                <td className="pl-8 pr-3 py-5">
                                                    {customer.phone && (
                                                        <input
                                                            type="checkbox"
                                                            checked={selectedIds.includes(customer.id)}
                                                            onChange={() => toggleSelect(customer.id)}
                                                            className="w-4 h-4 rounded border-slate-300 accent-green-500 cursor-pointer"
                                                        />
                                                    )}
                                                </td>
                                                <td className="px-5 py-5">
                                                    <div className="font-bold text-slate-900 dark:text-white text-base tracking-tight">{customer.full_name}</div>
                                                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">ID: #{String(customer.id).padStart(4, '0')}</div>
                                                </td>
                                                <td className="px-5 py-5">
                                                    <div className="text-sm sm:text-base font-semibold font-mono text-slate-900 dark:text-white tabular-nums">{customer.phone}</div>
                                                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{customer.email || '—'}</div>
                                                </td>
                                                <td className="px-5 py-5">
                                                    {renderInviteBadge(customer)}
                                                </td>
                                                <td className="px-5 py-5">
                                                    <div className="text-sm sm:text-base font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                                                        {customer.total_spent ? `${parseFloat(customer.total_spent).toLocaleString()} EGP` : '0 EGP'}
                                                    </div>
                                                </td>
                                                <td className="px-8 py-5 text-right">
                                                    <div className="flex items-center justify-end gap-3">
                                                        {customer.phone && (
                                                            <WhatsAppButton
                                                                phone={customer.phone}
                                                                customerName={customer.full_name}
                                                                customerId={customer.id}
                                                                onInviteSent={handleInviteSent}
                                                            />
                                                        )}
                                                        <Link to={`/customers/${customer.id}`} className="btn btn-primary btn-sm gap-1">
                                                            <span>Profile</span>
                                                            <ChevronRight size={14} />
                                                        </Link>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </>
                )}
            </div>

            {/* Bulk WhatsApp Invite Queue Modal */}
            {showBulkModal && bulkQueue.length > 0 && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/60 backdrop-blur-xl animate-in fade-in duration-300">
                    <div className="glass-card bg-white dark:bg-[#12141c] p-7 max-w-lg w-full border-green-500/20 shadow-2xl relative">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-display font-black uppercase tracking-tighter text-green-600 dark:text-green-400">
                                Bulk WhatsApp Invite Queue
                            </h3>
                            <span className="px-3 py-1 bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-full text-xs font-black text-slate-700 dark:text-gray-300">
                                {currentQueueIndex + 1} OF {bulkQueue.length}
                            </span>
                        </div>

                        {/* Progress Bar */}
                        <div className="w-full bg-slate-100 dark:bg-white/5 rounded-full h-1.5 mb-6 overflow-hidden">
                            <div
                                className="bg-green-500 h-full transition-all duration-300"
                                style={{ width: `${Math.round(((currentQueueIndex + 1) / bulkQueue.length) * 100)}%` }}
                            />
                        </div>

                        <div className="p-4 bg-slate-50 dark:bg-white/[0.02] border border-slate-200 dark:border-white/5 rounded-xl mb-4">
                            <div className="text-xs font-black text-slate-700 dark:text-slate-300 uppercase tracking-widest mb-1">Current Customer</div>
                            <div className="text-sm font-black text-slate-900 dark:text-white">{bulkQueue[currentQueueIndex].full_name}</div>
                            <div className="text-xs text-green-600 dark:text-green-400 font-mono mt-0.5">
                                +{formatWhatsAppNumber(bulkQueue[currentQueueIndex].phone)}
                            </div>
                        </div>

                        <div className="space-y-2 mb-6">
                            <label className="text-xs font-black text-slate-700 dark:text-slate-300 uppercase tracking-widest flex items-center justify-between">
                                <span>Personalized Invite Message</span>
                                {bulkLoadingLink && (
                                    <span className="inline-flex items-center gap-1 text-green-600 dark:text-green-400 font-bold">
                                        <Loader2 size={12} className="animate-spin" /> Generating Magic Link...
                                    </span>
                                )}
                            </label>
                            <textarea
                                className="input-glass text-xs p-4 min-h-[180px] bg-slate-50 dark:bg-black/40 text-slate-900 dark:text-white leading-relaxed border-slate-300 dark:border-white/10"
                                value={bulkMessage}
                                onChange={e => setBulkMessage(e.target.value)}
                                disabled={bulkLoadingLink}
                            />
                        </div>

                        <div className="flex gap-3 pt-4 border-t border-slate-200 dark:border-white/5">
                            <button
                                type="button"
                                className="flex-1 btn-secondary text-xs hover:text-red-500"
                                onClick={() => { setShowBulkModal(false); setBulkQueue([]); }}
                            >
                                Abort
                            </button>
                            <button
                                type="button"
                                className="flex-1 btn-secondary text-xs"
                                onClick={handleSkipBulkCurrent}
                                disabled={bulkLoadingLink}
                            >
                                Skip
                            </button>
                            <button
                                type="button"
                                className="flex-[2] btn-primary text-xs bg-green-500 text-black border-none flex items-center justify-center gap-2 hover:bg-green-400 font-black uppercase disabled:opacity-50"
                                onClick={handleSendBulkCurrent}
                                disabled={bulkLoadingLink}
                            >
                                <Send size={13} /> Open WhatsApp & Next
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

const UsersIcon = () => (
    <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200/80 dark:border-white/10 flex items-center justify-center text-amber-500 dark:text-primary shadow-inner">
        <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
    </div>
);

export default CustomerList;
