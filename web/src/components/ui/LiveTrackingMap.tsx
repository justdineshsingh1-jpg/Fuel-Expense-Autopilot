'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Polyline, Marker, Popup, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { Play, Pause, Square, Zap, Layers, Map as MapIcon, Maximize2, Minimize2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface LiveMapWaypoint {
  lat: number;
  lng: number;
  timestamp?: string;
  mode?: string;
  address?: string;
  speed?: number;
}

export interface LiveMapAgent {
  userId: string;
  employeeName: string;
  employeeCode: string;
  department: string;
  vehicleDetails: string;
  status: 'live' | 'app_closed' | 'offline' | 'ended' | 'idle';
  isShiftActive: boolean;
  tripId: string | null;
  logDate: string | null;
  approvalStatus: string | null;
  lat: number | null;
  lng: number | null;
  address: string;
  visitedLocations: string;
  speedMps: number;
  accuracyMeters: number | null;
  distanceKm: number;
  gpsDistanceKm: number;
  startReading: number | null;
  endReading: number | null;
  fuelAmount: number;
  miscAmount: number;
  startTime: string | null;
  lastUpdatedAt: string | null;
  minutesSinceSignal: number | null;
  waypoints: LiveMapWaypoint[];
}

const SPEED_OPTIONS = [1, 2, 5, 10] as const;

function getStatusColor(status: LiveMapAgent['status']): { bg: string; ring: string } {
  switch (status) {
    case 'live':
      return { bg: '#10b981', ring: 'rgba(16, 185, 129, 0.38)' };
    case 'app_closed':
      return { bg: '#f59e0b', ring: 'rgba(245, 158, 11, 0.35)' };
    case 'offline':
      return { bg: '#ef4444', ring: 'rgba(239, 68, 68, 0.35)' };
    case 'ended':
      return { bg: '#2563eb', ring: 'rgba(37, 99, 235, 0.25)' };
    default:
      return { bg: '#64748b', ring: 'rgba(100, 116, 139, 0.2)' };
  }
}

function createAgentMarkerIcon(agent: LiveMapAgent, isSelected: boolean): L.DivIcon {
  const palette = getStatusColor(agent.status);
  const parts = agent.employeeName.trim().split(/\s+/);
  const initials =
    parts.length >= 2
      ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
      : agent.employeeName.substring(0, 2).toUpperCase();

  const size = isSelected ? 40 : 32;
  const border = isSelected ? '3px solid #0f172a' : '2px solid #ffffff';
  const pulseStyle =
    agent.status === 'live'
      ? `box-shadow: 0 0 0 6px ${palette.ring}, 0 3px 10px rgba(0,0,0,0.32);`
      : `box-shadow: 0 2px 8px rgba(0,0,0,0.28);`;

  return L.divIcon({
    className: 'custom-live-agent-marker',
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${palette.bg};border:${border};color:#ffffff;font-weight:800;font-size:${isSelected ? 12 : 10}px;display:flex;align-items:center;justify-content:center;${pulseStyle}">${initials}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function createStartPinIcon(offsetRight = false): L.DivIcon {
  return L.divIcon({
    className: 'custom-start-circle-pin',
    html: `<div style="display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:9999px;background:#16a34a;border:2px solid #ffffff;color:#ffffff;font-size:10px;font-weight:800;letter-spacing:0.4px;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.38);">● START</div>`,
    iconSize: [64, 24],
    iconAnchor: offsetRight ? [68, 12] : [32, 12],
  });
}

function createEndPinIcon(isLive: boolean, offsetRight = false): L.DivIcon {
  const bg = isLive ? '#2563eb' : '#dc2626';
  const label = isLive ? '● LIVE' : '■ END';
  return L.divIcon({
    className: 'custom-end-circle-pin',
    html: `<div style="display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:9999px;background:${bg};border:2px solid #ffffff;color:#ffffff;font-size:10px;font-weight:800;letter-spacing:0.4px;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.38);">${label}</div>`,
    iconSize: [58, 24],
    iconAnchor: offsetRight ? [-4, 12] : [29, 12],
  });
}

function createPlaybackCursorIcon(): L.DivIcon {
  return L.divIcon({
    className: 'custom-playback-cursor',
    html: `<div style="width:22px;height:22px;border-radius:9999px;background:#2563eb;border:3px solid #ffffff;box-shadow:0 0 0 5px rgba(37,99,235,0.32), 0 3px 10px rgba(0,0,0,0.4);"></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

function formatPlaybackClock(iso?: string): string {
  if (!iso) return '--:--';
  try {
    return new Date(iso).toLocaleTimeString('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).toLowerCase();
  } catch {
    return '--:--';
  }
}

function MapViewportController({
  agents,
  selectedAgent,
  polyline,
  focusTrigger,
}: {
  agents: LiveMapAgent[];
  selectedAgent: LiveMapAgent | null;
  polyline: [number, number][];
  focusTrigger: number;
}) {
  const map = useMap();
  const latestRef = useRef({ agents, selectedAgent, polyline });
  latestRef.current = { agents, selectedAgent, polyline };
  const selectedId = selectedAgent?.userId || null;
  const hasRoutePoly = polyline.length >= 2;

  useEffect(() => {
    const { agents: curAgents, selectedAgent: curSelected, polyline: curPoly } = latestRef.current;
    if (curSelected) {
      if (curPoly.length >= 2) {
        const bounds = L.latLngBounds(curPoly);
        map.fitBounds(bounds, { padding: [55, 65], maxZoom: 16 });
        return;
      }
      if (curSelected.lat && curSelected.lng) {
        map.flyTo([curSelected.lat, curSelected.lng], 15, { duration: 0.6 });
        return;
      }
    }

    const withCoords = curAgents.filter((a) => a.lat && a.lng);
    if (withCoords.length === 1 && withCoords[0].lat && withCoords[0].lng) {
      map.setView([withCoords[0].lat, withCoords[0].lng], 14);
    } else if (withCoords.length > 1) {
      const bounds = L.latLngBounds(
        withCoords.map((a) => [a.lat as number, a.lng as number] as [number, number])
      );
      map.fitBounds(bounds, { padding: [45, 45], maxZoom: 14 });
    }
  }, [selectedId, hasRoutePoly, focusTrigger, map]);

  return null;
}

function MapResizeHandler({ resizeKey }: { resizeKey: boolean }) {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => {
      map.invalidateSize({ animate: false });
    }, 60);
    return () => clearTimeout(t);
  }, [resizeKey, map]);
  return null;
}

/**
 * Imperatively animates the playback marker & traveled polyline path on Leaflet
 * without triggering React re-renders for the rest of the map or fleet markers.
 */
function RoutePlaybackLayer({
  points,
  playbackIndex,
  isPlaying,
  followCamera,
}: {
  points: LiveMapWaypoint[];
  playbackIndex: number;
  isPlaying: boolean;
  followCamera: boolean;
}) {
  const map = useMap();
  const cursorMarkerRef = useRef<L.Marker | null>(null);
  const traveledLineRef = useRef<L.Polyline | null>(null);
  const cursorIcon = useMemo(() => createPlaybackCursorIcon(), []);

  useEffect(() => {
    if (points.length < 2) {
      if (cursorMarkerRef.current) {
        cursorMarkerRef.current.remove();
        cursorMarkerRef.current = null;
      }
      if (traveledLineRef.current) {
        traveledLineRef.current.remove();
        traveledLineRef.current = null;
      }
      return;
    }

    if (!traveledLineRef.current) {
      traveledLineRef.current = L.polyline([], {
        color: '#2563eb',
        weight: 5,
        opacity: 0.95,
        interactive: false,
      }).addTo(map);
    }

    if (!cursorMarkerRef.current) {
      cursorMarkerRef.current = L.marker([points[0].lat, points[0].lng], {
        icon: cursorIcon,
        zIndexOffset: 900,
      }).addTo(map);
    }

    return () => {
      if (cursorMarkerRef.current) {
        cursorMarkerRef.current.remove();
        cursorMarkerRef.current = null;
      }
      if (traveledLineRef.current) {
        traveledLineRef.current.remove();
        traveledLineRef.current = null;
      }
    };
  }, [points, map, cursorIcon]);

  useEffect(() => {
    if (points.length < 2) return;
    const clampedIdx = Math.max(0, Math.min(playbackIndex, points.length - 1));
    const curPt = points[clampedIdx];
    const showOverlay = isPlaying || clampedIdx > 0;

    if (cursorMarkerRef.current) {
      cursorMarkerRef.current.setOpacity(showOverlay ? 1 : 0);
      cursorMarkerRef.current.setLatLng([curPt.lat, curPt.lng]);
    }
    if (traveledLineRef.current) {
      const sliced = showOverlay
        ? points.slice(0, clampedIdx + 1).map((p) => [p.lat, p.lng] as [number, number])
        : [];
      traveledLineRef.current.setLatLngs(sliced);
    }

    if (followCamera && showOverlay) {
      const latLng = L.latLng(curPt.lat, curPt.lng);
      if (!map.getBounds().pad(-0.15).contains(latLng)) {
        map.panTo(latLng, { animate: true, duration: 0.25 });
      }
    }
  }, [points, playbackIndex, isPlaying, followCamera, map]);

  return null;
}

export default function LiveTrackingMap({
  agents,
  selectedUserId,
  onSelectAgent,
  focusTrigger,
  isFullScreen = false,
  onToggleFullScreen,
}: {
  agents: LiveMapAgent[];
  selectedUserId: string | null;
  onSelectAgent: (userId: string) => void;
  focusTrigger: number;
  isFullScreen?: boolean;
  onToggleFullScreen?: () => void;
}) {
  const [mapMode, setMapMode] = useState<'street' | 'satellite'>('street');
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [playbackIndex, setPlaybackIndex] = useState(0);

  const agentsWithCoords = useMemo(
    () => agents.filter((a) => a.lat !== null && a.lng !== null && a.lat !== 0 && a.lng !== 0),
    [agents]
  );

  const selectedAgent = useMemo(
    () => agentsWithCoords.find((a) => a.userId === selectedUserId) || null,
    [agentsWithCoords, selectedUserId]
  );

  // Full cleaned points for playback + route rendering
  const selectedRoutePoints = useMemo(() => {
    if (!selectedAgent || !selectedAgent.waypoints || selectedAgent.waypoints.length === 0) return [];
    const pts = selectedAgent.waypoints.filter((w) => w.lat && w.lng && w.lat !== 0 && w.lng !== 0);
    if (selectedAgent.lat && selectedAgent.lng) {
      const last = pts[pts.length - 1];
      if (!last || last.lat !== selectedAgent.lat || last.lng !== selectedAgent.lng) {
        pts.push({
          lat: selectedAgent.lat,
          lng: selectedAgent.lng,
          timestamp: selectedAgent.lastUpdatedAt || undefined,
          address: selectedAgent.address,
        });
      }
    }
    return pts;
  }, [selectedAgent]);

  // Fast polyline coordinates
  const selectedPolyline: [number, number][] = useMemo(
    () => selectedRoutePoints.map((w) => [w.lat, w.lng] as [number, number]),
    [selectedRoutePoints]
  );

  // Reset playback whenever user switches selected agent
  const prevUserIdRef = useRef<string | null>(selectedUserId);
  useEffect(() => {
    if (prevUserIdRef.current !== selectedUserId) {
      prevUserIdRef.current = selectedUserId;
      setIsPlaying(false);
      setPlaybackIndex(0);
    }
  }, [selectedUserId]);

  useEffect(() => {
    if (playbackIndex >= selectedRoutePoints.length && selectedRoutePoints.length > 0) {
      setPlaybackIndex(selectedRoutePoints.length - 1);
      setIsPlaying(false);
    }
  }, [selectedRoutePoints.length, playbackIndex]);

  // Playback timer up to 10x speed
  useEffect(() => {
    if (!isPlaying || selectedRoutePoints.length < 2) return;
    const total = selectedRoutePoints.length;
    const stepAdvance = total > 600 && playbackSpeed >= 5 ? 2 : 1;
    const intervalMs = Math.max(30, Math.round((320 * stepAdvance) / playbackSpeed));

    const timer = setInterval(() => {
      setPlaybackIndex((prev) => {
        const next = prev + stepAdvance;
        if (next >= total - 1) {
          setIsPlaying(false);
          return total - 1;
        }
        return next;
      });
    }, intervalMs);

    return () => clearInterval(timer);
  }, [isPlaying, playbackSpeed, selectedRoutePoints.length]);

  const defaultCenter: [number, number] = useMemo(() => {
    if (selectedAgent?.lat && selectedAgent?.lng) return [selectedAgent.lat, selectedAgent.lng];
    if (agentsWithCoords.length > 0 && agentsWithCoords[0].lat && agentsWithCoords[0].lng) {
      return [agentsWithCoords[0].lat, agentsWithCoords[0].lng];
    }
    return [26.1445, 91.7362];
  }, [selectedAgent, agentsWithCoords]);

  const startAndEndClose = useMemo(() => {
    if (selectedPolyline.length < 2) return false;
    const p1 = selectedPolyline[0];
    const p2 = selectedPolyline[selectedPolyline.length - 1];
    return Math.abs(p1[0] - p2[0]) < 0.0004 && Math.abs(p1[1] - p2[1]) < 0.0004;
  }, [selectedPolyline]);

  const startCircleIcon = useMemo(() => createStartPinIcon(startAndEndClose), [startAndEndClose]);
  const endPinIcon = useMemo(
    () => createEndPinIcon(Boolean(selectedAgent?.isShiftActive), startAndEndClose),
    [selectedAgent?.isShiftActive, startAndEndClose]
  );

  // Precompute agent marker icons so fleet updates do not churn icons unnecessarily
  const agentMarkersData = useMemo(
    () =>
      agentsWithCoords.map((agent) => ({
        agent,
        isSelected: agent.userId === selectedUserId,
        icon: createAgentMarkerIcon(agent, agent.userId === selectedUserId),
      })),
    [agentsWithCoords, selectedUserId]
  );

  const cycleSpeed = () => {
    const idx = SPEED_OPTIONS.indexOf(playbackSpeed as (typeof SPEED_OPTIONS)[number]);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    setPlaybackSpeed(next);
  };

  const currentPoint =
    selectedRoutePoints.length > 0
      ? selectedRoutePoints[Math.min(playbackIndex, selectedRoutePoints.length - 1)]
      : null;

  const tileUrl =
    mapMode === 'satellite'
      ? 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'
      : 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}';

  return (
    <div className="relative h-full w-full">
      <MapContainer
        center={defaultCenter}
        zoom={13}
        preferCanvas={true}
        style={{ height: '100%', width: '100%', zIndex: 1 }}
      >
        <TileLayer key={mapMode} attribution="&copy; Google" url={tileUrl} />

        <MapResizeHandler resizeKey={isFullScreen} />

        <MapViewportController
          agents={agentsWithCoords}
          selectedAgent={selectedAgent}
          polyline={selectedPolyline}
          focusTrigger={focusTrigger}
        />

        {selectedPolyline.length >= 2 && (
          <>
            <Polyline positions={selectedPolyline} color="#0ea5e9" weight={5} opacity={0.9}>
              <Tooltip sticky direction="top">
                <div className="text-xs font-semibold">
                  {selectedAgent?.employeeName}: GPS Track {(selectedAgent?.gpsDistanceKm ?? 0).toFixed(1)} KM
                  {selectedAgent && selectedAgent.distanceKm !== selectedAgent.gpsDistanceKm
                    ? ` (Odometer: ${selectedAgent.distanceKm.toFixed(1)} KM)`
                    : ''}
                </div>
              </Tooltip>
              <Popup>
                <div className="space-y-1 text-xs min-w-[215px]">
                  <div className="font-bold text-slate-900 text-sm">
                    {selectedAgent?.employeeName || 'Agent Route'}
                  </div>
                  <div className="flex justify-between text-slate-700 pt-1">
                    <span>Total GPS Distance Covered:</span>
                    <span className="font-extrabold text-blue-700">
                      {(selectedAgent?.gpsDistanceKm ?? 0).toFixed(1)} KM
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-700">
                    <span>Odometer Claimed:</span>
                    <span className="font-bold text-slate-900">
                      {(selectedAgent?.distanceKm ?? 0).toFixed(1)} KM
                    </span>
                  </div>
                  {selectedAgent?.startReading !== null && selectedAgent?.startReading !== undefined && (
                    <div className="flex justify-between text-slate-500 text-[11px]">
                      <span>Odometer Reading:</span>
                      <span>
                        {selectedAgent.startReading} → {selectedAgent.endReading ?? 'Active'}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-500 text-[11px] pt-0.5 border-t border-slate-100">
                    <span>GPS Points:</span>
                    <span>{selectedRoutePoints.length} pts</span>
                  </div>
                </div>
              </Popup>
            </Polyline>
            <Marker position={selectedPolyline[0]} icon={startCircleIcon} zIndexOffset={700}>
              <Tooltip direction="top">
                Start Point ({formatPlaybackClock(selectedRoutePoints[0]?.timestamp)})
              </Tooltip>
              <Popup>
                <div className="text-xs space-y-0.5">
                  <div className="font-bold text-emerald-700">Shift Start Point</div>
                  <div className="text-slate-600">
                    Time: {formatPlaybackClock(selectedRoutePoints[0]?.timestamp)}
                  </div>
                  {selectedRoutePoints[0]?.address && (
                    <div className="text-slate-700">{selectedRoutePoints[0].address}</div>
                  )}
                </div>
              </Popup>
            </Marker>
            <Marker
              position={selectedPolyline[selectedPolyline.length - 1]}
              icon={endPinIcon}
              zIndexOffset={750}
            >
              <Tooltip direction="top">
                {selectedAgent?.isShiftActive ? 'Current Live Point' : 'End Point'} (
                {formatPlaybackClock(selectedRoutePoints[selectedRoutePoints.length - 1]?.timestamp)})
              </Tooltip>
              <Popup>
                <div className="text-xs space-y-0.5">
                  <div className="font-bold text-rose-700">
                    {selectedAgent?.isShiftActive ? 'Current Live Position' : 'Shift End Point'}
                  </div>
                  <div className="text-slate-600">
                    Time:{' '}
                    {formatPlaybackClock(
                      selectedRoutePoints[selectedRoutePoints.length - 1]?.timestamp
                    )}
                  </div>
                  {selectedAgent?.address && (
                    <div className="text-slate-700">{selectedAgent.address}</div>
                  )}
                </div>
              </Popup>
            </Marker>
          </>
        )}

        <RoutePlaybackLayer
          points={selectedRoutePoints}
          playbackIndex={playbackIndex}
          isPlaying={isPlaying}
          followCamera={isPlaying}
        />

        {agentMarkersData.map(({ agent, icon }) => {
          const speedKmh = Math.round((agent.speedMps || 0) * 3.6);
          return (
            <Marker
              key={agent.userId}
              position={[agent.lat as number, agent.lng as number]}
              icon={icon}
              eventHandlers={{
                click: () => onSelectAgent(agent.userId),
              }}
            >
              <Tooltip direction="top" offset={[0, -16]}>
                <div className="text-xs font-semibold">
                  {agent.employeeName} • {agent.address}
                </div>
              </Tooltip>
              <Popup>
                <div className="space-y-1 text-xs min-w-[200px]">
                  <div className="font-bold text-slate-900 text-sm">{agent.employeeName}</div>
                  <div className="text-slate-500">Code: {agent.employeeCode}</div>
                  <div className="text-slate-800 font-semibold pt-1">{agent.address}</div>
                  <div className="flex justify-between text-slate-600 pt-1">
                    <span>GPS Track Distance:</span>
                    <span className="font-bold text-blue-700">{agent.gpsDistanceKm.toFixed(1)} KM</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Odometer Claimed:</span>
                    <span className="font-bold">{agent.distanceKm.toFixed(1)} KM</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Current Speed:</span>
                    <span className="font-bold">{speedKmh} km/h</span>
                  </div>
                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>

      {/* Top-Left Google Map | Satellite + Full Screen Toggle Pill */}
      <div className="absolute top-3 left-14 z-[450] flex items-center gap-2">
        <div className="inline-flex items-center rounded-lg bg-white/95 backdrop-blur shadow-md border border-slate-200 p-0.5">
          <button
            type="button"
            onClick={() => setMapMode('street')}
            className={cn(
              'px-2.5 py-1 rounded-md text-xs font-bold flex items-center gap-1 transition-all',
              mapMode === 'street'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            )}
          >
            <MapIcon className="h-3 w-3" />
            Map
          </button>
          <button
            type="button"
            onClick={() => setMapMode('satellite')}
            className={cn(
              'px-2.5 py-1 rounded-md text-xs font-bold flex items-center gap-1 transition-all',
              mapMode === 'satellite'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            )}
          >
            <Layers className="h-3 w-3" />
            Satellite
          </button>
        </div>

        {onToggleFullScreen && (
          <button
            type="button"
            onClick={onToggleFullScreen}
            title={isFullScreen ? 'Exit Full Screen (Esc)' : 'View Full Screen Map'}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/95 hover:bg-white backdrop-blur shadow-md border border-slate-200 text-xs font-bold text-slate-800 transition-colors"
          >
            {isFullScreen ? (
              <>
                <Minimize2 className="h-3.5 w-3.5 text-rose-600" />
                Exit Full Screen
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5 text-blue-600" />
                Full Screen
              </>
            )}
          </button>
        )}
      </div>

      {/* Bottom Floating Playback Controller (up to 10x speed) */}
      {selectedRoutePoints.length >= 2 && (
        <div className="absolute bottom-3 left-3 right-3 z-[450] bg-white/95 backdrop-blur-md rounded-xl border border-slate-200 shadow-lg px-3.5 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-extrabold text-blue-700 tracking-wide flex items-center gap-1">
                ▶ PLAYBACK:
              </span>
              <span className="font-bold text-slate-800">
                {formatPlaybackClock(currentPoint?.timestamp)}
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-slate-600 font-medium">
                Point {playbackIndex + 1} of {selectedRoutePoints.length}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {/* Quick speed selector pills + cycle badge */}
              <div className="hidden sm:inline-flex items-center bg-slate-100 rounded-lg p-0.5 border border-slate-200">
                {SPEED_OPTIONS.map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => setPlaybackSpeed(spd)}
                    className={cn(
                      'px-2 py-0.5 rounded-md text-[11px] font-bold transition-colors',
                      playbackSpeed === spd
                        ? 'bg-amber-500 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    {spd}x
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={cycleSpeed}
                title="Cycle playback speed (1x / 2x / 5x / 10x)"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 transition-colors"
              >
                <Zap className="h-3 w-3 text-amber-500 fill-amber-500" />
                {playbackSpeed}x Speed
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setPlaybackIndex(0);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition-colors"
              >
                <Square className="h-2.5 w-2.5 fill-rose-600" />
                Reset
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                if (!isPlaying && playbackIndex >= selectedRoutePoints.length - 1) {
                  setPlaybackIndex(0);
                }
                setIsPlaying((p) => !p);
              }}
              aria-label={isPlaying ? 'Pause route playback' : 'Play route playback'}
              className="h-8 w-8 rounded-full bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center shrink-0 shadow-sm transition-colors"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4 fill-white" />
              ) : (
                <Play className="h-4 w-4 fill-white ml-0.5" />
              )}
            </button>

            <input
              type="range"
              min={0}
              max={selectedRoutePoints.length - 1}
              value={playbackIndex}
              onChange={(e) => {
                setIsPlaying(false);
                setPlaybackIndex(Number(e.target.value));
              }}
              className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-blue-600"
            />
          </div>
        </div>
      )}
    </div>
  );
}
