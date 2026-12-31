import { hashPassword } from './middleware/auth.js';
import {
  createListingAndBatch,
  submitDonationRequest,
  approveRequestAndReserve,
  assignVolunteer
} from './services/ledgerService.js';

export async function seedIfEmpty(db) {
  const row = await db.queryOne('SELECT COUNT(*) AS cnt FROM users');
  if (Number(row?.cnt || 0) > 0) return false;

  // Use daytime reference for seeded demo data so seeding works at any hour (in5Hours <= 17:00)
  const now = new Date();
  const seedNow = new Date(now);
  if (seedNow.getHours() >= 14) {
    seedNow.setHours(12, 0, 0, 0);
  }
  const ts = seedNow.toISOString();
  const passHash = hashPassword('password123');

  const users = [
    { id: 'u-admin', email: 'admin@resqfood.org', full_name: 'Sakti Krithic (Admin)', role: 'admin', phone: '+91-98420-10001' },
    { id: 'u-donor-1', email: 'donor@resqfood.org', full_name: 'Anand Bhavan Kitchen', role: 'donor', phone: '+91-98420-20001' },
    { id: 'u-donor-2', email: 'radisson@resqfood.org', full_name: 'Grand Estancia Banquet', role: 'donor', phone: '+91-98420-20002' },
    { id: 'u-ngo-1', email: 'ngo@resqfood.org', full_name: 'Hope Meals Trust', role: 'ngo', phone: '+91-98420-30001' },
    { id: 'u-ngo-2', email: 'care@resqfood.org', full_name: 'Salem Care Shelter', role: 'ngo', phone: '+91-98420-30002' },
    { id: 'u-ngo-3', email: 'seva@resqfood.org', full_name: 'Annai Seva Foundation', role: 'ngo', phone: '+91-98420-30003' },
    { id: 'u-vol-1', email: 'volunteer@resqfood.org', full_name: 'Kiran Raj (Volunteer)', role: 'volunteer', phone: '+91-98420-40001' },
    { id: 'u-vol-2', email: 'nehal.vol@resqfood.org', full_name: 'Nehal K S (Volunteer)', role: 'volunteer', phone: '+91-98420-40002' }
  ];

  for (const u of users) {
    await db.execute(`
      INSERT INTO users (id, email, password_hash, full_name, role, phone, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
    `, [u.id, u.email, passHash, u.full_name, u.role, u.phone, ts]);
  }

  const orgs = [
    {
      id: 'org-donor-1',
      user_id: 'u-donor-1',
      org_type: 'donor',
      donor_type: 'restaurant',
      name: 'Hotel Anand Bhavan (Junction)',
      address: '14 Omalur Main Rd, Junction, Salem 636005',
      city: 'Salem',
      lat: 11.6692,
      lng: 78.1342,
      capacity_meals: 300,
      accepted_categories: '["Cooked Meals","Bakery","Packaged"]',
      contact_person: 'Ramesh Iyer',
      contact_phone: '+91-98420-20001',
      fssai_reg: 'FSSAI-TN-12400981'
    },
    {
      id: 'org-donor-2',
      user_id: 'u-donor-2',
      org_type: 'donor',
      donor_type: 'restaurant',
      name: 'Grand Estancia Banquet Hall',
      address: 'NH-44 Bangalore Bypass, Salem 636004',
      city: 'Salem',
      lat: 11.6785,
      lng: 78.1210,
      capacity_meals: 500,
      accepted_categories: '["Cooked Meals","Dairy","Produce"]',
      contact_person: 'Priya Menon',
      contact_phone: '+91-98420-20002',
      fssai_reg: 'FSSAI-TN-12401452'
    },
    {
      id: 'org-ngo-1',
      user_id: 'u-ngo-1',
      org_type: 'ngo',
      donor_type: 'restaurant',
      name: 'Hope Meals Trust',
      address: '22 Sona Nagar, Suramangalam, Salem 636005',
      city: 'Salem',
      lat: 11.6761,
      lng: 78.1274,
      capacity_meals: 120,
      accepted_categories: '["Cooked Meals","Bakery","Produce","Packaged"]',
      contact_person: 'Meena Sundaram',
      contact_phone: '+91-98420-30001',
      fssai_reg: 'NGO-TN-SLM-441'
    },
    {
      id: 'org-ngo-2',
      user_id: 'u-ngo-2',
      org_type: 'ngo',
      donor_type: 'restaurant',
      name: 'Salem Care Shelter',
      address: '8 Cherry Road, Hasthampatti, Salem 636007',
      city: 'Salem',
      lat: 11.6645,
      lng: 78.1612,
      capacity_meals: 80,
      accepted_categories: '["Cooked Meals","Packaged","Dairy"]',
      contact_person: 'Arjun Karthik',
      contact_phone: '+91-98420-30002',
      fssai_reg: 'NGO-TN-SLM-512'
    },
    {
      id: 'org-ngo-3',
      user_id: 'u-ngo-3',
      org_type: 'ngo',
      donor_type: 'restaurant',
      name: 'Annai Seva Foundation',
      address: '45 Five Roads, Meyyanur, Salem 636004',
      city: 'Salem',
      lat: 11.6710,
      lng: 78.1408,
      capacity_meals: 60,
      accepted_categories: '["Cooked Meals","Bakery","Produce","Packaged","Dairy"]',
      contact_person: 'Lakshmi Narayanan',
      contact_phone: '+91-98420-30003',
      fssai_reg: 'NGO-TN-SLM-609'
    }
  ];

  for (const o of orgs) {
    await db.execute(`
      INSERT INTO organisations (
        id, user_id, org_type, donor_type, name, address, city, lat, lng,
        capacity_meals, accepted_categories, contact_person, contact_phone, fssai_reg, verified, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `, [
      o.id, o.user_id, o.org_type, o.donor_type, o.name, o.address, o.city, o.lat, o.lng,
      o.capacity_meals, o.accepted_categories, o.contact_person, o.contact_phone, o.fssai_reg, ts
    ]);
  }

  await db.execute(`
    INSERT INTO volunteers (id, user_id, vehicle_type, capacity_meals, city, lat, lng, availability, created_at)
    VALUES (?, ?, ?, ?, 'Salem', ?, ?, 'available', ?)
  `, ['vol-1', 'u-vol-1', 'Insulated Cargo Scooter', 80, 11.6680, 78.1380, ts]);

  await db.execute(`
    INSERT INTO volunteers (id, user_id, vehicle_type, capacity_meals, city, lat, lng, availability, created_at)
    VALUES (?, ?, ?, ?, 'Salem', ?, ?, 'available', ?)
  `, ['vol-2', 'u-vol-2', 'Refrigerated Van', 200, 11.6740, 78.1310, ts]);

  const in3Hours = new Date(seedNow.getTime() + 3 * 3600 * 1000).toISOString();
  const in5Hours = new Date(seedNow.getTime() + 5 * 3600 * 1000).toISOString();
  const prepared1hAgo = new Date(seedNow.getTime() - 1 * 3600 * 1000).toISOString();

  const b1 = await createListingAndBatch(db, {
    donorOrgId: 'org-donor-1',
    actorUserId: 'u-donor-1',
    foodName: 'South Indian Veg Meals & Sambar Rice',
    category: 'Cooked Meals',
    qty: 100,
    unit: 'meals',
    description: 'Freshly prepared afternoon buffet surplus, packed in food-grade thermal trays.',
    allergens: 'Mustard, Peanuts (in chutney)',
    storageNotes: 'Keep above 60°C in insulated carriers',
    transportNotes: 'Requires thermal box',
    preparedAt: prepared1hAgo,
    consumeBy: in3Hours,
    pickupStart: ts,
    pickupEnd: in3Hours,
    city: 'Salem',
    lat: 11.6692,
    lng: 78.1342,
    address: '14 Omalur Main Rd, Junction, Salem 636005',
    evidence: [
      {
        evidenceType: 'donor_declaration',
        label: 'Hot-held at 65°C since 11:30 AM',
        sourceClassification: 'donor-declared'
      }
    ],
    now: seedNow
  });

  await createListingAndBatch(db, {
    donorOrgId: 'org-donor-2',
    actorUserId: 'u-donor-2',
    foodName: 'Artisan Bread Loaves & Croissants',
    category: 'Bakery',
    qty: 60,
    unit: 'packs',
    isFree: false,
    originalPrice: 100,
    discountedPrice: 40,
    description: 'Unserved breakfast bakery assortment, sealed individually.',
    allergens: 'Gluten, Dairy',
    storageNotes: 'Ambient dry storage',
    transportNotes: 'Standard covered crate',
    preparedAt: prepared1hAgo,
    consumeBy: in5Hours,
    pickupStart: ts,
    pickupEnd: in5Hours,
    city: 'Salem',
    lat: 11.6785,
    lng: 78.1210,
    address: 'NH-44 Bangalore Bypass, Salem 636004',
    evidence: [
      {
        evidenceType: 'label',
        label: 'Baked today 07:00 AM — sealed packs',
        sourceClassification: 'label-derived'
      }
    ],
    now: seedNow
  });

  const req1 = await submitDonationRequest(db, {
    batchId: b1.batchId,
    ngoOrgId: 'org-ngo-1',
    actorUserId: 'u-ngo-1',
    requestedQty: 40,
    requestKey: 'seed-req-1',
    notes: 'For afternoon community kitchen distribution',
    now: seedNow
  });
  const approved1 = await approveRequestAndReserve(db, {
    requestId: req1.request.id,
    actorUserId: 'u-donor-1',
    actorRole: 'donor',
    now: seedNow
  });
  await assignVolunteer(db, {
    deliveryTaskId: approved1.deliveryTask.id,
    volunteerId: 'vol-1',
    actorUserId: 'u-donor-1',
    actorRole: 'donor',
    now: seedNow
  });

  await submitDonationRequest(db, {
    batchId: b1.batchId,
    ngoOrgId: 'org-ngo-2',
    actorUserId: 'u-ngo-2',
    requestedQty: 35,
    requestKey: 'seed-req-2',
    notes: 'Evening shelter dinner requirement',
    now: seedNow
  });

  return true;
}
