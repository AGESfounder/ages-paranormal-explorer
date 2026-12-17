import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { Navigation, Search, Loader2, Clock, DollarSign, MapPin, X, ChevronDown, Sparkles, Volume2, Square } from 'lucide-react';
import HauntedHouse from './icons/HauntedHouse';
import { base44 } from '@/api/base44Client';
import { paidGenerate } from '@/lib/paidAi';
import { generateLocationTour, findExistingTour } from '@/lib/generateTour';
import ExistingTourDialog from '@/components/ExistingTourDialog';
import TourCategoryBadge from '@/components/TourCategoryBadge';
import useGhostVoice from '../hooks/useGhostVoice';
import BePatient from '@/components/BePatient';
import { useEnergyGate } from '@/hooks/useEnergyGate';
import UpgradePrompt from '@/components/UpgradePrompt';
import NarrationToggle from '@/components/NarrationToggle';
import EnergyCostBadge from '@/components/EnergyCostBadge';
import { useNarrationMode } from '@/hooks/useNarrationMode';
import { useObserverNarrationGate } from '@/hooks/useObserverNarrationGate';
import { canUseEnhanced } from '@/lib/narrationMode';
import { stripUrlsForNarration } from '@/lib/urlText';
import { useLocationTrackingGate } from '@/hooks/useLocationTrackingGate';

function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 3958.8;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function normAddr(a) {
  return (a || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

// A single-destination tour (e.g. one asylum/house) shares one address across its stops.
// We collapse those into ONE overall location instead of listing rooms individually.
function isSingleDestination(stops) {
  if (stops.length < 2) return false;
  const addrs = stops.map(s => normAddr(s.address)).filter(Boolean);
  if (addrs.length < 2) return false;
  const counts = {};
  addrs.forEach(a => { counts[a] = (counts[a] || 0) + 1; });
  return Math.max(...Object.values(counts)) / addrs.length >= 0.8;
}

// Merge stops that sit within `radiusMi` of each other (rooms / areas of one landmark).
function clusterStops(stops, radiusMi) {
  const assigned = new Array(stops.length).fill(false);
  const clusters = [];
  for (let i = 0; i < stops.length; i++) {
    if (assigned[i]) continue;
    const cluster = [stops[i]];
    assigned[i] = true;
    const queue = [i];
    while (queue.length) {
      const idx = queue.shift();
      for (let j = 0; j < stops.length; j++) {
        if (assigned[j]) continue;
        const d = haversineDistance(stops[idx].latitude, stops[idx].longitude, stops[j].latitude, stops[j].longitude);
        if (d <= radiusMi) { assigned[j] = true; cluster.push(stops[j]); queue.push(j); }
      }
    }
    clusters.push(cluster);
  }
  return clusters;
}

function representative(cluster) {
  return cluster.reduce((best, s) => {
    if (!best) return s;
    const a = (s.historical_info || '').length + (s.paranormal_info || '').length;
    const b = (best.historical_info || '').length + (best.paranormal_info || '').length;
    return a > b ? s : best;
  }, null);
}

// Token-based name match: does a stop location name match a tour title?
// Used to recognize a dedicated (single-destination) tour already created for
// a stop location, so its card says "Go to Existing Tour" instead of "Create
// New Tour". Requires >=2 significant tokens (len>=4) all present in the title.
function significantTokens(s) {
  return (s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(t => t.length >= 4);
}
function nameMatchesLocation(stopName, tourTitle) {
  const st = significantTokens(stopName);
  if (st.length < 2) return false;
  const tt = new Set(significantTokens(tourTitle));
  if (tt.size === 0) return false;
  return st.every(t => tt.has(t));
}

// Generic building/property words and common descriptors that should NOT count
// when deciding two names refer to the same haunted place (e.g. the LLM names a
// tour "Shadows of the Stanley" — "stanley" is the distinctive token, "hotel"
// may be dropped, so requiring all tokens fails).
const GENERIC_TOKENS = new Set([
  'hotel','house','manor','asylum','cemetery','hospital','prison','jail','theatre','theater',
  'inn','tavern','mansion','church','school','bridge','park','woods','estate','haunted',
  'paranormal','ghost','investigation','tour','tours','spirits','haunting','memorial',
  'university','college','academy','castle','fort','plantation','hall','lodge','resort',
  'motel','museum','library','gallery','station','tunnel','basement','grounds','building',
  'rooms','wards','morgue','infirmary','exterior','downtown','district','valley','mountains',
  'country','creek','river','lake','lakes','springs','heights','village','town','city','county',
  'street','avenue','road','blvd','drive','lane','place','north','south','east','west',
  'upper','lower','old','new','great','little','main','general','historic','historical',
  'famous','notable','grove','oaks','oak','elm','pine','cedar','maple','hill','hills','ridge',
  'field','fields','meadow','gardens','garden','falls','brook','mill','mills','cross',
  'crossing','junction','corner','center','central','mount','saint','walk','shadow','shadows',
  'dark','night','tale','tales','story','stories','legend','legends','mystery','mysteries',
  'chronicles','secrets','echoes','whispers'
]);
function distinctiveTokens(s) {
  return new Set(significantTokens(s).filter(t => t.length >= 5 && !GENERIC_TOKENS.has(t)));
}
// Two location names refer to the same place if the normalized names are identical,
// all significant tokens of one are in the other, or they share at least one
// distinctive (non-generic) token.
function sameName(a, b) {
  if (!a || !b) return false;
  if (normAddr(a) && normAddr(a) === normAddr(b)) return true;
  if (nameMatchesLocation(a, b) || nameMatchesLocation(b, a)) return true;
  const da = distinctiveTokens(a), db = distinctiveTokens(b);
  if (da.size === 0 || db.size === 0) return false;
  for (const t of da) if (db.has(t)) return true;
  return false;
}
// Two spots are the same physical place if within ~0.3 mi (~480 m) of each other.
function sameSpot(a, b) {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return false;
  return haversineDistance(a.lat, a.lng, b.lat, b.lng) <= 0.3;
}

function truncate(text, n) {
  const t = (text || '').trim();
  return t.length > n ? t.slice(0, n).trim() + '…' : t;
}

export default function HauntedLocations() {
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [zipMode, setZipMode] = useState(false);
  const [zip, setZip] = useState('');
  const [originLabel, setOriginLabel] = useState('');
  const [expandedId, setExpandedId] = useState(null);
  const [expandedOverviews, setExpandedOverviews] = useState({});
  const [creatingId, setCreatingId] = useState(null);
  const [narratingId, setNarratingId] = useState(null);
  const [existingTour, setExistingTour] = useState(null);
  const [createAccessType, setCreateAccessType] = useState('exterior_interior');
  const navigate = useNavigate();
  const { narrate: rawNarrate, stop, isSpeaking, isGenerating } = useGhostVoice();
  const { gateManifestation, gateNarration, showUpgrade, setShowUpgrade, gateReason, setGateReason, user } = useEnergyGate();
  const { mode: narrationMode, setMode: setNarrationMode } = useNarrationMode(user);
  const canEnhance = canUseEnhanced(user);
  const { requestAccess: requestNarrationAccess, adGateElement: narrationAdGateEl } = useObserverNarrationGate(user);
  const { requestLocation, trackingOffDialog: hauntedTrackingOffDialog } = useLocationTrackingGate();

  // Gated narration wrapper — Device mode is free client-side TTS (Observer
  // watches a rewarded ad first); Enhanced mode checks energy before speaking.
  const narrate = async (text, opts = {}) => {
    // Same narration cleanup as the tour pages: a location overview is built
    // from stop history/paranormal text, which can carry source citations.
    const cleanText = stripUrlsForNarration(text);
    if (narrationMode === 'device') {
      if (!(await requestNarrationAccess())) return;
      rawNarrate(cleanText, { ...opts, useDeviceVoice: true });
      return;
    }
    if (isSpeaking || isGenerating) { rawNarrate(cleanText, opts); return; }
    if (!gateNarration(cleanText)) return;
    rawNarrate(cleanText, opts);
  };

  useEffect(() => {
    if (!isSpeaking && !isGenerating) setNarratingId(null);
  }, [isSpeaking, isGenerating]);

  const handleNarrate = (loc) => {
    if (narratingId === loc.id) { stop(); setNarratingId(null); }
    else { setNarratingId(loc.id); narrate(loc.overview || loc.name, { voice: 'storm' }); }
  };

  const buildLocations = async (lat, lon) => {
    // Server-side radius query: returns tours + stops within 32 mi in one
    // call. A 2-mi buffer over the 30-mi display cutoff ensures boundary stops
    // are never missing from a cluster, so results are identical to the old
    // full-table fetch — only the payload and client-side work shrink.
    const response = await base44.functions.invoke('nearby-tours', {
      lat, lng: lon, radiusMiles: 32, includeStops: true,
    });
    const allTours = response.data.tours || [];
    const stops = response.data.stops || [];
    const tours = allTours.filter(t => ['landmark', 'area', 'road_trip', 'ship', 'cold_spot'].includes(t.tour_category));
    const tourMap = {};
    tours.forEach(t => { tourMap[t.id] = t; });
    const byTour = {};
    stops.filter(s => s.latitude && s.longitude && s.stop_type !== 'parking').forEach(s => { (byTour[s.tour_id] ||= []).push(s); });

    // Precompute which tours are single-destination (dedicated tours for one landmark).
    const singleDest = {};
    tours.forEach(t => { singleDest[t.id] = isSingleDestination(byTour[t.id] || []); });

    // Find a dedicated (single-destination) tour already created for a stop location,
    // matched by name. When one exists, the individual location card is suppressed and
    // the dedicated tour is listed once instead (as a single "Go to Existing Tour" card).
    const findDedicated = (stopName, excludeTourId) => {
      for (const t of tours) {
        if (t.id === excludeTourId) continue;
        if (!singleDest[t.id]) continue;
        if (nameMatchesLocation(stopName, t.title)) return t.id;
      }
      return null;
    };

    const locations = [];
    const representedTours = new Set();

    // Multi-stop tours: list each landmark stop. If a dedicated tour exists for that
    // landmark (matched by name), the card says "Go to Existing Tour"; otherwise
    // "Create New Tour".
    for (const tid of Object.keys(byTour)) {
      const tour = tourMap[tid];
      if (!tour) continue;
      const ts = byTour[tid];
      if (singleDest[tid]) continue;
      if (tour.tour_category !== 'landmark') continue; // only landmark multi-stop tours show individual stops; all others shown as tour cards below

      clusterStops(ts, 0.15).forEach(cluster => {
        const rep = representative(cluster);
        const clat = cluster.reduce((a, s) => a + s.latitude, 0) / cluster.length;
        const clon = cluster.reduce((a, s) => a + s.longitude, 0) / cluster.length;
        const dist = haversineDistance(lat, lon, clat, clon);
        if (dist > 30) return;
        // A dedicated tour already exists for this landmark — suppress the individual
        // location card; the dedicated tour is listed separately below.
        if (findDedicated(rep.name, tour.id)) return;
        representedTours.add(tour.id);
        locations.push({
          id: `stop-${rep.id}`,
          kind: 'stop',
          tourCategory: 'landmark',
          name: rep.name,
          address: rep.address || '',
          lat: clat,
          lng: clon,
          dist,
          overview: [rep.historical_info, rep.paranormal_info].filter(Boolean).join('\n\n'),
          hours: rep.hours_of_operation || '',
          fee: rep.entry_fee || '',
          city: tour.city,
          createName: rep.name,
          createState: tour.state,
        });
      });
    }

    // Single-destination landmark tours AND area tours: one "Go to Existing
    // Tour" card each, unless a stop card already links to them (avoids
    // duplicate cards). Area tours are always shown as tour-level cards (not
    // individual stops) since they cover multiple properties in an area.
    for (const tid of Object.keys(byTour)) {
      const tour = tourMap[tid];
      if (!tour || representedTours.has(tour.id)) continue;
      if (!singleDest[tid] && tour.tour_category === 'landmark') continue;
      const ts = byTour[tid];
      const clat = ts.reduce((a, s) => a + s.latitude, 0) / ts.length;
      const clon = ts.reduce((a, s) => a + s.longitude, 0) / ts.length;
      const dist = haversineDistance(lat, lon, clat, clon);
      if (dist > 30) continue;
      representedTours.add(tour.id);
      locations.push({
        id: `tour-${tour.id}`,
        kind: 'tour',
        tourCategory: tour.tour_category,
        name: tour.title,
        address: ts[0].address || '',
        lat: clat,
        lng: clon,
        dist,
        overview: [tour.description, tour.introduction].filter(Boolean).join('\n\n'),
        hours: ts.map(s => s.hours_of_operation).filter(Boolean)[0] || '',
        fee: ts.map(s => s.entry_fee).filter(Boolean)[0] || '',
        city: tour.city,
        createName: tour.title,
        createState: tour.state,
        existingTourId: tour.id,
      });
    }

    // Tours with no geocoded stops: use start coords.
    for (const tour of tours) {
      if (representedTours.has(tour.id)) continue;
      if (!tour.start_latitude || !tour.start_longitude) continue;
      const dist = haversineDistance(lat, lon, tour.start_latitude, tour.start_longitude);
      if (dist > 30) continue;
      representedTours.add(tour.id);
      locations.push({
        id: `tour-${tour.id}`,
        kind: 'tour',
        tourCategory: tour.tour_category,
        name: tour.title,
        address: '',
        lat: tour.start_latitude,
        lng: tour.start_longitude,
        dist,
        overview: [tour.description, tour.introduction].filter(Boolean).join('\n\n'),
        hours: '',
        fee: '',
        city: tour.city,
        createName: tour.title,
        createState: tour.state,
        existingTourId: tour.id,
      });
    }

    locations.sort((a, b) => a.dist - b.dist);
    return locations;
    };

  // Fallback: when the local database has no saved tours/stops near the
  // searched point, discover real haunted locations via web search so the
  // feature works for any U.S. zip code (e.g. Las Vegas) instead of returning
  // an empty "no locations" result.
  const discoverLocations = async (lat, lon, label) => {
    if (!gateManifestation()) return [];
    const schema = {
      type: 'object',
      properties: {
        locations: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              type: { type: 'string' },
              address: { type: 'string' },
              city: { type: 'string' },
              state: { type: 'string' },
              latitude: { type: 'number' },
              longitude: { type: 'number' },
              overview: { type: 'string' },
              hours: { type: 'string' },
              fee: { type: 'string' },
            },
          },
        },
      },
    };
    const mapResults = (result) =>
      (result.locations || [])
        .filter((l) => l.latitude && l.longitude)
        .map((l, i) => {
          const typeMap = { cold_spot: 'cold_spot', property: 'landmark', area: 'area', road_trip: 'road_trip' };
          const cat = typeMap[l.type] || 'landmark';
          return {
            id: `discovered-${i}`,
            kind: 'discovered',
            tourCategory: cat,
            name: l.name,
            address: l.address || '',
            lat: l.latitude,
            lng: l.longitude,
            dist: haversineDistance(lat, lon, l.latitude, l.longitude),
            overview: l.overview || '',
            hours: l.hours || '',
            fee: l.fee || '',
            city: l.city || '',
            createName: l.name,
            createState: l.state || '',
            createCategory: cat,
          };
        })
        .filter((l) => l.dist <= 30)
        .sort((a, b) => a.dist - b.dist);

    try {
      // First attempt: full prompt with category quotas.
      const result = await paidGenerate({
        prompt: `Find real haunted locations and haunted areas within 30 miles of latitude ${lat}, longitude ${lon} (approximately ${label}). Return at least 10 results (up to 15 if the area is rich in haunted history). AREA TOURS ARE THE PRIMARY CATEGORY — you MUST include at least 3 area tours. An "area" is a city, town, or neighborhood known for MULTIPLE haunted locations within it (e.g. "Haunted Gettysburg", "Ghosts of Savannah", "Haunted New Orleans French Quarter") — these are walking/driving tours that visit several different haunted properties in one local area. Required minimum per category: at least 3 areas, at least 3 properties (single haunted properties with multiple stops/areas on the same site, like an asylum, hotel, or prison), at least 2 cold spots (single haunted locations with only 1-4 stops, like a single haunted house, bridge, or small cemetery), and at least 1 road trip (wider driving routes with stops 5+ miles apart). If you cannot find enough real locations in one category, fill the remaining slots with more area tours. For each result provide: name, type ("cold_spot", "property", "area", or "road_trip"), address (street address for properties/cold spots, or the city name for areas/road trips), city, state (full state name), latitude, longitude (real GPS coordinates — for areas/road trips use the center of the area), overview (2-3 sentences combining the history and documented paranormal activity), hours (hours of operation if restricted, otherwise an empty string), fee (admission cost if any, otherwise an empty string). Only include real, well-known locations with documented paranormal history. Use current web search results to verify each location exists and is accurate.`,
        add_context_from_internet: true,
        model: 'gemini_3_1_pro',
        response_json_schema: schema,
      });
      let mapped = mapResults(result);

      // Retry with a simpler volume-focused prompt if the first attempt was
      // too sparse — the LLM sometimes returns only 3-4 results when overloaded
      // with category quotas. The retry strips all quotas and just asks for
      // volume, which consistently produces more results. Only 1 credit total.
      if (mapped.length < 8) {
        const retry = await paidGenerate({
          prompt: `List as many real haunted locations as you can find within 30 miles of latitude ${lat}, longitude ${lon} (approximately ${label}). Return at least 12 haunted places — include haunted hotels, cemeteries, historic houses, bridges, battlefields, asylums, theaters, restaurants, bars, parks, and any other real places with documented ghost sightings or paranormal activity. For each: name, type ("cold_spot" for 1-4 stop single locations, "property" for multi-stop single properties, "area" for multi-location neighborhoods/cities, "road_trip" for wide driving routes), address, city, state (full name), latitude, longitude, overview (2-3 sentences of history + paranormal activity), hours (or empty string), fee (or empty string). Use web search to verify each location is real and the coordinates are accurate.`,
          add_context_from_internet: true,
          model: 'gemini_3_1_pro',
          response_json_schema: schema,
        });
        const retryMapped = mapResults(retry);
        // Use whichever attempt returned more results.
        if (retryMapped.length > mapped.length) mapped = retryMapped;
      }

      // Area tour booster: this is primarily a walking tour app, so if the
      // LLM under-delivered on Area tours, make a targeted call for more.
      // Still only 1 manifestation credit total for the whole discovery.
      const areaCount = mapped.filter(l => l.tourCategory === 'area').length;
      if (areaCount < 4) {
        try {
          const areaResult = await paidGenerate({
            prompt: `Find real haunted AREA TOURS within 30 miles of latitude ${lat}, longitude ${lon} (approximately ${label}). An "area" tour is a walking or driving tour that visits SEVERAL DIFFERENT haunted properties in one city, town, or neighborhood — e.g. "Haunted Gettysburg", "Ghosts of Savannah", "Haunted French Quarter", "Spooks of Sleepy Hollow". Each area tour should be in a DIFFERENT city or town within the 30-mile radius. Return at least 5 different area tours. For each: name (a creative haunted tour name for that area), type ("area"), address (the city/town name), city, state (full name), latitude, longitude (center of the city/town), overview (2-3 sentences about the area's haunted history and which properties are included), hours (or empty string), fee (or empty string). Use web search to verify each area is real and has documented paranormal history.`,
            add_context_from_internet: true,
            model: 'gemini_3_1_pro',
            response_json_schema: schema,
          });
          const areaMapped = mapResults(areaResult).filter(l => l.tourCategory === 'area');
          for (const a of areaMapped) {
            if (!mapped.some(m => sameName(a.name, m.name) || sameSpot(a, m))) {
              mapped.push(a);
            }
          }
          mapped.sort((a, b) => a.dist - b.dist);
        } catch (e) {}
      }

      return mapped;
    } catch (e) {
      return [];
    }
  };

  const runSearch = async (lat, lon, label) => {
    setError('');
    setSearching(true);
    setResults(null);
    try {
      // Always gather locally-saved tours/stops first (these show "Go to Existing Tour").
      const local = await buildLocations(lat, lon);
      // Also discover real haunted locations via web search so the list always
      // includes other nearby locations — not just tours already created.
      let discovered = await discoverLocations(lat, lon, label);
      // Filter out discovered locations that already have a local tour/stop card
      // (matched by name OR by overlapping coordinates) to avoid duplicates.
      discovered = discovered.filter(d => !local.some(l => sameName(d.name, l.name) || sameSpot(d, l)));
      // Also de-duplicate within the discovered list itself (same place, slightly
      // different name or coordinates returned by the web search).
      const seen = [];
      discovered = discovered.filter(d => {
        if (seen.some(s => sameName(d.name, s.name) || sameSpot(d, s))) return false;
        seen.push(d);
        return true;
      });
      // Merge local + discovered into ONE distance-sorted list.
      const locs = [...local, ...discovered].sort((a, b) => a.dist - b.dist);
      setOriginLabel(label);
      setResults(locs);
      if (locs.length === 0) setError('No haunted properties found within 30 miles. Try a different zip code, or use Nearby Tours to generate one.');
    } catch (e) {
      setError('Could not load locations. Please try again.');
    }
    setSearching(false);
  };

  const handleNearby = async () => {
    setError(''); setZipMode(false); setResults(null);
    // Use the shared Location Tracking gate so the AGES "Location Tracking is
    // Off" dialog is shown when the setting is disabled — same protection as
    // the Nearby page. Previously this used raw navigator.geolocation which
    // bypassed the setting entirely.
    const result = await requestLocation({ enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
    if (result.ok) {
      await runSearch(result.coords.lat, result.coords.lng, 'Your location');
    } else if (result.error === 'disabled') {
      // User declined to turn tracking back on — don't substitute a location
    } else if (result.error === 'denied') {
      setError('Location permission denied. Try Zip Code instead.');
    } else {
      setError('Could not determine your location. Try Zip Code instead.');
    }
  };

  const handleZip = async () => {
    setError('');
    const z = zip.trim();
    if (!/^\d{5}$/.test(z)) { setError('Enter a valid 5-digit U.S. zip code.'); return; }
    try {
      const resp = await fetch(`https://api.zippopotam.us/us/${z}`);
      if (!resp.ok) throw new Error('not found');
      const data = await resp.json();
      const place = data.places?.[0];
      if (!place) throw new Error('not found');
      await runSearch(parseFloat(place.latitude), parseFloat(place.longitude), `Zip ${z} — ${place['place name']}, ${place['state abbreviation']}`);
    } catch (e) {
      setError('Could not find that zip code. Please check and try again.');
    }
  };

  const handleCreateTour = async (loc) => {
    if (!gateManifestation()) return;
    setError('');
    setCreatingId(loc.id);
    const isProp = loc.tourCategory === 'cold_spot' || loc.tourCategory === 'landmark';
    const accessType = isProp ? createAccessType : undefined;
    try {
      const existing = await findExistingTour(loc.createName, loc.createState, loc.createCategory || 'landmark', accessType);
      if (existing) {
        setExistingTour(existing);
        setCreatingId(null);
        return;
      }
      const newTour = await generateLocationTour(
        loc.createName,
        loc.createState,
        loc.lat != null && loc.lng != null ? { lat: loc.lat, lng: loc.lng } : undefined,
        loc.createCategory || 'landmark',
        accessType
      );
      navigate(`/tour/${newTour.id}`);
    } catch (e) {
      console.error('Tour creation failed:', e);
      setError(e?.message ? `Failed to create tour: ${e.message}` : 'Failed to create tour. Please try again.');
    }
    setCreatingId(null);
  };

  return (
    <motion.div
      className="w-full max-w-sm px-6 mb-4"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.6 }}
    >
      <div className="rounded-xl border border-accent/30 bg-accent/5 overflow-hidden">
        <div className="p-3 flex items-center gap-2 border-b border-accent/20">
          <HauntedHouse className="w-4 h-4 text-accent" />
          <p className="font-heading text-xs font-semibold tracking-wide uppercase text-foreground">Haunted Explorations</p>
          <span className="ml-auto text-[9px] text-muted-foreground font-heading uppercase tracking-wider">Within 30 mi</span>
        </div>

        <div className="p-3 flex gap-2">
          <button
            onClick={handleNearby}
            disabled={searching}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-primary/15 border border-primary/40 text-primary font-heading text-xs uppercase tracking-wider hover:bg-primary/25 transition-colors disabled:opacity-50"
          >
            {searching && !zipMode ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Navigation className="w-3.5 h-3.5" />}
            Nearby
          </button>
          <button
            onClick={() => { setZipMode(v => !v); setError(''); }}
            disabled={searching}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-accent/15 border border-accent/40 text-accent-foreground font-heading text-xs uppercase tracking-wider hover:bg-accent/25 transition-colors disabled:opacity-50"
          >
            <Search className="w-3.5 h-3.5" />
            Zip Code
          </button>
        </div>

        {searching && (
          <div className="px-3 pb-2 flex justify-center">
            <BePatient />
          </div>
        )}

        <AnimatePresence>
          {zipMode && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <div className="px-3 pb-3 flex gap-2">
                <input
                  type="text"
                  value={zip}
                  onChange={e => setZip(e.target.value.replace(/\D/g, '').slice(0, 5))}
                  onKeyDown={e => { if (e.key === 'Enter') handleZip(); }}
                  placeholder="Enter 5-digit zip"
                  inputMode="numeric"
                  className="flex-1 px-3 py-2 rounded-lg bg-input border border-border text-base text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                  style={{ fontSize: '16px' }}
                />
                <button
                  onClick={handleZip}
                  disabled={searching}
                  className="px-3 py-2 rounded-lg bg-primary text-primary-foreground font-heading text-xs uppercase tracking-wider hover:bg-primary/80 transition-colors disabled:opacity-50 flex items-center gap-1"
                >
                  {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Go'}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {error && (
          <div className="px-3 pb-3">
            <p className="text-[11px] text-yellow-400/90 flex items-center gap-1.5"><X className="w-3 h-3" /> {error}</p>
          </div>
        )}

        {results && results.length > 0 && (
          <div className="px-3 pb-3">
            <p className="text-[10px] text-muted-foreground mb-2 font-heading uppercase tracking-wider">
              {results.length} exploration{results.length === 1 ? '' : 's'} — {originLabel}
            </p>
            <div className="mb-2">
              <NarrationToggle mode={narrationMode} setMode={setNarrationMode} canEnhance={canEnhance} className="!justify-center" label="Narration" onUpgradeRequest={() => { setGateReason('plan'); setShowUpgrade(true); }} />
            </div>
            <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {results.map((loc, i) => {
                const open = expandedId === loc.id;
                return (
                  <div key={loc.id} className="rounded-lg border border-border/40 bg-card/40 overflow-hidden">
                    <button
                      onClick={() => setExpandedId(open ? null : loc.id)}
                      className="w-full p-2.5 text-left"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-medium text-foreground leading-snug flex items-center gap-1">
                          {i + 1}. {loc.name}
                          <TourCategoryBadge category={loc.tourCategory || 'landmark'} />
                        </p>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="text-[10px] text-primary font-heading">{loc.dist.toFixed(1)} mi</span>
                          <ChevronDown className={`w-3.5 h-3.5 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
                        </div>
                      </div>
                      {loc.address && (
                        <p className="text-[10px] text-muted-foreground mt-1 flex items-start gap-1">
                          <MapPin className="w-3 h-3 mt-0.5 shrink-0" /> {loc.address}{loc.city ? ` · ${loc.city}` : ''}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1.5">
                        {loc.hours && (
                          <span className="text-[10px] text-amber-400/90 flex items-center gap-1">
                            <Clock className="w-3 h-3" /> {loc.hours}
                          </span>
                        )}
                        {loc.fee && (
                          <span className="text-[10px] text-green-400/90 flex items-center gap-1">
                            <DollarSign className="w-3 h-3" /> {loc.fee}
                          </span>
                        )}
                        {!loc.hours && !loc.fee && (
                          <span className="text-[10px] text-muted-foreground/70">Open access · Free</span>
                        )}
                      </div>
                    </button>

                    <AnimatePresence>
                      {open && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="overflow-hidden"
                        >
                          <div className="px-2.5 pb-2.5">
                            {loc.overview ? (() => {
                              const full = loc.overview.trim();
                              const cut = truncate(full, 500);
                              const isCut = cut !== full;
                              const isOpen = expandedOverviews[loc.id];
                              return (
                                <div className="text-[11px] text-foreground/70 leading-relaxed bg-background/40 rounded-md p-2 whitespace-pre-line">
                                  {isCut && !isOpen ? cut : full}
                                  {isCut && !isOpen && (
                                    <button
                                      onClick={(e) => { e.stopPropagation(); setExpandedOverviews(s => ({ ...s, [loc.id]: true })); }}
                                      className="text-primary hover:underline underline-offset-2 ml-1 font-heading"
                                    >
                                      Show more
                                    </button>
                                  )}
                                </div>
                              );
                            })() : (
                              <p className="text-[11px] text-muted-foreground italic p-2">No overview available.</p>
                            )}
                            {loc.overview && (
                              <button
                                onClick={(e) => { e.stopPropagation(); handleNarrate(loc); }}
                                className="mt-2 w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-secondary/60 border border-border/40 text-foreground font-heading text-[11px] uppercase tracking-wider hover:border-primary/40 hover:text-primary transition-colors"
                              >
                                {narratingId === loc.id && isGenerating ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : narratingId === loc.id ? (
                                  <Square className="w-3.5 h-3.5" />
                                ) : (
                                  <Volume2 className="w-3.5 h-3.5" />
                                )}
                                {narratingId === loc.id ? (isGenerating ? <BePatient /> : 'Stop Narration') : <>Narrate Summary <EnergyCostBadge type="narration" mode={narrationMode} text={loc.overview || loc.name} /></>}
                              </button>
                            )}
                            {loc.existingTourId ? (
                              <button
                                onClick={(e) => { e.stopPropagation(); navigate(`/tour/${loc.existingTourId}`); }}
                                className="mt-2 w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-accent text-accent-foreground font-heading text-[11px] uppercase tracking-wider hover:bg-accent/80 transition-colors"
                              >
                                <MapPin className="w-3.5 h-3.5" /> Go to Existing Tour
                              </button>
                            ) : (
                              <>
                                {(loc.tourCategory === 'cold_spot' || loc.tourCategory === 'landmark') && (
                                  <div className="mt-2 flex gap-2">
                                    <button
                                      onClick={(e) => { e.stopPropagation(); setCreateAccessType('exterior_interior'); }}
                                      className={`flex-1 py-1.5 rounded-lg text-[10px] font-heading uppercase tracking-wider border transition-colors ${createAccessType === 'exterior_interior' ? 'border-primary bg-primary/15 text-primary' : 'border-border/40 bg-card/40 text-muted-foreground'}`}
                                    >
                                      Ext + Int
                                    </button>
                                    <button
                                      onClick={(e) => { e.stopPropagation(); setCreateAccessType('exterior_only'); }}
                                      className={`flex-1 py-1.5 rounded-lg text-[10px] font-heading uppercase tracking-wider border transition-colors ${createAccessType === 'exterior_only' ? 'border-cyan-glow bg-cyan-glow/15 text-cyan-glow' : 'border-border/40 bg-card/40 text-muted-foreground'}`}
                                    >
                                      Exterior Only
                                    </button>
                                  </div>
                                )}
                                <button
                                  onClick={(e) => { e.stopPropagation(); handleCreateTour(loc); }}
                                  disabled={creatingId === loc.id}
                                  className="mt-2 w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-primary text-primary-foreground font-heading text-[11px] uppercase tracking-wider hover:bg-primary/80 transition-colors disabled:opacity-60"
                                >
                                  {creatingId === loc.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                                  {creatingId === loc.id ? `Creating ${loc.tourCategory === 'cold_spot' ? 'Cold Spot' : loc.tourCategory === 'area' ? 'Area' : loc.tourCategory === 'road_trip' ? 'Road Trip' : 'Property'}…` : `Create ${loc.tourCategory === 'cold_spot' ? 'Cold Spot' : loc.tourCategory === 'area' ? 'Area' : loc.tourCategory === 'road_trip' ? 'Road Trip' : 'Property'} Tour`}
                                </button>
                                {creatingId === loc.id && (
                                  <div className="mt-2 flex justify-center"><BePatient /></div>
                                )}
                              </>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
      <ExistingTourDialog tour={existingTour} onClose={() => setExistingTour(null)} />
      <UpgradePrompt show={showUpgrade} onClose={() => setShowUpgrade(false)} reason={gateReason} />
      {hauntedTrackingOffDialog}
      {narrationAdGateEl}
    </motion.div>
  );
}