import React, { useEffect, useMemo, useState } from 'react'
import {
  BarChart3,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Rocket,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { ambientMusic } from './utils/ambientMusic'
import { AnnualPayoutChart, type AnnualLedgerCompact } from './components/AnnualPayoutChart'
import { AnnualWithdrawalChart } from './components/AnnualWithdrawalChart'
import { ImmersiveStage } from './components/ImmersiveStage'
import { MonthlyBudgetReview } from './components/MonthlyBudgetReview'
import { RocketGrowthChart } from './components/RocketGrowthChart'
import { SharePosterModal } from './components/SharePosterModal'
import { ThumbOnlySlider } from './components/ThumbOnlySlider'
import {
  buildMonthlyBudgetPlan,
  DEFAULT_CATEGORY_SCALES,
  getCityBaseAnnualUsd,
  type BudgetCategoryKey,
  type CategoryScales,
  type HousingMode,
} from './data/budgetBreakdown'
import { computeUsRetirementTax, type UsFilingStatus } from './data/usTaxModel'
import {
  ASSET_FRIENDLY,
  BDC_TOP_HOLDINGS,
  COUNTRIES,
  DISASTER_OPTIONS,
  LIFESTYLE_TIERS,
  formatMoney,
  formatMoneyDual,
  getPersonaTitle,
  type AtmosphereType,
  type CountryId,
  type CurrencyMode,
  type DisasterCutKey,
  type LifestyleTierId,
} from './data/worldConfig'
import presetsRaw from './data/verifiedPresets.json'

interface CohortFactor {
  y: number
  h: number
  b: number
  s: number
}

interface SurplusModel {
  surplus_weights: Record<string, number>
  surplus_avg_real_cagr: number
  surplus_2000_real_cagr: number
  base_2000_real_cagr: number
  base_2000_end_ratio: number
  surplus_2000_end_ratio: number
  horizon_years: number
  cohorts: CohortFactor[]
}

interface PresetScheme {
  id: string
  name: string
  short_name: string
  mode: string
  b1_init_share: number
  refill_target_yrs: number
  b1_weights: Record<string, number>
  b2_weights: Record<string, number>
  effective_weights: Record<string, number>
  min_multiple: number
  rigid_multiple: number | null
  swr_pct: number
  min_div_coverage_ratio: number
  cohort_2000_div_coverage: number
  min_path_multiple: number
  worst_cohort: number
  cohort_2000_end_ratio: number
  cohort_2000_max_real_dd: number
  disaster_pct_2000: number
  portfolio_profile: {
    ann_real_vol?: number
    active_sector_count?: number
    max_single_weight?: number
  }
  disaster_years: number[]
  annual_ledger?: AnnualLedgerCompact[]
  spark: {
    years: string[]
    real_mult: number[]
    disaster: boolean[]
  }
  surplus_model: SurplusModel
}

interface CutEntry {
  disaster_cut: number
  robust: PresetScheme
}

const PRESETS = presetsRaw as unknown as {
  meta: {
    data_start: string
    data_end: string
    min_path_floor: number
    min_div_coverage: number
    max_single_weight: number
    universe: string[]
  }
  by_cut: Record<DisasterCutKey, CutEntry>
}

type SceneStep = 0 | 1 | 2 | 3 | 4 | 5
type QuickEditDrawer = null | 'city' | 'tier'
type Step1Dropdown = null | 'country' | 'city'

function getTierSpec(tId: LifestyleTierId) {
  return LIFESTYLE_TIERS.find((x) => x.id === tId) || LIFESTYLE_TIERS[1]
}

export default function App() {
  const initialParams = useMemo(() => {
    if (typeof window === 'undefined') return new URLSearchParams()
    return new URLSearchParams(window.location.search)
  }, [])

  const [step, setStep] = useState<SceneStep>(() => {
    const raw = initialParams.get('step')
    if (raw === null) return 0
    const s = Number(raw)
    return s >= 0 && s <= 5 ? (s as SceneStep) : 0
  })
  const [countryId, setCountryId] = useState<CountryId>(() => {
    const c = initialParams.get('c') as CountryId | null
    return c && COUNTRIES.some((x) => x.id === c) ? c : 'china'
  })
  const [cityId, setCityId] = useState<string>(() => {
    const c = initialParams.get('c') as CountryId | null
    const targetCountryId = c && COUNTRIES.some((x) => x.id === c) ? c : 'china'
    const ct = COUNTRIES.find((x) => x.id === targetCountryId) || COUNTRIES[0]
    const cid = initialParams.get('city')
    if (cid && ct.cities.some((x) => x.id === cid)) return cid
    if (ct.id === 'china' && ct.cities.some((x) => x.id === 'shanghai')) return 'shanghai'
    return ct.cities[0].id
  })
  const [tierId, setTierId] = useState<LifestyleTierId>(() => {
    const t = initialParams.get('t') as LifestyleTierId | null
    return t === 'x1' || t === 'x2' || t === 'x35' || t === 'x7' ? t : 'x2'
  })
  const [customBudgetRatio, setCustomBudgetRatio] = useState<number>(1.0)
  const [housingMode, setHousingMode] = useState<HousingMode>(() =>
    initialParams.get('hm') === 'buy' ? 'buy' : 'rent'
  )
  const [homePriceScale, setHomePriceScale] = useState<number>(1.0)
  const [categoryScales, setCategoryScales] = useState<CategoryScales>({
    ...DEFAULT_CATEGORY_SCALES,
  })
  const [disasterKey, setDisasterKey] = useState<DisasterCutKey>(() => {
    const d = initialParams.get('d') as DisasterCutKey | null
    if (d && ['0', '60', '100'].includes(d)) return d
    const t = initialParams.get('t') as LifestyleTierId | null
    const validT: LifestyleTierId =
      t === 'x1' || t === 'x2' || t === 'x35' || t === 'x7' ? t : 'x2'
    return getTierSpec(validT).defaultDisasterKey
  })
  const [currency, setCurrency] = useState<CurrencyMode>(() =>
    initialParams.get('cur') === 'USD' ? 'USD' : 'CNY'
  )
  const [usFilingStatus, setUsFilingStatus] = useState<UsFilingStatus>(() =>
    initialParams.get('fs') === 'single' ? 'single' : 'mfj'
  )

  // Tier-driven smart defaults (auto-linked internally without exposing jargon)
  const [extraRatio, setExtraRatio] = useState<number>(() => {
    const ex = initialParams.get('ex')
    if (ex !== null && Number.isFinite(Number(ex))) {
      return Math.max(0, Math.min(3.0, Number(ex)))
    }
    const t = initialParams.get('t') as LifestyleTierId | null
    const validT: LifestyleTierId =
      t === 'x1' || t === 'x2' || t === 'x35' || t === 'x7' ? t : 'x2'
    return getTierSpec(validT).defaultExtraRatio
  })

  const [quickEdit, setQuickEdit] = useState<QuickEditDrawer>(null)
  const [openDropdown, setOpenDropdown] = useState<Step1Dropdown>(null)
  const [showBdcDetail, setShowBdcDetail] = useState<boolean>(true)
  const [showBudgetSlider, setShowBudgetSlider] = useState<boolean>(false)
  const [showTechNote, setShowTechNote] = useState<boolean>(false)
  const [backtestMode, setBacktestMode] = useState<'nominal' | 'npv'>('nominal')
  const [musicOn, setMusicOn] = useState<boolean>(false)
  const [shareOpen, setShareOpen] = useState<boolean>(false)

  useEffect(() => {
    return () => {
      ambientMusic.stop(false)
    }
  }, [])

  const totalCityCount = useMemo(
    () => COUNTRIES.reduce((sum, c) => sum + c.cities.length, 0),
    []
  )

  const country = useMemo(
    () => COUNTRIES.find((c) => c.id === countryId) || COUNTRIES[0],
    [countryId]
  )
  const city = useMemo(
    () => country.cities.find((x) => x.id === cityId) || country.cities[0],
    [country, cityId]
  )
  const tier = useMemo(
    () => LIFESTYLE_TIERS.find((t) => t.id === tierId) || LIFESTYLE_TIERS[1],
    [tierId]
  )
  const disaster = useMemo(
    () => DISASTER_OPTIONS.find((d) => d.key === disasterKey) || DISASTER_OPTIONS[1],
    [disasterKey]
  )

  const handleSelectCountry = (nextId: CountryId) => {
    const nextCountry = COUNTRIES.find((c) => c.id === nextId) || COUNTRIES[0]
    const firstCity = nextCountry.cities[0].id
    setCountryId(nextId)
    setCityId(firstCity)
    setCustomBudgetRatio(1.0)
    setHomePriceScale(1.0)
    setCategoryScales({ ...DEFAULT_CATEGORY_SCALES })
  }

  const handleSelectCity = (nextCityId: string) => {
    setCityId(nextCityId)
    setCustomBudgetRatio(1.0)
    setHomePriceScale(1.0)
    setCategoryScales({ ...DEFAULT_CATEGORY_SCALES })
  }

  const handleSelectTier = (nextTier: LifestyleTierId) => {
    const spec = getTierSpec(nextTier)
    setTierId(nextTier)
    setCustomBudgetRatio(1.0)
    setHomePriceScale(1.0)
    setCategoryScales({ ...DEFAULT_CATEGORY_SCALES })
    setExtraRatio(spec.defaultExtraRatio)
    setDisasterKey(spec.defaultDisasterKey)
  }

  const handleChangeCategoryScale = (key: BudgetCategoryKey, scale: number) => {
    setCategoryScales((prev) => ({ ...prev, [key]: scale }))
  }

  const handleResetCategories = () => {
    setHomePriceScale(1.0)
    setCategoryScales({ ...DEFAULT_CATEGORY_SCALES })
  }

  const countryMedianUsd = useMemo(() => {
    const vals = country.cities.map((ct) => getCityBaseAnnualUsd(country.id, ct.id)).sort((a, b) => a - b)
    return vals.length ? vals[Math.floor(vals.length / 2)] : country.medianIncomeUsd
  }, [country])

  const monthlyBudgetPlan = useMemo(
    () =>
      buildMonthlyBudgetPlan({
        countryId: country.id,
        cityId: city.id,
        tierId: tier.id,
        customBudgetRatio,
        housingMode,
        homePriceScale,
        categoryScales,
      }),
    [
      country.id,
      city.id,
      tier.id,
      customBudgetRatio,
      housingMode,
      homePriceScale,
      categoryScales,
    ]
  )

  const annualUsd = useMemo(
    () => Math.max(4_800, Math.round(monthlyBudgetPlan.annualUsd)),
    [monthlyBudgetPlan.annualUsd]
  )
  const homePriceUsd = housingMode === 'buy' ? monthlyBudgetPlan.homePriceUsd : 0

  // Sync deep-link query params quietly (keep cover URL clean!)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (step === 0) {
      if (url.search) window.history.replaceState({}, '', url.pathname)
      return
    }
    url.searchParams.set('c', countryId)
    url.searchParams.set('city', city.id)
    url.searchParams.set('t', tierId)
    url.searchParams.set('d', disasterKey)
    url.searchParams.set('cur', currency)
    url.searchParams.set('hm', housingMode)
    url.searchParams.set('ex', extraRatio.toFixed(2))
    if (countryId === 'usa' && usFilingStatus === 'single') url.searchParams.set('fs', 'single')
    else url.searchParams.delete('fs')
    if (step >= 3) url.searchParams.set('step', String(step))
    else url.searchParams.delete('step')
    window.history.replaceState({}, '', url.toString())
  }, [countryId, city.id, tierId, disasterKey, currency, housingMode, extraRatio, usFilingStatus, step])

  const cutEntry = PRESETS.by_cut[disasterKey] || PRESETS.by_cut['60']
  const recScheme = cutEntry.robust

  const usTax = useMemo(
    () =>
      computeUsRetirementTax({
        countryId: country.id,
        cityId: city.id,
        netAnnualUsd: annualUsd,
        minMultiple: recScheme.min_multiple,
        effectiveWeights: recScheme.effective_weights,
        b2Weights: recScheme.b2_weights,
        extraRatio,
        surplusWeights: recScheme.surplus_model.surplus_weights,
        filingStatus: usFilingStatus,
      }),
    [country.id, city.id, annualUsd, recScheme, extraRatio, usFilingStatus]
  )

  // Gross annual withdrawal needed from living bucket: equals after-tax living expenses + living-bucket 1040 tax share
  const grossWithdrawalUsd = usTax.isApplicable ? usTax.grossAnnualUsd : annualUsd
  const baseCapUsd = recScheme.min_multiple * grossWithdrawalUsd
  const extraUsd = useMemo(
    () => (extraRatio <= 0.001 ? 0 : Math.round((baseCapUsd * extraRatio) / 1000) * 1000),
    [baseCapUsd, extraRatio]
  )
  const totalCapUsd = baseCapUsd + extraUsd
  const grandTotalUsd = totalCapUsd + homePriceUsd
  const dualGrandTotal = formatMoneyDual(grandTotalUsd)

  const extraMetrics = useMemo(() => {
    const sm = recScheme.surplus_model
    const totalStart = baseCapUsd + extraUsd
    const h2000 = Math.max(sm.horizon_years, 1)
    // In a 100% ordinary taxable US brokerage account, annual tax on extra bucket's dividends drags its compounding
    const annualDragKeep = Math.max(1 - usTax.extraAnnualTaxDrag, 0.5)
    const netSurplusEndRatio = sm.surplus_2000_end_ratio * Math.pow(annualDragKeep, h2000)

    const baseEnd2000 = baseCapUsd * sm.base_2000_end_ratio
    const surpEnd2000 = extraUsd * netSurplusEndRatio
    const totalEnd2000 = baseEnd2000 + surpEnd2000
    const blended2000Cagr =
      Math.pow(Math.max(totalEnd2000 / Math.max(totalStart, 1), 1e-6), 1 / h2000) - 1

    const cohortRows = (sm.cohorts || []).map((c) => {
      const cohortSurpMult = c.s * Math.pow(annualDragKeep, Math.max(c.h, 1))
      const endVal = baseCapUsd * c.b + extraUsd * cohortSurpMult
      const mult = Math.max(endVal / Math.max(totalStart, 1), 1e-6)
      const cagr = Math.pow(mult, 1 / Math.max(c.h, 1)) - 1
      return { year: c.y, mult, cagr, endVal }
    })
    const avgBlendedCagr =
      cohortRows.length > 0
        ? cohortRows.reduce((a, r) => a + r.cagr, 0) / cohortRows.length
        : blended2000Cagr

    return {
      totalStart,
      baseEnd2000,
      surpEnd2000,
      totalEnd2000,
      endMultiple: totalEnd2000 / Math.max(totalStart, 1),
      blended2000Cagr,
      avgBlendedCagr,
      surplusAvgCagr: Math.max(sm.surplus_avg_real_cagr - usTax.extraAnnualTaxDrag, 0),
      surplusWeights: sm.surplus_weights,
      surplusEndRatio: netSurplusEndRatio,
      cohortRows,
    }
  }, [recScheme, baseCapUsd, extraUsd, usTax.extraAnnualTaxDrag])

  const personaTitle = useMemo(
    () => getPersonaTitle(city.name, tierId),
    [city.name, tierId]
  )

  const activeStage = useMemo((): {
    image: string
    fallbackGrad: string
    atmosphere: AtmosphereType
    dimmed: boolean
    rocketIntensity: number
  } => {
    if (step === 0) {
      return {
        image: './scenes/cover_passport.webp',
        fallbackGrad: 'linear-gradient(180deg, #1E3A8A 0%, #EA580C 52%, #090D16 100%)',
        atmosphere: 'golden_motes',
        dimmed: false,
        rocketIntensity: 1.0,
      }
    }
    if (step === 1) {
      return {
        image: city.image,
        fallbackGrad: city.fallbackGrad,
        atmosphere: city.atmosphere,
        dimmed: false,
        rocketIntensity: 1.0,
      }
    }
    if (step === 2) {
      return {
        image: city.tierImages[tierId],
        fallbackGrad: city.fallbackGrad,
        atmosphere: tierId === 'x7' ? 'champagne' : city.atmosphere,
        dimmed: false,
        rocketIntensity: 1.0,
      }
    }
    if (step === 3) {
      return {
        image: city.tierImages[tierId],
        fallbackGrad: city.fallbackGrad,
        atmosphere: city.atmosphere,
        dimmed: true,
        rocketIntensity: 0.75,
      }
    }
    if (step === 4) {
      return {
        image: city.tierImages[tierId],
        fallbackGrad: city.fallbackGrad,
        atmosphere: extraRatio > 0.05 ? 'warp_stars' : city.atmosphere,
        dimmed: true,
        rocketIntensity: 0.75 + extraRatio * 1.15,
      }
    }
    // Step 5: Backtest & Annual Payout Chronicle — keep the user's chosen city×tier scene softly visible behind the charts
    return {
      image: city.tierImages[tierId],
      fallbackGrad: city.fallbackGrad,
      atmosphere: extraRatio > 0.05 ? 'warp_stars' : city.atmosphere,
      dimmed: true,
      rocketIntensity: 0.7 + extraRatio * 0.8,
    }
  }, [step, city, tierId, extraRatio])

  // Unified live-merged portfolio: folds Base Bucket 1 + Base Bucket 2 + Extra Investment Rocket into ONE 100% portfolio!
  const mergedPortfolio = useMemo(() => {
    const baseUsdMap: Record<string, number> = {}
    for (const [tk, w] of Object.entries(recScheme.b1_weights)) {
      baseUsdMap[tk] = (baseUsdMap[tk] || 0) + baseCapUsd * recScheme.b1_init_share * w
    }
    for (const [tk, w] of Object.entries(recScheme.b2_weights)) {
      baseUsdMap[tk] = (baseUsdMap[tk] || 0) + baseCapUsd * (1 - recScheme.b1_init_share) * w
    }
    const extraUsdMap: Record<string, number> = {}
    if (extraUsd > 0) {
      for (const [tk, w] of Object.entries(recScheme.surplus_model.surplus_weights)) {
        extraUsdMap[tk] = (extraUsdMap[tk] || 0) + extraUsd * w
      }
    }

    const allTickers = Array.from(new Set([...Object.keys(baseUsdMap), ...Object.keys(extraUsdMap)]))
    const denom = Math.max(totalCapUsd, 1)
    const items = allTickers
      .map((ticker) => {
        const bUsd = baseUsdMap[ticker] || 0
        const eUsd = extraUsdMap[ticker] || 0
        const tUsd = bUsd + eUsd
        const pct = tUsd / denom
        const info = ASSET_FRIENDLY[ticker]
        return {
          ticker,
          baseUsd: bUsd,
          extraUsdPart: eUsd,
          totalUsd: tUsd,
          pct,
          info,
          isGrowth: info ? info.bucketHint === 'growth' : ticker in recScheme.b1_weights,
        }
      })
      .filter((it) => it.pct >= 0.005)
      .sort((a, b) => b.totalUsd - a.totalUsd)

    const growthShare = items.filter((i) => i.isGrowth).reduce((a, i) => a + i.pct, 0)
    const incomeShare = Math.max(0, 1 - growthShare)
    const effectiveWeights: Record<string, number> = Object.fromEntries(
      items.map((it) => [it.ticker, it.pct])
    )
    return { items, growthShare, incomeShare, effectiveWeights }
  }, [recScheme, baseCapUsd, extraUsd, totalCapUsd])

  const countryFlavor = country.tierFlavor[tierId]
  const annualLedger = recScheme.annual_ledger || []

  return (
    <div className="min-h-[100dvh] w-full bg-[#090D16] flex items-center justify-center sm:py-5 sm:px-4">
      <div className="relative w-full max-w-[436px] h-[100dvh] sm:h-[852px] sm:max-h-[94dvh] sm:rounded-[38px] sm:border sm:border-white/15 sm:shadow-[0_28px_80px_rgba(0,0,0,0.75)] overflow-hidden flex flex-col bg-[#090D16]">
        {/* FULL-SCREEN LIVING CINEMA BACKDROP + 60FPS CANVAS WEATHER */}
        <ImmersiveStage
          image={activeStage.image}
          fallbackGrad={activeStage.fallbackGrad}
          atmosphere={activeStage.atmosphere}
          dimmed={activeStage.dimmed}
          rocketIntensity={activeStage.rocketIntensity}
        />

        {/* ==================== TOP INSTAGRAM-STORIES HUD ==================== */}
        <header className="relative z-30 px-4 pt-3 pb-2 space-y-2.5 shrink-0">
          {step > 0 && (
            <div className="grid grid-cols-5 gap-1.5">
              {([1, 2, 3, 4, 5] as SceneStep[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-label={`跳到第 ${s} 步`}
                  onClick={() => {
                    setQuickEdit(null)
                    setOpenDropdown(null)
                    setStep(s)
                  }}
                  className="h-1.5 rounded-full overflow-hidden bg-white/25 transition-all"
                >
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      s <= step ? 'w-full bg-white' : 'w-0 bg-white'
                    }`}
                  />
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {step > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setQuickEdit(null)
                    setStep((step - 1) as SceneStep)
                  }}
                  className="w-7 h-7 rounded-full bg-black/35 backdrop-blur-md border border-white/20 flex items-center justify-center text-white active:scale-90 transition-transform"
                  aria-label="上一步"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setQuickEdit(null)
                  setStep(0)
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-black/35 backdrop-blur-md border border-white/20 px-3 py-1 text-xs font-black tracking-tight text-white active:scale-95 transition-transform"
              >
                <span>🛂</span>
                <span>退休护照</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMusicOn(ambientMusic.toggle())}
                aria-label={musicOn ? '关闭轻音乐' : '开启轻音乐'}
                className={`inline-flex items-center gap-1 rounded-full backdrop-blur-md border px-2.5 py-1 text-[11px] font-bold transition-all active:scale-95 ${
                  musicOn
                    ? 'bg-emerald-500/28 border-emerald-300/45 text-emerald-100 shadow-[0_0_12px_rgba(16,185,129,0.28)]'
                    : 'bg-black/38 border-white/20 text-white/80 hover:text-white'
                }`}
              >
                {musicOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{musicOn ? '钢琴曲' : '音乐'}</span>
              </button>

              {step > 0 && (
                <div className="inline-flex rounded-full bg-black/40 backdrop-blur-md border border-white/20 p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setCurrency('CNY')}
                    className={`px-2.5 py-0.5 rounded-full transition-all ${
                      currency === 'CNY' ? 'bg-white text-slate-950' : 'text-white/80'
                    }`}
                  >
                    ¥
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrency('USD')}
                    className={`px-2.5 py-0.5 rounded-full transition-all ${
                      currency === 'USD' ? 'bg-white text-slate-950' : 'text-white/80'
                    }`}
                  >
                    $
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* ==================== SCENE 0: CINEMATIC COVER ("退休护照") ==================== */}
        {step === 0 && (
          <div className="relative z-30 flex-1 flex flex-col justify-between px-6 pt-5 pb-6 anim-fade-up">
            <div className="space-y-3 drop-shadow-[0_3px_18px_rgba(0,0,0,0.62)]">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 backdrop-blur-md border border-white/25 px-3 py-1 text-[11px] font-bold text-amber-200 tracking-wide">
                <span>✦</span>
                <span>2000–2026 真实美股与通胀双桶验算</span>
              </div>

              <div className="space-y-2 pt-1">
                <h1 className="text-[28px] sm:text-[32px] font-black tracking-tight leading-[1.16] text-white">
                  AGI 来了，
                  <br />
                  你准备好退休了吗？
                </h1>
                <p className="text-sm font-bold text-amber-200/95 leading-snug max-w-[300px]">
                  退休护照 · 测测攒够多少钱，能在向往的城市永续自由生活
                </p>
              </div>
            </div>

            <div className="space-y-4">
              <div className="rounded-3xl bg-black/52 backdrop-blur-xl border border-white/18 px-4 py-3.5 space-y-2.5 shadow-xl">
                <div className="flex items-start gap-2.5">
                  <span className="text-base leading-none mt-0.5">🌍</span>
                  <div className="text-xs leading-snug">
                    <span className="font-black text-white">
                      {COUNTRIES.length} 国 {totalCityCount} 城 × 4 档生活水准
                    </span>
                    <span className="text-white/75"> — 按各国真实物价拆解每月账单，租买对比一眼算清</span>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="text-base leading-none mt-0.5">🧺</span>
                  <div className="text-xs leading-snug">
                    <span className="font-black text-white">一键生成永续推荐仓位</span>
                    <span className="text-white/75"> — 自由滑动额外投资比例，兼顾生活费与复利</span>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="text-base leading-none mt-0.5">📊</span>
                  <div className="text-xs leading-snug">
                    <span className="font-black text-white">2000–2026 真实回测与每年发钱</span>
                    <span className="text-white/75"> — 逐年核对每年实领金额与三大股灾抗压实录</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    if (ambientMusic.start(false)) setMusicOn(true)
                    setStep(1)
                    setOpenDropdown('country')
                  }}
                  className="w-full flex items-center justify-center gap-2 rounded-full bg-white text-slate-950 py-4 text-[15px] font-black shadow-[0_14px_36px_rgba(0,0,0,0.5)] active:scale-[0.98] transition-transform"
                >
                  <span>🛂 开启我的退休护照测算</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
                <a
                  href="./atlas.html"
                  className="w-full flex items-center justify-center gap-1.5 rounded-full bg-black/48 backdrop-blur-md border border-amber-200/35 text-amber-100 py-3 text-[13px] font-black active:scale-[0.98] transition-transform"
                >
                  <span>🗺️ 已有预算？直接看「等退休金额图」</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </a>
                <div className="text-center text-[10.5px] text-white/65">
                  选城定档 → 确认月度开销 → 生成仓位 → 查看 27 年实盘回测
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ==================== SCENE 1: FULL-SCREEN COUNTRY -> CITY SELECTOR ==================== */}
        {step === 1 && (
          <div className="relative z-30 flex-1 flex flex-col justify-between px-5 pt-3 pb-5 anim-fade-up">
            <div className="space-y-1.5 drop-shadow-[0_2px_14px_rgba(0,0,0,0.55)]">
              <div className="text-xs font-bold text-white/85 tracking-wide">
                STEP 1 · 先选你想去哪里退休
              </div>
              <div className="flex items-baseline gap-2.5">
                <span className="text-3xl font-black tracking-tight text-white">
                  {city.name}
                </span>
                <span className="text-base font-bold text-amber-200">
                  {country.flag} {country.name}
                </span>
              </div>
              <p className="text-sm font-medium text-white/90 max-w-[300px] leading-snug">
                {city.poeticLine}
              </p>
            </div>

            <div className="space-y-3.5 relative">
              {/* Country Dropdown Selector */}
              <div className="space-y-1.5 relative">
                <div className="flex items-center justify-between text-[11px] px-1">
                  <span className="font-bold text-white/85">选择国家 / 地区（共 {COUNTRIES.length} 个）</span>
                  <span className="font-bold text-amber-200 num whitespace-nowrap">
                    {country.name}中位收入约 {formatMoney(countryMedianUsd, currency)}/年
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setOpenDropdown((v) => (v === 'country' ? null : 'country'))}
                  className="w-full flex items-center justify-between gap-2 rounded-2xl bg-black/52 backdrop-blur-xl border border-white/25 px-4 py-3 text-left text-white shadow-lg active:scale-[0.99] transition-transform"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-xl leading-none">{country.flag}</span>
                    <span className="text-sm font-black truncate">{country.name}</span>
                    <span className="rounded-full bg-white/12 px-2 py-0.5 text-[10px] font-bold text-slate-200">
                      {country.cities.length} 城
                    </span>
                  </div>
                  <ChevronDown
                    className={`w-4 h-4 text-white/80 shrink-0 transition-transform ${
                      openDropdown === 'country' ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {openDropdown === 'country' && (
                  <div className="absolute left-0 right-0 bottom-full mb-2 z-40 rounded-3xl bg-slate-950/38 backdrop-blur-md border border-white/25 p-2 shadow-[0_14px_38px_rgba(0,0,0,0.45)] max-h-[260px] overflow-y-auto no-scrollbar anim-fade-up">
                    <div className="grid grid-cols-3 gap-1.5">
                      {COUNTRIES.map((c) => {
                        const active = c.id === countryId
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              handleSelectCountry(c.id)
                              setOpenDropdown(null)
                            }}
                            className={`flex items-center justify-between gap-1 px-2 py-2 rounded-2xl text-left transition-all active:scale-95 ${
                              active
                                ? 'bg-white/95 text-slate-950 font-black shadow-md'
                                : 'bg-black/26 border border-white/14 text-white hover:bg-black/42'
                            }`}
                          >
                            <div className="flex items-center gap-1 min-w-0">
                              <span className="text-sm leading-none shrink-0">{c.flag}</span>
                              <span className="text-[11px] font-extrabold truncate">{c.name}</span>
                            </div>
                            <span
                              className={`text-[9.5px] num shrink-0 ${
                                active ? 'text-slate-700 font-bold' : 'text-white/75'
                              }`}
                            >
                              {c.cities.length}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Compact City Chips: 5-column dense grid for multi-city countries */}
              <div className="space-y-1.5 relative">
                <div className="flex items-center justify-between text-[11px] px-1">
                  <span className="font-bold text-white/85">
                    选择退休城市（共 {country.cities.length} 城 · 1× 基准年费）
                  </span>
                </div>

                <div
                  className={`grid max-h-[172px] overflow-y-auto no-scrollbar pr-0.5 ${
                    country.cities.length === 1
                      ? 'grid-cols-1 gap-1.5'
                      : country.cities.length === 2
                      ? 'grid-cols-2 gap-1.5'
                      : country.cities.length === 3
                      ? 'grid-cols-3 gap-1.5'
                      : country.cities.length === 4
                      ? 'grid-cols-4 gap-1.5'
                      : 'grid-cols-5 gap-1'
                  }`}
                >
                  {country.cities.map((ct) => {
                    const active = ct.id === city.id
                    const single = country.cities.length === 1
                    const fiveCol = country.cities.length >= 5
                    const cityBaseAnnual = getCityBaseAnnualUsd(country.id, ct.id)
                    const chipCityName = fiveCol
                      ? ct.name.split(/[/·]/)[0].trim()
                      : ct.name
                    return (
                      <button
                        key={ct.id}
                        type="button"
                        onClick={() => {
                          handleSelectCity(ct.id)
                          setOpenDropdown(null)
                        }}
                        className={`rounded-xl backdrop-blur-md transition-all active:scale-95 ${
                          single
                            ? 'flex items-center justify-between text-left px-3.5 py-2.5'
                            : fiveCol
                            ? 'text-center px-1 py-1.5'
                            : 'text-left px-2.5 py-1.5'
                        } ${
                          active
                            ? 'bg-amber-300 text-slate-950 shadow-md'
                            : 'bg-black/40 text-white border border-white/18 hover:bg-black/56'
                        }`}
                      >
                        <div className="min-w-0">
                          <div
                            className={`font-black truncate leading-tight ${
                              fiveCol ? 'text-[10.5px]' : 'text-[11.5px]'
                            }`}
                          >
                            {chipCityName}
                          </div>
                          {single && (
                            <div className="text-[10px] font-semibold text-slate-800 truncate mt-0.5">
                              {ct.subtitle}
                            </div>
                          )}
                        </div>
                        <div
                          className={`font-extrabold num truncate leading-tight ${
                            single
                              ? 'shrink-0 ml-2 text-[11px]'
                              : fiveCol
                              ? 'text-[9px] mt-0.5'
                              : 'text-[9.5px] mt-0.5'
                          } ${active ? 'text-slate-900' : 'text-emerald-300'}`}
                        >
                          {formatMoney(cityBaseAnnual, currency)}
                          {!fiveCol && '/年'}
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setOpenDropdown(null)
                  setStep(2)
                }}
                className="w-full flex items-center justify-center gap-1.5 rounded-full bg-white text-slate-950 py-3.5 text-sm font-black shadow-[0_10px_30px_rgba(0,0,0,0.4)] active:scale-[0.98] transition-transform"
              >
                <span>就去{city.name}！选退休生活段位</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* ==================== SCENE 2: FULL-SCREEN LIFESTYLE TIER MORPH ==================== */}
        {step === 2 && (
          <div className="relative z-30 flex-1 flex flex-col justify-between px-5 pt-3 pb-5 anim-fade-up">
            <div className="space-y-1.5 drop-shadow-[0_2px_16px_rgba(0,0,0,0.68)]">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-amber-200 tracking-wide">
                <span>
                  {country.flag} {city.name} · {tier.multLabel} 当地家庭中位收入
                </span>
              </div>
              <div className="text-xs font-bold text-white/90 pt-0.5">
                预计每年提取生活费
              </div>
              <div className="flex items-baseline gap-2.5">
                <span className="text-[36px] sm:text-[40px] leading-none font-black tracking-tight text-white num">
                  {formatMoney(annualUsd, currency)}
                </span>
                <span className="text-sm font-bold text-white/85">/年</span>
              </div>
              <div className="text-xs font-semibold text-emerald-200 num">
                约 {formatMoney(annualUsd / 12, currency)}/月 · 折合{' '}
                {currency === 'CNY' ? formatMoney(annualUsd, 'USD') : formatMoney(annualUsd, 'CNY')}/年
              </div>
              <p className="text-sm font-semibold text-white/95 pt-1 leading-snug">
                {countryFlavor.tagline}
              </p>
            </div>

            <div className="space-y-3.5">
              <div className="rounded-2xl bg-black/58 backdrop-blur-md border border-white/20 px-3.5 py-2.5 text-xs text-white leading-relaxed shadow-lg">
                {tier.emoji} “{countryFlavor.speech}”
              </div>

              <div className="grid grid-cols-4 gap-1 rounded-3xl bg-black/62 backdrop-blur-xl border border-white/25 p-1.5 shadow-lg">
                {LIFESTYLE_TIERS.map((t) => {
                  const active = t.id === tierId
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handleSelectTier(t.id)}
                      className={`py-2 px-1 rounded-2xl text-center transition-all active:scale-95 ${
                        active
                          ? 'bg-white text-slate-950 shadow-md'
                          : 'text-white/85 hover:text-white'
                      }`}
                    >
                      <div className="text-xs font-black num leading-none">
                        {t.multLabel} {t.label}
                      </div>
                      <div
                        className={`text-[9.5px] mt-1 font-bold leading-none ${
                          active ? 'text-emerald-700' : 'text-amber-200/85'
                        }`}
                      >
                        +{Math.round(t.defaultExtraRatio * 100)}%额外投资
                      </div>
                    </button>
                  )
                })}
              </div>

              <div className="px-1">
                <button
                  type="button"
                  onClick={() => setShowBudgetSlider((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-white/75 hover:text-white"
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>微调每年花销 ({customBudgetRatio.toFixed(2)}×)</span>
                </button>
                {showBudgetSlider && (
                  <div className="mt-2 flex items-center gap-3">
                    <ThumbOnlySlider
                      ariaLabel="拖动圆点微调每年花销"
                      min={0.6}
                      max={1.8}
                      step={0.05}
                      value={customBudgetRatio}
                      color="#FCD34D"
                      onChange={setCustomBudgetRatio}
                    />
                    <span className="text-xs font-black text-amber-300 num whitespace-nowrap">
                      {formatMoney(annualUsd, currency)}
                    </span>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setQuickEdit(null)
                  setStep(3)
                }}
                className="w-full flex items-center justify-center gap-1.5 rounded-full bg-rose-500 hover:bg-rose-400 text-white py-3.5 text-sm font-black shadow-[0_12px_32px_rgba(244,63,94,0.45)] active:scale-[0.98] transition-transform"
              >
                <Sparkles className="w-4 h-4" />
                <span>看{city.name}每月开销明细 · 确认生活水平</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* ==================== SCENE 3: MONTHLY LIFESTYLE BUDGET BREAKDOWN & CONFIRMATION ==================== */}
        {step === 3 && (
          <MonthlyBudgetReview
            country={country}
            city={city}
            tier={tier}
            plan={monthlyBudgetPlan}
            homePriceScale={homePriceScale}
            onChangeHousingMode={setHousingMode}
            onChangeHomePriceScale={setHomePriceScale}
            onChangeCategoryScale={handleChangeCategoryScale}
            onResetCategories={handleResetCategories}
            currency={currency}
            onConfirm={() => {
              setQuickEdit(null)
              setStep(4)
            }}
          />
        )}

        {/* ==================== SCENE 4: CONFIRM ALLOCATION & EXTRA CAPITAL ==================== */}
        {step === 4 && (
          <div className="relative z-30 flex-1 flex flex-col min-h-0 anim-fade-up">
            <div className="flex-1 overflow-y-auto no-scrollbar px-5 pb-24 space-y-5">
              {/* Live Interactive Choice Pills — City, Tier, and Rent-vs-Buy toggle (zero confusing bear jargon) */}
              <div className="space-y-2 pt-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setQuickEdit((v) => (v === 'city' ? null : 'city'))}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-extrabold transition-all border ${
                      quickEdit === 'city'
                        ? 'bg-white text-slate-950 border-white'
                        : 'bg-white/12 text-white border-white/20 hover:bg-white/20'
                    }`}
                  >
                    <span>{country.flag} {city.name}</span>
                    <ChevronDown className={`w-3 h-3 transition-transform ${quickEdit === 'city' ? 'rotate-180' : ''}`} />
                  </button>

                  <button
                    type="button"
                    onClick={() => setQuickEdit((v) => (v === 'tier' ? null : 'tier'))}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-extrabold transition-all border ${
                      quickEdit === 'tier'
                        ? 'bg-white text-slate-950 border-white'
                        : 'bg-white/12 text-amber-200 border-white/20 hover:bg-white/20'
                    }`}
                  >
                    <span>{tier.emoji} {tier.multLabel} {tier.label}</span>
                    <ChevronDown className={`w-3 h-3 transition-transform ${quickEdit === 'tier' ? 'rotate-180' : ''}`} />
                  </button>

                  <button
                    type="button"
                    onClick={() => setHousingMode((m) => (m === 'buy' ? 'rent' : 'buy'))}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-extrabold transition-all border ${
                      housingMode === 'buy'
                        ? 'bg-amber-300 text-slate-950 border-amber-200'
                        : 'bg-white/12 text-emerald-200 border-white/20 hover:bg-white/20'
                    }`}
                  >
                    <span>{housingMode === 'buy' ? '🏡 买房自住（点切租房）' : '🔑 租房居住（点切买房）'}</span>
                  </button>
                </div>

                {quickEdit === 'city' && (
                  <div className="rounded-2xl bg-black/75 backdrop-blur-xl border border-white/20 p-3 space-y-2.5 anim-fade-up">
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold text-slate-300">国家 / 地区</span>
                        <select
                          value={countryId}
                          onChange={(e) => handleSelectCountry(e.target.value as CountryId)}
                          className="w-full rounded-xl bg-slate-900 border border-white/20 px-2.5 py-2 text-xs font-bold text-white outline-none"
                        >
                          {COUNTRIES.map((c) => (
                            <option key={c.id} value={c.id} className="bg-slate-900 text-white">
                              {c.flag} {c.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold text-slate-300">城市</span>
                        <select
                          value={city.id}
                          onChange={(e) => {
                            handleSelectCity(e.target.value)
                            setQuickEdit(null)
                          }}
                          className="w-full rounded-xl bg-slate-900 border border-white/20 px-2.5 py-2 text-xs font-bold text-amber-200 outline-none"
                        >
                          {country.cities.map((ct) => (
                            <option key={ct.id} value={ct.id} className="bg-slate-900 text-white">
                              {ct.name}（{formatMoney(getCityBaseAnnualUsd(country.id, ct.id), currency)}/年）
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>
                )}

                {quickEdit === 'tier' && (
                  <div className="rounded-2xl bg-black/55 backdrop-blur-xl border border-white/20 p-2.5 grid grid-cols-4 gap-1.5 anim-fade-up">
                    {LIFESTYLE_TIERS.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          handleSelectTier(t.id)
                          setQuickEdit(null)
                        }}
                        className={`py-2 px-1 rounded-xl text-center transition-all ${
                          t.id === tierId ? 'bg-white text-slate-950 font-black' : 'bg-white/10 text-white'
                        }`}
                      >
                        <div className="text-[11px] font-black num">{t.multLabel} {t.label}</div>
                        <div className={`text-[9.5px] mt-0.5 ${t.id === tierId ? 'text-emerald-700 font-bold' : 'text-amber-200'}`}>
                          +{Math.round(t.defaultExtraRatio * 100)}%额外投资
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Hero Recommended Capital Header */}
              <div className="relative">
                <div className="absolute right-0 top-0 border-2 border-rose-400/80 rounded-xl px-2.5 py-0.5 text-[10px] font-black text-rose-300 tracking-wider anim-stamp">
                  {city.stampCode} · 推荐方案
                </div>

                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-200">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
                  <span>🏅 {personaTitle}</span>
                </div>

                <div className="mt-2 text-xs font-bold text-white/90 leading-snug">
                  {housingMode === 'buy'
                    ? `达到「${city.name} · ${tier.label}」买房自住永续生活，总计需要准备`
                    : `达到「${city.name} · ${tier.label}」租房永续生活，需要准备本金`}
                </div>

                <div className="flex items-baseline gap-2.5 mt-1">
                  <span className="text-[36px] sm:text-[40px] leading-none font-black tracking-tight text-white num">
                    {currency === 'CNY' ? dualGrandTotal.cny : dualGrandTotal.usd}
                  </span>
                  <span className="text-xs font-bold text-emerald-300 num">
                    ({currency === 'CNY' ? `约 ${dualGrandTotal.usd}` : `约 ${dualGrandTotal.cny}`})
                  </span>
                </div>

                {/* Explicit Home Purchase + Investment Capital Split when Buying */}
                {housingMode === 'buy' && (
                  <div className="mt-2.5 rounded-2xl bg-amber-400/12 border border-amber-300/30 px-3.5 py-2.5 grid grid-cols-2 gap-2.5 num">
                    <div>
                      <div className="text-[10px] font-bold text-amber-200">🏡 一次性购房款</div>
                      <div className="text-base font-black text-white mt-0.5">
                        {formatMoney(homePriceUsd, currency)}
                      </div>
                      <div className="text-[9.5px] text-slate-300">
                        房产税 {monthlyBudgetPlan.propertyTaxRatePct.toFixed(2)}%/年已入月费
                      </div>
                    </div>
                    <div className="border-l border-white/15 pl-3">
                      <div className="text-[10px] font-bold text-emerald-200">🧺 永续投资本金</div>
                      <div className="text-base font-black text-emerald-300 mt-0.5">
                        {formatMoney(totalCapUsd, currency)}
                      </div>
                      <div className="text-[9.5px] text-slate-300">
                        免房租 · 对应下方仓位
                      </div>
                    </div>
                  </div>
                )}

                <div className="mt-2 text-[11px] text-slate-200/90 num space-y-0.5">
                  <div>
                    {usTax.isApplicable ? '对应每年税后实得生活费 ' : '对应每年提取生活费 '}
                    <strong className="text-white">{formatMoney(annualUsd, currency)}</strong>（约 {formatMoney(annualUsd / 12, currency, false)}/月）
                  </div>
                  {extraUsd > 0 ? (
                    <div>
                      投资部分含保本底线 <strong className="text-emerald-300">{formatMoney(baseCapUsd, currency)}</strong>
                      {' + '}额外投资 <strong className="text-amber-300">{formatMoney(extraUsd, currency)}</strong>
                      <span className="text-slate-300">（+{Math.round(extraRatio * 100)}%）</span>
                    </div>
                  ) : (
                    <div className="text-slate-300">当前投资部分为 0% 额外投资（纯永续保本底线）</div>
                  )}
                </div>

                {/* US Federal + State/Local + NIIT Dividend & Capital Gains Tax Breakdown (USA cities only) */}
                {usTax.isApplicable && (
                  <div className="mt-2.5 rounded-2xl bg-sky-400/10 border border-sky-300/30 px-3.5 py-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-black text-sky-200 truncate">
                        🧾 美国普通账户投资税 · {usTax.stateLabel}
                      </span>
                      <div className="inline-flex rounded-full bg-black/45 border border-white/15 p-0.5 text-[10px] font-extrabold shrink-0">
                        <button
                          type="button"
                          onClick={() => setUsFilingStatus('mfj')}
                          className={`px-2 py-0.5 rounded-full transition-colors ${
                            usFilingStatus === 'mfj'
                              ? 'bg-sky-300 text-slate-950'
                              : 'text-white/75 hover:text-white'
                          }`}
                        >
                          夫妻合报
                        </button>
                        <button
                          type="button"
                          onClick={() => setUsFilingStatus('single')}
                          className={`px-2 py-0.5 rounded-full transition-colors ${
                            usFilingStatus === 'single'
                              ? 'bg-sky-300 text-slate-950'
                              : 'text-white/75 hover:text-white'
                          }`}
                        >
                          单身
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 text-[10px] num">
                      <div className="rounded-xl bg-black/35 px-2 py-1.5">
                        <div className="text-slate-300">年缴投资税</div>
                        <div className="text-xs font-black text-rose-300 mt-0.5">
                          {formatMoney(usTax.totalTaxUsd, currency)}
                        </div>
                        <div className="text-[9.5px] text-slate-400">
                          有效税负 {(usTax.effectiveRateOnGross * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div className="rounded-xl bg-black/35 px-2 py-1.5">
                        <div className="text-slate-300">联邦 / 州·市</div>
                        <div className="text-[11px] font-extrabold text-white mt-0.5">
                          {formatMoney(usTax.federalTaxUsd, currency)} /{' '}
                          <span className={usTax.stateLocalTaxUsd === 0 ? 'text-emerald-300' : 'text-amber-200'}>
                            {usTax.stateLocalTaxUsd === 0 ? '免州税' : formatMoney(usTax.stateLocalTaxUsd, currency)}
                          </span>
                        </div>
                        <div className="text-[9.5px] text-slate-400">
                          税前提取 {formatMoney(usTax.grossAnnualUsd, currency)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-black/35 px-2 py-1.5">
                        <div className="text-slate-300">多备本金</div>
                        <div className="text-xs font-black text-amber-300 mt-0.5">
                          +{formatMoney(usTax.taxGrossUpCapitalUsd, currency)}
                        </div>
                        <div className="text-[9.5px] text-slate-400">已计入上方总额</div>
                      </div>
                    </div>

                    <div className="text-[10px] text-slate-300/90 leading-snug">
                      按 100% 普通应税账户（含额外仓 BDC 分红合并报税）测算：{usTax.stateNote}；含 BDC 普通分红按联邦累进税、合格股息与卖出增值按 LTCG（45% 稳态增值比）及超额 3.8% NIIT。
                    </div>
                  </div>
                )}

                <div className="mt-3.5 grid grid-cols-2 divide-x divide-white/15 py-2.5 border-y border-white/15">
                  <div className="pr-3">
                    <div className="text-[10px] text-slate-300">领完花销真实年化</div>
                    <div className="text-lg font-black text-amber-300 num">
                      +{(extraMetrics.avgBlendedCagr * 100).toFixed(1)}%/年
                    </div>
                  </div>
                  <div className="pl-3.5">
                    <div className="text-[10px] text-slate-300">26年后还剩（折合今日购买力）</div>
                    <div className="text-lg font-black text-sky-300 num">
                      {formatMoney(extraMetrics.totalEnd2000, currency)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Extra Investment Slider right on the Allocation Page */}
              <div className="space-y-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-white">
                    <Rocket className="w-3.5 h-3.5 text-amber-300" />
                    <span>滑动调节额外投资</span>
                  </span>
                  <span className="text-sm font-black text-amber-300 num whitespace-nowrap">
                    {extraUsd > 0 ? `+${formatMoney(extraUsd, currency)} (+${Math.round(extraRatio * 100)}%)` : '0（仅保本）'}
                  </span>
                </div>

                <ThumbOnlySlider
                  ariaLabel="拖动圆点调节额外投资比例"
                  min={0}
                  max={2.5}
                  step={0.01}
                  value={extraRatio}
                  color="#FCD34D"
                  onChange={setExtraRatio}
                />

                <div className="grid grid-cols-5 gap-1.5">
                  {[
                    { label: '保本', r: 0.0 },
                    { label: '+8%', r: 0.08 },
                    { label: '+25%', r: 0.25 },
                    { label: '+50%', r: 0.5 },
                    { label: '翻倍', r: 1.0 },
                  ].map((p) => {
                    const active = Math.abs(extraRatio - p.r) < 0.015
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => setExtraRatio(p.r)}
                        className={`py-1.5 rounded-full text-[11px] font-black transition-all ${
                          active
                            ? 'bg-amber-300 text-slate-950'
                            : 'bg-white/10 text-white/85 border border-white/15'
                        }`}
                      >
                        {p.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Unified Live-Rebalancing Portfolio (Base + Extra Investment folded into 100%!) */}
              <div className="space-y-3 pt-2 border-t border-white/15">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-white">
                    🧺 推荐总仓位（共 {mergedPortfolio.items.length} 只 · 滑动实时调仓）
                  </span>
                  <span className="text-[10.5px] text-emerald-300 font-bold num whitespace-nowrap">
                    合计 {formatMoney(totalCapUsd, currency)}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] font-bold num">
                    <span className="text-sky-300">
                      🚀 成长进攻 {Math.round(mergedPortfolio.growthShare * 100)}%
                    </span>
                    <span className="text-emerald-300">
                      💰 生息防御 {Math.round(mergedPortfolio.incomeShare * 100)}%
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-white/10">
                    <div
                      className="bg-gradient-to-r from-sky-400 to-indigo-400 h-full transition-all duration-300"
                      style={{ width: `${(mergedPortfolio.growthShare * 100).toFixed(1)}%` }}
                    />
                    <div
                      className="bg-gradient-to-r from-emerald-400 to-amber-300 h-full transition-all duration-300"
                      style={{ width: `${(mergedPortfolio.incomeShare * 100).toFixed(1)}%` }}
                    />
                  </div>
                </div>

                <div className="divide-y divide-white/10">
                  {mergedPortfolio.items.map((it) => {
                    const maxPct = Math.max(mergedPortfolio.items[0]?.pct || 0.25, 0.25)
                    const barPct = Math.min(100, (it.pct / maxPct) * 100)
                    return (
                      <div key={it.ticker} className="py-2 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-base leading-none shrink-0">{it.info?.emoji || '📦'}</span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-extrabold text-white truncate">
                                  {it.info?.name || it.ticker}
                                </span>
                                <span className="text-[10px] font-semibold text-slate-400 shrink-0">
                                  {it.ticker}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-300/80 truncate">
                                {it.info?.explain}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0 num">
                            <div className="text-xs font-black text-white">
                              {(it.pct * 100).toFixed(1)}%
                            </div>
                            <div className="text-[10px] text-slate-300">
                              {formatMoney(it.totalUsd, currency)}
                            </div>
                          </div>
                        </div>
                        {/* Subtle live animated allocation bar */}
                        <div className="h-1 w-full rounded-full bg-white/8 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${barPct.toFixed(1)}%`,
                              backgroundColor: it.info?.color || '#34D399',
                              opacity: 0.82,
                            }}
                          />
                        </div>

                        {/* Explicit 5-Stock BDC Breakdown (Top-3 Mcap ∪ Top-3 Internally Managed) */}
                        {it.ticker === 'BDC_TOP' && (
                          <div className="pt-1.5 pl-6">
                            <button
                              type="button"
                              onClick={() => setShowBdcDetail((v) => !v)}
                              className="w-full flex items-center justify-between text-[10.5px] font-bold text-violet-300 hover:text-violet-200"
                            >
                              <span>📋 拆解为 5 家蓝筹 BDC（市值前三 ∪ 内管前三）</span>
                              {showBdcDetail ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                            {showBdcDetail && (
                              <div className="mt-1.5 rounded-xl bg-white/6 border border-violet-300/20 px-2.5 py-2 space-y-1.5">
                                {BDC_TOP_HOLDINGS.map((h) => {
                                  const subTotalPct = it.pct * h.weight
                                  const subUsd = it.totalUsd * h.weight
                                  return (
                                    <div
                                      key={h.ticker}
                                      className="flex items-center justify-between gap-2 text-[10.5px] num"
                                    >
                                      <div className="min-w-0 flex items-center gap-1.5">
                                        <span className="font-black text-violet-200 shrink-0">
                                          {h.ticker}
                                        </span>
                                        <span className="text-slate-300 truncate font-sans">
                                          {h.name} · 篮内{Math.round(h.weight * 100)}%
                                        </span>
                                      </div>
                                      <div className="shrink-0 text-right whitespace-nowrap">
                                        <span className="font-bold text-white">
                                          {(subTotalPct * 100).toFixed(1)}%
                                        </span>
                                        <span className="text-slate-400 ml-1.5">
                                          {formatMoney(subUsd, currency)}
                                        </span>
                                      </div>
                                    </div>
                                  )
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Bottom CTA: Confirm Position -> Next Page Backtest & Annual Payouts */}
            <footer className="absolute bottom-0 left-0 right-0 z-30 px-4 py-3 bg-gradient-to-t from-slate-950 via-slate-950/92 to-transparent">
              <button
                type="button"
                onClick={() => {
                  setQuickEdit(null)
                  setStep(5)
                }}
                className="w-full flex items-center justify-center gap-2 rounded-full bg-amber-300 hover:bg-amber-200 text-slate-950 py-3.5 text-sm font-black shadow-[0_10px_28px_rgba(251,191,36,0.35)] active:scale-[0.98] transition-transform"
              >
                <BarChart3 className="w-4 h-4" />
                <span>确认仓位 · 看历史收益与每年生活费</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </footer>
          </div>
        )}

        {/* ==================== SCENE 5: CONCISE PAYOUT FIRST -> CAPITAL GROWTH SECOND ==================== */}
        {step === 5 && (
          <div className="relative z-30 flex-1 flex flex-col min-h-0 anim-fade-up">
            <div className="flex-1 overflow-y-auto no-scrollbar px-5 pb-24 space-y-5">
              {/* Crystal-Clear Historical Backtest Context Header */}
              <div className="rounded-2xl bg-white/8 border border-white/15 px-3.5 py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-white">
                    📊 2000–2026 历史回测检验
                  </span>
                  <span className="rounded-full bg-emerald-400/20 border border-emerald-300/35 px-2 py-0.5 text-[10px] font-black text-emerald-200 shrink-0">
                    历史实盘模拟
                  </span>
                </div>
                <p className="text-[11px] text-slate-200/90 leading-relaxed">
                  把刚才的仓位放进过去 26 年真实美股与通胀中做压力回测：假设在最倒霉的 <strong className="text-amber-200">2000 年泡沫高点</strong>起步退休，经历三次大股灾后，下面就是你实际领到的生活费与账上余额。
                </p>
                <div className="pt-1 border-t border-white/10 text-[10.5px] text-slate-300 num leading-snug">
                  {country.flag} {city.name} · {tier.label}生活 · 回测投资本金{' '}
                  <strong className="text-white">{formatMoney(totalCapUsd, currency)}</strong>
                  {usTax.isApplicable && (
                    <span className="text-sky-200">
                      （已含{usTax.stateLabel}税负 · 年税约 {formatMoney(usTax.totalTaxUsd, currency)}）
                    </span>
                  )}
                  {housingMode === 'buy' && (
                    <span className="text-amber-200">（另含自住房 {formatMoney(homePriceUsd, currency)}）</span>
                  )}
                </div>

                {/* One-Tap Actual Nominal vs NPV (Inflation-Adjusted) Mode Switch */}
                <div className="pt-1.5 flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-bold text-slate-300">显示口径</span>
                  <div className="inline-flex rounded-full bg-black/50 border border-white/18 p-0.5 text-[10.5px] font-extrabold">
                    <button
                      type="button"
                      onClick={() => setBacktestMode('nominal')}
                      className={`px-2.5 py-1 rounded-full transition-all ${
                        backtestMode === 'nominal'
                          ? 'bg-amber-300 text-slate-950 shadow-sm'
                          : 'text-white/75 hover:text-white'
                      }`}
                    >
                      📈 实际金额
                    </button>
                    <button
                      type="button"
                      onClick={() => setBacktestMode('npv')}
                      className={`px-2.5 py-1 rounded-full transition-all ${
                        backtestMode === 'npv'
                          ? 'bg-emerald-400 text-slate-950 shadow-sm'
                          : 'text-white/75 hover:text-white'
                      }`}
                    >
                      ⚖️ 切至 NPV
                    </button>
                  </div>
                </div>
              </div>

              {/* PART 1 (FIRST!): 领钱实录 */}
              {usTax.isApplicable && (
                <div className="rounded-xl bg-sky-400/10 border border-sky-300/25 px-3 py-1.5 text-[10.5px] text-sky-100/95 num">
                  🧾 以下生活费为<strong>扣除美国联邦 + {usTax.stateLabel}分红与利得税后的实得金额</strong>（每年另由组合税前支付约 {formatMoney(usTax.totalTaxUsd, currency)} 税款）
                </div>
              )}
              <AnnualPayoutChart
                ledger={annualLedger}
                annualUsd={annualUsd}
                currency={currency}
                disaster={disaster}
                valueMode={backtestMode}
              />

              {/* PART 2 (SECOND!): 不计领钱的资本升值 */}
              <div className="pt-3.5 border-t border-white/15 space-y-3">
                <div className="text-xs font-black text-amber-200">
                  📈 二、不计领钱的资本升值（领完花销还能涨）
                </div>

                <RocketGrowthChart
                  years={recScheme.spark.years}
                  baseRealMult={recScheme.spark.real_mult}
                  disaster={recScheme.spark.disaster}
                  ledger={annualLedger}
                  minMultiple={recScheme.min_multiple}
                  annualUsd={grossWithdrawalUsd}
                  extraUsd={extraUsd}
                  surplusEndRatio={extraMetrics.surplusEndRatio}
                  avgBlendedCagr={extraMetrics.avgBlendedCagr}
                  currency={currency}
                  valueMode={backtestMode}
                />
              </div>

              {/* CHART 2: 每年实际提取 (2000–2026) */}
              <div className="pt-3.5 border-t border-white/15">
                <AnnualWithdrawalChart
                  ledger={annualLedger}
                  annualUsd={annualUsd}
                  currency={currency}
                  disaster={disaster}
                  valueMode={backtestMode}
                />
              </div>

              {/* PART 4: 怎么提取与自动再平衡 (Actionable Annual Brokerage Playbook) */}
              {(() => {
                const activeYears = annualLedger.filter((r) => r.dv + r.b2 + r.b1 > 0.01)
                const denom = Math.max(activeYears.length, 1)
                const avgDv =
                  activeYears.reduce((acc, r) => acc + r.dv / Math.max(r.dv + r.b2 + r.b1, 1e-6), 0) /
                  denom
                const avgSell = Math.max(0, 1 - avgDv)
                const annualSellOfBasePct = (avgSell / Math.max(recScheme.min_multiple, 1)) * 100
                const b2Sorted = Object.entries(recScheme.b2_weights || {})
                  .filter(([, w]) => w >= 0.005)
                  .sort((a, b) => b[1] - a[1])
                const b1Sorted = Object.entries(recScheme.b1_weights || {})
                  .filter(([, w]) => w >= 0.005)
                  .sort((a, b) => b[1] - a[1])

                return (
                  <div className="pt-3.5 border-t border-white/15 space-y-2.5">
                    <div className="text-xs font-black text-amber-200">
                      ⚙️ 四、怎么提取与自动再平衡（实盘操作指南）
                    </div>

                    <div className="space-y-2 text-[11px] leading-relaxed">
                      {/* Step 1: Dividends first */}
                      <div className="rounded-2xl bg-black/42 border border-white/12 px-3.5 py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-black text-emerald-300">
                            ① 先领分红与利息（关闭自动再投）
                          </span>
                          <span className="rounded-full bg-emerald-400/20 border border-emerald-300/35 px-2 py-0.5 text-[10px] font-black text-emerald-200 num whitespace-nowrap">
                            约占 {Math.round(avgDv * 100)}%
                          </span>
                        </div>
                        <p className="text-slate-200/90">
                          券商里关闭股息再投（DRIP），让 5 大 BDC、油气管道、高股息、电力等派发的现金直接进账，优先发生活费，这部分完全不用卖股。
                        </p>
                      </div>

                      {/* Step 2: Sell steady sleeve proportionally for the gap */}
                      <div className="rounded-2xl bg-black/42 border border-white/12 px-3.5 py-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-black text-amber-200">
                            ② 差额按比例小额卖出稳健资产
                          </span>
                          <span className="rounded-full bg-amber-400/20 border border-amber-300/35 px-2 py-0.5 text-[10px] font-black text-amber-200 num whitespace-nowrap">
                            仅需补 {Math.round(avgSell * 100)}%
                          </span>
                        </div>
                        <p className="text-slate-200/90 num">
                          剩余缺口仅占基础本金约 <strong className="text-white">{annualSellOfBasePct.toFixed(1)}%/年</strong>，按稳健资产内部比例卖出补齐（全程不卖{' '}
                          {b1Sorted.map(([tk]) => ASSET_FRIENDLY[tk]?.short || tk).join(' / ')} 等高成长底仓）：
                        </p>
                        <div className="flex flex-wrap gap-1 pt-0.5 num">
                          {b2Sorted.map(([tk, w]) => (
                            <span
                              key={`sell-${tk}`}
                              className="inline-flex items-center gap-1 rounded-full bg-white/10 border border-white/12 px-2 py-0.5 text-[10px] text-white/95"
                            >
                              <span>{ASSET_FRIENDLY[tk]?.short || tk}</span>
                              <strong className="text-amber-300">{Math.round(w * 100)}%</strong>
                            </span>
                          ))}
                        </div>
                      </div>

                      {/* Step 3: Annual auto-rebalance */}
                      <div className="rounded-2xl bg-black/42 border border-white/12 px-3.5 py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-black text-sky-300">
                            ③ 每年底一次「自动再平衡」
                          </span>
                          <span className="rounded-full bg-sky-400/20 border border-sky-300/35 px-2 py-0.5 text-[10px] font-black text-sky-200 whitespace-nowrap">
                            每年 12 月
                          </span>
                        </div>
                        <p className="text-slate-200/90">
                          每年底按目标仓位做一次再平衡：牛市涨多的成长资产自动止盈补回稳健收息池，锁定未来几年生活费；遇到大熊市则暂停调仓、绝不在低谷割肉卖成长股。
                          {extraUsd > 0 && ' 额外投资仓位全程不提生活费，年底内部按目标比例自动再平衡复利滚雪球。'}
                        </p>
                      </div>
                    </div>
                  </div>
                )
              })()}

              {/* Clean 1-Line Rolling Cohorts Historical Resilience Badge */}
              <div className="pt-3 border-t border-white/15 flex items-center justify-between gap-2 text-[11px]">
                <span className="font-black text-white">🛡️ 2000–2017 任意一年起步：18个滚动周期全扛住</span>
                <span className="text-emerald-300 font-bold num whitespace-nowrap">
                  底谷 ≥ {Math.round(recScheme.min_path_multiple * 100)}%
                </span>
              </div>

              {/* Finale Viral First-Person Share Card ("我要在 XX 退休！") */}
              <div className="rounded-3xl bg-gradient-to-br from-rose-500/22 via-amber-400/18 to-indigo-500/22 border border-amber-300/40 px-4 py-4 space-y-2.5 text-center shadow-xl">
                <div className="inline-flex items-center gap-1 rounded-full bg-black/40 border border-white/15 px-2.5 py-0.5 text-[10px] font-bold text-amber-200">
                  <span>🛂</span>
                  <span>我的退休宣言</span>
                </div>
                <div className="text-xl font-black text-white leading-snug">
                  我要在 {country.flag} {city.name} 退休！
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 num">
                  <div className="rounded-2xl bg-black/40 border border-white/12 px-3 py-2.5">
                    <div className="text-[10px] font-bold text-slate-300">每月领生活费</div>
                    <div className="text-lg font-black text-emerald-300 mt-0.5">
                      {formatMoney(annualUsd / 12, currency, false)}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-black/40 border border-white/12 px-3 py-2.5">
                    <div className="text-[10px] font-bold text-slate-300">需要存够</div>
                    <div className="text-lg font-black text-amber-300 mt-0.5">
                      {currency === 'CNY' ? dualGrandTotal.cny : dualGrandTotal.usd}
                    </div>
                  </div>
                </div>
                {housingMode === 'buy' && (
                  <div className="text-[10.5px] text-amber-200/90 num">
                    🏡 买房自住：含购房 {formatMoney(homePriceUsd, currency)} + 永续投资本金 {formatMoney(totalCapUsd, currency)}
                  </div>
                )}
                <div className="text-xs font-black text-white/95 pt-0.5">
                  🔥 努力吧少年！点下方生成海报发圈立个 Flag
                </div>
              </div>

              {/* Quiet Backtest Note */}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowTechNote((v) => !v)}
                  className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-400"
                >
                  <span>🔍 回测口径说明</span>
                  {showTechNote ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {showTechNote && (
                  <div className="mt-2 text-[11px] text-slate-300/85 space-y-1 leading-relaxed">
                    <p>• 2000–2026 真实美股与通胀历史数据，生活费按房租与美联储 PCE 取较高值自动调高。</p>
                    {usTax.isApplicable && (
                      <p>
                        • 美国税务按 100% 普通应税账户合并申报 2025/2026 联邦累进税率、合格股息/LTCG（0%/15%/20%）、超额 3.8% NIIT 及各州/市税（加州 1%–13.3%、纽约州+纽约市、华州/德州 0% 州税、夏威夷州税）；生活费仓位税负已反推计入所需本金，额外投资仓位分红税已从其复利年化中扣除；BDC 分红按普通收入计税，短债 SGOV 利息免州税，卖出稳健资产按 45% 稳态资本利得比例测算（黄金 GLD 联邦最高 28%）。
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Floating Action Bar */}
            <footer className="absolute bottom-0 left-0 right-0 z-30 px-4 py-3 bg-gradient-to-t from-slate-950 via-slate-950/92 to-transparent">
              <div className="grid grid-cols-5 gap-2">
                <button
                  type="button"
                  onClick={() => setStep(4)}
                  className="col-span-2 flex items-center justify-center gap-1 rounded-full bg-white/14 backdrop-blur-md border border-white/20 text-white py-3 text-xs font-extrabold active:scale-95 transition-transform"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  调整仓位
                </button>
                <button
                  type="button"
                  onClick={() => setShareOpen(true)}
                  className="col-span-3 flex items-center justify-center gap-1.5 rounded-full bg-rose-500 hover:bg-rose-400 text-white py-3 text-xs font-black shadow-[0_8px_24px_rgba(244,63,94,0.45)] active:scale-95 transition-transform"
                >
                  <Share2 className="w-4 h-4" />
                  生成并下载护照图片
                </button>
              </div>
            </footer>
          </div>
        )}

        {/* Shareable Scenic Poster Modal */}
        <SharePosterModal
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          country={country}
          city={city}
          tier={tier}
          disaster={disaster}
          personaTitle={personaTitle}
          annualUsd={annualUsd}
          schemeLabel="推荐永续均衡组合"
          minCapitalUsd={baseCapUsd}
          homePriceUsd={homePriceUsd}
          housingMode={housingMode}
          divCoveragePct={recScheme.min_div_coverage_ratio}
          effectiveWeights={mergedPortfolio.effectiveWeights}
          extraUsd={extraUsd}
          blendedCagr={extraMetrics.avgBlendedCagr}
          endWealthUsd={extraMetrics.totalEnd2000}
          currency={currency}
        />
      </div>
    </div>
  )
}
