import React, { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Rocket, Sparkles, X } from 'lucide-react'
import {
  COUNTRIES,
  LIFESTYLE_TIERS,
  USD_TO_CNY,
  formatMoney,
  type CurrencyMode,
  type LifestyleTierId,
} from '../data/worldConfig'
import type { HousingMode } from '../data/budgetBreakdown'
import {
  ATLAS_TIER_META,
  formatAxisCapital,
  formatUpgradeYears,
  type CityAtlasEvaluation,
  type CustomCityUpgradePlan,
} from '../data/isoCapitalEngine'
import { ThumbOnlySlider } from './ThumbOnlySlider'

interface CityUpgradeSandboxProps {
  plan: CustomCityUpgradePlan
  allEvaluations: CityAtlasEvaluation[]
  capitalUsd: number
  currency: CurrencyMode
  housingMode: HousingMode
  onSelectCity: (cityId: string) => void
  onSelectTier: (tierId: LifestyleTierId) => void
  onChangeCapitalUsd: (nextCapUsd: number) => void
  onOpenDetail: (ev: CityAtlasEvaluation) => void
}

export const CityUpgradeSandbox: React.FC<CityUpgradeSandboxProps> = ({
  plan,
  allEvaluations,
  capitalUsd,
  currency,
  housingMode,
  onSelectCity,
  onSelectTier,
  onChangeCapitalUsd,
  onOpenDetail,
}) => {
  const [pickerOpen, setPickerOpen] = useState(false)
  const { cityEval, chosenTier, chosenSnap, coreRequiredUsd, autoExtraUsd, autoExtraRatio, shortfallUsd } = plan

  const evalByCityId = useMemo(() => {
    const map = new Map<string, CityAtlasEvaluation>()
    for (const ev of allEvaluations) map.set(ev.city.id, ev)
    return map
  }, [allEvaluations])

  // Extra slider upper bound: generous smooth ceiling so user can easily drag up to 3× living bucket or current extra
  const sliderMaxExtraUsd = useMemo(() => {
    const minSpan = currency === 'CNY' ? 5_000_000 / USD_TO_CNY : 750_000
    const raw = Math.max(chosenSnap.livingCapUsd * 3.0, autoExtraUsd * 1.35, minSpan)
    return Math.ceil(raw / 10_000) * 10_000
  }, [chosenSnap.livingCapUsd, autoExtraUsd, currency])

  const sliderStepUsd = useMemo(() => {
    if (currency === 'CNY') {
      const wanMax = (sliderMaxExtraUsd * USD_TO_CNY) / 10_000
      const stepWan = wanMax > 4000 ? 50 : wanMax > 1200 ? 20 : 10
      return (stepWan * 10_000) / USD_TO_CNY
    }
    return sliderMaxExtraUsd > 5_000_000 ? 50_000 : sliderMaxExtraUsd > 1_500_000 ? 25_000 : 10_000
  }, [sliderMaxExtraUsd, currency])

  const totalBarDenom = Math.max(coreRequiredUsd + autoExtraUsd, 1)
  const corePct = Math.min(100, Math.round((coreRequiredUsd / totalBarDenom) * 100))
  const extraPct = Math.max(0, 100 - corePct)

  const tierDefaultExtraRatio =
    LIFESTYLE_TIERS.find((t) => t.id === chosenTier)?.defaultExtraRatio ?? 0.25

  const chosenMeta = ATLAS_TIER_META[chosenTier]
  const isFrugalTurbo =
    shortfallUsd === 0 &&
    cityEval.unlockedTier !== 'locked' &&
    ['x1', 'x2', 'x35', 'x7'].indexOf(chosenTier) < ['x1', 'x2', 'x35', 'x7'].indexOf(cityEval.unlockedTier)

  const bestAffordableTier: LifestyleTierId =
    cityEval.unlockedTier === 'locked' ? 'x1' : cityEval.unlockedTier

  return (
    <section className="rounded-3xl bg-gradient-to-b from-[#112239] to-[#0B1728] border border-amber-200/20 p-3.5 space-y-3 shadow-[0_12px_36px_rgba(0,0,0,0.34)]">
      {/* Row 1: City Picker + Quick Dossier Trigger */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/18 px-3 py-1.5 text-[13.5px] font-black text-white active:scale-95 transition-all shrink-0"
          >
            <span className="text-base leading-none">{cityEval.country.flag}</span>
            <span>{cityEval.city.name}</span>
            <ChevronDown className="w-3.5 h-3.5 text-amber-200" />
          </button>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-amber-200/95 truncate">本城升级测算</div>
            <div className="text-[10px] text-slate-400 truncate">换城或降档 · 剩余自动进火箭仓</div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenDetail(cityEval)}
          className="inline-flex items-center gap-0.5 rounded-full bg-sky-400/15 border border-sky-300/30 px-2.5 py-1 text-[10.5px] font-bold text-sky-200 shrink-0 active:scale-95"
        >
          <span>生活详单</span>
          <ChevronRight className="w-3 h-3" />
        </button>
      </div>

      {/* Row 2: 4-Tier Lifestyle Switcher ("先过哪一档生活？") */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10.5px] text-slate-300/85 px-0.5">
          <span>选定当前生活水平（重选自动重算额外投资）</span>
          <span className="text-slate-400 num">
            月花 {formatMoney(chosenSnap.plan.monthlyUsd, currency, false)}
          </span>
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          {LIFESTYLE_TIERS.map((t) => {
            const snap = cityEval.tiers[t.id]
            const coreReq = snap.homePriceUsd + snap.livingCapUsd
            const canFundCore = capitalUsd >= coreReq
            const selected = chosenTier === t.id
            const meta = ATLAS_TIER_META[t.id]
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTier(t.id)}
                className={`rounded-2xl py-1.5 px-1 text-center border transition-all active:scale-95 ${
                  selected
                    ? 'bg-white/15 border-[#FFDF6B] shadow-[0_0_16px_rgba(255,223,107,0.22)]'
                    : canFundCore
                      ? 'bg-white/6 border-white/12 hover:bg-white/10'
                      : 'bg-black/25 border-white/6 opacity-60'
                }`}
              >
                <div className="text-[11px] font-black leading-tight" style={{ color: selected ? '#FFDF6B' : meta.textColor }}>
                  {meta.emoji} {meta.shortLabel}
                </div>
                <div className="text-[9.5px] text-slate-300/85 num mt-0.5">
                  桶{formatAxisCapital(coreReq, currency)}
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* Row 3: Auto-Split Allocation Bar + Slidable Extra Investment Control */}
      <div className="rounded-2xl bg-black/32 border border-white/10 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0" />
            <span className="text-slate-300 truncate">
              {housingMode === 'buy' ? '房款+生活桶' : `${chosenMeta.shortLabel}生活桶`}{' '}
              <b className="text-white num">{formatAxisCapital(coreRequiredUsd, currency)}</b>
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="w-2 h-2 rounded-full bg-[#FFDF6B] shrink-0" />
            <span className="text-amber-200 font-black num">
              额外投资 {formatAxisCapital(autoExtraUsd, currency)}
              {shortfallUsd === 0 ? ` (+${Math.round(autoExtraRatio * 100)}%)` : ''}
            </span>
          </div>
        </div>

        {/* Visual Split Bar */}
        <div className="h-2 w-full rounded-full overflow-hidden flex bg-white/10">
          <div
            className="h-full bg-sky-400/90 transition-[width] duration-150"
            style={{ width: `${shortfallUsd > 0 ? 100 : corePct}%` }}
          />
          {shortfallUsd === 0 && extraPct > 0 && (
            <div
              className="h-full bg-[#FFDF6B] transition-[width] duration-150"
              style={{ width: `${extraPct}%` }}
            />
          )}
        </div>

        {/* Slidable Extra Investment Rocket Control */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-1 text-[10px] text-slate-400">
            <span>滑动调节额外投资（联动总本金与全图）</span>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => onChangeCapitalUsd(coreRequiredUsd)}
                className="rounded-md bg-white/8 hover:bg-white/14 px-1.5 py-0.5 text-[9.5px] font-bold text-slate-300"
              >
                0%
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeCapitalUsd(coreRequiredUsd + chosenSnap.livingCapUsd * tierDefaultExtraRatio)
                }
                className="rounded-md bg-amber-300/18 hover:bg-amber-300/28 border border-amber-300/35 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-200"
              >
                默认+{Math.round(tierDefaultExtraRatio * 100)}%
              </button>
              <button
                type="button"
                onClick={() => onChangeCapitalUsd(coreRequiredUsd + chosenSnap.livingCapUsd)}
                className="rounded-md bg-white/8 hover:bg-white/14 px-1.5 py-0.5 text-[9.5px] font-bold text-slate-300"
              >
                +100%
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[10px] text-slate-400 num shrink-0">
              {currency === 'CNY' ? '¥0' : '$0'}
            </span>
            <ThumbOnlySlider
              value={autoExtraUsd}
              min={0}
              max={sliderMaxExtraUsd}
              step={sliderStepUsd}
              color="#FFDF6B"
              ariaLabel="滑动调节额外投资金额"
              onChange={(nextExtraUsd) => {
                onChangeCapitalUsd(coreRequiredUsd + Math.max(0, nextExtraUsd))
              }}
            />
            <span className="text-[10px] text-slate-400 num shrink-0">
              {formatAxisCapital(sliderMaxExtraUsd, currency)}
            </span>
          </div>
        </div>

        {isFrugalTurbo && (
          <div className="flex items-center gap-1.5 rounded-xl bg-emerald-500/14 border border-emerald-400/30 px-2.5 py-1.5 text-[10.5px] text-emerald-200 font-semibold">
            <Sparkles className="w-3.5 h-3.5 shrink-0 text-emerald-300" />
            <span>
              你主动选择过「{chosenMeta.shortLabel}」省出{' '}
              <b className="num text-white">{formatAxisCapital(autoExtraUsd, currency)}</b> 进火箭仓，大幅提速本城升级！
            </span>
          </div>
        )}
      </div>

      {/* Row 4: 本城升级结果 (Upgrade +1 / +2 Years) */}
      {shortfallUsd > 0 ? (
        <div className="rounded-2xl bg-rose-500/12 border border-rose-400/30 p-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="text-[11.5px] text-rose-100 leading-snug">
              当前本金距「{cityEval.city.name}·{chosenMeta.shortLabel}」生活桶还差{' '}
              <b className="num text-[#FFDF6B]">{formatAxisCapital(shortfallUsd, currency)}</b>
              {plan.unlockCoreYears !== null && (
                <span className="block text-[10.5px] text-rose-200/80 mt-0.5 num">
                  若暂不取款复利，约 <b>{formatUpgradeYears(plan.unlockCoreYears)}</b> 解锁此档
                </span>
              )}
            </div>
            {cityEval.unlockedTier !== 'locked' && (
              <button
                type="button"
                onClick={() => onSelectTier(bestAffordableTier)}
                className="shrink-0 rounded-xl bg-[#FFDF6B] text-slate-950 px-2.5 py-1.5 text-[10.5px] font-black active:scale-95"
              >
                切回{ATLAS_TIER_META[bestAffordableTier].shortLabel}
              </button>
            )}
          </div>
        </div>
      ) : chosenTier === 'x7' ? (
        <div className="rounded-2xl bg-amber-400/14 border border-amber-300/35 px-3 py-2.5 flex items-center justify-between gap-2">
          <div>
            <div className="text-[12px] font-black text-amber-200">
              🏆 已在「{cityEval.city.name}」享顶配大富豪生活
            </div>
            <div className="text-[10.5px] text-amber-100/80 mt-0.5 num">
              剩余额外投资 {formatAxisCapital(autoExtraUsd, currency)} 持续滚雪球 · 10年净资产 ×{plan.wealth10YrMult.toFixed(2)}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-0.5 text-[10.5px]">
            <span className="font-bold text-slate-200 inline-flex items-center gap-1">
              <Rocket className="w-3.5 h-3.5 text-[#FFDF6B]" />
              <span>在「{cityEval.city.name}」边花边复利 · 升级倒计时</span>
            </span>
            <span className="text-slate-400">均含下一档默认额外投资</span>
          </div>

          <div
            className={`grid gap-2 ${
              plan.nextUpgrade1 && plan.nextUpgrade2 ? 'grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {plan.nextUpgrade1 && (
              <div className="rounded-2xl bg-[#0D1A2B] border border-white/12 p-2.5 flex flex-col justify-between gap-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10.5px] font-bold text-slate-300">
                    {isFrugalTurbo ? '直冲下一档' : '升一级'}
                  </span>
                  <span
                    className="text-[10.5px] font-black"
                    style={{ color: plan.nextUpgrade1.targetColor }}
                  >
                    {plan.nextUpgrade1.targetEmoji} {plan.nextUpgrade1.targetShortLabel}
                  </span>
                </div>
                <div
                  className="text-2xl font-black num leading-none py-0.5"
                  style={{ color: plan.nextUpgrade1.targetColor }}
                >
                  {formatUpgradeYears(plan.nextUpgrade1.stepUpYears)}
                </div>
                <div className="text-[9.5px] text-slate-400 num leading-tight">
                  打平 {formatAxisCapital(plan.nextUpgrade1.targetRequiredUsd, currency)}
                  （含+{plan.nextUpgrade1.targetExtraPct}%额外）
                </div>
              </div>
            )}

            {plan.nextUpgrade2 && (
              <div className="rounded-2xl bg-[#0D1A2B] border border-white/12 p-2.5 flex flex-col justify-between gap-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10.5px] font-bold text-slate-300">升两级</span>
                  <span
                    className="text-[10.5px] font-black"
                    style={{ color: plan.nextUpgrade2.targetColor }}
                  >
                    {plan.nextUpgrade2.targetEmoji} {plan.nextUpgrade2.targetShortLabel}
                  </span>
                </div>
                <div
                  className="text-2xl font-black num leading-none py-0.5"
                  style={{ color: plan.nextUpgrade2.targetColor }}
                >
                  {formatUpgradeYears(plan.nextUpgrade2.stepUpYears)}
                </div>
                <div className="text-[9.5px] text-slate-400 num leading-tight">
                  {plan.nextUpgrade2.directJumpYears !== null &&
                  plan.nextUpgrade2.stepUpYears !== null &&
                  plan.nextUpgrade2.stepUpYears - plan.nextUpgrade2.directJumpYears >= 1.5
                    ? `不中途换档直冲仅 ${formatUpgradeYears(plan.nextUpgrade2.directJumpYears)}`
                    : `打平 ${formatAxisCapital(plan.nextUpgrade2.targetRequiredUsd, currency)}（含+${plan.nextUpgrade2.targetExtraPct}%额外）`}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== 41-CITY QUICK PICKER MODAL ==================== */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPickerOpen(false)}
        >
          <div
            className="w-full max-w-[440px] max-h-[82dvh] rounded-t-[28px] sm:rounded-[28px] bg-[#0B1628] border-t sm:border border-sky-200/18 overflow-hidden flex flex-col shadow-2xl anim-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
              <div>
                <div className="text-sm font-black text-white">选择目标城市（41 城）</div>
                <div className="text-[10.5px] text-slate-400">
                  显示你当前 {formatAxisCapital(capitalUsd, currency)} 在各城解锁的档位
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-white"
                aria-label="关闭城市选择"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3.5">
              {COUNTRIES.map((country) => (
                <div key={country.id} className="space-y-1.5">
                  <div className="text-[11px] font-black text-slate-300 flex items-center gap-1.5">
                    <span>{country.flag}</span>
                    <span>{country.name}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {country.cities.map((c) => {
                      const ev = evalByCityId.get(c.id)
                      const active = c.id === cityEval.city.id
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            onSelectCity(c.id)
                            setPickerOpen(false)
                          }}
                          className={`rounded-xl px-2 py-2 text-left border transition-all active:scale-95 ${
                            active
                              ? 'bg-amber-300/20 border-[#FFDF6B]'
                              : 'bg-white/6 border-white/10 hover:bg-white/12'
                          }`}
                        >
                          <div className="text-[12px] font-black text-white truncate">{c.name}</div>
                          {ev && (
                            <div
                              className="text-[10px] font-bold mt-0.5 truncate"
                              style={{ color: ev.tierMeta.textColor }}
                            >
                              {ev.tierMeta.emoji} {ev.tierMeta.shortLabel}
                            </div>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
