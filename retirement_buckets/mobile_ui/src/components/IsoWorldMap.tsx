import React, { useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { formatMoney, type CurrencyMode } from '../data/worldConfig'
import {
  ATLAS_TIER_META,
  formatUpgradeYears,
  type CityAtlasEvaluation,
} from '../data/isoCapitalEngine'

interface IsoWorldMapProps {
  evaluations: CityAtlasEvaluation[]
  currency: CurrencyMode
  selectedCityId: string | null
  onSelectCity: (cityId: string) => void
  onOpenDetail: (ev: CityAtlasEvaluation) => void
}

type MapZoomKey = 'world' | 'china' | 'sea_jp' | 'na' | 'eu_au'

const MAP_W = 720
const MAP_H = 360

function project(lon: number, lat: number): [number, number] {
  const x = ((lon + 180) / 360) * MAP_W
  const y = ((90 - lat) / 180) * MAP_H
  return [x, y]
}

function polyPath(coords: Array<[number, number]>): string {
  return (
    coords
      .map(([lon, lat], i) => {
        const [x, y] = project(lon, lat)
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
      })
      .join(' ') + ' Z'
  )
}

/** Lightweight stylized Natural-Earth continent polygons (exact lon/lat alignment with city pins) */
const CONTINENT_POLYGONS: Array<Array<[number, number]>> = [
  // North America
  [
    [-168, 66], [-152, 71], [-134, 69], [-115, 68], [-94, 64], [-80, 62], [-64, 58],
    [-55, 52], [-60, 45], [-70, 42], [-75, 35], [-81, 25], [-83, 30], [-90, 29],
    [-97, 26], [-97, 20], [-88, 21], [-83, 10], [-78, 8], [-85, 11], [-94, 15],
    [-105, 19], [-110, 24], [-117, 32], [-122, 37], [-124, 42], [-124, 49],
    [-131, 55], [-141, 60], [-153, 58], [-164, 55], [-166, 61],
  ],
  // Greenland
  [[-52, 60], [-42, 60], [-20, 70], [-22, 81], [-50, 82], [-68, 76], [-54, 68]],
  // South America
  [
    [-78, 9], [-71, 12], [-61, 10], [-50, 1], [-35, -6], [-38, -14], [-42, -23],
    [-53, -34], [-65, -42], [-68, -54], [-74, -52], [-73, -37], [-70, -18],
    [-81, -5], [-79, 2],
  ],
  // Europe
  [
    [-10, 36], [-9, 43], [-2, 43], [-4, 48], [2, 51], [8, 54], [10, 58], [5, 61],
    [14, 68], [28, 71], [40, 67], [60, 68], [60, 50], [45, 45], [38, 45], [29, 41],
    [26, 40], [23, 37], [20, 39], [14, 45], [16, 40], [12, 42], [7, 44], [3, 42], [-5, 36],
  ],
  // Great Britain & Ireland
  [[-5.5, 50.1], [1.8, 51.4], [0, 54.5], [-2, 58.6], [-5.5, 57.5], [-4.5, 53]],
  // Africa
  [
    [-17, 15], [-12, 28], [-6, 36], [10, 37], [25, 32], [33, 31], [43, 12], [51, 11],
    [41, -3], [40, -15], [33, -26], [20, -35], [15, -26], [12, -6], [9, 4], [-5, 5], [-15, 11],
  ],
  // Arabia + Main Eurasia / Asia
  [
    [35, 36], [45, 45], [60, 50], [60, 68], [90, 73], [135, 72], [170, 66], [162, 58],
    [142, 54], [135, 44], [129, 40], [129, 35], [126, 35], [125, 39], [121, 39],
    [118, 39], [122, 37], [120, 34], [122, 31], [121, 27], [118, 24], [114, 22],
    [109, 20], [106, 20], [109, 13], [105, 9], [101, 13], [100, 8], [103.8, 1.3],
    [101, 3], [98, 11], [95, 16], [90, 22], [80, 13], [77, 8], [72, 21], [66, 25],
    [56, 26], [51, 25], [49, 30], [56, 22], [59, 22], [53, 16], [44, 13], [38, 22], [35, 29],
  ],
  // Taiwan
  [[120.2, 22.0], [121.9, 25.2], [121.5, 25.3], [120.1, 23.2]],
  // Hainan
  [[108.7, 18.4], [110.8, 19.9], [111.0, 18.8], [109.5, 18.1]],
  // Japan (Honshu + Kyushu + Hokkaido simplified)
  [[130.0, 31.2], [132.0, 33.2], [135.8, 34.0], [140.8, 35.6], [141.6, 41.2], [139.5, 40.5], [136.5, 36.8], [131.0, 34.0]],
  [[140.2, 41.8], [145.5, 43.3], [144.2, 45.2], [141.3, 45.4], [140.0, 43.0]],
  // Sumatra + Java + Bali + Borneo
  [[95.3, 5.5], [105.5, -5.8], [103.8, -6.0], [97.5, 1.0]],
  [[105.8, -6.2], [114.4, -7.8], [115.6, -8.5], [114.2, -8.8], [106.0, -7.1]],
  [[109.0, 1.5], [117.5, 6.8], [118.8, 1.2], [116.0, -3.8], [110.2, -2.5]],
  // Philippines
  [[120.0, 18.4], [122.5, 16.5], [126.2, 7.2], [122.0, 6.8], [120.2, 14.5]],
  // Australia
  [
    [114, -22], [122, -17], [131, -12], [136, -12], [142, -11], [146, -18],
    [153, -27], [150, -37], [144, -38.5], [138, -35], [129, -32], [115, -34], [113, -26],
  ],
  // New Zealand
  [[167, -46], [174, -41], [178, -37], [174, -35], [171, -42]],
]

const ZOOM_PRESETS: Record<
  MapZoomKey,
  { label: string; lonMin: number; lonMax: number; latMin: number; latMax: number }
> = {
  world: { label: '全球', lonMin: -168, lonMax: 162, latMin: -46, latMax: 64 },
  china: { label: '中国', lonMin: 95, lonMax: 127, latMin: 15, latMax: 44 },
  sea_jp: { label: '日泰新马', lonMin: 92, lonMax: 146, latMin: -13, latMax: 42 },
  na: { label: '北美', lonMin: -164, lonMax: -66, latMin: 16, latMax: 56 },
  eu_au: { label: '欧迪澳', lonMin: -16, lonMax: 159, latMin: -44, latMax: 58 },
}

/** Label anchor offsets so dense city pairs never collide on zoomed map views */
const LABEL_OFFSET: Record<string, { dx: number; dy: number; anchor: 'start' | 'end' | 'middle' }> = {
  shanghai: { dx: 5, dy: -2, anchor: 'start' },
  hangzhou: { dx: -5, dy: 4, anchor: 'end' },
  shenzhen: { dx: -5, dy: -3, anchor: 'end' },
  hk: { dx: 5, dy: 5, anchor: 'start' },
  osaka: { dx: -5, dy: 5, anchor: 'end' },
  kyoto: { dx: -5, dy: -4, anchor: 'end' },
  tokyo: { dx: 5, dy: 2, anchor: 'start' },
  seattle: { dx: -5, dy: 5, anchor: 'end' },
  vancouver: { dx: -5, dy: -4, anchor: 'end' },
  austin: { dx: -5, dy: -3, anchor: 'end' },
  houston: { dx: 5, dy: 5, anchor: 'start' },
  sf: { dx: -5, dy: 2, anchor: 'end' },
  la: { dx: -5, dy: 5, anchor: 'end' },
  kl: { dx: -5, dy: 4, anchor: 'end' },
  singapore: { dx: 5, dy: 4, anchor: 'start' },
  penang: { dx: -5, dy: -3, anchor: 'end' },
  nanchang: { dx: 5, dy: 3, anchor: 'start' },
  dali: { dx: -5, dy: -2, anchor: 'end' },
  kunming: { dx: 5, dy: 4, anchor: 'start' },
  sydney: { dx: 5, dy: -2, anchor: 'start' },
  melbourne: { dx: -5, dy: 5, anchor: 'end' },
}

export const IsoWorldMap: React.FC<IsoWorldMapProps> = ({
  evaluations,
  currency,
  selectedCityId,
  onSelectCity,
  onOpenDetail,
}) => {
  const [zoom, setZoom] = useState<MapZoomKey>('world')

  const continentPaths = useMemo(() => CONTINENT_POLYGONS.map(polyPath), [])

  const vb = useMemo(() => {
    const z = ZOOM_PRESETS[zoom]
    const [x1, y1] = project(z.lonMin, z.latMax)
    const [x2, y2] = project(z.lonMax, z.latMin)
    return {
      x: x1,
      y: y1,
      w: Math.max(20, x2 - x1),
      h: Math.max(15, y2 - y1),
      str: `${x1.toFixed(1)} ${y1.toFixed(1)} ${(x2 - x1).toFixed(1)} ${(y2 - y1).toFixed(1)}`,
    }
  }, [zoom])

  const pinScale = vb.w / MAP_W

  const activeEv = useMemo(() => {
    if (selectedCityId) {
      const f = evaluations.find((e) => e.city.id === selectedCityId)
      if (f) return f
    }
    return evaluations.find((e) => e.city.id === 'shanghai') || evaluations[0] || null
  }, [evaluations, selectedCityId])

  const showAllLabels = zoom === 'china' || zoom === 'sea_jp' || zoom === 'na'

  return (
    <div className="space-y-2">
      {/* Map Zoom Focus Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
        {(Object.keys(ZOOM_PRESETS) as MapZoomKey[]).map((k) => {
          const active = zoom === k
          return (
            <button
              key={k}
              type="button"
              onClick={() => setZoom(k)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap transition-all ${
                active
                  ? 'bg-sky-400/22 text-sky-100 border border-sky-300/50'
                  : 'bg-white/6 text-slate-300/75 border border-white/10 hover:text-white'
              }`}
            >
              {ZOOM_PRESETS[k].label}
            </button>
          )
        })}
      </div>

      {/* Cartographic Map Frame */}
      <div className="relative rounded-2xl bg-[#07101C] border border-sky-200/12 overflow-hidden">
        <svg viewBox={vb.str} className="w-full h-[218px] block select-none">
          <defs>
            <radialGradient id="oceanHalo" cx="50%" cy="45%" r="65%">
              <stop offset="0%" stopColor="#122742" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#060E18" stopOpacity="1" />
            </radialGradient>
          </defs>

          <rect x="0" y="0" width={MAP_W} height={MAP_H} fill="url(#oceanHalo)" />

          {/* Subtle Latitude & Longitude Graticule */}
          {[-30, 0, 30, 60].map((lat) => {
            const [, y] = project(0, lat)
            return (
              <line
                key={`lat-${lat}`}
                x1="0"
                y1={y}
                x2={MAP_W}
                y2={y}
                stroke={lat === 0 ? 'rgba(148,184,224,0.16)' : 'rgba(148,184,224,0.08)'}
                strokeWidth={0.8 * pinScale}
                strokeDasharray={lat === 0 ? undefined : `${3 * pinScale} ${4 * pinScale}`}
              />
            )
          })}
          {[-120, -60, 0, 60, 120].map((lon) => {
            const [x] = project(lon, 0)
            return (
              <line
                key={`lon-${lon}`}
                x1={x}
                y1="0"
                x2={x}
                y2={MAP_H}
                stroke="rgba(148,184,224,0.08)"
                strokeWidth={0.8 * pinScale}
              />
            )
          })}

          {/* Stylized World Continents */}
          {continentPaths.map((d, i) => (
            <path
              key={i}
              d={d}
              fill="#15263C"
              stroke="rgba(148, 184, 224, 0.28)"
              strokeWidth={0.75 * pinScale}
              strokeLinejoin="round"
            />
          ))}

          {/* City Iso-Capital Pins */}
          {evaluations.map((ev) => {
            const [cx, cy] = project(ev.geo.lon, ev.geo.lat)
            const isSelected = activeEv?.city.id === ev.city.id
            const baseR = (isSelected ? 6.6 : 4.2) * Math.max(0.32, Math.sqrt(pinScale))
            const off = LABEL_OFFSET[ev.city.id] || { dx: 5, dy: 2, anchor: 'start' as const }
            const fontSize = Math.max(2.6, 8.6 * Math.pow(pinScale, 0.72))
            const dxScaled = off.dx * Math.pow(pinScale, 0.72)
            const dyScaled = off.dy * Math.pow(pinScale, 0.72)

            return (
              <g
                key={ev.city.id}
                onClick={() => onSelectCity(ev.city.id)}
                className="cursor-pointer"
              >
                {/* Invisible generous hit target */}
                <circle cx={cx} cy={cy} r={baseR * 2.4} fill="transparent" />

                {/* Selection halo */}
                {isSelected && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={baseR * 2.0}
                    fill={ev.tierMeta.color}
                    fillOpacity="0.28"
                  />
                )}

                {/* Main Tier Pin */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={baseR}
                  fill={ev.tierMeta.color}
                  stroke={isSelected ? '#FFFFFF' : '#07101C'}
                  strokeWidth={(isSelected ? 1.8 : 0.9) * Math.max(0.32, Math.sqrt(pinScale))}
                />

                {/* City label on zoomed views or selected pin */}
                {(showAllLabels || isSelected) && (
                  <text
                    x={cx + dxScaled}
                    y={cy + dyScaled}
                    textAnchor={off.anchor}
                    fill={isSelected ? '#FFDF6B' : '#E2E8F0'}
                    fontSize={isSelected ? fontSize * 1.15 : fontSize}
                    fontWeight={isSelected ? '900' : '700'}
                    style={{
                      paintOrder: 'stroke',
                      stroke: 'rgba(7, 16, 28, 0.92)',
                      strokeWidth: `${fontSize * 0.34}px`,
                      strokeLinejoin: 'round',
                    }}
                  >
                    {ev.geo.shortName}
                  </text>
                )}
              </g>
            )
          })}
        </svg>

        {/* Compact Legend Strip */}
        <div className="px-3 py-1.5 border-t border-white/8 bg-[#0A1525]/85 flex items-center justify-between gap-1 text-[10px]">
          <div className="flex items-center gap-2.5 flex-wrap">
            {(['x7', 'x35', 'x2', 'x1', 'locked'] as const).map((tk) => (
              <span key={tk} className="inline-flex items-center gap-1 text-slate-200/85 font-semibold">
                <span
                  className="w-2 h-2 rounded-full inline-block"
                  style={{ backgroundColor: ATLAS_TIER_META[tk].color }}
                />
                {ATLAS_TIER_META[tk].shortLabel}
              </span>
            ))}
          </div>
          <span className="text-amber-200/85 shrink-0 font-semibold">点城看升级年限</span>
        </div>
      </div>

      {/* Selected Pin Quick Card with Live +1 / +2 Upgrade Years */}
      {activeEv && (
        <button
          type="button"
          onClick={() => onOpenDetail(activeEv)}
          className="w-full flex items-center justify-between gap-2.5 rounded-2xl bg-[#0D1A2B]/90 border border-sky-200/15 px-3 py-2 text-left active:scale-[0.99] transition-transform"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={activeEv.artwork}
              alt={activeEv.city.name}
              className="w-11 h-11 rounded-xl object-cover border border-white/15 shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[13px] font-black text-white">
                  {activeEv.country.flag} {activeEv.city.name}
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-black"
                  style={{
                    backgroundColor: activeEv.tierMeta.softBg,
                    color: activeEv.tierMeta.textColor,
                  }}
                >
                  {activeEv.tierMeta.emoji} {activeEv.tierMeta.label} · 当地中位生活 {activeEv.equivMultiple.toFixed(1)} 倍
                </span>
              </div>
              <div className="text-[10.5px] font-bold num mt-0.5 flex items-center gap-1.5 flex-wrap">
                {activeEv.unlockedTier === 'x7' ? (
                  <span className="text-amber-200">
                    🏆 已登顶大富豪 · 10年净资产 ×{activeEv.wealth10YrMult.toFixed(1)}
                  </span>
                ) : (
                  <>
                    {activeEv.upgrade1 && (
                      <span style={{ color: activeEv.upgrade1.targetColor }}>
                        🚀 {activeEv.upgrade1.isUnlockStep ? '复利' : '升一级 '}
                        {formatUpgradeYears(activeEv.upgrade1.yearsFromNow)}→{activeEv.upgrade1.targetShortLabel}
                      </span>
                    )}
                    {activeEv.upgrade2 && (
                      <>
                        <span className="text-slate-500">·</span>
                        <span style={{ color: activeEv.upgrade2.targetColor }}>
                          升两级 {formatUpgradeYears(activeEv.upgrade2.yearsFromNow)}→{activeEv.upgrade2.targetShortLabel}
                        </span>
                      </>
                    )}
                  </>
                )}
              </div>
              <div className="text-[10px] text-slate-400 truncate mt-0.5">
                月可花 {formatMoney(activeEv.affordableMonthlyNetUsd, currency, false)} · 升级均含下一档默认额外投资
              </div>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-sky-300 shrink-0" />
        </button>
      )}
    </div>
  )
}
