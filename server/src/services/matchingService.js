/**
 * Haversine distance in kilometers between two lat/lng points.
 */
export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Intelligent Donor-NGO Matching (Section 8.1)
 * Excludes NGOs that cannot accept the category or whose deadline has passed.
 * Ranks remaining NGOs by distance, capacity fit, urgency/time window, and volunteer availability.
 */
export function scoreNgoMatch({ listing, batch, ngo, requestedQty = null, availableVolunteersCount = 1, now = new Date() }) {
  const consumeBy = new Date(listing.consume_by);
  if (consumeBy <= now) {
    return { eligible: false, score: 0, reason: 'Consume-by deadline has passed' };
  }

  let acceptedCategories = [];
  try {
    acceptedCategories = JSON.parse(ngo.accepted_categories || '[]');
  } catch {
    acceptedCategories = [];
  }

  if (acceptedCategories.length > 0 && !acceptedCategories.includes(listing.category)) {
    return { eligible: false, score: 0, reason: `NGO does not accept category ${listing.category}` };
  }

  const distKm = haversineKm(listing.lat, listing.lng, ngo.lat, ngo.lng);
  // Distance score (0..35): closer is better (<=1km -> 35, >=25km -> 0)
  const distanceScore = Math.max(0, 35 * (1 - distKm / 25));

  // Capacity & quantity fit (0..30)
  const targetQty = requestedQty || Math.min(batch.available_qty, ngo.capacity_meals);
  const fitsCapacity = targetQty <= ngo.capacity_meals && targetQty <= batch.available_qty;
  const utilization = ngo.capacity_meals > 0 ? Math.min(1, targetQty / ngo.capacity_meals) : 0;
  const capacityScore = fitsCapacity ? 15 + 15 * utilization : 8;

  // Remaining collection window urgency (0..20): enough time to collect without wasting
  const minutesLeft = Math.max(0, (consumeBy.getTime() - now.getTime()) / 60000);
  const timeScore = minutesLeft >= 30 ? Math.min(20, (minutesLeft / 180) * 20) : 5;

  // Volunteer availability bonus (0..15)
  const volunteerScore = availableVolunteersCount > 0 ? 15 : 3;

  const totalScore = Math.round((distanceScore + capacityScore + timeScore + volunteerScore) * 10) / 10;

  return {
    eligible: true,
    score: totalScore,
    distanceKm: Math.round(distKm * 100) / 100,
    breakdown: {
      distanceScore: Math.round(distanceScore * 10) / 10,
      capacityScore: Math.round(capacityScore * 10) / 10,
      timeScore: Math.round(timeScore * 10) / 10,
      volunteerScore
    }
  };
}

/**
 * Backup-Preserving Reservation Lease Engine (Section 8.9 & Annex A.4)
 * Lease ends at the earlier of:
 *   1) latest moment the holder can still deliver before consume_by (consume_by - deliveryBufferMinutes)
 *   2) latest moment a backup NGO could still receive the food (consume_by - backupReserveMinutes)
 *   3) cap of maxLeaseMinutes from now
 */
export function computeBackupPreservingLease({
  now = new Date(),
  consumeBy,
  deliveryBufferMinutes = 25,
  backupReserveMinutes = 40,
  maxLeaseMinutes = 45
}) {
  const consumeMs = new Date(consumeBy).getTime();
  const nowMs = now.getTime();

  const holderLatestMs = consumeMs - deliveryBufferMinutes * 60000;
  const backupLatestMs = consumeMs - backupReserveMinutes * 60000;
  const maxCapMs = nowMs + maxLeaseMinutes * 60000;

  // Earlier of holderLatest and backupLatest, capped by maxLeaseMinutes
  let leaseMs = Math.min(holderLatestMs, backupLatestMs, maxCapMs);

  // If consume_by is very tight (e.g. < 45 mins left), allow at least 10 minutes or until 5 mins before consume_by
  const minFloorMs = Math.min(consumeMs - 5 * 60000, nowMs + 10 * 60000);
  if (leaseMs < minFloorMs) {
    leaseMs = Math.max(nowMs + 5 * 60000, minFloorMs);
  }
  if (leaseMs >= consumeMs) {
    leaseMs = consumeMs - 60000;
  }

  return new Date(leaseMs).toISOString();
}
