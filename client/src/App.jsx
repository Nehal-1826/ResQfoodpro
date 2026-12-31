import React, { useCallback, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import {
  LogOut, Bell, RefreshCw, Wifi, LayoutGrid, PlusCircle, List, CheckSquare, Truck, ShieldCheck, Settings
} from 'lucide-react';
import { API_ORIGIN, apiFetch, getToken, setToken, cacheServerPublicKey } from './api';
import LoginView from './components/LoginView';
import DonorDashboard from './components/DonorDashboard';
import NgoDashboard from './components/NgoDashboard';
import VolunteerDashboard from './components/VolunteerDashboard';
import AdminDashboard from './components/AdminDashboard';
import BatchTraceModal from './components/BatchTraceModal';
import DeliveryMapModal from './components/DeliveryMapModal';
import QrFoodCardView from './components/QrFoodCardView';

const ROLE_MENUS = {
  donor: [
    { id: 'overview', label: 'Overview', icon: LayoutGrid },
    { id: 'post', label: '+ Post Food', icon: PlusCircle },
    { id: 'listings', label: 'My Listings', icon: List },
    { id: 'requests', label: 'Incoming Requests', icon: CheckSquare },
    { id: 'deliveries', label: 'Deliveries & Map', icon: Truck },
    { id: 'custody', label: 'Custody Verifier', icon: ShieldCheck },
    { id: 'profile', label: 'Profile Settings', icon: Settings }
  ],
  ngo: [
    { id: 'overview', label: 'Browse & Track', icon: LayoutGrid }
  ],
  volunteer: [
    { id: 'overview', label: 'My Delivery Tasks', icon: Truck }
  ],
  admin: [
    { id: 'overview', label: 'Admin Overview', icon: LayoutGrid }
  ]
};

export default function App() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('overview');
  const [data, setData] = useState({
    listings: [],
    requests: [],
    reservations: [],
    deliveries: [],
    volunteers: [],
    notifications: [],
    analytics: null,
    adminOverview: null
  });
  const [traceBatchId, setTraceBatchId] = useState(null);
  const [mapDelivery, setMapDelivery] = useState(null);
  const [socketRef, setSocketRef] = useState(null);
  const [liveConnected, setLiveConnected] = useState(false);

  const urlParams = new URLSearchParams(window.location.search);
  const qrBatchParam = urlParams.get('qrBatch');
  const qrAllocParam = urlParams.get('allocationId');

  if (qrBatchParam) {
    return (
      <QrFoodCardView
        batchId={qrBatchParam}
        allocationId={qrAllocParam}
        onBack={() => { window.history.replaceState({}, '', '/'); window.location.reload(); }}
      />
    );
  }

  const loadAll = useCallback(async (userRole) => {
    const [listingsRes, requestsRes, reservationsRes, deliveriesRes, volsRes, notifRes] = await Promise.all([
      apiFetch(`/listings${userRole === 'donor' ? '?mine=true' : ''}`),
      apiFetch('/requests'),
      apiFetch('/reservations'),
      apiFetch('/deliveries'),
      apiFetch('/volunteers'),
      apiFetch('/notifications')
    ]);

    let analytics = null;
    let adminOverview = null;
    if (userRole === 'admin') {
      [analytics, adminOverview] = await Promise.all([
        apiFetch('/analytics'),
        apiFetch('/admin/overview')
      ]);
    }

    setData({
      listings: listingsRes.listings || [],
      requests: requestsRes.requests || [],
      reservations: reservationsRes.reservations || [],
      deliveries: deliveriesRes.deliveries || [],
      volunteers: volsRes.volunteers || [],
      notifications: notifRes.notifications || [],
      analytics,
      adminOverview
    });
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    apiFetch('/auth/me')
      .then(async (me) => {
        setSession(me);
        await cacheServerPublicKey().catch(() => {});
        await loadAll(me.user.role);
      })
      .catch(() => setToken(null))
      .finally(() => setLoading(false));
  }, [loadAll]);

  useEffect(() => {
    if (!session) return;
    const socket = io(API_ORIGIN || undefined, {
      path: '/socket.io',
      auth: { token: getToken() }
    });
    setSocketRef(socket);
    socket.on('connect', () => setLiveConnected(true));
    socket.on('disconnect', () => setLiveConnected(false));

    const refreshOnEvent = () => loadAll(session.user.role).catch(() => {});
    const events = [
      'listing:created', 'batch:updated', 'request:created', 'request:updated',
      'reservation:approved', 'reservation:cancelled', 'reservation:expired',
      'delivery:assigned', 'delivery:status', 'delivery:collected', 'delivery:handed_over', 'custody:revoked'
    ];
    events.forEach((ev) => socket.on(ev, refreshOnEvent));

    return () => socket.disconnect();
  }, [session, loadAll]);

  async function handleAuthSuccess(authData) {
    setSession(authData);
    setActiveTab('overview');
    await loadAll(authData.user.role);
  }

  function handleLogout() {
    setToken(null);
    setSession(null);
    setActiveTab('overview');
  }

  if (loading) {
    return <div style={{ padding: '3rem', textAlign: 'center' }}>Loading ResQFood...</div>;
  }

  if (!session) {
    return <LoginView onAuthSuccess={handleAuthSuccess} />;
  }

  const unreadCount = data.notifications.filter((n) => !n.is_read).length;
  const menuItems = ROLE_MENUS[session.user.role] || ROLE_MENUS.donor;
  const todayStr = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const roleLabel =
    session.user.role === 'donor'
      ? (session.organisation?.donor_type === 'public' ? 'Public Donor' : 'Restaurant Donor')
    : session.user.role === 'ngo' ? 'NGO / Recipient'
    : session.user.role === 'volunteer' ? 'Delivery Volunteer'
    : 'Administrator';
  const isAfter8Pm = new Date().getHours() >= 20;

  return (
    <div className="dashboard-layout">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span style={{ color: '#15803d' }}>ResQ</span>
          <span style={{ color: '#f97316' }}>food</span>
        </div>

        <div className="sidebar-user">
          <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
            {session.organisation?.name || session.user.fullName}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>{roleLabel}</div>
        </div>

        <div className="sidebar-menu-label">MENU</div>
        <nav className="sidebar-nav">
          {menuItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${activeTab === item.id ? 'active' : ''}`}
                onClick={() => setActiveTab(item.id)}
              >
                <Icon size={17} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <button type="button" className="sidebar-signout" onClick={handleLogout}>
          <LogOut size={16} />
          <span>Sign Out</span>
        </button>
      </aside>

      <div className="workspace-main">
        <header className="topbar">
          <div>
            <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>Dashboard Overview</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>{todayStr}</div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            {isAfter8Pm && (
              <span className="pill pill-red">After 8:00 PM — Deliveries Closed</span>
            )}
            <span className={`pill ${liveConnected ? 'pill-green' : 'pill-gray'}`}>
              <Wifi size={12} /> {liveConnected ? 'Live Sync' : 'Connecting...'}
            </span>
            <button
              className="btn btn-secondary btn-sm"
              title="Mark notifications read"
              onClick={() => apiFetch('/notifications/read-all', { method: 'POST' }).then(() => loadAll(session.user.role))}
            >
              <Bell size={14} /> {unreadCount}
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => loadAll(session.user.role)}>
              <RefreshCw size={14} />
            </button>
          </div>
        </header>

        <main className="main-content">
          {session.user.role === 'donor' && (
            <DonorDashboard
              data={data}
              session={session}
              setSession={setSession}
              activeTab={activeTab}
              setActiveTab={setActiveTab}
              onRefresh={() => loadAll('donor')}
              onOpenTrace={setTraceBatchId}
              onOpenMap={setMapDelivery}
            />
          )}
          {session.user.role === 'ngo' && (
            <NgoDashboard data={data} onRefresh={() => loadAll('ngo')} onOpenTrace={setTraceBatchId} onOpenMap={setMapDelivery} />
          )}
          {session.user.role === 'volunteer' && (
            <VolunteerDashboard data={data} onRefresh={() => loadAll('volunteer')} onOpenMap={setMapDelivery} />
          )}
          {session.user.role === 'admin' && (
            <AdminDashboard data={data} onRefresh={() => loadAll('admin')} onOpenTrace={setTraceBatchId} />
          )}
        </main>
      </div>

      {traceBatchId && (
        <BatchTraceModal batchId={traceBatchId} onClose={() => setTraceBatchId(null)} />
      )}
      {mapDelivery && (
        <DeliveryMapModal delivery={mapDelivery} socket={socketRef} onClose={() => setMapDelivery(null)} />
      )}
    </div>
  );
}
