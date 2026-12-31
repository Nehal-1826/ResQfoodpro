import React, { useState } from 'react';
import {
  Utensils, Building2, Truck, ShieldCheck, ArrowLeft, User, CheckCircle2, Mail, Lock, Phone, MapPin
} from 'lucide-react';
import { apiFetch, setToken, cacheServerPublicKey } from '../api';

const DEMO_ACCOUNTS = {
  donor: { label: 'Demo Donor (Anand Bhavan)', email: 'donor@resqfood.org' },
  ngo: { label: 'Demo NGO (Hope Meals)', email: 'ngo@resqfood.org' },
  volunteer: { label: 'Demo Volunteer (Kiran Raj)', email: 'volunteer@resqfood.org' },
  admin: { label: 'Demo Administrator', email: 'admin@resqfood.org' }
};

export default function LoginView({ onAuthSuccess }) {
  const [screen, setScreen] = useState('home'); // 'home' | 'donorType' | 'auth'
  const [donorKind, setDonorKind] = useState('Restaurant Donor');
  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [role, setRole] = useState('donor');

  const [email, setEmail] = useState('donor@resqfood.org');
  const [password, setPassword] = useState('password123');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [opensAt, setOpensAt] = useState('09:00 AM');
  const [closesAt, setClosesAt] = useState('10:00 PM');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const selectRoleForAuth = (nextRole) => {
    setRole(nextRole);
    setError('');
    if (mode === 'login') {
      setEmail(DEMO_ACCOUNTS[nextRole]?.email || '');
      setPassword('password123');
    }
    setScreen('auth');
  };

  async function handleLogin(loginEmail, loginPass) {
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: loginEmail, password: loginPass })
      });
      setToken(data.token);
      await cacheServerPublicKey().catch(() => {});
      onAuthSuccess(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e) {
    e.preventDefault();
    setError('');
    if (!pwChecks.len || !pwChecks.upper || !pwChecks.lower || !pwChecks.num || !pwChecks.spec) {
      setError('Password must be 8+ characters with 1 uppercase, 1 lowercase, 1 number, and 1 special character (!@#$%^&*).');
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch('/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          fullName,
          orgName: fullName,
          role: role === 'admin' ? 'donor' : role,
          donorType: donorKind === 'Public Donor' ? 'public' : 'restaurant',
          phone,
          address: address || 'Salem, Tamil Nadu',
          city: 'Salem'
        })
      });
      setToken(data.token);
      await cacheServerPublicKey().catch(() => {});
      onAuthSuccess(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const pwChecks = {
    len: password.length >= 8,
    upper: /[A-Z]/.test(password),
    lower: /[a-z]/.test(password),
    num: /\d/.test(password),
    spec: /[!@#$%^&*]/.test(password)
  };

  // Slide 8: Home Page
  if (screen === 'home') {
    return (
      <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)', display: 'flex', flexDirection: 'column' }}>
        <header style={{ padding: '1.25rem 2.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: '1.4rem', fontWeight: 800 }}>
            <span style={{ color: '#15803d' }}>ResQ</span>
            <span style={{ color: '#f97316' }}>food</span>
          </div>
          <button className="btn btn-primary btn-sm" onClick={() => setScreen('auth')}>Sign In</button>
        </header>

        <div style={{ flex: 1, display: 'grid', placeItems: 'center', padding: '1.5rem 2.5rem' }}>
          <div style={{ maxWidth: 1120, width: '100%', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '3rem', alignItems: 'center' }}>
            <div>
              <span className="pill pill-green" style={{ marginBottom: '1rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Join the movement
              </span>
              <h1 style={{ fontSize: '3rem', lineHeight: 1.12, margin: '0 0 1rem', fontWeight: 800 }}>
                Turn Surplus Food into <span style={{ color: '#15803d' }}>Smiles</span>
              </h1>
              <p style={{ color: '#4b5563', fontSize: '1.05rem', marginBottom: '1.75rem', maxWidth: 500 }}>
                ResQFood seamlessly connects restaurants holding surplus food with trusted NGOs and orphanages. Stop food waste and help feed communities in need.
              </p>
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                <button className="btn btn-primary" style={{ borderRadius: 999, padding: '0.7rem 1.35rem' }} onClick={() => setScreen('donorType')}>
                  I&apos;m a Donor
                </button>
                <button className="btn btn-outline-green" style={{ borderRadius: 999, padding: '0.7rem 1.35rem', background: '#fff' }} onClick={() => selectRoleForAuth('ngo')}>
                  I&apos;m an NGO
                </button>
                <button className="btn btn-outline-green" style={{ borderRadius: 999, padding: '0.7rem 1.35rem', background: '#fff' }} onClick={() => selectRoleForAuth('volunteer')}>
                  I&apos;m a Volunteer
                </button>
                <button className="btn btn-outline-green" style={{ borderRadius: 999, padding: '0.7rem 1.35rem', background: '#fff' }} onClick={() => selectRoleForAuth('admin')}>
                  I&apos;m Admin
                </button>
              </div>
            </div>

            <div
              style={{
                background: 'linear-gradient(145deg, #16a34a 0%, #15803d 100%)',
                color: '#fff',
                borderRadius: 24,
                padding: '3rem 2.5rem',
                minHeight: 330,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                boxShadow: '0 25px 50px -12px rgba(21, 128, 61, 0.32)'
              }}
            >
              <div>
                <h2 style={{ fontSize: '2.1rem', lineHeight: 1.15, margin: '0 0 0.75rem', fontWeight: 800 }}>
                  Zero Waste.<br />Maximum Impact.
                </h2>
                <p style={{ opacity: 0.9, fontSize: '0.98rem', maxWidth: 300 }}>
                  Bridging the gap between surplus food and scarcity with real-time custody tracking.
                </p>
              </div>
              <div style={{ textAlign: 'right', fontWeight: 700, fontSize: '1.1rem', opacity: 0.95 }}>
                Feeding communities,<br />not landfills.
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Slide 8: Donor Type Selection Page
  if (screen === 'donorType') {
    return (
      <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)', display: 'grid', placeItems: 'center', padding: '1.5rem' }}>
        <div className="card" style={{ maxWidth: 680, width: '100%', padding: '2.5rem', textAlign: 'center', borderRadius: 20 }}>
          <button className="btn btn-secondary btn-sm" style={{ marginBottom: '1rem' }} onClick={() => setScreen('home')}>
            <ArrowLeft size={14} /> Back to Home
          </button>
          <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.75rem' }}>Choose Your Donor Type</h2>
          <p style={{ color: 'var(--muted)', margin: '0 0 1.75rem', fontSize: '0.92rem' }}>
            Select how you wish to contribute surplus food to the community.
          </p>

          <div className="grid-2" style={{ gap: '1.25rem' }}>
            <button
              type="button"
              className="card"
              style={{ cursor: 'pointer', textAlign: 'center', padding: '1.75rem 1.25rem', border: '1px solid #d1fae5' }}
              onClick={() => { setDonorKind('Restaurant Donor'); selectRoleForAuth('donor'); }}
            >
              <div style={{ width: 48, height: 48, borderRadius: '50%', background: '#dcfce7', color: '#15803d', display: 'grid', placeItems: 'center', margin: '0 auto 0.85rem' }}>
                <Utensils size={22} />
              </div>
              <h3 style={{ margin: '0 0 0.4rem', fontSize: '1.05rem' }}>Restaurant Donor</h3>
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--muted)' }}>
                For hotels, restaurants, and catering services with surplus meals.
              </p>
            </button>

            <button
              type="button"
              className="card"
              style={{ cursor: 'pointer', textAlign: 'center', padding: '1.75rem 1.25rem', border: '1px solid #d1fae5' }}
              onClick={() => { setDonorKind('Public Donor'); selectRoleForAuth('donor'); }}
            >
              <div style={{ width: 48, height: 48, borderRadius: '50%', background: '#dcfce7', color: '#15803d', display: 'grid', placeItems: 'center', margin: '0 auto 0.85rem' }}>
                <User size={22} />
              </div>
              <h3 style={{ margin: '0 0 0.4rem', fontSize: '1.05rem' }}>Public Donor</h3>
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--muted)' }}>
                For individuals, households, or small groups making personal contributions.
              </p>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Slide 9: Split-Screen Login & Registration Page
  return (
    <div style={{ minHeight: '100vh', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))' }}>
      <div
        style={{
          background: 'linear-gradient(155deg, #16a34a 0%, #14532d 100%)',
          color: '#fff',
          padding: '3rem 2.75rem',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between'
        }}
      >
        <div>
          <button
            type="button"
            className="btn btn-sm"
            style={{ background: 'rgba(255,255,255,0.16)', color: '#fff', marginBottom: '2rem' }}
            onClick={() => setScreen('home')}
          >
            <ArrowLeft size={14} /> Back to Home
          </button>

          <div style={{ fontSize: '1.6rem', fontWeight: 800, marginBottom: '1.5rem' }}>
            <span>ResQ</span> <span style={{ color: '#fb923c' }}>food</span>
          </div>

          <span className="pill" style={{ background: 'rgba(255,255,255,0.18)', color: '#fff', marginBottom: '1rem' }}>
            JOIN THE COMMUNITY
          </span>
          <h1 style={{ fontSize: '2.4rem', lineHeight: 1.15, margin: '0 0 1rem', fontWeight: 800 }}>
            Zero waste.<br />Maximum impact.
          </h1>
          <p style={{ opacity: 0.9, maxWidth: 420, fontSize: '0.95rem', marginBottom: '2rem' }}>
            Connect surplus food with those who need it most. Whether you&apos;re a restaurant looking to donate safely or an organization feeding the community.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', fontSize: '0.92rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <CheckCircle2 size={18} /> Quick and secure surplus food listing
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <CheckCircle2 size={18} /> Verified NGO and orphanage network
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <CheckCircle2 size={18} /> Real-time pickup &amp; Google Maps coordination
            </div>
          </div>
        </div>

        <div style={{ fontSize: '0.78rem', opacity: 0.75, marginTop: '2rem' }}>
          Sona College of Technology, Salem · {donorKind}
        </div>
      </div>

      <div style={{ background: '#fff', padding: '2.5rem', display: 'grid', placeItems: 'center' }}>
        <div style={{ maxWidth: 440, width: '100%' }}>
          <h2 style={{ margin: '0 0 0.25rem', fontSize: '1.6rem' }}>
            {mode === 'login' ? 'Welcome back' : 'Create your account'}
          </h2>
          <p style={{ margin: '0 0 1.25rem', color: 'var(--muted)', fontSize: '0.88rem' }}>
            {mode === 'login' ? 'Please enter your details to sign in.' : 'Fill in your details to join ResQFood.'}
          </p>

          <div style={{ display: 'flex', gap: '0.35rem', background: '#f3f4f6', padding: '0.3rem', borderRadius: 10, marginBottom: '1rem', flexWrap: 'wrap' }}>
            {[
              { id: 'donor', label: 'Restaurant', icon: Utensils },
              { id: 'ngo', label: 'Organization', icon: Building2 },
              { id: 'admin', label: 'Administrator', icon: ShieldCheck },
              { id: 'volunteer', label: 'Volunteer', icon: Truck }
            ].map((item) => {
              const Icon = item.icon;
              const active = role === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setRole(item.id);
                    if (mode === 'login') {
                      setEmail(DEMO_ACCOUNTS[item.id].email);
                      setPassword('password123');
                    }
                  }}
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.35rem',
                    padding: '0.45rem 0.5rem',
                    borderRadius: 8,
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    background: active ? '#fff' : 'transparent',
                    color: active ? '#15803d' : '#6b7280',
                    boxShadow: active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                    fontFamily: 'inherit'
                  }}
                >
                  <Icon size={14} /> {item.label}
                </button>
              );
            })}
          </div>

          <div className="tabs" style={{ marginBottom: '1rem' }}>
            <button
              type="button"
              className={`tab ${mode === 'login' ? 'active' : ''}`}
              style={{ flex: 1 }}
              onClick={() => {
                setMode('login');
                setError('');
                setEmail(DEMO_ACCOUNTS[role]?.email || 'donor@resqfood.org');
                setPassword('password123');
              }}
            >
              Log In
            </button>
            <button
              type="button"
              className={`tab ${mode === 'register' ? 'active' : ''}`}
              style={{ flex: 1 }}
              onClick={() => {
                setMode('register');
                setError('');
                if (Object.values(DEMO_ACCOUNTS).some((d) => d.email === email)) setEmail('');
                if (password === 'password123') setPassword('');
              }}
            >
              Register
            </button>
          </div>

          {error && <div className="alert alert-error">{error}</div>}

          {mode === 'login' ? (
            <form onSubmit={(e) => { e.preventDefault(); handleLogin(email, password); }}>
              <div className="field">
                <label>Email Address</label>
                <div style={{ position: 'relative' }}>
                  <Mail size={15} style={{ position: 'absolute', left: 11, top: 12, color: '#9ca3af' }} />
                  <input className="input" style={{ paddingLeft: 34 }} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                </div>
              </div>
              <div className="field">
                <label>Password</label>
                <div style={{ position: 'relative' }}>
                  <Lock size={15} style={{ position: 'absolute', left: 11, top: 12, color: '#9ca3af' }} />
                  <input className="input" style={{ paddingLeft: 34 }} type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
                </div>
              </div>
              <button type="submit" className="btn btn-primary" style={{ width: '100%', padding: '0.7rem' }} disabled={loading}>
                {loading ? 'Signing in...' : 'Sign In'}
              </button>

              <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border)' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--muted)', marginBottom: '0.5rem' }}>
                  One-Click Demo Login (password: password123):
                </div>
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  {Object.entries(DEMO_ACCOUNTS).map(([r, info]) => (
                    <button
                      key={r}
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleLogin(info.email, 'password123')}
                    >
                      {r.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </form>
          ) : (
            <form onSubmit={handleRegister}>
              <div className="field">
                <label>Full Name / Entity Name</label>
                <div style={{ position: 'relative' }}>
                  <User size={15} style={{ position: 'absolute', left: 11, top: 12, color: '#9ca3af' }} />
                  <input className="input" style={{ paddingLeft: 34 }} placeholder="The Good Food Co." value={fullName} onChange={(e) => setFullName(e.target.value)} required />
                </div>
              </div>
              <div className="field">
                <label>Email Address</label>
                <div style={{ position: 'relative' }}>
                  <Mail size={15} style={{ position: 'absolute', left: 11, top: 12, color: '#9ca3af' }} />
                  <input className="input" style={{ paddingLeft: 34 }} type="email" placeholder="contact@resqfood.org" value={email} onChange={(e) => setEmail(e.target.value)} required />
                </div>
              </div>
              <div className="field">
                <label>Phone Number</label>
                <div style={{ position: 'relative' }}>
                  <Phone size={15} style={{ position: 'absolute', left: 11, top: 12, color: '#9ca3af' }} />
                  <input className="input" style={{ paddingLeft: 34 }} placeholder="+91 98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label>Full Address</label>
                <div style={{ position: 'relative' }}>
                  <MapPin size={15} style={{ position: 'absolute', left: 11, top: 12, color: '#9ca3af' }} />
                  <input className="input" style={{ paddingLeft: 34 }} placeholder="123 Main St, City, State" value={address} onChange={(e) => setAddress(e.target.value)} />
                </div>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Opens at (IST)</label>
                  <select className="select" value={opensAt} onChange={(e) => setOpensAt(e.target.value)}>
                    <option>07:00 AM</option>
                    <option>09:00 AM</option>
                    <option>11:00 AM</option>
                  </select>
                </div>
                <div className="field">
                  <label>Closes at (IST)</label>
                  <select className="select" value={closesAt} onChange={(e) => setClosesAt(e.target.value)}>
                    <option>08:00 PM</option>
                    <option>10:00 PM</option>
                    <option>11:30 PM</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label>Secure Password</label>
                <div style={{ position: 'relative' }}>
                  <Lock size={15} style={{ position: 'absolute', left: 11, top: 12, color: '#9ca3af' }} />
                  <input className="input" style={{ paddingLeft: 34 }} type="password" placeholder="Create a strong password" value={password} onChange={(e) => setPassword(e.target.value)} required />
                </div>
              </div>
              <div className="grid-2" style={{ fontSize: '0.73rem', color: 'var(--muted)', marginBottom: '0.85rem', gap: '0.25rem' }}>
                <span style={{ color: pwChecks.len ? '#15803d' : undefined }}>● 8+ characters</span>
                <span style={{ color: pwChecks.upper ? '#15803d' : undefined }}>● 1 uppercase</span>
                <span style={{ color: pwChecks.lower ? '#15803d' : undefined }}>● 1 lowercase</span>
                <span style={{ color: pwChecks.num ? '#15803d' : undefined }}>● 1 number</span>
                <span style={{ color: pwChecks.spec ? '#15803d' : undefined }}>● 1 special char (!@#$%)</span>
              </div>
              <button type="submit" className="btn btn-primary" style={{ width: '100%', padding: '0.7rem' }} disabled={loading}>
                {loading ? 'Creating Account...' : 'Create Account'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
