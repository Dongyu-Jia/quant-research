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
  MAX_EXTRA_INCOME_USD,
  buildCityTierMatrices,
  capitalUsdToSlider,
  computeCityTierGapAnalysis,
  computeCustomCityUpgradePlan,
  evaluateCitiesForCapital,
  extraIncomeUsdToSlider,
  formatAnnualIncomeShort,
  formatAxisCapital,
  formatExactHeroCapital,
  formatUpgradeYears,
  sliderToCapitalUsd,
  sliderToExtraIncomeUsd,
  type AtlasRegionKey,
  type AtlasTierKey,
  type CityAtlasEvaluation,
  type CompoundingPaceMode,
  type DisasterRuleMode,
  type ExtraInvestmentMode,
} from './data/isoCapitalEngine'
import { NativeRangeSlider } from './components/NativeRangeSlider'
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
    initialParams.get('cur') === 'CNY' ? 'CNY' : 'USD'
  )

  // Default capital: $3M USD (or ¥300万 if explicitly opened with ?cur=CNY)
  const [capitalUsd, setCapitalUsd] = useState<number>(() => {
    const rawUsd = Number(initialParams.get('usd'))
    if (Number.isFinite(rawUsd) && rawUsd >= 50_000) return rawUsd
    const rawWan = Number(initialParams.get('wan'))
    if (Number.isFinite(rawWan) && rawWan >= 50) return (rawWan * 10_000) / USD_TO_CNY
    return initialParams.get('cur') === 'CNY' ? 3_000_000 / USD_TO_CNY : 3_000_000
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
  const [annualExtraIncomeUsd, setAnnualExtraIncomeUsd] = useState<number>(() => {
    const raw = Number(initialParams.get('inc'))
    if (Number.isFinite(raw) && raw > 0) return Math.min(MAX_EXTRA_INCOME_USD, raw)
    return 0
  })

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

  // Precompute all 41 cities × 4 tiers (pure independence thresholds, undistorted by side income)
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
        annualExtraIncomeUsd,
      }),
    [allMatrices, capitalUsd, disasterMode, extraMode, paceMode, annualExtraIncomeUsd]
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

  const detailChosenTier: LifestyleTierId =
    pinnedTier || (detailEv ? detailEv.displayTier : 'x2')

  const detailUpgradePlan = useMemo(() => {
    if (!detailEv) return null
    return computeCustomCityUpgradePlan({
      cityEval: detailEv,
      capitalUsd,
      chosenTier: detailChosenTier,
      paceMode,
      annualExtraIncomeUsd,
    })
  }, [detailEv, capitalUsd, detailChosenTier, paceMode, annualExtraIncomeUsd])

  const detailTierGapAnalysis = useMemo(() => {
    if (!detailEv) return null
    return computeCityTierGapAnalysis({
      countryId: detailEv.country.id,
      cityId: detailEv.city.id,
      housingMode,
      usFilingStatus,
      annualExtraIncomeUsd,
      currency,
    })
  }, [detailEv, housingMode, usFilingStatus, annualExtraIncomeUsd, currency])

  const openCityModal = (cityId: string) => {
    setSelectedCityId(cityId)
    setDetailCityId(cityId)
    setPinnedTier(null)
  }

  const switchModalCity = (cityId: string) => {
    setSelectedCityId(cityId)
    setDetailCityId(cityId)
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
    if (annualExtraIncomeUsd > 0) url.searchParams.set('inc', String(Math.round(annualExtraIncomeUsd)))
    else url.searchParams.delete('inc')
    window.history.replaceState({}, '', url.toString())
  }, [capitalUsd, currency, housingMode, disasterMode, extraMode, annualExtraIncomeUsd])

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
    const isCustomOpen = detailUpgradePlan && detailUpgradePlan.cityEval.city.id === ev.city.id
    const tId = isCustomOpen ? detailUpgradePlan.chosenTier : ev.displayTier
    const snap = ev.tiers[tId]
    const exRatio = isCustomOpen
      ? Math.max(0, Math.min(3.0, detailUpgradePlan.autoExtraRatio))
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

            {/* Logarithmic Tap-Anywhere Capital Slider */}
            <div className="pt-0.5 space-y-1">
              <div className="flex items-center gap-2.5">
                <span className="text-[10px] font-bold text-slate-400 num shrink-0">
                  {currency === 'CNY' ? '100万' : '$150k'}
                </span>
                <NativeRangeSlider
                  value={sliderVal}
                  min={0}
                  max={1000}
                  step={4}
                  color="#FFDF6B"
                  ariaLabel="滑动或点击调整退休本金"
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

            {/* Non-linear After-Tax Extra Annual Income Slider (default 0, max $500k/yr, fine small-earner resolution) */}
            <div className="rounded-2xl bg-black/28 border border-white/10 px-3 py-2 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-slate-200">💼 额外税后年收入</span>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`font-black num ${
                      annualExtraIncomeUsd > 0 ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    {annualExtraIncomeUsd > 0
                      ? `+${formatAnnualIncomeShort(annualExtraIncomeUsd, currency)}`
                      : `${formatAnnualIncomeShort(0, currency)}（纯靠本金）`}
                  </span>
                  {annualExtraIncomeUsd > 0 && (
                    <button
                      type="button"
                      onClick={() => setAnnualExtraIncomeUsd(0)}
                      className="rounded-md bg-white/10 px-1.5 py-0.5 text-[9.5px] font-bold text-slate-200"
                    >
                      归零
                    </button>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold text-slate-400 num shrink-0">0</span>
                <NativeRangeSlider
                  value={extraIncomeUsdToSlider(annualExtraIncomeUsd)}
                  min={0}
                  max={1000}
                  step={4}
                  color="#34D399"
                  ariaLabel="滑动调节额外税后年收入"
                  onChange={(sv) => setAnnualExtraIncomeUsd(sliderToExtraIncomeUsd(sv, currency))}
                />
                <span className="text-[10px] font-bold text-slate-400 num shrink-0">
                  {currency === 'CNY' ? '361万' : '$500k'}
                </span>
              </div>
              <div className="flex items-center justify-between text-[9px] text-slate-500 num px-3">
                <span>0</span>
                <span>{currency === 'CNY' ? '8万' : '$11k'}</span>
                <span>{currency === 'CNY' ? '33万' : '$45k'}</span>
                <span>{currency === 'CNY' ? '141万' : '$195k'}</span>
                <span>{currency === 'CNY' ? '361万($50万)' : '$500k'}</span>
              </div>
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
                onSelectCity={setSelectedCityId}
                onOpenDetail={(ev) => openCityModal(ev.city.id)}
              />
            ) : (
              <IsoWorldMap
                evaluations={allEvaluations}
                currency={currency}
                selectedCityId={selectedCityId}
                onSelectCity={setSelectedCityId}
                onOpenDetail={(ev) => openCityModal(ev.city.id)}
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
                        onClick={() => openCityModal(ev.city.id)}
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

                          {/* Top-right Plain-Language Local Multiple */}
                          <div className="absolute top-2 right-2 rounded-full bg-black/62 backdrop-blur-md px-2 py-0.5 text-[9.5px] font-black text-amber-200 num">
                            当地中位{ev.equivMultiple.toFixed(1)}倍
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

        {/* ==================== CITY LIFESTYLE DOSSIER & UPGRADE SANDBOX MODAL ==================== */}
        {detailEv && detailUpgradePlan && (() => {
          const activeTier = detailUpgradePlan.chosenTier
          const activeSnap = detailEv.tiers[activeTier]
          const activeMeta = ATLAS_TIER_META[activeTier]
          const activeArtwork = detailEv.city.tierImages[activeTier]
          const activeFlavor = detailEv.country.tierFlavor[activeTier]
          return (
          <div
            className="fixed inset-0 z-50 bg-black/72 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setDetailCityId(null)}
          >
            <div
              className="w-full max-w-[440px] max-h-[90dvh] rounded-t-[28px] sm:rounded-[28px] bg-[#0B1628] border-t sm:border border-sky-200/18 overflow-hidden flex flex-col shadow-2xl anim-fade-up"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Full-bleed City × Chosen Tier Painting Banner */}
              <div className="relative h-40 shrink-0">
                <img
                  src={activeArtwork}
                  alt={detailEv.city.name}
                  className={`w-full h-full object-cover ${
                    detailUpgradePlan.shortfallUsd > 0 ? 'grayscale-[45%] brightness-75' : ''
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

                <div className="absolute bottom-2.5 left-4 right-4 flex items-end justify-between gap-2">
                  <div>
                    <div
                      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-black text-white mb-1"
                      style={{ backgroundColor: activeMeta.badgeBg }}
                    >
                      <span>{activeMeta.emoji}</span>
                      <span>
                        {detailEv.unlockedTier === 'locked'
                          ? `暂未解锁 · 达成 ${Math.round(detailEv.progressToNext * 100)}%`
                          : `预览：${activeMeta.label} · 相当于当地中位家庭生活 ${detailEv.equivMultiple.toFixed(1)} 倍`}
                      </span>
                    </div>
                    <h3 className="text-2xl font-black text-white leading-tight">
                      {detailEv.country.flag} {detailEv.city.name}
                    </h3>
                    <p className="text-[11px] text-slate-200/85 mt-0.5">{detailEv.city.poeticLine}</p>
                  </div>
                </div>
              </div>

              {/* Scrollable Dossier + Interactive Local Upgrade Sandbox */}
              <div className="flex-1 overflow-y-auto px-4 pt-2 pb-5 space-y-3.5">
                {/* Interactive City + Lifestyle Tier + Auto-Extra Slider + Ordered Upgrade Ladder */}
                <CityUpgradeSandbox
                  plan={detailUpgradePlan}
                  allEvaluations={allEvaluations}
                  capitalUsd={capitalUsd}
                  annualExtraIncomeUsd={annualExtraIncomeUsd}
                  currency={currency}
                  housingMode={housingMode}
                  paceLabel={paceMode === 'conservative_2000' ? '2000股灾保守复利' : '历史稳健中枢'}
                  embeddedInModal
                  onSelectCity={switchModalCity}
                  onSelectTier={setPinnedTier}
                  onChangeCapitalUsd={setCapitalUsd}
                  onChangeExtraIncomeUsd={setAnnualExtraIncomeUsd}
                />

                {/* Poetic lifestyle quote for active chosen tier */}
                <div className="rounded-2xl bg-white/6 border border-white/10 px-3.5 py-2.5 text-xs text-amber-100/95 leading-relaxed">
                  “{activeFlavor.speech}”
                </div>

                {/* US Tax Notice if US city */}
                {activeSnap.usTax.isApplicable && (
                  <div className="rounded-2xl bg-sky-500/12 border border-sky-400/25 px-3 py-2 text-[11px] text-sky-100/90 leading-snug">
                    <span className="font-black text-sky-200">
                      🇺🇸 已计入美国税（{activeSnap.usTax.stateLabel}）：
                    </span>
                    按普通应税账户测算，该档综合投资税率约{' '}
                    <span className="font-black num">
                      {(activeSnap.usTax.effectiveRateOnGross * 100).toFixed(1)}%
                    </span>
                    ，门槛已自动包含缴税所需本金。
                  </div>
                )}

                {/* 4-Tier Capital Ladder for THIS City */}
                <div className="rounded-2xl bg-[#101F35] border border-white/10 p-3 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-300">
                    <span>{detailEv.city.name} 4 档完整门槛（含各档默认额外投资）</span>
                    <span className="text-[#FFDF6B] num">
                      你当前 {formatAxisCapital(capitalUsd, currency)}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['x1', 'x2', 'x35', 'x7'] as LifestyleTierId[]).map((tk) => {
                      const snap = detailEv.tiers[tk]
                      const req = snap.totalRequiredUsd
                      const reached = capitalUsd >= req
                      const isCurrent = activeTier === tk
                      const meta = ATLAS_TIER_META[tk]
                      return (
                        <button
                          key={tk}
                          type="button"
                          onClick={() => setPinnedTier(tk)}
                          className={`rounded-xl p-2 text-center border transition-all ${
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
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Real Concrete Lifestyle Breakdown (住吃行医玩) matching active chosen tier */}
                <div className="space-y-1.5">
                  <div className="text-xs font-black text-white px-0.5">
                    在这里的真实生活 Style（{activeMeta.label}配置 · 月花 {formatMoney(activeSnap.plan.monthlyUsd, currency, false)}）
                  </div>
                  <div className="space-y-1.5">
                    {activeSnap.plan.items.slice(0, 5).map((item) => (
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

                {/* BOTTOM ANALYSIS: Default Extra-Investment Years Between Lifestyle Tiers in THIS City */}
                {detailTierGapAnalysis && (() => {
                  const useHist = paceMode === 'historical_avg'
                  const fmtGap = (y: number | null) =>
                    y === null ? '>100年' : y <= 0.05 ? '0年' : y < 10 ? `${y.toFixed(1)}年` : `${Math.round(y)}年`
                  const primaryTotal = useHist
                    ? detailTierGapAnalysis.totalStepUpHistoricalAvg
                    : detailTierGapAnalysis.totalStepUpConservative
                  const altTotal = useHist
                    ? detailTierGapAnalysis.totalStepUpConservative
                    : detailTierGapAnalysis.totalStepUpHistoricalAvg
                  const primaryDirect = useHist
                    ? detailTierGapAnalysis.directX1ToX7HistoricalAvg
                    : detailTierGapAnalysis.directX1ToX7Conservative
                  const maxStepYrs = Math.max(
                    10,
                    ...detailTierGapAnalysis.steps.map((s) =>
                      (useHist ? s.yearsHistoricalAvg : s.yearsConservative) ?? 50
                    )
                  )
                  return (
                    <div className="rounded-2xl bg-[#0F1E33] border border-sky-200/18 p-3.5 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[12.5px] font-black text-white">
                            ⏳ {detailEv.city.name}各生活水平之间隔了多少年
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            假设刚好踩中各档默认门槛（含默认额外投资），靠纯复利跨到下一档所需年限
                          </div>
                        </div>
                        <span className="rounded-full bg-sky-400/15 border border-sky-300/30 px-2 py-0.5 text-[9.5px] font-bold text-sky-200 shrink-0">
                          {useHist ? '历史中枢' : '2000保守'}
                        </span>
                      </div>

                      <div className="space-y-2">
                        {detailTierGapAnalysis.steps.map((st) => {
                          const yMain = useHist ? st.yearsHistoricalAvg : st.yearsConservative
                          const yAlt = useHist ? st.yearsConservative : st.yearsHistoricalAvg
                          const barPct =
                            yMain === null
                              ? 100
                              : Math.max(6, Math.min(100, (yMain / maxStepYrs) * 100))
                          return (
                            <div
                              key={`${st.fromTier}-${st.toTier}`}
                              className="rounded-xl bg-black/28 border border-white/8 px-3 py-2 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 text-[11px] font-black min-w-0">
                                  <span style={{ color: st.fromColor }}>
                                    {st.fromEmoji} {st.fromLabel}
                                    <span className="text-[9.5px] font-bold opacity-80">
                                      (+{st.fromExtraPct}%)
                                    </span>
                                  </span>
                                  <span className="text-slate-500">→</span>
                                  <span style={{ color: st.toColor }}>
                                    {st.toEmoji} {st.toLabel}
                                    <span className="text-[9.5px] font-bold opacity-80">
                                      (+{st.toExtraPct}%)
                                    </span>
                                  </span>
                                </div>
                                <div className="text-right shrink-0">
                                  <span
                                    className="text-[14px] font-black num"
                                    style={{ color: st.toColor }}
                                  >
                                    {fmtGap(yMain)}
                                  </span>
                                </div>
                              </div>

                              <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${barPct}%`,
                                    background: `linear-gradient(90deg, ${st.fromColor}, ${st.toColor})`,
                                  }}
                                />
                              </div>

                              <div className="flex items-center justify-between text-[9.5px] text-slate-400 num">
                                <span>
                                  {formatAxisCapital(st.fromReqUsd, currency)} →{' '}
                                  {formatAxisCapital(st.toReqUsd, currency)}
                                  {st.ratioMult > 0 ? `（${st.ratioMult.toFixed(1)}×）` : ''}
                                </span>
                                <span>
                                  {useHist ? '2000保守 ' : '历史中枢 '}
                                  {fmtGap(yAlt)}
                                </span>
                              </div>
                            </div>
                          )
                        })}
                      </div>

                      {/* Full Ladder Summary */}
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-xl bg-white/[0.04] border border-white/8 px-2.5 py-2">
                          <div className="text-[9.5px] text-slate-400">平民 → 大富豪（逐级全程）</div>
                          <div className="text-[15px] font-black text-[#FFDF6B] num mt-0.5">
                            {fmtGap(primaryTotal)}
                          </div>
                          <div className="text-[9.5px] text-slate-400 num">
                            不换档硬憋直冲 {fmtGap(primaryDirect)}
                          </div>
                        </div>
                        <div className="rounded-xl bg-white/[0.04] border border-white/8 px-2.5 py-2">
                          <div className="text-[9.5px] text-slate-400">
                            {useHist ? '2000股灾保守口径全程' : '历史稳健中枢口径全程'}
                          </div>
                          <div className="text-[15px] font-black text-sky-200 num mt-0.5">
                            {fmtGap(altTotal)}
                          </div>
                          <div className="text-[9.5px] text-slate-400">
                            {housingMode === 'buy' ? '当前：全款买房口径' : '当前：租房自由口径'}
                          </div>
                        </div>
                      </div>

                      <div className="rounded-xl bg-sky-500/10 border border-sky-400/20 px-2.5 py-2 text-[10.5px] text-sky-100/90 leading-relaxed">
                        💡 {detailTierGapAnalysis.insightText}
                      </div>
                    </div>
                  )
                })()}
              </div>
            </div>
          </div>
          )
        })()}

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
