import React, { useState, useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import { motion } from 'framer-motion';
import { Ghost, Loader2, Users, Waves, Volume2, ScanFace, Zap, Gauge, Library, Type, MessageCircle, Image, FileText, ClipboardList } from 'lucide-react';
import PageContainer from '../components/PageContainer';
import NavBar from '../components/NavBar';
import SectionHeader from '../components/SectionHeader';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';
import { haversineMiles } from '@/lib/deviceCapabilities';
import ReportContentDialog from '@/components/ReportContentDialog';
import { getBlockedIds } from '@/lib/userBlocks';
import EvidenceViewerDialog from '@/components/EvidenceViewerDialog';
import StackedEvidencePopup from '@/components/StackedEvidencePopup';
import { TOOL_FILTERS, resolveFilterId, getToolColor, getToolLabel } from '@/lib/evidenceToolMeta';

// Icon per filter — matches the toolkit tile icons so a filter pill reads
// as the same tool the user tapped in the rack.
const filterIcons = {
  recorder: Waves,
  audio: Volume2,
  sls: ScanFace,
  rem: Zap,
  environment: Gauge,
  sieg: Gauge,
  termbank: Library,
  alphabet: Type,
  yesno: MessageCircle,
  photo: Image,
  note: FileText,
  manual: ClipboardList,
};

function createPin(evidence) {
  const color = getToolColor(evidence);
  return L.divIcon({
    className: '',
    html: `<div style="width:28px;height:28px;border-radius:50% 50% 50% 0;background:${color};border:2px solid rgba(255,255,255,0.3);transform:rotate(-45deg);box-shadow:0 0 10px ${color}88;"></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    popupAnchor: [0, -30],
  });
}

function createStackPin(group) {
  const count = group.length;
  const filterIds = [...new Set(group.map(p => resolveFilterId(p)))];
  const color = filterIds.length === 1 ? getToolColor(group[0]) : '#38bdf8';
  return L.divIcon({
    className: '',
    html: `<div style="position:relative;width:28px;height:28px;">
      <div style="width:28px;height:28px;border-radius:50% 50% 50% 0;background:${color};border:2px solid rgba(255,255,255,0.3);transform:rotate(-45deg);box-shadow:0 0 10px ${color}88;"></div>
      <div style="position:absolute;top:-7px;right:-7px;min-width:18px;height:18px;border-radius:9px;background:#0f172a;border:2px solid ${color};color:${color};font-size:10px;font-weight:bold;display:flex;align-items:center;justify-content:center;padding:0 4px;font-family:sans-serif;">${count}</div>
    </div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 30],
    popupAnchor: [0, -32],
  });
}

export default function CommunityMap() {
  const [pins, setPins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [blockedIds, setBlockedIds] = useState([]);
  const [reportingPin, setReportingPin] = useState(null);
  const [authorNames, setAuthorNames] = useState({});
  const [viewingEvidence, setViewingEvidence] = useState(null);
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  // Admin moderation (hide or delete) drops the sighting from the public map;
  // the map regroups from what's left.
  const handleEvidenceRemoved = (evidence) => {
    setPins(prev => prev.filter(p => p.id !== evidence.id));
    setViewingEvidence(prev => (prev?.id === evidence.id ? null : prev));
  };

  useEffect(() => {
    loadPins();
    getBlockedIds().then(setBlockedIds).catch(() => {});
  }, []);

  const loadPins = async () => {
    setLoading(true);
    // Fetch all evidence that is NOT private and has coordinates
    const all = await base44.entities.Evidence.filter({ is_private: false });
    const withCoords = all.filter(e => e.latitude && e.longitude);
    setPins(withCoords);
    // Resolve author display names via backend function (service role bypasses
    // User RLS so non-admins can see other users' display names). Falls back
    // to "Explorer" — never exposes full_name or email for privacy.
    const uniqueIds = [...new Set(withCoords.map(e => e.created_by_id).filter(Boolean))];
    let names = {};
    try {
      const res = await base44.functions.invoke('resolve-user-names', { ids: uniqueIds });
      names = res.data?.names || {};
    } catch {
      uniqueIds.forEach(id => { names[id] = 'Explorer'; });
    }
    setAuthorNames(names);
    setLoading(false);
  };

  // Hide pins authored by blocked users.
  const visiblePins = pins.filter(p => !blockedIds.includes(p.created_by_id));

  const filtered = filter === 'all' ? visiblePins : visiblePins.filter(p => resolveFilterId(p) === filter);

  // Cluster evidence by proximity so stacked markers show all items at the
  // same property — even when GPS jitter places captures a few feet apart.
  // 0.05 mi ≈ 260 ft, covering any single house/estate while keeping distinct
  // locations on the same block separate.
  const CLUSTER_RADIUS_MILES = 0.05;
  const groupedPins = [];
  const assigned = new Set();
  filtered.forEach(pin => {
    if (assigned.has(pin.id)) return;
    const cluster = [pin];
    assigned.add(pin.id);
    filtered.forEach(other => {
      if (assigned.has(other.id)) return;
      if (haversineMiles(pin.latitude, pin.longitude, other.latitude, other.longitude) <= CLUSTER_RADIUS_MILES) {
        cluster.push(other);
        assigned.add(other.id);
      }
    });
    groupedPins.push(cluster);
  });

  const center = filtered.length > 0
    ? [
        filtered.reduce((s, p) => s + p.latitude, 0) / filtered.length,
        filtered.reduce((s, p) => s + p.longitude, 0) / filtered.length,
      ]
    : [39.5, -98.35];

  const filterTypes = ['all', ...TOOL_FILTERS.map(t => t.id)];

  return (
    <PageContainer>
      <SectionHeader
        title="Community Map"
        subtitle="Ghost sightings from all explorers"
      />

      <div className="px-4 pt-3 pb-2 flex gap-2 overflow-x-auto scrollbar-hide">
        {filterTypes.map(t => {
          const isActive = filter === t;
          const tool = TOOL_FILTERS.find(f => f.id === t);
          const color = tool?.color;
          const Icon = tool ? filterIcons[t] : null;
          const label = t === 'all' ? 'All' : (tool?.label || t);
          return (
            <button
              key={t}
              onClick={() => setFilter(t)}
              style={t !== 'all' ? {
                backgroundColor: isActive ? `${color}33` : `${color}15`,
                borderColor: isActive ? color : `${color}50`,
                color: isActive ? color : `${color}bb`,
              } : undefined}
              className={`shrink-0 px-3 py-1.5 rounded-full text-[10px] font-heading uppercase tracking-wider border transition-all flex items-center gap-1.5 ${
                t === 'all'
                  ? isActive
                    ? 'bg-primary/20 border-primary/60 text-primary'
                    : 'bg-card/30 border-border/40 text-muted-foreground'
                  : ''
              }`}
            >
              {t !== 'all' && Icon && (
                <Icon className="w-3 h-3 shrink-0" style={{ color: isActive ? color : `${color}bb` }} />
              )}
              {label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center h-[60vh] gap-4">
          <motion.div animate={{ rotate: 360 }} transition={{ duration: 2, repeat: Infinity, ease: 'linear' }}>
            <Ghost className="w-10 h-10 text-primary" />
          </motion.div>
          <p className="text-xs text-muted-foreground font-heading tracking-wider uppercase">Gathering sightings...</p>
        </div>
      ) : (
        <>
          <div className="px-4 pb-2">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Users className="w-3.5 h-3.5" />
              <span>{filtered.length} public {filter === 'all' ? 'sighting' : getToolLabel(filter).toLowerCase()}{filtered.length !== 1 ? 's' : ''} on the map</span>
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-[50vh] gap-3 px-8 text-center">
              <Ghost className="w-12 h-12 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground font-heading">No public sightings yet</p>
              <p className="text-xs text-muted-foreground/60">Log evidence with a location to share with the community.</p>
            </div>
          ) : (
            <div className="px-4 pb-28">
              <MapContainer
                center={center}
                zoom={filtered.length === 1 ? 13 : 5}
                className="w-full rounded-xl overflow-hidden border border-border/40"
                style={{ height: '62vh' }}
              >
                <TileLayer
                  attribution='&copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors'
                  url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
                />
                <TileLayer
                  url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}"
                />
                {groupedPins.map(group => {
                  const isStack = group.length > 1;
                  const first = group[0];
                  const icon = isStack ? createStackPin(group) : createPin(first);
                  return (
                    <Marker
                      key={isStack ? `stack-${first.latitude.toFixed(4)},${first.longitude.toFixed(4)}` : first.id}
                      position={[first.latitude, first.longitude]}
                      icon={icon}
                    >
                      <Popup>
                        <StackedEvidencePopup
                          group={group}
                          authorNames={authorNames}
                          onView={setViewingEvidence}
                          onReport={setReportingPin}
                          isAdmin={isAdmin}
                          onRemoved={handleEvidenceRemoved}
                        />
                      </Popup>
                    </Marker>
                  );
                })}
              </MapContainer>
            </div>
          )}

        </>
      )}

      <EvidenceViewerDialog
        evidence={viewingEvidence}
        authorName={viewingEvidence ? authorNames[viewingEvidence.created_by_id] : null}
        open={!!viewingEvidence}
        onOpenChange={(v) => !v && setViewingEvidence(null)}
        isAdmin={isAdmin}
        onRemoved={handleEvidenceRemoved}
      />
      <ReportContentDialog
        open={!!reportingPin}
        onOpenChange={(v) => !v && setReportingPin(null)}
        targetType="evidence"
        targetId={reportingPin?.id}
        authorId={reportingPin?.created_by_id}
        authorName={reportingPin?.location_name || 'Evidence author'}
      />
      <NavBar />
    </PageContainer>
  );
}