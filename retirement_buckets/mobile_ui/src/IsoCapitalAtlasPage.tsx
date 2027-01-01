import React, { useEffect, useMemo, useState } from 'react'
import {
  ArrowUpRight,
  ChevronLeft,
  Compass,
  Edit3,
  Map as MapIcon,
  Share2,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react'
import {
  DISASTER_OPTIONS,
  USD_TO_CNY,
  formatMoney,
  type CurrencyMode,
  type DisasterCutKey,
  type LifestyleTierId,
} from './data/worldConfig'
import type { HousingMode } from './data/budgetBreakdown'
import type { UsFilingStatus } from './data/usTaxModel'
import {
  ATLAS_REGIONS,
  ATLAS_TIER_META,
  ATLAS_TIER_ORDER,
  HERO_PRESETS_CNY_WAN,
  HERO_PRESETS_USD_K,
  buildCityTierMatrices,
  capitalUsdToSlider,
  computeCustomCityUpgradePlan,
  evaluateCitiesForCapital,
  formatAxisCapital,
  formatExactHeroCapital,
  formatUpgradeYears,
  sliderToCapitalUsd,
  type AtlasRegionKey,
  type AtlasTierKey,
  type CityAtlasEvaluation,
  type CompoundingPaceMode,
  type DisasterRuleMode,
  type ExtraInvestmentMode,
} from './data/isoCapitalEngine'
import { ThumbOnlySlider } from './components/ThumbOnlySlider'
import { CityUpgradeSandbox } from './components/CityUpgradeSandbox'
import { IsoContourChart } from './components/IsoContourChart'
import { IsoWorldMap } from './components/IsoWorldMap'
import { AtlasShareModal } from './components/AtlasShareModal'

type VisualTab = 'contour' | 'map'

export default function IsoCapitalAtlasPage() {
  const initialParams = useMemo(() => {
    if (typeof window === 'undefined') return new URLSearchParams()
    return new URLSearchParams(window.location.search)
  }, [])

  const [currency, setCurrency] = useState<CurrencyMode>(() =>
    initialParams.get('cur') === 'USD' ? 'USD' : 'CNY'
  )

  // Default capital: ¥1,000万 (~$1.385M) for CNY or $1.5M for USD
  const [capitalUsd, setCapitalUsd] = useState<number>(() => {
    const rawUsd = Number(initialParams.get('usd'))
    if (Number.isFinite(rawUsd) && rawUsd >= 50_000) return rawUsd
    const rawWan = Number(initialParams.get('wan'))
    if (Number.isFinite(rawWan) && rawWan >= 50) return (rawWan * 10_000) / USD_TO_CNY
    return initialParams.get('cur') === 'USD' ? 1_500_000 : 10_000_000 / USD_TO_CNY
  })

  const [housingMode, setHousingMode] = useState<HousingMode>(() =>
    initialParams.get('hm') === 'buy' ? 'buy' : 'rent'
  )
  // Default: follow each tier's Passport rule (x1:+8%/0折, x2:+25%/6折, x35:+50%/6折, x7:+100%/100%浪)
  const [disasterMode, setDisasterMode] = useState<DisasterRuleMode>(() => {
    const d = initialParams.get('d')
    if (d === '0' || d === '60' || d === '100') return d
    return 'tier_default'
  })
  const [extraMode, setExtraMode] = useState<ExtraInvestmentMode>(() => {
    const ex = initialParams.get('exm')
    if (ex === 'zero' || ex === 'flat_25' || ex === 'flat_50' || ex === 'tier_default') return ex
    return 'tier_default'
  })
  const [usFilingStatus, setUsFilingStatus] = useState<UsFilingStatus>('mfj')
  const [paceMode, setPaceMode] = useState<CompoundingPaceMode>(() =>
    initialParams.get('pace') === 'avg' ? 'historical_avg' : 'conservative_2000'
  )

  const [visualTab, setVisualTab] = useState<VisualTab>(() =>
    initialParams.get('tab') === 'map' ? 'map' : 'contour'
  )
  const [regionFilter, setRegionFilter] = useState<AtlasRegionKey>('all')
  const [tierFilter, setTierFilter] = useState<AtlasTierKey | 'all'>('all')
  const [selectedCityId, setSelectedCityId] = useState<string | null>(
    () => initialParams.get('city') || 'shanghai'
  )
  const [pinnedTier, setPinnedTier] = useState<LifestyleTierId | null>(() => {
    const t = initialParams.get('tier')
    return t === 'x1' || t === 'x2' || t === 'x35' || t === 'x7' ? t : null
  })
  const [detailCityId, setDetailCityId] = useState<string | null>(
    () => initialParams.get('detail') || null
  )
  const [editingInput, setEditingInput] = useState(false)
  const [inputDraft, setInputDraft] = useState('')
  const [showAdvancedRule, setShowAdvancedRule] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)

  // Precompute all 41 cities × 4 tiers whenever economic rule toggles change
  const allMatrices = useMemo(
    () =>
      buildCityTierMatrices({
        housingMode,
        disasterMode,
        extraMode,
        usFilingStatus,
      }),
    [housingMode, disasterMode, extraMode, usFilingStatus]
  )

  const { evaluations: allEvaluations, summary: globalSummary } = useMemo(
    () =>
      evaluateCitiesForCapital({
        matrices: allMatrices,
        capitalUsd,
        disasterMode,
        extraMode,
        paceMode,
      }),
    [allMatrices, capitalUsd, disasterMode, extraMode, paceMode]
  )

  // Region-filtered evaluations for chart & list
  const regionEvaluations = useMemo(() => {
    if (regionFilter === 'all') return allEvaluations
    return allEvaluations.filter((e) => e.geo.region === regionFilter)
  }, [allEvaluations, regionFilter])

  // Tier-grouped list for visual city style gallery
  const groupedTiers = useMemo(() => {
    const targetList =
      tierFilter === 'all'
        ? regionEvaluations
        : regionEvaluations.filter((e) => e.unlockedTier === tierFilter)

    return ATLAS_TIER_ORDER.map((tk) => ({
      tierKey: tk,
      meta: ATLAS_TIER_META[tk],
      cities: targetList
        .filter((e) => e.unlockedTier === tk)
        .sort((a, b) => b.equivMultiple - a.equivMultiple),
    })).filter((g) => g.cities.length > 0)
  }, [regionEvaluations, tierFilter])

  const detailEv = useMemo(
    () => allEvaluations.find((e) => e.city.id === detailCityId) || null,
    [allEvaluations, detailCityId]
  )

  const selectedCityEval = useMemo(
    () =>
      allEvaluations.find((e) => e.city.id === selectedCityId) ||
      allEvaluations.find((e) => e.city.id === 'shanghai') ||
      allEvaluations[0] ||
      null,
    [allEvaluations, selectedCityId]
  )

  const effectiveChosenTier: LifestyleTierId =
    pinnedTier || (selectedCityEval ? selectedCityEval.displayTier : 'x2')

  const customUpgradePlan = useMemo(() => {
    if (!selectedCityEval) return null
    return computeCustomCityUpgradePlan({
      cityEval: selectedCityEval,
      capitalUsd,
      chosenTier: effectiveChosenTier,
      paceMode,
    })
  }, [selectedCityEval, capitalUsd, effectiveChosenTier, paceMode])

  const handleSelectCitySynced = (cityId: string) => {
    setSelectedCityId(cityId)
    setPinnedTier(null)
  }

  const ruleBadgeLabel = useMemo(() => {
    const exTxt =
      extraMode === 'tier_default'
        ? '含默认额外投资'
        : extraMode === 'zero'
          ? '纯生活门槛(0%)'
          : extraMode === 'flat_25'
            ? '统一+25%额外'
            : '统一+50%额外'
    if (disasterMode === 'tier_default') return exTxt
    const dOpt = DISASTER_OPTIONS.find((d) => d.key === disasterMode)
    return `${exTxt} · ${dOpt?.shortTitle || ''}`
  }, [extraMode, disasterMode])

  // Sync compact query params for easy bookmarking/sharing
  useEffect(() => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (currency === 'CNY') {
      url.searchParams.set('wan', String(Math.round((capitalUsd * USD_TO_CNY) / 10_000)))
      url.searchParams.delete('usd')
    } else {
      url.searchParams.set('usd', String(Math.round(capitalUsd)))
      url.searchParams.delete('wan')
    }
    url.searchParams.set('cur', currency)
    if (housingMode === 'buy') url.searchParams.set('hm', 'buy')
    else url.searchParams.delete('hm')
    if (disasterMode !== 'tier_default') url.searchParams.set('d', disasterMode)
    else url.searchParams.delete('d')
    if (extraMode !== 'tier_default') url.searchParams.set('exm', extraMode)
    else url.searchParams.delete('exm')
    window.history.replaceState({}, '', url.toString())
  }, [capitalUsd, currency, housingMode, disasterMode, extraMode])

  const heroFmt = formatExactHeroCapital(capitalUsd, currency)
  const sliderVal = capitalUsdToSlider(capitalUsd)

  const startDirectEdit = () => {
    if (currency === 'CNY') {
      setInputDraft(String(Math.round((capitalUsd * USD_TO_CNY) / 10_000)))
    } else {
      setInputDraft(String(Math.round(capitalUsd / 10_000)))
    }
    setEditingInput(true)
  }

  const commitDirectEdit = () => {
    const parsed = Number(inputDraft.replace(/[^\d.]/g, ''))
    if (Number.isFinite(parsed) && parsed > 0) {
      if (currency === 'CNY') {
        const clampedWan = Math.max(50, Math.min(30_000, parsed))
        setCapitalUsd((clampedWan * 10_000) / USD_TO_CNY)
      } else {
        // USD input in 万美元 (e.g. 150 = $1.5M)
        const clampedWanUsd = Math.max(10, Math.min(5_000, parsed))
        setCapitalUsd(clampedWanUsd * 10_000)
      }
    }
    setEditingInput(false)
  }

  const buildPassportDeepLink = (ev: CityAtlasEvaluation) => {
    const isCustomSelected =
      customUpgradePlan && customUpgradePlan.cityEval.city.id === ev.city.id
    const tId = isCustomSelected ? customUpgradePlan.chosenTier : ev.displayTier
    const snap = ev.tiers[tId]
    const exRatio = isCustomSelected
      ? Math.max(0, Math.min(3.0, customUpgradePlan.autoExtraRatio))
      : snap.extraRatio
    const q = new URLSearchParams({
      c: ev.country.id,
      city: ev.city.id,
      t: tId,
      d: snap.disasterKey,
      cur: currency,
      hm: housingMode,
      ex: exRatio.toFixed(2),
      step: '3',
    })
    return `./?${q.toString()}`
  }

  return (
    <div className="min-h-[100dvh] w-full bg-[#050B14] text-[#F4F6F8] flex justify-center sm:py-4 sm:px-4">
      <div className="relative w-full max-w-[440px] min-h-[100dvh] sm:min-h-[840px] sm:rounded-[34px] sm:border sm:border-sky-200/15 sm:shadow-[0_28px_90px_rgba(0,0,0,0.78)] bg-[#08111E] flex flex-col overflow-x-hidden">
        {/* ==================== TOP COMPACT NAV ==================== */}
        <header className="sticky top-0 z-30 bg-[#08111E]/92 backdrop-blur-xl border-b border-sky-200/10 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <a
            href="./"
            className="inline-flex items-center gap-1 rounded-full bg-white/8 hover:bg-white/14 border border-white/12 px-2.5 py-1 text-[11.5px] font-bold text-slate-200 active:scale-95 transition-transform"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>退休护照</span>
          </a>

          <div className="flex items-center gap-1.5 min-w-0">
            <Compass className="w-4 h-4 text-[#FFDF6B] shrink-0" />
            <span className="text-[13.5px] font-black tracking-tight text-white truncate">
              等退休金额图
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-full bg-white/8 border border-white/12 p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setCurrency('CNY')}
                className={`px-2 py-0.5 rounded-full transition-colors ${
                  currency === 'CNY' ? 'bg-white text-slate-950' : 'text-slate-300'
                }`}
              >
                ¥
              </button>
              <button
                type="button"
                onClick={() => setCurrency('USD')}
                className={`px-2 py-0.5 rounded-full transition-colors ${
                  currency === 'USD' ? 'bg-white text-slate-950' : 'text-slate-300'
                }`}
              >
                $
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              aria-label="分享等退休金额图海报"
              className="w-7 h-7 rounded-full bg-[#FFDF6B]/18 border border-[#FFDF6B]/45 text-[#FFDF6B] flex items-center justify-center active:scale-90 transition-transform"
            >
              <Share2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        <main className="flex-1 px-3.5 pt-3.5 pb-10 space-y-4">
          {/* ==================== HERO INPUT DECK ==================== */}
          <section className="rounded-3xl bg-gradient-to-b from-[#112138] to-[#0B1728] border border-sky-200/14 p-4 space-y-3 shadow-[0_14px_40px_rgba(0,0,0,0.35)]">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11.5px] font-semibold text-slate-300/80">
                  输入你的退休本金 · 看全球 {globalSummary.totalCities} 城生活段位
                </div>

                {editingInput ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      commitDirectEdit()
                    }}
                    className="mt-1.5 flex items-center gap-1.5"
                  >
                    <span className="text-xl font-black text-[#FFDF6B]">
                      {currency === 'CNY' ? '¥' : '$'}
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      autoFocus
                      value={inputDraft}
                      onChange={(e) => setInputDraft(e.target.value)}
                      onBlur={commitDirectEdit}
                      className="w-28 rounded-xl bg-black/45 border border-[#FFDF6B]/60 px-2.5 py-1 text-2xl font-black text-white num outline-none"
                    />
                    <span className="text-sm font-bold text-slate-200">
                      {currency === 'CNY' ? '万元' : '万美元'}
                    </span>
                    <button
                      type="submit"
                      className="ml-1 rounded-xl bg-[#FFDF6B] text-slate-950 px-2.5 py-1.5 text-xs font-black"
                    >
                      确定
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={startDirectEdit}
                    className="mt-0.5 group inline-flex items-baseline gap-1 text-left"
                  >
                    <span className="text-xl font-black text-[#FFDF6B]">
                      {currency === 'CNY' ? '¥' : '$'}
                    </span>
                    <span className="text-[36px] leading-none font-black tracking-tight text-white num">
                      {heroFmt.primaryNumber}
                    </span>
                    <span className="text-base font-black text-[#FFDF6B]/95">
                      {heroFmt.primaryUnit}
                    </span>
                    <Edit3 className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#FFDF6B] ml-1 self-center" />
                  </button>
                )}

                <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-300/80 num flex-wrap">
                  <span>{heroFmt.secondaryText}</span>
                  <span className="text-slate-500">|</span>
                  <span className="text-emerald-300/95 font-bold">
                    {extraMode === 'tier_default' ? '小康口径月领 ' : '月均安全提取 '}
                    {formatMoney(globalSummary.grossMonthlyAllUsd, currency, false)}
                  </span>
                </div>
              </div>

              <div className="shrink-0 text-right rounded-2xl bg-black/30 border border-white/10 px-2.5 py-1.5">
                <div className="text-[10px] text-slate-400">可躺平城市</div>
                <div className="text-lg font-black text-white num leading-tight">
                  {globalSummary.unlockedCount}
                  <span className="text-[11px] font-semibold text-slate-400">
                    /{globalSummary.totalCities}
                  </span>
                </div>
              </div>
            </div>

            {/* Logarithmic Thumb-Only Slider (Mobile-scroll safe!) */}
            <div className="pt-0.5 space-y-1">
              <div className="flex items-center gap-2.5">
                <span className="text-[10px] font-bold text-slate-400 num shrink-0">
                  {currency === 'CNY' ? '100万' : '$150k'}
                </span>
                <ThumbOnlySlider
                  value={sliderVal}
                  min={0}
                  max={1000}
                  step={4}
                  color="#FFDF6B"
                  ariaLabel="拖动调整退休本金"
                  onChange={(v) => setCapitalUsd(sliderToCapitalUsd(v, currency))}
                />
                <span className="text-[10px] font-bold text-slate-400 num shrink-0">
                  {currency === 'CNY' ? '1.5亿' : '$20M'}
                </span>
              </div>
            </div>

            {/* 1-Tap Preset Capital Chips */}
            <div className="grid grid-cols-5 gap-1.5">
              {currency === 'CNY'
                ? HERO_PRESETS_CNY_WAN.map((wan) => {
                    const usdVal = (wan * 10_000) / USD_TO_CNY
                    const active = Math.abs(capitalUsd - usdVal) / usdVal < 0.03
                    return (
                      <button
                        key={wan}
                        type="button"
                        onClick={() => setCapitalUsd(usdVal)}
                        className={`py-1.5 rounded-xl text-[11.5px] font-black num transition-all active:scale-95 ${
                          active
                            ? 'bg-[#FFDF6B] text-slate-950 shadow-[0_4px_14px_rgba(255,223,107,0.32)]'
                            : 'bg-white/7 text-slate-200 border border-white/10 hover:bg-white/12'
                        }`}
                      >
                        {wan}万
                      </button>
                    )
                  })
                : HERO_PRESETS_USD_K.map((k) => {
                    const usdVal = k * 1_000
                    const active = Math.abs(capitalUsd - usdVal) / usdVal < 0.03
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setCapitalUsd(usdVal)}
                        className={`py-1.5 rounded-xl text-[11.5px] font-black num transition-all active:scale-95 ${
                          active
                            ? 'bg-[#FFDF6B] text-slate-950 shadow-[0_4px_14px_rgba(255,223,107,0.32)]'
                            : 'bg-white/7 text-slate-200 border border-white/10 hover:bg-white/12'
                        }`}
                      >
                        {k >= 1000 ? `$${k / 1000}M` : `$${k}k`}
                      </button>
                    )
                  })}
            </div>

            {/* Compact Housing & Rule Bar */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <div className="inline-flex rounded-xl bg-black/35 border border-white/10 p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setHousingMode('rent')}
                  className={`px-2.5 py-1 rounded-lg transition-all ${
                    housingMode === 'rent' ? 'bg-sky-500/30 text-sky-100' : 'text-slate-400'
                  }`}
                >
                  🏠 租房自由
                </button>
                <button
                  type="button"
                  onClick={() => setHousingMode('buy')}
                  className={`px-2.5 py-1 rounded-lg transition-all ${
                    housingMode === 'buy' ? 'bg-amber-400/25 text-amber-100' : 'text-slate-400'
                  }`}
                >
                  🏡 全款买房
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowAdvancedRule((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                  showAdvancedRule || extraMode === 'tier_default'
                    ? 'bg-sky-500/20 border-sky-400/40 text-sky-100'
                    : 'bg-white/6 border-white/10 text-slate-300'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3 shrink-0" />
                <span className="truncate max-w-[146px]">{ruleBadgeLabel}</span>
              </button>
            </div>

            {/* Collapsible Stress Rule Drawer */}
            {showAdvancedRule && (
              <div className="rounded-2xl bg-black/35 border border-white/10 p-3 space-y-2.5 anim-fade-up">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-[10.5px] font-bold text-slate-200">
                      额外投资复利垫（与退休护照口径同步）
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { k: 'tier_default', title: '随档默认（推荐）', sub: '平民+8% 小康+25% 小阀+50% 大富豪+100%' },
                        { k: 'zero', title: '纯生活最低门槛', sub: '0% 额外投资 · 只算刚性底线' },
                        { k: 'flat_25', title: '全档统一 +25%', sub: '各档均留 25% 复利火箭仓' },
                        { k: 'flat_50', title: '全档统一 +50%', sub: '各档均留 50% 复利火箭仓' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.k}
                        type="button"
                        onClick={() => setExtraMode(opt.k)}
                        className={`rounded-xl px-2.5 py-1.5 text-left border transition-all ${
                          extraMode === opt.k
                            ? 'bg-[#FFDF6B]/20 border-[#FFDF6B]/70 text-white'
                            : 'bg-white/5 border-white/10 text-slate-300/80'
                        }`}
                      >
                        <div className="text-[11px] font-black">{opt.title}</div>
                        <div className="text-[9.5px] text-slate-300/75 leading-tight mt-0.5">{opt.sub}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-1.5 border-t border-white/8">
                  <div className="text-[10.5px] font-bold text-slate-300 mb-1.5">
                    大跌年策略（2000–2026 双桶抗压门槛）
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    <button
                      type="button"
                      onClick={() => setDisasterMode('tier_default')}
                      className={`rounded-xl px-1.5 py-1.5 text-[10.5px] font-bold border text-center transition-all ${
                        disasterMode === 'tier_default'
                          ? 'bg-sky-400/25 border-sky-300/60 text-white'
                          : 'bg-white/5 border-white/10 text-slate-300/80'
                      }`}
                    >
                      随档默认
                    </button>
                    {DISASTER_OPTIONS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setDisasterMode(opt.key)}
                        className={`rounded-xl px-1.5 py-1.5 text-[10.5px] font-bold border text-center transition-all ${
                          disasterMode === opt.key
                            ? 'bg-sky-400/25 border-sky-300/60 text-white'
                            : 'bg-white/5 border-white/10 text-slate-300/80'
                        }`}
                      >
                        {opt.key === '0' ? '🚗零提' : opt.key === '60' ? '🏠6折' : '🥂全领'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/8">
                  <div className="text-[10.5px] text-slate-300">升级复利测算口径（扣通胀实盘）</div>
                  <div className="inline-flex rounded-lg bg-white/8 p-0.5 text-[10.5px] font-bold">
                    <button
                      type="button"
                      onClick={() => setPaceMode('conservative_2000')}
                      className={`px-2 py-0.5 rounded-md ${
                        paceMode === 'conservative_2000' ? 'bg-[#FFDF6B] text-slate-950' : 'text-slate-300'
                      }`}
                    >
                      2000股灾保守
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaceMode('historical_avg')}
                      className={`px-2 py-0.5 rounded-md ${
                        paceMode === 'historical_avg' ? 'bg-[#FFDF6B] text-slate-950' : 'text-slate-300'
                      }`}
                    >
                      历史稳健中枢
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/8">
                  <div className="text-[10.5px] text-slate-300">美国城市报税口径（自动算联邦+州税）</div>
                  <div className="inline-flex rounded-lg bg-white/8 p-0.5 text-[10.5px] font-bold">
                    <button
                      type="button"
                      onClick={() => setUsFilingStatus('mfj')}
                      className={`px-2 py-0.5 rounded-md ${
                        usFilingStatus === 'mfj' ? 'bg-white text-slate-950' : 'text-slate-300'
                      }`}
                    >
                      夫妻合报
                    </button>
                    <button
                      type="button"
                      onClick={() => setUsFilingStatus('single')}
                      className={`px-2 py-0.5 rounded-md ${
                        usFilingStatus === 'single' ? 'bg-white text-slate-950' : 'text-slate-300'
                      }`}
                    >
                      单身
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* ==================== INTERACTIVE CITY + TIER + EXTRA SANDBOX ==================== */}
          {customUpgradePlan && (
            <CityUpgradeSandbox
              plan={customUpgradePlan}
              allEvaluations={allEvaluations}
              capitalUsd={capitalUsd}
              currency={currency}
              housingMode={housingMode}
              onSelectCity={handleSelectCitySynced}
              onSelectTier={setPinnedTier}
              onChangeCapitalUsd={setCapitalUsd}
              onOpenDetail={(ev) => setDetailCityId(ev.city.id)}
            />
          )}

          {/* ==================== THE HERO VISUAL: 等退休金额图 ==================== */}
          <section className="rounded-3xl bg-[#101D2F]/85 border border-sky-200/14 p-3.5 space-y-3">
            {/* Switcher between Contour Profile & Geo Map + Region Filter */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex rounded-xl bg-black/40 border border-white/10 p-0.5 text-[11.5px] font-black shrink-0">
                  <button
                    type="button"
                    onClick={() => setVisualTab('contour')}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg whitespace-nowrap transition-all ${
                      visualTab === 'contour'
                        ? 'bg-[#FFDF6B] text-slate-950 shadow-sm'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                    <span>等高线图</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisualTab('map')}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg whitespace-nowrap transition-all ${
                      visualTab === 'map'
                        ? 'bg-[#FFDF6B] text-slate-950 shadow-sm'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <MapIcon className="w-3.5 h-3.5 shrink-0" />
                    <span>世界地图</span>
                  </button>
                </div>

                <span className="text-[10.5px] font-semibold text-slate-400 whitespace-nowrap">
                  {visualTab === 'contour' ? '4条段位等高线' : '全球41城坐标'}
                </span>
              </div>

              {visualTab === 'contour' && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {ATLAS_REGIONS.map((r) => (
                    <button
                      key={r.key}
                      type="button"
                      onClick={() => setRegionFilter(r.key)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap transition-colors ${
                        regionFilter === r.key
                          ? 'bg-sky-400/25 text-sky-100 border border-sky-300/45'
                          : 'bg-white/6 text-slate-300/80 border border-white/8 hover:text-white'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {visualTab === 'contour' ? (
              <IsoContourChart
                evaluations={regionEvaluations}
                capitalUsd={capitalUsd}
                currency={currency}
                selectedCityId={selectedCityId}
                customPlan={customUpgradePlan}
                onSelectCity={handleSelectCitySynced}
                onOpenDetail={(ev) => setDetailCityId(ev.city.id)}
              />
            ) : (
              <IsoWorldMap
                evaluations={allEvaluations}
                currency={currency}
                selectedCityId={selectedCityId}
                onSelectCity={handleSelectCitySynced}
                onOpenDetail={(ev) => setDetailCityId(ev.city.id)}
              />
            )}

            {/* Proportional 5-Tier Spectrum Bar */}
            <div className="space-y-1.5 pt-0.5">
              <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-black/40 border border-white/10">
                {ATLAS_TIER_ORDER.map((tk) => {
                  const cnt = globalSummary.counts[tk]
                  if (cnt <= 0) return null
                  const pct = (cnt / Math.max(globalSummary.totalCities, 1)) * 100
                  return (
                    <button
                      key={tk}
                      type="button"
                      aria-label={`筛选${ATLAS_TIER_META[tk].label}`}
                      onClick={() => setTierFilter((cur) => (cur === tk ? 'all' : tk))}
                      style={{ width: `${pct}%`, backgroundColor: ATLAS_TIER_META[tk].color }}
                      className="h-full transition-all hover:brightness-110"
                    />
                  )
                })}
              </div>
              <div className="flex items-center justify-between gap-1 text-[10.5px] flex-wrap">
                {ATLAS_TIER_ORDER.map((tk) => {
                  const cnt = globalSummary.counts[tk]
                  const meta = ATLAS_TIER_META[tk]
                  const active = tierFilter === tk
                  return (
                    <button
                      key={tk}
                      type="button"
                      onClick={() => setTierFilter((cur) => (cur === tk ? 'all' : tk))}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-bold transition-all ${
                        active
                          ? 'bg-white/18 text-white ring-1 ring-white/40'
                          : 'text-slate-300/80 hover:text-white'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: meta.color }}
                      />
                      <span>{meta.shortLabel}</span>
                      <span className="num text-white">{cnt}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </section>

          {/* ==================== TIER-GROUPED LIFESTYLE GALLERY ==================== */}
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <div>
                <h2 className="text-[15px] font-black text-white">各城市生活 Style 图鉴</h2>
                <p className="text-[11px] text-slate-400">
                  配图随你的本金实时换档 · 点击任意城市展开住吃行医玩详情
                </p>
              </div>
              {tierFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setTierFilter('all')}
                  className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold text-sky-200 shrink-0"
                >
                  显示全部
                </button>
              )}
            </div>

            {groupedTiers.map(({ tierKey, meta, cities }) => (
              <div key={tierKey} className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-base leading-none">{meta.emoji}</span>
                    <span className="text-[14px] font-black" style={{ color: meta.textColor }}>
                      {meta.label}
                    </span>
                    <span className="text-[11px] font-bold text-slate-400 num">
                      ({cities.length}城)
                    </span>
                  </div>
                  <span className="text-[10.5px] text-slate-400">{meta.vibeTag}</span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {cities.map((ev) => {
                    const isLocked = ev.unlockedTier === 'locked'
                    const nextMeta = ev.nextTierKey ? ATLAS_TIER_META[ev.nextTierKey] : null
                    return (
                      <button
                        key={ev.city.id}
                        type="button"
                        onClick={() => {
                          setSelectedCityId(ev.city.id)
                          setDetailCityId(ev.city.id)
                        }}
                        className="group relative rounded-2xl overflow-hidden bg-[#0E1B2D] border border-white/12 text-left shadow-md active:scale-[0.98] transition-transform flex flex-col"
                      >
                        {/* Real City × Unlocked Tier Artwork */}
                        <div className="relative h-[108px] w-full overflow-hidden">
                          <img
                            src={ev.artwork}
                            alt={`${ev.city.name} · ${meta.label}`}
                            loading="lazy"
                            className={`w-full h-full object-cover transition-transform duration-500 group-hover:scale-105 ${
                              isLocked ? 'grayscale-[55%] brightness-75' : ''
                            }`}
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-[#091220] via-[#091220]/30 to-transparent" />

                          {/* Top-left Tier Badge */}
                          <div
                            className="absolute top-2 left-2 rounded-full px-2 py-0.5 text-[10px] font-black text-white backdrop-blur-md shadow"
                            style={{ backgroundColor: meta.badgeBg }}
                          >
                            {meta.emoji} {meta.shortLabel}
                          </div>

                          {/* Top-right Continuous Local Multiple */}
                          <div className="absolute top-2 right-2 rounded-full bg-black/55 backdrop-blur-md px-1.5 py-0.5 text-[10px] font-black text-amber-200 num">
                            {ev.equivMultiple.toFixed(1)}×
                          </div>

                          {/* Bottom-left City Name */}
                          <div className="absolute bottom-1.5 left-2.5 right-2 flex items-baseline justify-between gap-1">
                            <span className="text-[13.5px] font-black text-white drop-shadow truncate">
                              {ev.country.flag} {ev.city.name}
                            </span>
                          </div>
                        </div>

                        {/* Lifestyle Style Snippet & Upgrade Progress */}
                        <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                          <p className="text-[10.5px] leading-snug text-slate-200/88 line-clamp-2">
                            {isLocked
                              ? `已达 1× 躺平门槛的 ${Math.round(ev.progressToNext * 100)}%，还差 ${formatMoney(ev.gapToNextUsd, currency)}`
                              : ev.flavorTagline.replace(/^[^·]+·\s*/, '')}
                          </p>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[9.5px] text-slate-400 num">
                              <span>
                                {ev.unlockedTier === 'x7'
                                  ? `超顶配 +${Math.round(((ev.equivMultiple - 7) / 7) * 100)}%`
                                  : nextMeta
                                    ? `距${nextMeta.shortLabel} ${Math.round(ev.progressToNext * 100)}%`
                                    : ''}
                              </span>
                              <span className="text-slate-300 font-semibold">
                                月{formatMoney(ev.affordableMonthlyNetUsd, currency)}
                              </span>
                            </div>
                            <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(8, Math.round(ev.progressToNext * 100))}%`,
                                  backgroundColor: meta.color,
                                }}
                              />
                            </div>

                            {/* Automatic +1 / +2 Tier Upgrade Countdown (includes next tier's extra investment) */}
                            <div className="pt-1 border-t border-white/8 text-[9.5px] leading-snug num space-y-0.5">
                              {ev.unlockedTier === 'x7' ? (
                                <div className="text-amber-200/90 font-bold">
                                  🏆 已登顶 · 10年净资产 ×{ev.wealth10YrMult.toFixed(1)}
                                </div>
                              ) : (
                                <>
                                  {ev.upgrade1 && (
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="text-slate-400 truncate">
                                        {ev.upgrade1.isUnlockStep ? '复利解锁' : '升一级'}→{ev.upgrade1.targetShortLabel}
                                      </span>
                                      <span className="font-black shrink-0" style={{ color: ev.upgrade1.targetColor }}>
                                        {formatUpgradeYears(ev.upgrade1.yearsFromNow)}
                                      </span>
                                    </div>
                                  )}
                                  {ev.upgrade2 && (
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="text-slate-400/85 truncate">
                                        升两级→{ev.upgrade2.targetShortLabel}
                                      </span>
                                      <span className="font-bold shrink-0" style={{ color: ev.upgrade2.targetColor }}>
                                        {formatUpgradeYears(ev.upgrade2.yearsFromNow)}
                                      </span>
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </section>
        </main>

        {/* ==================== CITY LIFESTYLE DOSSIER BOTTOM SHEET ==================== */}
        {detailEv && (
          <div
            className="fixed inset-0 z-50 bg-black/72 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setDetailCityId(null)}
          >
            <div
              className="w-full max-w-[440px] max-h-[88dvh] rounded-t-[28px] sm:rounded-[28px] bg-[#0B1628] border-t sm:border border-sky-200/18 overflow-hidden flex flex-col shadow-2xl anim-fade-up"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Full-bleed City × Tier Painting Banner */}
              <div className="relative h-44 shrink-0">
                <img
                  src={detailEv.artwork}
                  alt={detailEv.city.name}
                  className={`w-full h-full object-cover ${
                    detailEv.unlockedTier === 'locked' ? 'grayscale-[45%] brightness-75' : ''
                  }`}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#0B1628] via-[#0B1628]/35 to-black/30" />

                <button
                  type="button"
                  onClick={() => setDetailCityId(null)}
                  className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/50 backdrop-blur-md border border-white/20 flex items-center justify-center text-white active:scale-90"
                  aria-label="关闭详单"
                >
                  <X className="w-4 h-4" />
                </button>

                <div className="absolute bottom-3 left-4 right-4 flex items-end justify-between gap-2">
                  <div>
                    <div className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-black text-white mb-1" style={{ backgroundColor: detailEv.tierMeta.badgeBg }}>
                      <span>{detailEv.tierMeta.emoji}</span>
                      <span>
                        {detailEv.unlockedTier === 'locked'
                          ? `暂未解锁 · 达成 ${Math.round(detailEv.progressToNext * 100)}%`
                          : `${detailEv.tierMeta.label}自由 · 相当于当地 ${detailEv.equivMultiple.toFixed(1)}× 中位`}
                      </span>
                    </div>
                    <h3 className="text-2xl font-black text-white leading-tight">
                      {detailEv.country.flag} {detailEv.city.name}
                    </h3>
                    <p className="text-[11.5px] text-slate-200/85 mt-0.5">{detailEv.city.poeticLine}</p>
                  </div>
                </div>
              </div>

              {/* Scrollable Dossier Content */}
              <div className="flex-1 overflow-y-auto px-4 pt-2 pb-5 space-y-3.5">
                {/* Poetic lifestyle quote */}
                <div className="rounded-2xl bg-white/6 border border-white/10 px-3.5 py-2.5 text-xs text-amber-100/95 leading-relaxed">
                  “{detailEv.flavorSpeech}”
                </div>

                {/* Cashflow & Tax Reality Row */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-2xl bg-[#101F35] border border-sky-200/12 p-3">
                    <div className="text-[10.5px] text-slate-400">你的本金在此城每月税后可花</div>
                    <div className="text-lg font-black text-emerald-300 num mt-0.5">
                      {formatMoney(detailEv.affordableMonthlyNetUsd, currency, false)}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5 num">
                      该档基准 {formatMoney(detailEv.tierBaselineMonthlyUsd, currency, false)}/月
                    </div>
                  </div>
                  <div className="rounded-2xl bg-[#101F35] border border-sky-200/12 p-3">
                    <div className="text-[10.5px] text-slate-400">
                      {detailEv.unlockedTier === 'x7'
                        ? '超出大富豪门槛'
                        : detailEv.nextTierKey
                          ? `升级「${ATLAS_TIER_META[detailEv.nextTierKey].label}」还差`
                          : '升级进度'}
                    </div>
                    <div className="text-lg font-black text-[#FFDF6B] num mt-0.5">
                      {detailEv.unlockedTier === 'x7'
                        ? `+${formatMoney(detailEv.surplusAboveTierUsd, currency)}`
                        : formatMoney(detailEv.gapToNextUsd, currency)}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      {housingMode === 'buy'
                        ? `含全款置业 ${formatMoney(detailEv.activeSnapshot.homePriceUsd, currency)}`
                        : '租房模式 · 全部本金复利'}
                    </div>
                  </div>
                </div>

                {/* US Tax Notice if US city */}
                {detailEv.activeSnapshot.usTax.isApplicable && (
                  <div className="rounded-2xl bg-sky-500/12 border border-sky-400/25 px-3 py-2 text-[11px] text-sky-100/90 leading-snug">
                    <span className="font-black text-sky-200">
                      🇺🇸 已计入美国税（{detailEv.activeSnapshot.usTax.stateLabel}）：
                    </span>
                    按普通应税账户测算，该档综合投资税率约{' '}
                    <span className="font-black num">
                      {(detailEv.activeSnapshot.usTax.effectiveRateOnGross * 100).toFixed(1)}%
                    </span>
                    ，门槛已自动包含缴税所需本金。
                  </div>
                )}

                {/* 4-Tier Capital Ladder for THIS City */}
                <div className="rounded-2xl bg-[#101F35] border border-white/10 p-3 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-300">
                    <span>{detailEv.city.name} 4 档永续门槛标尺</span>
                    <span className="text-[#FFDF6B] num">
                      你当前 {formatAxisCapital(capitalUsd, currency)}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['x1', 'x2', 'x35', 'x7'] as LifestyleTierId[]).map((tk) => {
                      const snap = detailEv.tiers[tk]
                      const req = snap.totalRequiredUsd
                      const reached = capitalUsd >= req
                      const isCurrent = detailEv.unlockedTier === tk
                      const meta = ATLAS_TIER_META[tk]
                      return (
                        <div
                          key={tk}
                          className={`rounded-xl p-2 text-center border ${
                            isCurrent
                              ? 'bg-white/14 border-[#FFDF6B]'
                              : reached
                                ? 'bg-white/7 border-white/14'
                                : 'bg-black/25 border-white/6 opacity-60'
                          }`}
                        >
                          <div className="text-[10.5px] font-black" style={{ color: meta.textColor }}>
                            {meta.emoji} {meta.shortLabel}
                          </div>
                          <div className="text-[11px] font-black text-white num mt-0.5">
                            {formatAxisCapital(req, currency)}
                          </div>
                          <div className="text-[9px] text-slate-400 num mt-0.5">
                            {snap.extraRatio > 0 ? `+${Math.round(snap.extraRatio * 100)}%额外` : '纯门槛'}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* Automatic Real-Compounding Upgrade Timeline (+1 Tier / +2 Tiers) */}
                <div className="rounded-2xl bg-gradient-to-br from-[#13253E] to-[#0D1A2B] border border-amber-300/25 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-black text-amber-200">
                      🚀 靠默认额外投资 · 自动升级路线图
                    </span>
                    <span className="text-[9.5px] text-slate-400">
                      {paceMode === 'conservative_2000' ? '2000股灾保守复利' : '历史稳健中枢'}
                    </span>
                  </div>

                  {detailEv.unlockedTier === 'x7' ? (
                    <div className="rounded-xl bg-amber-400/12 border border-amber-300/30 px-3 py-2 text-[11px] text-amber-100 leading-relaxed">
                      你在此城已达到顶配 <span className="font-black">🛥️ 大富豪</span>（含 +
                      {Math.round(detailEv.tiers.x7.extraRatio * 100)}% 额外投资）。按扣通胀实盘复利测算，边花边滚雪球
                      <span className="font-black text-[#FFDF6B] num"> 10 年后实际净资产约 ×{detailEv.wealth10YrMult.toFixed(2)}</span>。
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {detailEv.upgrade1 && (
                        <div className="rounded-xl bg-black/30 border border-white/10 px-3 py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[11.5px] font-black text-white flex items-center gap-1.5">
                              <span>{detailEv.upgrade1.isUnlockStep ? '第 1 步 · 解锁' : '升一级'}</span>
                              <span style={{ color: detailEv.upgrade1.targetColor }}>
                                {detailEv.upgrade1.targetEmoji} {detailEv.upgrade1.targetLabel}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400 mt-0.5 num">
                              需打平 {formatAxisCapital(detailEv.upgrade1.targetRequiredUsd, currency)}
                              （已含该档 +{detailEv.upgrade1.targetExtraPct}% 额外投资）
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div
                              className="text-base font-black num leading-none"
                              style={{ color: detailEv.upgrade1.targetColor }}
                            >
                              {formatUpgradeYears(detailEv.upgrade1.yearsFromNow)}
                            </div>
                            <div className="text-[9.5px] text-slate-400 mt-0.5">
                              {detailEv.upgrade1.isUnlockStep ? '本金复利解锁' : '边花边升级'}
                            </div>
                          </div>
                        </div>
                      )}

                      {detailEv.upgrade2 && (
                        <div className="rounded-xl bg-black/30 border border-white/10 px-3 py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[11.5px] font-black text-white flex items-center gap-1.5">
                              <span>{detailEv.upgrade1?.isUnlockStep ? '第 2 步 · 再升' : '升两级'}</span>
                              <span style={{ color: detailEv.upgrade2.targetColor }}>
                                {detailEv.upgrade2.targetEmoji} {detailEv.upgrade2.targetLabel}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400 mt-0.5 num">
                              需打平 {formatAxisCapital(detailEv.upgrade2.targetRequiredUsd, currency)}
                              （已含该档 +{detailEv.upgrade2.targetExtraPct}% 额外投资）
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div
                              className="text-base font-black num leading-none"
                              style={{ color: detailEv.upgrade2.targetColor }}
                            >
                              {formatUpgradeYears(detailEv.upgrade2.yearsFromNow)}
                            </div>
                            <div className="text-[9.5px] text-slate-400 mt-0.5">累计年限</div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="text-[9.5px] text-slate-400/90 leading-snug">
                    注：每次升级都要求实际购买力资产同时打平下一档的生活桶、下一档默认额外投资（+25%/+50%/+100%）以及美股税负/换房差价，并按扣通胀后的真实复利逐年滚算。
                  </div>
                </div>

                {/* Real Concrete Lifestyle Breakdown (住吃行医玩) */}
                <div className="space-y-1.5">
                  <div className="text-xs font-black text-white px-0.5">
                    在这里的真实生活 Style（{ATLAS_TIER_META[detailEv.displayTier].label}配置）
                  </div>
                  <div className="space-y-1.5">
                    {detailEv.activeSnapshot.plan.items.slice(0, 5).map((item) => (
                      <div
                        key={item.key}
                        className="rounded-2xl bg-white/[0.045] border border-white/8 px-3 py-2 flex items-start justify-between gap-2.5"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <span className="text-sm leading-none mt-0.5 shrink-0">{item.emoji}</span>
                          <div className="min-w-0">
                            <div className="text-[11.5px] font-bold text-white">{item.label}</div>
                            <div className="text-[10.5px] text-slate-300/80 leading-snug mt-0.5">
                              {item.detail}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-black text-slate-200 num shrink-0">
                          {formatMoney(item.monthlyUsd, currency, false)}/月
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* CTA: Deep-link straight into Full Retirement Passport */}
                <a
                  href={buildPassportDeepLink(detailEv)}
                  className="w-full flex items-center justify-center gap-1.5 rounded-full bg-[#FFDF6B] text-slate-950 py-3.5 text-[13.5px] font-black shadow-lg active:scale-[0.98] transition-transform"
                >
                  <span>用此配置打开完整退休护照（看27年回测与持仓）</span>
                  <ArrowUpRight className="w-4 h-4" />
                </a>
              </div>
            </div>
          </div>
        )}

        {/* ==================== SHAREABLE ATLAS POSTER MODAL ==================== */}
        <AtlasShareModal
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          evaluations={allEvaluations}
          summary={globalSummary}
          capitalUsd={capitalUsd}
          currency={currency}
          housingMode={housingMode}
          disasterLabel={ruleBadgeLabel}
        />
      </div>
    </div>
  )
}
