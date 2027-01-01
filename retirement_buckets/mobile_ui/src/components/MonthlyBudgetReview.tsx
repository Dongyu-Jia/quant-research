import React from 'react'
import { CheckCircle2, ChevronRight, Home, KeyRound, RotateCcw } from 'lucide-react'
import type {
  BudgetCategoryKey,
  HousingMode,
  MonthlyBudgetPlan,
} from '../data/budgetBreakdown'
import {
  formatMoney,
  type CitySpec,
  type CountrySpec,
  type CurrencyMode,
  type TierSpec,
} from '../data/worldConfig'

interface MonthlyBudgetReviewProps {
  country: CountrySpec
  city: CitySpec
  tier: TierSpec
  plan: MonthlyBudgetPlan
  homePriceScale: number
  onChangeHousingMode: (mode: HousingMode) => void
  onChangeHomePriceScale: (scale: number) => void
  onChangeCategoryScale: (key: BudgetCategoryKey, scale: number) => void
  onResetCategories: () => void
  currency: CurrencyMode
  onConfirm: () => void
}

/**
 * Scene 3 (Interactive Monthly Lifestyle Budget & Rent-vs-Buy Review):
 * - Top 2-way toggle: 租房居住 vs 买房自住
 * - When buying: locks local state/city default property tax rate; user slides TARGET HOME PRICE
 *   which automatically derives monthly Property Tax + HOA/Insurance/Maintenance estimates!
 * - Country-calibrated nonlinear bottom-up defaults for all 6 living pillars with individual sliders
 */
export const MonthlyBudgetReview: React.FC<MonthlyBudgetReviewProps> = ({
  country,
  city,
  tier,
  plan,
  homePriceScale,
  onChangeHousingMode,
  onChangeHomePriceScale,
  onChangeCategoryScale,
  onResetCategories,
  currency,
  onConfirm,
}) => {
  const isTooLow = plan.monthlyUsd < 350
  const isBuy = plan.housingMode === 'buy'
  const housingItem = plan.items.find((i) => i.key === 'housing')
  const monthlySavedByBuy = Math.max(
    0,
    plan.referenceMonthlyRentUsd - (housingItem?.monthlyUsd || 0)
  )
  const minHomeUsd = Math.round((plan.baseHomePriceUsd * 0.25) / 5000) * 5000
  const maxHomeUsd = Math.round((plan.baseHomePriceUsd * 2.5) / 5000) * 5000

  return (
    <div className="relative z-30 flex-1 flex flex-col min-h-0 anim-fade-up">
      <div className="flex-1 overflow-y-auto no-scrollbar px-5 pb-24 space-y-3.5">
        {/* Header: Live Total Monthly Budget Hero */}
        <div className="space-y-1 pt-0.5">
          <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
            <span className="text-amber-200 truncate">
              {country.flag} {city.name} · {tier.multLabel} {tier.label} · 月度开销估算
            </span>
            {plan.isCustomized ? (
              <button
                type="button"
                onClick={onResetCategories}
                className="inline-flex items-center gap-1 rounded-full bg-amber-300/20 border border-amber-300/40 px-2.5 py-0.5 text-[10.5px] font-bold text-amber-200 hover:bg-amber-300/30 shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span>恢复默认</span>
              </button>
            ) : (
              <span className="text-[10px] font-semibold text-slate-400 shrink-0">
                按{country.name}真实物价测算
              </span>
            )}
          </div>

          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-4xl font-black text-white num tracking-tight">
                {formatMoney(plan.monthlyUsd, currency, false)}
              </span>
              <span className="text-xs font-bold text-white/80">/月</span>
            </div>
            <span className="text-[11px] font-bold text-emerald-300 num whitespace-nowrap">
              每年 {formatMoney(plan.annualUsd, currency)}
            </span>
          </div>

          <p className="text-[11px] text-slate-300 leading-snug">{plan.fitSummary}</p>
        </div>

        {/* Rent vs Buy Segmented Switch */}
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-black/55 border border-white/15">
            <button
              type="button"
              onClick={() => onChangeHousingMode('rent')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-black transition-all ${
                !isBuy
                  ? 'bg-white text-slate-950 shadow-md'
                  : 'text-white/80 hover:text-white'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>租房居住</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeHousingMode('buy')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-black transition-all ${
                isBuy
                  ? 'bg-amber-300 text-slate-950 shadow-md'
                  : 'text-white/80 hover:text-white'
              }`}
            >
              <Home className="w-3.5 h-3.5" />
              <span>买房自住</span>
            </button>
          </div>

          {/* Interactive Home Price Slider Panel (auto-derives fixed local property tax + HOA/maintenance) */}
          {isBuy && (
            <div className="rounded-2xl bg-amber-400/12 border border-amber-300/35 px-3.5 py-3 space-y-2.5 anim-fade-up">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10.5px] font-bold text-amber-200">
                    🏡 滑动调整目标房价（自动推算税费与维护）
                  </div>
                  <div className="flex items-baseline gap-2 mt-0.5 flex-wrap">
                    <span className="text-2xl font-black text-white num">
                      {formatMoney(plan.homePriceUsd, currency)}
                    </span>
                    {monthlySavedByBuy > 50 && (
                      <span className="rounded-full bg-emerald-400/20 border border-emerald-300/35 px-2 py-0.5 text-[10px] font-extrabold text-emerald-200 num whitespace-nowrap">
                        免房租 · 每月少领 {formatMoney(monthlySavedByBuy, currency, false)}
                      </span>
                    )}
                  </div>
                </div>
                <span className="rounded-full bg-black/45 border border-white/15 px-2 py-0.5 text-[10px] font-bold text-amber-200 num whitespace-nowrap shrink-0">
                  当地税率 {plan.propertyTaxRatePct.toFixed(2)}%
                </span>
              </div>

              {/* Home Price Slider */}
              <div className="flex items-center gap-2.5">
                <span className="text-[9.5px] text-slate-300 num shrink-0">
                  {formatMoney(minHomeUsd, currency)}
                </span>
                <input
                  type="range"
                  aria-label="滑动调整买房预算房价"
                  min={0.25}
                  max={2.5}
                  step={0.05}
                  value={homePriceScale}
                  onChange={(e) => onChangeHomePriceScale(Number(e.target.value))}
                  className="flex-1 glass-slider"
                  style={{ accentColor: '#FCD34D' }}
                />
                <span className="text-[9.5px] text-slate-300 num shrink-0">
                  {formatMoney(maxHomeUsd, currency)}
                </span>
              </div>

              {/* Auto-Derived Tax + HOA/Maintenance Breakdown */}
              <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-white/12 text-[10.5px] num">
                <div className="rounded-xl bg-black/35 px-2.5 py-1.5">
                  <div className="text-[9.5px] text-slate-300">
                    房产税（默认 {plan.propertyTaxRatePct.toFixed(2)}%/年）
                  </div>
                  <div className="font-black text-amber-200 mt-0.5">
                    {formatMoney(plan.monthlyPropertyTaxUsd, currency, false)}/月
                  </div>
                </div>
                <div className="rounded-xl bg-black/35 px-2.5 py-1.5">
                  <div className="text-[9.5px] text-slate-300">物业 / 保险 / 维修预估</div>
                  <div className="font-black text-sky-200 mt-0.5">
                    {formatMoney(plan.monthlyOwnMaintenanceUsd, currency, false)}/月
                  </div>
                </div>
              </div>

              <div className="text-[10px] text-slate-300/85 leading-snug">
                {plan.propertyTaxNote}
              </div>
            </div>
          )}
        </div>

        {/* 100% Live Segmented Allocation Bar */}
        <div className="space-y-1">
          <div className="flex h-2 w-full rounded-full overflow-hidden bg-white/10 gap-0.5">
            {plan.items.map((it) =>
              it.share > 0.005 ? (
                <div
                  key={it.key}
                  className="transition-all duration-150"
                  style={{
                    width: `${(it.share * 100).toFixed(1)}%`,
                    backgroundColor: it.color,
                  }}
                  title={`${it.label} ${Math.round(it.share * 100)}%`}
                />
              ) : null
            )}
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-300 num">
            <span>👇 滑动下方各项可实时调整月开销与本金</span>
            <span>
              对照：
              {currency === 'CNY'
                ? formatMoney(plan.monthlyUsd, 'USD', false)
                : formatMoney(plan.monthlyUsd, 'CNY', false)}
              /月
            </span>
          </div>
        </div>

        {/* 6 Concrete Living Standard Pillars with Individual Sliders */}
        <div className="space-y-2.5">
          {plan.items.map((it) => {
            const pctNum = Math.round(it.share * 100)
            const isBuyHousingRow = it.key === 'housing' && isBuy
            const modified = !isBuyHousingRow && Math.abs(it.scale - 1.0) > 0.01
            const isZero = !isBuyHousingRow && it.scale <= 0.01
            return (
              <div
                key={it.key}
                className={`rounded-2xl border px-3.5 py-2.5 space-y-1.5 transition-colors ${
                  modified
                    ? 'bg-black/58 border-amber-300/35'
                    : 'bg-black/48 border-white/12'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: it.color }}
                    />
                    <span className="text-sm leading-none">{it.emoji}</span>
                    <span className="text-xs font-black text-white">{it.label}</span>
                    <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9.5px] font-bold text-slate-200 num">
                      {pctNum}%
                    </span>
                    {modified && (
                      <span className="rounded-full bg-amber-300/20 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-200 num">
                        {isZero ? '免此项' : `${it.scale.toFixed(2).replace(/\.00$/, '')}×`}
                      </span>
                    )}
                    {isBuyHousingRow && (
                      <span className="rounded-full bg-sky-400/20 px-1.5 py-0.5 text-[9px] font-bold text-sky-200">
                        随房价联动
                      </span>
                    )}
                  </div>
                  <span
                    className={`text-sm font-black num whitespace-nowrap shrink-0 ${
                      isZero ? 'text-slate-400' : 'text-emerald-300'
                    }`}
                  >
                    {formatMoney(it.monthlyUsd, currency, false)}
                    <span className="text-[10px] text-slate-400 font-semibold">/月</span>
                  </span>
                </div>

                <div className="text-[10.5px] text-slate-300/90 leading-snug pl-3.5">
                  {isZero ? (
                    <span className="text-slate-400">已调为 0（暂无需此项支出）</span>
                  ) : (
                    <>
                      <span className="font-bold text-amber-200/95">{it.headline}</span>
                      <span className="text-slate-400"> · </span>
                      <span>{it.detail}</span>
                      {isBuyHousingRow && (
                        <div className="text-[10px] text-sky-200/90 mt-0.5 num">
                          由上方房价 {formatMoney(plan.homePriceUsd, currency)} 自动推算：房产税{' '}
                          {formatMoney(plan.monthlyPropertyTaxUsd, currency, false)} + 物业维修{' '}
                          {formatMoney(plan.monthlyOwnMaintenanceUsd, currency, false)}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Direct Per-Item Slider (hidden for Buy Housing since it's driven by the Home Price slider above) */}
                {!isBuyHousingRow && (
                  <div className="flex items-center gap-2.5 pl-3.5 pt-0.5">
                    <span className="text-[9.5px] text-slate-400 num shrink-0">0</span>
                    <input
                      type="range"
                      aria-label={`调节${it.label}预算`}
                      min={0}
                      max={2.5}
                      step={0.05}
                      value={it.scale}
                      onChange={(e) => onChangeCategoryScale(it.key, Number(e.target.value))}
                      className="flex-1 glass-slider"
                      style={{ accentColor: it.color }}
                    />
                    <span className="text-[9.5px] text-slate-400 num shrink-0">2.5×</span>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Bottom Sticky Confirmation CTA */}
      <footer className="absolute bottom-0 left-0 right-0 z-30 px-4 py-3 bg-gradient-to-t from-slate-950 via-slate-950/92 to-transparent">
        <button
          type="button"
          disabled={isTooLow}
          onClick={onConfirm}
          className={`w-full flex items-center justify-center gap-2 rounded-full py-3.5 text-sm font-black transition-transform ${
            isTooLow
              ? 'bg-slate-700 text-slate-400 cursor-not-allowed'
              : 'bg-rose-500 hover:bg-rose-400 text-white shadow-[0_12px_30px_rgba(244,63,94,0.45)] active:scale-[0.98]'
          }`}
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>
            {isTooLow
              ? '请至少保留基本生活开销'
              : isBuy
              ? `确认买房 + 月开销 ${formatMoney(plan.monthlyUsd, currency, false)} · 算总资金`
              : `确认月开销 ${formatMoney(plan.monthlyUsd, currency, false)} · 生成推荐仓位`}
          </span>
          {!isTooLow && <ChevronRight className="w-4 h-4" />}
        </button>
      </footer>
    </div>
  )
}
