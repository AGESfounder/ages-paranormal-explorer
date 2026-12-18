import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { MapPin, Clock, Volume2, VolumeX, Zap, Thermometer, Radio, Camera, ChevronLeft, ChevronRight, Ghost, Loader2, BookOpen, Navigation, Car, Info, DollarSign, ChevronDown, Crosshair, CheckCircle2, Plus, Image as ImageIcon, X } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import PageContainer from '../components/PageContainer';
import SectionHeader from '../components/SectionHeader';
import TourMap from '../components/TourMap';
import useGhostVoice from '../hooks/useGhostVoice';
import StopComments from '../components/StopComments';
import HighlightPeople from '../components/HighlightPeople';
import PersonStoryDialog from '../components/PersonStoryDialog';
import { base44 } from '@/api/base44Client';
import { callJson } from '@/lib/llmJson';
import { getOfflineStop, getOfflineTour } from '@/lib/offlineTours';
import { getOfflineAudio } from '@/lib/offlineAudio';
import BePatient from '@/components/BePatient';
import AdGate from '@/components/AdGate';
import { useEnergyGate, checkManifestationGate } from '@/hooks/useEnergyGate';
import { canGenerate } from '@/lib/access';
import UpgradePrompt from '@/components/UpgradePrompt';
import EnergyCostBadge from '@/components/EnergyCostBadge';
import { getNarrationLength, truncateText } from '@/lib/narrationLength';
import { useCondensedTexts } from '@/hooks/useCondensedTexts';
import { toast } from '@/components/ui/use-toast';
import { verifyStopLocation, placeStopLocation } from '@/lib/verifyStop';
import { parkingDisplay } from '@/lib/parkingLabel';
import StopVerificationPhoto from '@/components/StopVerificationPhoto';
import EvidenceMedia from '@/components/EvidenceMedia';
import { invalidateSignedMedia } from '@/hooks/useSignedMedia';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { stripConclusionOpeners, CONCLUSION_PHRASE_RULE, BRAND_RULE_STOP, STOP_CONTENT_VERSION, ADDRESS_RULE, needsPeopleLookup } from '@/lib/stopContent';
import { rewriteForStopFocus } from '@/lib/enrichStops';
import { stripUrlsForNarration } from '@/lib/urlText';
import NarrationToggle from '@/components/NarrationToggle';
import { useNarrationMode } from '@/hooks/useNarrationMode';
import { useObserverNarrationGate } from '@/hooks/useObserverNarrationGate';
import { canUseEnhanced } from '@/lib/narrationMode';
import LinkifiedText from '@/components/LinkifiedText';
import DeleteStopDialog from '@/components/DeleteStopDialog';
import { Trash2 } from 'lucide-react';
import { reverseGeocodeParking } from '@/lib/reverseGeocode';
import { addShuttleStop } from '@/lib/addShuttleStop';
import { haversineDistance, getWalkingLimit } from '@/lib/routeOptimizer';
import { changeParkingLocation } from '@/lib/parkingChange';
import ParkingChangeDialog from '@/components/ParkingChangeDialog';
import StoryPendingBadge from '@/components/StoryPendingBadge';
import StoryPendingNotice from '@/components/StoryPendingNotice';

const isThinContent = (s) => !s || s.trim().length < 600;

const suggestionIcons = {
  'EVP Session': Radio,
  'Spirit Box Session': Radio,
  'EMF Sweep': Zap,
  'Trigger Object Experiment': Ghost,
  'Temperature Monitoring': Thermometer,
  'Photography': Camera,
};

export default function StopDetail() {
  const { stopId } = useParams();
  const navigate = useNavigate();
  const [stop, setStop] = useState(null);
  const [allStops, setAllStops] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAccessInfo, setShowAccessInfo] = useState(false);
  const [people, setPeople] = useState([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [enrichStatus, setEnrichStatus] = useState(null); // null | { state, reason?, message? }
  const [selectedPerson, setSelectedPerson] = useState(null);
  const { isSpeaking, isGenerating, narrate: rawNarrate, stop: stopNarration } = useGhostVoice();
  const { gateNarration, showUpgrade, setShowUpgrade, gateReason, setGateReason, user, isPaid } = useEnergyGate();
  const { mode: narrationMode, setMode: setNarrationMode } = useNarrationMode(user);
  const canEnhance = canUseEnhanced(user);
  const { requestAccess: requestNarrationAccess, adGateElement: narrationAdGateEl } = useObserverNarrationGate(user);
  const isAdmin = user?.role === 'admin';
  const [verifying, setVerifying] = useState(false);
  const [showDeleteStop, setShowDeleteStop] = useState(false);
  const [deletingStop, setDeletingStop] = useState(false);
  const [addingShuttle, setAddingShuttle] = useState(false);
  const [showPhotoViewer, setShowPhotoViewer] = useState(false);
  const [tour, setTour] = useState(null);
  // A parking spot just marked or dragged, waiting on the lot's details: the
  // move and the re-ordered route land together when they're confirmed.
  const [parkingMove, setParkingMove] = useState(null);
  const [parkingSaving, setParkingSaving] = useState(false);

  // Gated narration wrapper — checks for pre-generated offline audio first,
  // then falls back to live TTS generation (which costs narration credits).
  const narrate = async (text, opts = {}) => {
    const cleanText = stripUrlsForNarration(text);
    // Device mode: free, client-side TTS — no server call, no energy cost,
    // no offline-audio intercept.
    if (narrationMode === 'device') {
      if (!(await requestNarrationAccess())) return;
      rawNarrate(cleanText, { ...opts, useDeviceVoice: true });
      return;
    }
    // Check for pre-generated offline audio FIRST — looks up the cache key
    // passed via opts.audioKey (e.g. "stop:${id}", "stop:${id}:history",
    // "stop:${id}:paranormal"). Falls through to live TTS if not cached.
    if (opts?.audioKey && stop?.tour_id) {
      const offlineUrl = await getOfflineAudio(stop.tour_id, opts.audioKey);
      if (offlineUrl) {
        rawNarrate(offlineUrl, { ...opts, preGenerated: true });
        return;
      }
    }
    if (isSpeaking || isGenerating) { rawNarrate(cleanText, opts); return; }
    // No cached audio — can't generate new TTS without network. Show a
    // clear message instead of the misleading "upgrade" prompt.
    if (!navigator.onLine) {
      toast({ title: 'Offline — no narration cached', description: 'Narration for this stop wasn\'t downloaded. Reconnect to generate it, or download the tour with narration for offline use.', variant: 'destructive' });
      return;
    }
    if (!gateNarration(cleanText)) return;
    rawNarrate(cleanText, opts);
  };

  const [narrationLength, setNarrationLength] = useState(getNarrationLength());
  const condensed = useCondensedTexts({
    narration_text: stop?.narration_text,
    paranormal_info: stop?.paranormal_info,
    historical_info: stop?.historical_info,
  }, narrationLength);
  const displayNarrationText = condensed.narration_text || truncateText(stop?.narration_text, narrationLength);
  const displayParanormalInfo = condensed.paranormal_info || truncateText(stop?.paranormal_info, narrationLength);
  const displayHistoricalInfo = condensed.historical_info || truncateText(stop?.historical_info, narrationLength);

  // Lazily enrich a stop the first time it is viewed. Tour creation stores only
  // lightweight summaries, so the full rich historical/paranormal detail and
  // notable people are generated here per-stop (small, reliable calls) and
  // persisted. Stops that already have rich content only get people filled in.
  const ensureRichContent = async (currentStop, tourContext = {}) => {
    // Only a tier allowed to run AI fills a stop in. Everyone else reads the
    // stop as it stands, with no request made on their behalf.
    if (!canGenerate(user)) return;
    const needsFull = isThinContent(currentStop.historical_info) || isThinContent(currentStop.paranormal_info);
    // A complete stop whose people are already saved (or whose people lookup is
    // out of strikes) needs nothing, so it is never gated and shows no notice.
    if (!needsFull && !needsPeopleLookup(currentStop)) return;
    const gate = await checkManifestationGate();
    if (!gate.allowed) {
      setEnrichStatus({
        state: 'blocked',
        reason: gate.reason,
        message: gate.message || (
          gate.reason === 'energy'
            ? 'Out of manifestation energy — detailed content could not be generated.'
            : gate.reason === 'network'
              ? 'Could not verify access. Check your connection and reopen this stop.'
              : gate.reason === 'auth'
                ? 'Sign in to generate detailed stop content.'
                : 'Detailed stop generation requires a paid plan.'
        ),
      });
      // Opening a stop is not a request to generate: report the state, never a
      // modal. The status block carries the route to the upgrade prompt.
      return;
    }
    setPeopleLoading(true);
    setEnrichStatus({ state: 'loading', message: 'Generating detailed stop content…' });
    try {
      let updates = {};
      let generatedPeople = [];
      if (needsFull) {
        const isSingleSite = tourContext.category === 'landmark' || tourContext.category === 'ship' || tourContext.category === 'cold_spot';
        const tourIntroText = tourContext.introduction
          ? `\nTOUR INTRODUCTION (already covers the general property history — DO NOT repeat this information in this stop):\n${tourContext.introduction.slice(0, 1500)}\n`
          : '';
        const siblingText = tourContext.siblingStopNames && tourContext.siblingStopNames.length > 0
          ? `\nOTHER STOPS ON THIS TOUR (for context — this stop is one of several areas within the same location; focus on THIS stop, do not repeat their content):\n${tourContext.siblingStopNames.map(n => `- ${n}`).join('\n')}\n`
          : '';
        const stopFocusRule = isSingleSite
          ? `\nSTOP-FOCUS RULE — FOLLOW EXACTLY (CRITICAL — THE MOST IMPORTANT RULE IN THIS PROMPT):
This is a single-property tour where all stops are rooms, areas, or sections within ONE location ("${tourContext.title || ''}"). The general property history — construction date, founder's name, the building's overall significance, Civil War context, the property's timeline — was already covered in the tour introduction above. DO NOT repeat ANY of it here. Every paragraph must be about THIS specific stop, not the building as a whole.

FIRST SENTENCE RULE: Your very first sentence MUST be about THIS specific stop ("${currentStop.name}"), not the property. Do NOT begin with the property name, construction date, founder, or address.
BAD first sentences (NEVER WRITE THESE): "The [Property Name] was constructed in [year]...", "Originally built by [Founder]...", "The [Property], established in [year]...", "The [Property], located at [address], was originally...", "The [Property] stands as a testament to..."
GOOD first sentences: "This room served as...", "Within these walls...", "This area was used for...", "The [stop name] witnessed...", "This specific corridor held..."

Focus EXCLUSIVELY on what is unique to THIS specific stop — the specific room, area, or section named "${currentStop.name}". What happened HERE, in this room? Who occupied THIS specific space? What was THIS area used for? What paranormal activity occurs in THIS exact spot? If a sentence is about the property in general (not this specific room/area), DELETE it.

SELF-CHECK before returning: Re-read your historical_info. If any sentence could be moved to a different stop on this tour unchanged (because it's about the general property, not this specific room), DELETE that sentence and replace it with something specific to THIS stop. If any sentence starts with the property name or construction date, DELETE it and start with something about THIS stop.
`
          : '';
        const singleSiteHistRule = ' — events that occurred in this specific room/area/section, not the property as a whole. Who used THIS room? What was THIS area for? What specific events happened HERE';
        const multiSiteHistRule = " — construction dates and architecture, major historical events that occurred there, notable figures who lived/worked/visited/died there, scandals/murders/tragedies, and the area's significance over time";
        const histRule = isSingleSite ? singleSiteHistRule : multiSiteHistRule;
        const paraRuleSuffix = isSingleSite ? ' — all SPECIFIC TO THIS STOP, not the property in general' : '';
        const prompt = `Generate rich, detailed content for a single paranormal investigation stop.

Tour: ${tourContext.title || ''}
Stop name: ${currentStop.name}
Address: ${currentStop.address || ''}
Existing notes: ${(currentStop.historical_info || '')} ${(currentStop.paranormal_info || '')}${tourIntroText}${siblingText}${stopFocusRule}
This is a stop on a paranormal tour — do NOT include any conclusion, wrap-up, or ending statements. The tour has a dedicated Conclusion field for all closing remarks.

Produce a JSON object with:
- historical_info: 3-4 DETAILED paragraphs covering the history SPECIFIC TO THIS STOP${histRule}. Include specific dates, full names, and documented events. Do not merely mention people — explain who they were, what happened to them, and why it matters. Every paragraph must be about THIS stop, not the property as a whole.
- paranormal_info: 3-4 DETAILED paragraphs covering specific ghost sightings (with dates and eyewitness names when known), EVP recordings and their content, apparition descriptions (clothing, behavior, exact location), shadow figures, cold spots, poltergeist activity, residual vs intelligent hauntings, and local folklore${paraRuleSuffix}. Include investigator testimonies and well-known paranormal events. Tell full ghost stories, not just names. Every paragraph must be about paranormal activity in THIS specific stop, not the property in general.
- people: array of { name, story }. Include EVERY notable person mentioned in historical_info or paranormal_info. "name" MUST appear verbatim (same spelling/casing) in the text so it can be highlighted. "story": 4-6 detailed sentences — who they were, their role, fate (how they died if relevant), and their paranormal connection (sightings, apparitions, EVPs, phenomena).
${BRAND_RULE_STOP}${CONCLUSION_PHRASE_RULE}${ADDRESS_RULE}
Use real history and paranormal lore for this location. Output ONLY a valid JSON object. No markdown fences, no commentary.`;
        let data = null;
        try { data = await callJson(prompt, { useWeb: true }); } catch (e) { console.error('Enrich (web) failed:', e); }
        if (!data) { try { data = await callJson(prompt, { useWeb: false }); } catch (e) { console.error('Enrich (no-web) failed:', e); } }
        if (data) {
          // Second-pass rewrite for single-site tours: remove general property
          // history and keep only stop-specific content.
          const rewritten = await rewriteForStopFocus(currentStop, data, tourContext);
          if (rewritten.historical_info) updates.historical_info = stripConclusionOpeners(rewritten.historical_info, false);
          if (rewritten.paranormal_info) updates.paranormal_info = stripConclusionOpeners(rewritten.paranormal_info, false);
          generatedPeople = (data.people || []).filter(p => p.name && p.story);
          if (generatedPeople.length) updates.people = generatedPeople;
        }
      } else {
        const prompt = `For the paranormal tour stop "${currentStop.name}", identify EVERY notable person mentioned in the historical and paranormal information. For each person, write a detailed account (4-6 sentences) of who they were, their role, what happened to them (including how they died if relevant), and their paranormal connection — the ghost stories, sightings, apparitions, EVPs, and phenomena associated with them. Only include people actually mentioned in the text. Each person's "name" MUST match exactly how they appear in the text so it can be highlighted.

Stop name: ${currentStop.name}
Historical information: ${currentStop.historical_info || ''}
Paranormal information: ${currentStop.paranormal_info || ''}

Return JSON with a "people" array, each item { name, story }. Output ONLY valid JSON. No markdown fences.`;
        let data = null;
        try { data = await callJson(prompt, { useWeb: false }); } catch (e) { console.error('People extract failed:', e); }
        if (data) {
          generatedPeople = (data.people || []).filter(p => p.name && p.story);
          if (generatedPeople.length) updates.people = generatedPeople;
        }
        // Nobody found: count the strike, so a stop with no documented figures
        // stops being asked about after three openings.
        if (!generatedPeople.length) {
          updates.people_lookup_attempts = (currentStop.people_lookup_attempts || 0) + 1;
        }
      }
      if (Object.keys(updates).length) {
        try {
          await base44.entities.TourStop.update(currentStop.id, updates);
          try {
            const refreshed = await base44.entities.TourStop.filter({ id: currentStop.id });
            if (refreshed?.[0]) {
              setStop(refreshed[0]);
              setPeople(refreshed[0].people || generatedPeople);
            } else {
              setStop(prev => ({ ...prev, ...updates }));
              if (generatedPeople.length) setPeople(generatedPeople);
            }
          } catch {
            setStop(prev => ({ ...prev, ...updates }));
            if (generatedPeople.length) setPeople(generatedPeople);
          }
          setEnrichStatus({ state: 'ready' });
        } catch (e) {
          setStop(prev => ({ ...prev, ...updates }));
          if (generatedPeople.length) setPeople(generatedPeople);
          setEnrichStatus({
            state: 'error',
            message: 'Detailed content was generated but could not be saved. Check your connection and reopen this stop.',
          });
        }
      } else {
        setEnrichStatus({
          state: needsFull ? 'error' : 'ready',
          message: needsFull
            ? 'Detailed content could not be generated right now. Check your connection and try reopening this stop.'
            : undefined,
        });
      }
    } catch (e) {
      setEnrichStatus({
        state: 'error',
        message: e?.message || 'Detailed content generation failed. Check your connection and try again.',
      });
    }
    setPeopleLoading(false);
  };

  useEffect(() => {
    loadStop();
    return () => { /* hook handles its own cleanup */ };
  }, [stopId]);

  const loadStop = async () => {
    setLoading(true);
    setEnrichStatus(null);
    try {
      const results = await base44.entities.TourStop.filter({ id: stopId });
      if (results.length > 0) {
        const currentStop = results[0];
        setStop(currentStop);
        setPeople(currentStop.people || []);
        // Lock narration length to the download level for saved tours so
        // the display text matches the condensed text cached during download.
        const offlineTourData = getOfflineTour(currentStop.tour_id);
        if (offlineTourData?.tour?._offline_level && offlineTourData.tour._offline_level !== 'free') {
          setNarrationLength(offlineTourData.tour._offline_level);
        }
        const siblings = await base44.entities.TourStop.filter({ tour_id: currentStop.tour_id });
        const sortedSiblings = siblings.sort((a, b) => a.stop_number - b.stop_number);
        setAllStops(sortedSiblings);
        // Determine if this is the final tour stop (highest stop_number,
        // excluding parking) so conclusion phrases are allowed only here.
        const tourSiblings = sortedSiblings.filter(s => s.stop_type !== 'parking' && s.stop_type !== 'shuttle');
        const maxStopNum = tourSiblings.length > 0 ? Math.max(...tourSiblings.map(s => s.stop_number || 0)) : 0;
        const isFinalStop = currentStop.stop_type !== 'parking' && (currentStop.stop_number || 0) === maxStopNum && tourSiblings.length > 1;
        // Fetch tour data for enrichment context and last-visited tracking
        let tourData = null;
        try {
          const tours = await base44.entities.Tour.filter({ id: currentStop.tour_id });
          tourData = tours[0];
          setTour(tourData);
        } catch (e) {}
        // Determine if this is the first tour stop (for enrichment context)
        const minStopNum = tourSiblings.length > 0 ? Math.min(...tourSiblings.map(s => s.stop_number || 0)) : 0;
        const stopIsFirst = currentStop.stop_type !== 'parking' && currentStop.stop_type !== 'shuttle' && (currentStop.stop_number || 0) === minStopNum;
        // A thin stop fills in whether or not the tour is human-validated: a
        // short write-up is not approved content worth protecting, and leaving
        // validated tours unbuilt kept the flag on them forever. Complete stops
        // still return untouched inside ensureRichContent.
        if (currentStop.stop_type !== 'parking' && currentStop.stop_type !== 'shuttle' && (isThinContent(currentStop.historical_info) || isThinContent(currentStop.paranormal_info) || !currentStop.people || currentStop.people.length === 0)) {
          const siblingNames = tourSiblings.filter(s => s.id !== currentStop.id).map(s => s.name).filter(Boolean);
          ensureRichContent(currentStop, {
            title: tourData?.title,
            category: tourData?.tour_category,
            introduction: tourData?.introduction,
            siblingStopNames: siblingNames,
            isFirstStop: stopIsFirst,
          });
        }
        try {
          await base44.auth.updateMe({
            last_tour_id: currentStop.tour_id,
            last_stop_id: currentStop.id,
            last_stop_number: currentStop.stop_number,
            last_stop_name: currentStop.name,
            last_tour_title: tourData?.title || '',
          });
        } catch (e) {}
      }
    } catch (err) {
      const cached = getOfflineStop(stopId);
      if (cached) {
        setStop(cached.stop);
        setPeople(cached.stop.people || []);
        setAllStops((cached.allStops || []).sort((a, b) => a.stop_number - b.stop_number));
        // Lock narration length to the download level for saved tours
        if (cached.tour?._offline_level && cached.tour._offline_level !== 'free') {
          setNarrationLength(cached.tour._offline_level);
        }
      }
    }
    setLoading(false);
  };

  const currentIndex = allStops.findIndex(s => s.id === stopId);
  const prevStop = currentIndex > 0 ? allStops[currentIndex - 1] : null;
  const nextStop = currentIndex < allStops.length - 1 ? allStops[currentIndex + 1] : null;
  const isLastStop = currentIndex === allStops.length - 1 && allStops.length > 0;

  // Remove a stop that doesn't actually exist on the ground. Paid users and
  // admins can invoke this. Deletes the stop, renumbers the remaining tour
  // stops sequentially, strips premature conclusion phrases from the new
  // final stop, and marks the tour unverified so it re-enters validation.
  const handleDeleteStop = async () => {
    if (!stop || stop.stop_type === 'parking' || stop.stop_type === 'shuttle') return;
    setDeletingStop(true);
    try {
      const siblings = await base44.entities.TourStop.filter({ tour_id: stop.tour_id });
      const tourStops = siblings
        .filter(s => s.stop_type !== 'parking' && s.stop_type !== 'shuttle' && s.id !== stop.id)
        .sort((a, b) => (a.stop_number || 0) - (b.stop_number || 0));
      // Minimum-stop guard: cold_spot needs at least 1, others at least 2.
      const minStops = 1;
      if (tourStops.length < minStops) {
        toast({ title: 'Cannot Remove', description: 'A tour must keep at least one stop. Edit the tour instead.', variant: 'destructive' });
        setDeletingStop(false);
        return;
      }
      await base44.entities.TourStop.delete(stop.id);
      // Renumber remaining tour stops sequentially from 1.
      const renumber = tourStops.map((s, i) => ({ id: s.id, stop_number: i + 1 }));
      if (renumber.length) await base44.entities.TourStop.bulkUpdate(renumber);
      // If the deleted stop was the last one, the new last stop becomes final —
      // strip any premature conclusion phrases from it.
      if (isLastStop && tourStops.length > 0) {
        const newFinal = tourStops[renumber.length - 1];
        const cleanPara = stripConclusionOpeners(newFinal.paranormal_info, false);
        const cleanNarr = stripConclusionOpeners(newFinal.narration_text, false);
        if (cleanPara !== newFinal.paranormal_info || cleanNarr !== newFinal.narration_text) {
          await base44.entities.TourStop.update(newFinal.id, { paranormal_info: cleanPara, narration_text: cleanNarr });
        }
      }
      // Mark the tour unverified since stops changed.
      try { await base44.entities.Tour.update(stop.tour_id, { verified: false }); } catch (e) {}
      toast({ title: 'Stop Removed', description: 'The tour has been updated and marked for re-validation.' });
      navigate(`/tour/${stop.tour_id}`);
    } catch (e) {
      toast({ title: 'Remove Failed', description: e?.message || 'Please try again.', variant: 'destructive' });
    }
    setDeletingStop(false);
    setShowDeleteStop(false);
  };

  const openInMaps = () => {
    if (!stop?.latitude || !stop?.longitude) return;
    window.open(`https://www.google.com/maps/dir/?api=1&destination=${stop.latitude},${stop.longitude}`, '_blank');
  };

  // Auto-name parking when its location changes. Reverse-geocodes the new
  // coordinates to get a descriptive name (e.g., "Rodman Avenue Parking").
  const autoNameParking = async (lat, lon) => {
    if (stop?.stop_type !== 'parking' && stop?.stop_type !== 'shuttle') return;
    const newName = await reverseGeocodeParking(lat, lon);
    if (newName && newName !== stop.name) {
      try {
        await base44.entities.TourStop.update(stop.id, { name: newName });
        setStop(prev => ({ ...prev, name: newName }));
      } catch (e) {}
    }
  };

  // Paid users mark their current GPS position as the best vantage point.
  // Admins can also drag the map marker to set the exact location.
  const handleMarkVantagePoint = async (photoUri) => {
    if (!navigator.geolocation) {
      toast({ title: 'GPS Unavailable', description: 'Your device does not support GPS.', variant: 'destructive' });
      return;
    }
    setVerifying(true);
    // Dead-fix floor: if the GPS itself reports accuracy worse than 2 miles,
    // the phone fell back to cell-tower triangulation and the position is
    // meaningless — the distance measurement below can't be trusted. This
    // is the ONLY accuracy gate; the real guard is the distance-from-stop
    // check. (The old 30m cutoff blocked legit on-site users with a drifting
    // fix while doing nothing against a couch validator with a crisp fix.)
    const DEAD_FIX_M = 3219; // ~2 miles in meters
    // Couch guard: reject fixes more than 2 miles from the stop's marker.
    // For needs_placement stops (pink pins whose coordinates are a known-
    // wrong placeholder near parking), measure from the TOUR's start
    // coordinates instead — so a shuttle tour (park miles away, shuttle in)
    // doesn't fail a stop you're standing right next to. 2 miles blocks
    // Idaho→New York validation while giving on-site investigators generous
    // headroom, even on large properties with a poor GPS fix.
    const VALIDATION_RADIUS_MI = 2;
    let saved = false; // Prevent multiple saves — watchPosition fires repeatedly
    const reference = (stop.needs_placement && tour?.start_latitude != null)
      ? { lat: tour.start_latitude, lon: tour.start_longitude }
      : { lat: stop.latitude, lon: stop.longitude };
    const attempt = (pos) => {
      if (saved) return; // Already saved — ignore further GPS fixes
      const { latitude, longitude, accuracy } = pos.coords;
      if (accuracy != null && accuracy > DEAD_FIX_M) {
        navigator.geolocation.clearWatch(watchId);
        toast({
          title: 'GPS Too Weak',
          description: `Your phone only knows your position within ${Math.round(accuracy)}m — likely cell-tower fallback. Enable Precise Location (iOS) or High Accuracy mode (Android) and try again.`,
          variant: 'destructive',
        });
        setVerifying(false);
        return;
      }
      // Couch guard — distance from the stop's marker (or tour start for
      // needs_placement stops). Blocks remote validation while allowing
      // on-site placement with a poor-but-real GPS fix.
      const distMi = haversineDistance(reference.lat, reference.lon, latitude, longitude);
      if (distMi > VALIDATION_RADIUS_MI) {
        navigator.geolocation.clearWatch(watchId);
        toast({
          title: 'Too Far From Stop',
          description: `You're ${distMi.toFixed(1)} mi from this stop. Validate on-site to confirm its location.`,
          variant: 'destructive',
        });
        setVerifying(false);
        return;
      }
      // Got a real, on-site fix — save immediately and stop watching so we
      // don't fire multiple toasts from repeated GPS updates.
      saved = true;
      navigator.geolocation.clearWatch(watchId);
      // A new parking location is a tour-level change: the lot's details are
      // confirmed with it and the tour re-orders from the new spot, so the
      // spot is collected here instead of writing the coordinates on their own.
      if (stop.stop_type === 'parking') {
        setParkingMove({ lat: latitude, lng: longitude });
        setVerifying(false);
        return;
      }
      verifyStopLocation(stop.id, stop.tour_id, latitude, longitude, user?.id, photoUri)
        .then((result) => {
          // A new photo means the cached link still points at the previous one.
          if (photoUri) invalidateSignedMedia('stop_photo', stop.id);
          setStop(prev => ({ ...prev, latitude, longitude, user_verified: true, needs_placement: false, ...(photoUri ? { verification_photo_uri: photoUri, has_verification_photo: true, verification_photo_url: '' } : {}) }));
          autoNameParking(latitude, longitude);
          toast({
            title: 'Vantage Point Marked!',
            description: result.allVerified
              ? 'All stops validated — tour is now fully validated!'
              : 'Stop location validated. Keep going!',
          });
        })
        .catch((e) => {
          toast({ title: 'Verification Failed', description: e?.message || 'Please try again.', variant: 'destructive' });
        })
        .finally(() => setVerifying(false));
    };
    // Use watchPosition so a poor first fix is replaced by a better one
    // before we save — prevents stale cached positions from being stored.
    const watchId = navigator.geolocation.watchPosition(
      attempt,
      () => {
        toast({ title: 'Location Access Denied', description: 'Enable location permissions to mark this vantage point.', variant: 'destructive' });
        setVerifying(false);
        navigator.geolocation.clearWatch(watchId);
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
    // Stop watching after a reasonable window so it doesn't run forever
    setTimeout(() => navigator.geolocation.clearWatch(watchId), 20000);
  };

  // Confirm a parking move: the new coordinates, the lot's confirmed details
  // and the re-ordered route are written together (see lib/parkingChange).
  const confirmParkingMove = async (details) => {
    if (!parkingMove || !stop) return;
    if (!tour) {
      toast({ title: 'Parking Update Failed', description: 'This tour could not be loaded. Check your connection and try again.', variant: 'destructive' });
      return;
    }
    setParkingSaving(true);
    try {
      const result = await changeParkingLocation({
        tour,
        stops: allStops,
        parkingStopId: stop.id,
        latitude: parkingMove.lat,
        longitude: parkingMove.lng,
        details,
        userId: user?.id,
        walkingLimit: getWalkingLimit(tour),
      });
      setStop(prev => ({ ...prev, ...result.parking }));
      setTour(prev => (prev ? { ...prev, ...result.tourUpdates } : prev));
      const siblings = await base44.entities.TourStop.filter({ tour_id: stop.tour_id });
      setAllStops(siblings.sort((a, b) => (a.stop_number || 0) - (b.stop_number || 0)));
      setParkingMove(null);
      toast({
        title: 'Parking Updated',
        description: result.orderIsFinal
          ? 'The lot now matches this spot, with the validated tour order unchanged.'
          : 'The stops have been re-ordered from your new parking spot.',
      });
    } catch (e) {
      toast({ title: 'Parking Update Failed', description: e?.message || 'Please try again.', variant: 'destructive' });
    }
    setParkingSaving(false);
  };

  const handleMarkerDragEnd = async (stopId, latlng) => {
    if (stop?.stop_type === 'parking') {
      if (tour?.verified === true) {
        toast({
          title: 'Parking Spot Locked',
          description: 'This tour is fully validated, so its parking spot can no longer be moved.',
        });
        return;
      }
      setParkingMove({ lat: latlng.lat, lng: latlng.lng });
      return;
    }
    try {
      // Moving the pin only moves the pin — the stop is not validated until
      // someone stands there and presses the validate button.
      await placeStopLocation(stopId, stop.tour_id, latlng.lat, latlng.lng);
      setStop(prev => ({ ...prev, latitude: latlng.lat, longitude: latlng.lng, needs_placement: false, geocoded: true }));
      autoNameParking(latlng.lat, latlng.lng);
      toast({
        title: 'Position Saved',
        description: 'Not validated yet — tap Mark Vantage Point when you are standing there.',
      });
    } catch (e) {
      toast({ title: 'Save Failed', description: e?.message || 'Please try again.', variant: 'destructive' });
    }
  };

  // Add a shuttle drop-off stop to this tour. Only available from the parking
  // screen (rare use case — most tours don't need a shuttle). Searches the web
  // for a shuttle drop-off point near the tour's parking area.
  const handleAddShuttle = async () => {
    if (addingShuttle) return;
    setAddingShuttle(true);
    try {
      const tours = await base44.entities.Tour.filter({ id: stop.tour_id });
      if (!tours.length) { toast({ title: 'Tour not found', variant: 'destructive' }); return; }
      const result = await addShuttleStop(tours[0]);
      if (!result.added) {
        toast({ title: 'Could not add shuttle', description: result.reason === 'exists' ? 'A shuttle drop-off already exists.' : 'Could not find a shuttle drop-off location.', variant: 'destructive' });
        return;
      }
      // Reload siblings to include the new shuttle stop
      const siblings = await base44.entities.TourStop.filter({ tour_id: stop.tour_id });
      setAllStops(siblings.sort((a, b) => (a.stop_number || 0) - (b.stop_number || 0)));
      toast({ title: 'Shuttle Drop-Off Added', description: 'A shuttle stop has been added to this tour.' });
    } catch (e) {
      toast({ title: 'Failed to add shuttle', description: e?.message || 'Please try again.', variant: 'destructive' });
    }
    setAddingShuttle(false);
  };

  // Add or replace the reference photo on an already-verified stop. Verified
  // stops don't need GPS re-validation — just persist the new private photo URI.
  const handleAddPhoto = async (photoUri) => {
    try {
      // Stamp the uploader separately from the stop's validator: a photo added by
      // another investigator is theirs, and must survive the validator leaving.
      await base44.entities.TourStop.update(stop.id, { verification_photo_uri: photoUri, has_verification_photo: true, verification_photo_by_id: user?.id, verification_photo_url: '' });
      invalidateSignedMedia('stop_photo', stop.id);
      setStop(prev => ({ ...prev, verification_photo_uri: photoUri, has_verification_photo: true, verification_photo_url: '' }));
      toast({ title: 'Photo Added', description: 'The stop photo has been updated.' });
    } catch (e) {
      toast({ title: 'Update Failed', description: e?.message || 'Please try again.', variant: 'destructive' });
    }
  };

  if (loading || !stop) {
    return (
      <PageContainer>
        <SectionHeader title="Loading Stop" showBack />
        <div className="flex items-center justify-center h-[60vh]">
          <Loader2 className="w-8 h-8 text-primary animate-spin" />
        </div>
      </PageContainer>
    );
  }

  if (stop.stop_type === 'parking' || stop.stop_type === 'shuttle') {
    const isShuttle = stop.stop_type === 'shuttle';
    const lot = parkingDisplay(stop);
    // A fully validated tour's lot is fixed — its route was validated around
    // that spot — so the pin, and the button that would re-place it, are locked.
    const parkingPinLocked = !isShuttle && tour?.verified === true;
    const handleParkingDetailChange = async (field, value) => {
      try {
        await base44.entities.TourStop.update(stop.id, { [field]: value });
        setStop(prev => ({ ...prev, [field]: value }));
      } catch (e) {
        toast({ title: 'Update failed', variant: 'destructive' });
      }
    };

    return (
      <PageContainer>
        <SectionHeader
          title="Parking"
          subtitle={lot.name}
          showBack
          onBack={() => navigate(`/tour/${stop.tour_id}`)}
        />
        <div className="px-4 pb-28 space-y-4 pt-3">
          <div className={`p-4 rounded-xl border space-y-3 ${isShuttle ? 'border-green-500/20 bg-green-500/5' : 'border-amber-500/20 bg-amber-500/5'}`}>
            <div className="flex items-center gap-2">
              <div className={`flex items-center justify-center w-8 h-8 rounded-lg border shrink-0 ${isShuttle ? 'bg-green-500/20 border-green-500/40' : 'bg-amber-500/20 border-amber-500/40'}`}>
                <span className={`font-heading text-base font-bold ${isShuttle ? 'text-green-400' : 'text-amber-400'}`}>{isShuttle ? 'S' : 'P'}</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className={`text-[10px] font-heading uppercase tracking-wider ${isShuttle ? 'text-green-400' : 'text-amber-400'}`}>{isShuttle ? 'Shuttle Drop-Off' : 'Parking Area'}</p>
                <p className="text-sm text-foreground truncate">{lot.name}</p>
              </div>
              {stop.user_verified && <CheckCircle2 className="w-4 h-4 text-green-400 shrink-0" />}
            </div>
            {lot.address && (
              <p className="text-xs text-muted-foreground flex items-center gap-1">
                <MapPin className="w-3 h-3 shrink-0" /> {lot.address}
              </p>
            )}
            {!isShuttle && lot.unplaced && (
              <p className="text-xs text-amber-300 flex items-center gap-1">
                <MapPin className="w-3 h-3 shrink-0" /> No confirmed lot yet — long press the pin on the tour map to place it.
              </p>
            )}
          </div>

          <div className="p-4 rounded-xl border border-border/40 bg-card/40 space-y-3">
            <div>
              <p className="text-[10px] font-heading uppercase tracking-wider text-muted-foreground mb-1.5">{isShuttle ? 'Shuttle Name' : 'Parking Name'}</p>
              <Input
                value={stop.name || ''}
                onChange={(e) => handleParkingDetailChange('name', e.target.value)}
                placeholder="e.g., Burnside Bridge Parking"
                className="w-full"
              />
            </div>
            <div>
              <p className="text-[10px] font-heading uppercase tracking-wider text-muted-foreground mb-1.5">{isShuttle ? 'Shuttle Type' : 'Parking Type'}</p>
              <Select
                value={stop.parking_type || ''}
                onValueChange={(val) => handleParkingDetailChange('parking_type', val)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder={isShuttle ? "Select shuttle type" : "Select parking type"} />
                </SelectTrigger>
                <SelectContent>
                  {isShuttle ? (
                    <>
                      <SelectItem value="shuttle_free">Free Shuttle</SelectItem>
                      <SelectItem value="shuttle_paid">Paid Shuttle</SelectItem>
                    </>
                  ) : (
                    <>
                      <SelectItem value="street">Street Parking</SelectItem>
                      <SelectItem value="parking_lot">Parking Lot</SelectItem>
                      <SelectItem value="parking_garage">Parking Garage</SelectItem>
                    </>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div>
              <p className="text-[10px] font-heading uppercase tracking-wider text-muted-foreground mb-1.5">{isShuttle ? 'Shuttle Cost' : 'Parking Cost'}</p>
              <Input
                value={stop.parking_cost || ''}
                onChange={(e) => handleParkingDetailChange('parking_cost', e.target.value)}
                placeholder="e.g., Free, Metered ($1.50/hr), $5 flat rate"
                className="w-full"
              />
            </div>
          </div>

          {isPaid && !stop.user_verified && !parkingPinLocked && (
            <div className="p-3 rounded-xl border border-primary/30 bg-primary/5">
              <button
                onClick={() => handleMarkVantagePoint()}
                disabled={verifying}
                className="w-full flex flex-col items-center gap-1 py-3 rounded-lg bg-primary/15 border border-primary/40 text-primary font-heading text-sm uppercase tracking-wider hover:bg-primary/25 transition-colors disabled:opacity-60"
              >
                {verifying ? (
                  <><Loader2 className="w-5 h-5 animate-spin" /> <span>Getting GPS Location...</span></>
                ) : (
                  <><Crosshair className="w-5 h-5" /> <span>{isShuttle ? 'Mark Shuttle Drop-Off' : 'Mark Best Parking Spot'}</span></>
                )}
              </button>
              <p className="text-[10px] text-muted-foreground text-center mt-1.5">
                {verifying ? 'Locking onto your GPS signal...' : 'Stand at the parking spot, then tap to confirm its location'}
              </p>
            </div>
          )}
          {stop.user_verified && (
            <div className="flex items-center gap-2 p-3 rounded-xl border border-green-500/30 bg-green-500/5">
              <CheckCircle2 className="w-4 h-4 text-green-400 shrink-0" />
              <div>
                <p className="text-xs font-heading uppercase tracking-wider text-green-400">{isShuttle ? 'Shuttle Spot Validated' : 'Parking Spot Validated'}</p>
                <p className="text-[10px] text-muted-foreground">A visitor confirmed this {isShuttle ? 'shuttle drop-off' : 'parking'} location</p>
              </div>
            </div>
          )}

          {stop.latitude && stop.longitude && (
            <TourMap stops={[stop]} height="h-52" draggable={isAdmin && !parkingPinLocked} onMarkerDragEnd={handleMarkerDragEnd} />
          )}
          {isAdmin && (
            <p className="text-[10px] text-amber-400/70 text-center">
              {parkingPinLocked ? 'This tour is fully validated — its parking spot is locked' : 'Admin: drag the map marker to adjust the exact location'}
            </p>
          )}

          <button onClick={openInMaps} className={`flex items-center justify-center gap-2 w-full py-3 rounded-lg border text-sm font-heading uppercase tracking-wider transition-colors ${isShuttle ? 'bg-green-500/10 border-green-500/30 text-green-400 hover:bg-green-500/20' : 'bg-amber-500/10 border-amber-500/30 text-amber-400 hover:bg-amber-500/20'}`}>
            <Navigation className="w-4 h-4" /> {isShuttle ? 'Navigate to Shuttle Drop-Off' : 'Navigate to Parking'}
          </button>

          {!isShuttle && !allStops.some(s => s.stop_type === 'shuttle') && (isAdmin || isPaid) && (
            <button
              onClick={handleAddShuttle}
              disabled={addingShuttle}
              className="w-full flex items-center justify-center gap-2 p-3 rounded-lg border border-green-500/30 bg-green-500/5 text-green-400 text-xs font-heading uppercase tracking-wider hover:bg-green-500/10 transition-colors disabled:opacity-50"
            >
              {addingShuttle ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Searching for shuttle drop-off…</> : <><Plus className="w-3.5 h-3.5" /> Add Shuttle Drop-Off</>}
            </button>
          )}

          <div className="flex items-center gap-2">
            <button onClick={() => prevStop && navigate(`/stop/${prevStop.id}`)} disabled={!prevStop} className="flex-1 flex items-center justify-center gap-2 p-3 rounded-lg border border-border/40 bg-card/30 text-sm font-heading uppercase tracking-wider disabled:opacity-30 hover:border-primary/30 transition-colors">
              <ChevronLeft className="w-4 h-4" /> Previous
            </button>
            <button onClick={() => nextStop && navigate(`/stop/${nextStop.id}`)} disabled={!nextStop} className="flex-1 flex items-center justify-center gap-2 p-3 rounded-lg border border-primary/30 bg-primary/10 text-primary text-sm font-heading uppercase tracking-wider hover:bg-primary/20 transition-colors disabled:opacity-30">
              Next <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
        <ParkingChangeDialog
          open={!!parkingMove}
          parking={stop}
          onConfirm={confirmParkingMove}
          onCancel={() => setParkingMove(null)}
          saving={parkingSaving}
        />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <SectionHeader
        title={`Stop ${stop.stop_number}`}
        subtitle={stop.name}
        badge={<StoryPendingBadge stop={stop} />}
        showBack
        onBack={() => navigate(`/tour/${stop.tour_id}`)}
        rightAction={
          <button onClick={() => narrate(displayNarrationText || displayParanormalInfo, { audioKey: displayNarrationText ? `stop:${stop.id}` : `stop:${stop.id}:paranormal` })} className="p-2 rounded-lg bg-primary/10 border border-primary/30 text-primary hover:bg-primary/20 transition-colors">
            {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : isSpeaking ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        }
      />

      <div className="px-4 pb-28 space-y-4 pt-3">
        <div className="p-4 rounded-xl border border-border/40 bg-card/40">
          <h2 className="font-heading text-lg font-bold text-foreground mb-2">{stop.name}</h2>
          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            {stop.address && <span className="flex items-center gap-1"><MapPin className="w-3 h-3" /> {stop.address}</span>}
            <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> {stop.estimated_investigation_time}</span>
            {stop.construction_date && <span className="flex items-center gap-1">Est. {stop.construction_date}</span>}
            {stop.travel_method === 'driving' && <span className="flex items-center gap-1 text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded"><Car className="w-3 h-3" /> Driving Stop</span>}
          </div>
          <div className="mt-3">
            <NarrationToggle mode={narrationMode} setMode={setNarrationMode} canEnhance={canEnhance} onUpgradeRequest={() => { setGateReason('plan'); setShowUpgrade(true); }} />
          </div>
          {(stop.hours_of_operation || stop.entry_fee) && (
            <div className="mt-2">
              <button onClick={() => setShowAccessInfo(!showAccessInfo)} className="w-full flex items-center justify-between p-2 rounded-lg bg-amber-500/5 border border-amber-500/15 hover:border-amber-500/30 transition-colors">
                <div className="flex items-center gap-2">
                  {stop.entry_fee ? <DollarSign className="w-3.5 h-3.5 text-green-400" /> : <Info className="w-3.5 h-3.5 text-amber-400" />}
                  <span className="text-[10px] font-heading uppercase tracking-wider text-amber-400">Access Info</span>
                </div>
                <ChevronDown className={`w-3.5 h-3.5 text-amber-400 transition-transform ${showAccessInfo ? 'rotate-180' : ''}`} />
              </button>
              {showAccessInfo && (
                <div className="mt-1 p-3 rounded-lg bg-amber-500/5 border border-amber-500/10 space-y-2">
                  {stop.hours_of_operation && (
                    <div>
                      <p className="text-[10px] font-heading uppercase tracking-wider text-amber-400 mb-0.5">Hours of Operation</p>
                      <p className="text-xs text-foreground/70">{stop.hours_of_operation}</p>
                    </div>
                  )}
                  {stop.entry_fee && (
                    <div>
                      <p className="text-[10px] font-heading uppercase tracking-wider text-green-400 mb-0.5">Entry Fee</p>
                      <p className="text-xs text-foreground/70">{stop.entry_fee}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {stop.famous_people && <p className="text-xs text-primary/80 mt-2">Notable: {stop.famous_people}</p>}
          <button onClick={openInMaps} className="mt-3 flex items-center gap-2 px-3 py-2 rounded-lg bg-primary/10 border border-primary/30 text-primary text-xs font-heading uppercase tracking-wider hover:bg-primary/20 transition-colors w-full justify-center">
            <Navigation className="w-3.5 h-3.5" /> Navigate to This Stop
          </button>
        </div>

        {stop.needs_placement && (
          <div className="flex items-center gap-2 p-3 rounded-xl border border-pink-500/30 bg-pink-500/5">
            <MapPin className="w-4 h-4 text-pink-400 shrink-0" />
            <div>
              <p className="text-xs font-heading uppercase tracking-wider text-pink-400">Needs Placement</p>
              <p className="text-[10px] text-muted-foreground">This stop's location hasn't been verified. Mark the vantage point or drag the marker to place it.</p>
            </div>
          </div>
        )}

        {(isPaid || isAdmin) && (
          <div className="p-3 rounded-xl border border-primary/30 bg-primary/5">
            <StopVerificationPhoto
              stop={stop}
              disabled={verifying}
              isAdmin={isAdmin}
              onValidateWithPhoto={handleMarkVantagePoint}
              onValidateOnly={handleMarkVantagePoint}
              onPhotoAdded={handleAddPhoto}
            />
          </div>
        )}
        {stop.user_verified && (
          <div className="flex items-center gap-2 p-3 rounded-xl border border-green-500/30 bg-green-500/5">
            <CheckCircle2 className="w-4 h-4 text-green-400 shrink-0" />
            <div>
              <p className="text-xs font-heading uppercase tracking-wider text-green-400">Location Validated</p>
              <p className="text-[10px] text-muted-foreground">A visitor confirmed this vantage point</p>
            </div>
          </div>
        )}
        {(isPaid || isAdmin) && (
          <button
            onClick={() => setShowDeleteStop(true)}
            className="w-full flex items-center justify-center gap-2 p-3 rounded-xl border border-destructive/30 bg-destructive/5 text-destructive text-xs font-heading uppercase tracking-wider hover:bg-destructive/15 transition-colors"
          >
            <Trash2 className="w-4 h-4" /> Stop Doesn’t Exist — Remove from Tour
          </button>
        )}
        {stop.latitude && stop.longitude && (
          <TourMap stops={[stop]} highlightedStopId={stop.id} height="h-52" draggable={isAdmin} onMarkerDragEnd={handleMarkerDragEnd} />
        )}
        {isAdmin && (
          <p className="text-[10px] text-amber-400/70 text-center">Admin: drag the map marker to adjust the exact location</p>
        )}

        {enrichStatus?.state === 'blocked' && (
          <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 space-y-2">
            <p className="text-xs text-amber-200">{enrichStatus.message}</p>
            {(enrichStatus.reason === 'plan' || enrichStatus.reason === 'energy') && (
              <button
                type="button"
                onClick={() => { setGateReason(enrichStatus.reason); setShowUpgrade(true); }}
                className="text-[11px] font-heading uppercase tracking-wider text-primary underline-offset-2 hover:underline"
              >
                {enrichStatus.reason === 'energy' ? 'Get More Energy' : 'See Plans'}
              </button>
            )}
          </div>
        )}
        {enrichStatus?.state === 'error' && (
          <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/10">
            <p className="text-xs text-red-300">{enrichStatus.message}</p>
          </div>
        )}
        {enrichStatus?.state === 'loading' && !peopleLoading && (
          <div className="p-3 rounded-xl border border-primary/20 bg-primary/5">
            <p className="text-[10px] text-muted-foreground italic animate-glow-pulse">Be Patient: {enrichStatus.message || 'Generating detailed stop content…'}</p>
          </div>
        )}

        {stop.narration_text && (
          <div className="relative rounded-lg border border-primary/20 overflow-hidden">
            {(stop.verification_photo_url || stop.has_verification_photo) && (
              <>
                <EvidenceMedia
                  kind="stop_photo"
                  recordId={stop.id}
                  legacyUrl={stop.verification_photo_url}
                  mediaType="photo"
                  lazy={false}
                  alt=""
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-b from-black/85 via-black/75 to-black/85" />
              </>
            )}
            <div className="relative p-3 bg-primary/5">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <Ghost className="w-4 h-4 text-primary" />
                  <span className="text-[10px] font-heading uppercase tracking-wider text-primary">Ghost Story</span>
                </div>
                <div className="flex items-center gap-2">
                  {(stop.verification_photo_url || stop.has_verification_photo) && (
                    <button onClick={() => setShowPhotoViewer(true)} className="flex items-center gap-1 px-2 py-1 rounded-full bg-black/40 border border-white/20 text-white/80 text-[10px] font-heading uppercase tracking-wider hover:bg-black/60 transition-colors">
                      <ImageIcon className="w-3 h-3" /> View Photo
                    </button>
                  )}
                  <button onClick={() => narrate(displayNarrationText, { audioKey: `stop:${stop.id}` })} className="flex items-center gap-1 px-2 py-1 rounded-full bg-primary/10 border border-primary/30 text-primary text-[10px] font-heading uppercase tracking-wider hover:bg-primary/20 transition-colors">
                    {isGenerating ? <><Loader2 className="w-3 h-3 animate-spin" /> <BePatient /></> : isSpeaking ? <><VolumeX className="w-3 h-3" /> Stop</> : <><Volume2 className="w-3 h-3" /> Play <EnergyCostBadge type="narration" mode={narrationMode} text={displayNarrationText} /></>}
                  </button>
                </div>
              </div>
              <p className="text-log text-xs text-foreground/70 leading-relaxed italic">"<LinkifiedText text={displayNarrationText} />"</p>
            </div>
          </div>
        )}

        <Tabs defaultValue="history" className="w-full">
          <TabsList className="w-full bg-card/50 border border-border/40">
            <TabsTrigger value="history" className="flex-1 text-xs font-heading uppercase tracking-wider data-[state=active]:bg-primary/10 data-[state=active]:text-primary">History</TabsTrigger>
            <TabsTrigger value="paranormal" className="flex-1 text-xs font-heading uppercase tracking-wider data-[state=active]:bg-primary/10 data-[state=active]:text-primary">Paranormal</TabsTrigger>
            <TabsTrigger value="investigate" className="flex-1 text-xs font-heading uppercase tracking-wider data-[state=active]:bg-primary/10 data-[state=active]:text-primary">Investigate</TabsTrigger>
          </TabsList>
          <TabsContent value="paranormal" className="mt-3">
            <AdGate stopNumber={stop.stop_number}>
              <div className="p-4 rounded-xl border border-border/40 bg-card/30">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-heading uppercase tracking-wider text-primary">Paranormal Findings</span>
                  <button onClick={() => narrate(displayParanormalInfo, { audioKey: `stop:${stop.id}:paranormal` })} className="flex items-center gap-1 px-2 py-1 rounded-full bg-primary/10 border border-primary/30 text-primary text-[10px] font-heading uppercase tracking-wider hover:bg-primary/20 transition-colors">
                    {isGenerating ? <><Loader2 className="w-3 h-3 animate-spin" /> <BePatient /></> : isSpeaking ? <><VolumeX className="w-3 h-3" /> Stop</> : <><Volume2 className="w-3 h-3" /> Play <EnergyCostBadge type="narration" mode={narrationMode} text={displayParanormalInfo} /></>}
                  </button>
                </div>
                <p className="text-log text-sm text-foreground/80 leading-relaxed whitespace-pre-line">
                  <HighlightPeople
                    text={displayParanormalInfo}
                    people={people}
                    onPerson={(p) => setSelectedPerson(p)}
                  />
                </p>
                {peopleLoading && (
                  <p className="text-[10px] text-muted-foreground mt-2 italic animate-glow-pulse">Be Patient: {isThinContent(stop.paranormal_info) ? 'Loading detailed findings…' : 'Extracting notable figures…'}</p>
                )}
                {people.length > 0 && !peopleLoading && (
                  <p className="text-[10px] text-sky-400/70 mt-2">Tap a highlighted name to reveal their story.</p>
                )}
              </div>
            </AdGate>
          </TabsContent>
          <TabsContent value="history" className="mt-3">
            <div className="p-4 rounded-xl border border-border/40 bg-card/30">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-heading uppercase tracking-wider text-primary">Historical Background</span>
                <button onClick={() => narrate(displayHistoricalInfo, { audioKey: `stop:${stop.id}:history` })} className="flex items-center gap-1 px-2 py-1 rounded-full bg-primary/10 border border-primary/30 text-primary text-[10px] font-heading uppercase tracking-wider hover:bg-primary/20 transition-colors">
                  {isGenerating ? <><Loader2 className="w-3 h-3 animate-spin" /> <BePatient /></> : isSpeaking ? <><VolumeX className="w-3 h-3" /> Stop</> : <><Volume2 className="w-3 h-3" /> Play <EnergyCostBadge type="narration" mode={narrationMode} text={displayHistoricalInfo} /></>}
                </button>
              </div>
              <p className="text-log text-sm text-foreground/80 leading-relaxed whitespace-pre-line"><LinkifiedText text={displayHistoricalInfo} /></p>
              {peopleLoading && isThinContent(stop.historical_info) && (
                <p className="text-[10px] text-muted-foreground mt-2 italic animate-glow-pulse">Be Patient: Loading detailed history…</p>
              )}
            </div>
          </TabsContent>
          <TabsContent value="investigate" className="mt-3">
            <div className="p-4 rounded-xl border border-border/40 bg-card/30 space-y-3">
              <button onClick={() => navigate('/toolkit')} className="w-full flex items-center justify-center gap-2 p-3 rounded-lg border border-primary/40 bg-primary/15 text-primary text-sm font-heading uppercase tracking-wider hover:bg-primary/25 transition-colors">
                <Navigation className="w-4 h-4" /> Investigation Toolkit
              </button>
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-heading uppercase tracking-wider text-primary">Investigation Suggestions</h4>
                <button onClick={() => narrate(truncateText(stop.investigation_suggestions?.join('. ') + '. Estimated investigation time: ' + stop.estimated_investigation_time + '.', narrationLength))} className="flex items-center gap-1 px-2 py-1 rounded-full bg-primary/10 border border-primary/30 text-primary text-[10px] font-heading uppercase tracking-wider hover:bg-primary/20 transition-colors">
                  {isGenerating ? <><Loader2 className="w-3 h-3 animate-spin" /> <BePatient /></> : isSpeaking ? <><VolumeX className="w-3 h-3" /> Stop</> : <><Volume2 className="w-3 h-3" /> Play <EnergyCostBadge type="narration" mode={narrationMode} text={truncateText(stop.investigation_suggestions?.join('. ') + '. Estimated investigation time: ' + stop.estimated_investigation_time + '.', narrationLength)} /></>}
                </button>
              </div>
              {stop.investigation_suggestions?.map((suggestion, i) => {
                const IconComp = suggestionIcons[suggestion] || Zap;
                return (
                  <div key={i} className="flex items-center gap-3 p-2.5 rounded-lg bg-secondary/30 border border-border/30">
                    <div className="p-1.5 rounded-md bg-primary/10"><IconComp className="w-4 h-4 text-primary" /></div>
                    <span className="text-sm text-foreground">{suggestion}</span>
                  </div>
                );
              })}
              <div className="mt-3 p-2.5 rounded-lg bg-accent/10 border border-accent/20">
                <p className="text-[10px] font-heading uppercase tracking-wider text-accent-foreground mb-1">Estimated Time</p>
                <p className="text-sm text-foreground">{stop.estimated_investigation_time}</p>
              </div>
            </div>
          </TabsContent>
        </Tabs>

        <StoryPendingNotice stop={stop} canBuild={canGenerate(user)} />
        <StopComments stopId={stopId} tourId={stop.tour_id} />

        <div className="flex items-center gap-2">
          <button onClick={() => prevStop && navigate(`/stop/${prevStop.id}`)} disabled={!prevStop} className="flex-1 flex items-center justify-center gap-2 p-3 rounded-lg border border-border/40 bg-card/30 text-sm font-heading uppercase tracking-wider disabled:opacity-30 hover:border-primary/30 transition-colors">
            <ChevronLeft className="w-4 h-4" /> Previous
          </button>
          <button onClick={() => {
            if (nextStop) navigate(`/stop/${nextStop.id}`);
            else if (isLastStop) navigate(`/tour/${stop.tour_id}#conclusion`);
          }} className="flex-1 flex items-center justify-center gap-2 p-3 rounded-lg border border-primary/30 bg-primary/10 text-primary text-sm font-heading uppercase tracking-wider hover:bg-primary/20 transition-colors">
            {isLastStop ? 'Conclusion' : 'Next'} <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <button onClick={() => navigate(`/evidence/new?tourId=${stop.tour_id}&stopId=${stop.id}&location=${encodeURIComponent(stop.name)}&lat=${stop.latitude || ''}&lng=${stop.longitude || ''}`)} className="w-full flex items-center justify-center gap-2 p-3 rounded-lg border border-dim-purple/30 bg-dim-purple/10 text-dim-purple text-sm font-heading uppercase tracking-wider hover:bg-dim-purple/20 transition-colors">
          <BookOpen className="w-4 h-4" /> Log Evidence at This Stop
        </button>
      </div>
      <PersonStoryDialog
        person={selectedPerson}
        open={!!selectedPerson}
        onOpenChange={(o) => { if (!o) setSelectedPerson(null); }}
        isGenerating={isGenerating}
        isSpeaking={isSpeaking}
        onNarrate={() => {
          if (!selectedPerson) return;
          // If narration is active, stop it — the button acts as a toggle.
          if (isSpeaking || isGenerating) {
            stopNarration();
            return;
          }
          // Keep the dialog open so the Person Summary remains visible while
          // the narration plays. The NarrationAdGate (portal, z-60) renders
          // on top for Observer device mode; after the ad or cancel, the
          // dialog is still here with its Stop button.
          narrate(selectedPerson.story);
        }}
        narrationMode={narrationMode}
      />
      <UpgradePrompt show={showUpgrade} onClose={() => setShowUpgrade(false)} reason={gateReason} />
      <DeleteStopDialog
        open={showDeleteStop}
        onOpenChange={setShowDeleteStop}
        stop={stop}
        remainingCount={allStops.filter(s => s.stop_type !== 'parking' && s.stop_type !== 'shuttle' && s.id !== stop.id).length}
        onConfirm={handleDeleteStop}
        deleting={deletingStop}
      />
      {showPhotoViewer && (stop.verification_photo_url || stop.has_verification_photo) && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4" onClick={() => setShowPhotoViewer(false)}>
          <button className="absolute top-4 right-4 text-white/70 hover:text-white z-10" onClick={() => setShowPhotoViewer(false)}>
            <X className="w-6 h-6" />
          </button>
          <EvidenceMedia
            kind="stop_photo"
            recordId={stop.id}
            legacyUrl={stop.verification_photo_url}
            mediaType="photo"
            lazy={false}
            alt={stop.name}
            className="max-w-full max-h-full rounded-lg object-contain"
          />
        </div>
      )}
      {narrationAdGateEl}
    </PageContainer>
  );
}