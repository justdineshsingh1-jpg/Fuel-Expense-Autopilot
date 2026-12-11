'use client';

import { useEffect, useMemo, useRef } from 'react';
import { MapContainer, TileLayer, Polyline, Marker, Popup, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';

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
  waypoints: Array<{ lat: number; lng: number; timestamp?: string; mode?: string; address?: string }>;
}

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

  const size = isSelected ? 42 : 34;
  const border = isSelected ? '3px solid #0f172a' : '2.5px solid #ffffff';
  const pulseStyle =
    agent.status === 'live'
      ? `box-shadow: 0 0 0 7px ${palette.ring}, 0 4px 12px rgba(0,0,0,0.35);`
      : `box-shadow: 0 3px 10px rgba(0,0,0,0.3);`;

  return L.divIcon({
    className: 'custom-live-agent-marker',
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${palette.bg};border:${border};color:#ffffff;font-weight:800;font-size:${isSelected ? 13 : 11}px;display:flex;align-items:center;justify-content:center;${pulseStyle}">${initials}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function createStartPinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'custom-start-pin',
    html: `<div style="padding:2px 6px;border-radius:9999px;background:#0f172a;border:2px solid #ffffff;color:#ffffff;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.35);">START</div>`,
    iconSize: [48, 22],
    iconAnchor: [24, 11],
  });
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
  const polylineLen = polyline.length;

  useEffect(() => {
    const { agents: curAgents, selectedAgent: curSelected, polyline: curPoly } = latestRef.current;
    if (curSelected) {
      if (curPoly.length >= 2) {
        const bounds = L.latLngBounds(curPoly);
        map.fitBounds(bounds, { padding: [55, 55], maxZoom: 15 });
        return;
      }
      if (curSelected.lat && curSelected.lng) {
        map.flyTo([curSelected.lat, curSelected.lng], 15, { duration: 0.7 });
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
  }, [selectedId, polylineLen, focusTrigger, map]);

  return null;
}

export default function LiveTrackingMap({
  agents,
  selectedUserId,
  onSelectAgent,
  focusTrigger,
}: {
  agents: LiveMapAgent[];
  selectedUserId: string | null;
  onSelectAgent: (userId: string) => void;
  focusTrigger: number;
}) {
  const agentsWithCoords = useMemo(
    () => agents.filter((a) => a.lat !== null && a.lng !== null && a.lat !== 0 && a.lng !== 0),
    [agents]
  );

  const selectedAgent = useMemo(
    () => agentsWithCoords.find((a) => a.userId === selectedUserId) || null,
    [agentsWithCoords, selectedUserId]
  );

  const defaultCenter: [number, number] = useMemo(() => {
    if (selectedAgent?.lat && selectedAgent?.lng) return [selectedAgent.lat, selectedAgent.lng];
    if (agentsWithCoords.length > 0 && agentsWithCoords[0].lat && agentsWithCoords[0].lng) {
      return [agentsWithCoords[0].lat, agentsWithCoords[0].lng];
    }
    return [26.1445, 91.7362];
  }, [selectedAgent, agentsWithCoords]);

  const startIcon = useMemo(() => createStartPinIcon(), []);

  const selectedPolyline: [number, number][] = useMemo(() => {
    if (!selectedAgent || !selectedAgent.waypoints || selectedAgent.waypoints.length === 0) return [];
    const pts = selectedAgent.waypoints
      .filter((w) => w.lat && w.lng)
      .map((w) => [w.lat, w.lng] as [number, number]);
    if (selectedAgent.lat && selectedAgent.lng) {
      const last = pts[pts.length - 1];
      if (!last || last[0] !== selectedAgent.lat || last[1] !== selectedAgent.lng) {
        pts.push([selectedAgent.lat, selectedAgent.lng]);
      }
    }
    return pts;
  }, [selectedAgent]);

  return (
    <MapContainer
      center={defaultCenter}
      zoom={13}
      style={{ height: '100%', width: '100%', zIndex: 1 }}
    >
      <TileLayer
        attribution='&copy; Google'
        url="https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"
      />

      <MapViewportController
        agents={agentsWithCoords}
        selectedAgent={selectedAgent}
        polyline={selectedPolyline}
        focusTrigger={focusTrigger}
      />

      {selectedPolyline.length >= 2 && (
        <>
          <Polyline positions={selectedPolyline} color="#0284c7" weight={5} opacity={0.9} />
          <Marker position={selectedPolyline[0]} icon={startIcon}>
            <Tooltip direction="top">Shift Start Point</Tooltip>
          </Marker>
        </>
      )}

      {agentsWithCoords.map((agent) => {
        const isSelected = agent.userId === selectedUserId;
        const speedKmh = Math.round((agent.speedMps || 0) * 3.6);
        return (
          <Marker
            key={agent.userId}
            position={[agent.lat as number, agent.lng as number]}
            icon={createAgentMarkerIcon(agent, isSelected)}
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
                  <span>Distance Covered:</span>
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
  );
}
