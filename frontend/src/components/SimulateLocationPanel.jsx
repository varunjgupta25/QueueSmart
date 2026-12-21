import { MapPin } from 'lucide-react';

// Dev-only location simulator. Caller guards mounting with import.meta.env.DEV.
const PRESETS = [
  { id: 'inside', label: 'Inside (~10 m)', latOffset: 0.00009, accuracy: 8 },
  { id: '40m', label: '40 m away', latOffset: 0.00036, accuracy: 10 },
  { id: '200m', label: '200 m away', latOffset: 0.0018, accuracy: 12 },
  { id: 'far', label: 'Far (~2 km)', latOffset: 0.018, accuracy: 15 },
];

export function SimulateLocationPanel({ org, activePresetId, onSelectPreset }) {
  if (!org) return null;

  return (
    <aside
      aria-label="Simulate location dev tool"
      className="fixed bottom-4 right-4 z-40 w-64 bg-surface border border-border rounded-lg shadow-lg p-sm flex flex-col gap-xs"
    >
      <div className="flex items-center justify-between gap-xs border-b border-border pb-xs">
        <span className="inline-flex items-center gap-1 font-label text-body-md text-on-surface">
          <MapPin className="w-4 h-4 text-primary" aria-hidden="true" />
          <span>Simulate location (DEV)</span>
        </span>
        {activePresetId && (
          <button
            type="button"
            onClick={() => onSelectPreset(null)}
            className="font-label text-body-md text-primary hover:underline"
          >
            Reset GPS
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        {PRESETS.map((preset) => {
          const isActive = activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() =>
                onSelectPreset({
                  id: preset.id,
                  coords: {
                    lat: org.lat + preset.latOffset,
                    lng: org.lng,
                  },
                  accuracy: preset.accuracy,
                })
              }
              className={`px-xs py-1.5 rounded-sm border font-label text-body-md transition-colors ${
                isActive
                  ? 'bg-primary text-on-primary border-primary'
                  : 'bg-background text-on-surface border-border hover:border-primary'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
    </aside>
  );
}
