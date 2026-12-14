'use client';

import { useEffect, useMemo, useState } from 'react';
import { Plus, RotateCcw, ShoppingBasket, Sparkles, Trash2 } from 'lucide-react';
import { AppShell } from '@/components/swiss/AppShell';
import { buildWeeklyGroceryList } from '@/lib/intelligence';
import { useAppData } from '@/lib/store/AppDataProvider';
import { formatCurrency, roundTo } from '@/lib/units';
import type { GearPriority } from '@/lib/types';

export default function LedgerPage() {
  const {
    snapshot,
    budgetTotals,
    updateBudgetSettings,
    upsertBudgetItem,
    deleteBudgetItem,
    toggleGearOwned,
    setCoachOpen,
    sendCoachPrompt,
  } = useAppData();

  const prefs = snapshot.preferences;
  const currency = prefs.currency_symbol;

  const [activeTab, setActiveTab] = useState<'budget' | 'grocery' | 'gear'>('budget');
  const [gearFilter, setGearFilter] = useState<'All' | GearPriority>('All');
  const [addingItem, setAddingItem] = useState(false);
  const [itemName, setItemName] = useState('');
  const [itemUnit, setItemUnit] = useState('kg');
  const [itemQty, setItemQty] = useState(1);
  const [itemPrice, setItemPrice] = useState(120);
  const [shoppedIds, setShoppedIds] = useState<string[]>([]);

  const storageKey = `lbos_grocery_shopped_${snapshot.userId}`;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) {
        setShoppedIds([]);
        return;
      }
      const parsed = JSON.parse(raw);
      setShoppedIds(Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : []);
    } catch {
      setShoppedIds([]);
    }
  }, [storageKey]);

  function persistShopped(nextIds: string[]) {
    setShoppedIds(nextIds);
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(nextIds));
    } catch {
      // Ignore storage quota errors
    }
  }

  function toggleShoppedItem(itemId: string) {
    const exists = shoppedIds.includes(itemId);
    const next = exists ? shoppedIds.filter((id) => id !== itemId) : [...shoppedIds, itemId];
    persistShopped(next);
  }

  const groceryList = useMemo(
    () => buildWeeklyGroceryList(snapshot.budgetItems, snapshot.mealBlocks),
    [snapshot.budgetItems, snapshot.mealBlocks]
  );

  const shoppedSet = useMemo(() => new Set(shoppedIds), [shoppedIds]);

  const groceryTotals = useMemo(() => {
    const totalWeeklyBill = roundTo(
      groceryList.reduce((sum, item) => sum + item.weeklyCost, 0),
      2
    );
    const remainingBill = roundTo(
      groceryList
        .filter((item) => !shoppedSet.has(item.id))
        .reduce((sum, item) => sum + item.weeklyCost, 0),
      2
    );
    const totalWeeklyProteinG = roundTo(
      groceryList.reduce((sum, item) => sum + item.estimatedWeeklyProteinG, 0),
      1
    );
    const shoppedCount = groceryList.filter((item) => shoppedSet.has(item.id)).length;
    return { totalWeeklyBill, remainingBill, totalWeeklyProteinG, shoppedCount };
  }, [groceryList, shoppedSet]);

  const visibleGear = snapshot.gearItems.filter((g) =>
    gearFilter === 'All' ? true : g.priority === gearFilter
  );

  const remainingGearTotals = snapshot.gearItems
    .filter((g) => !g.already_have && g.priority !== 'Skip')
    .reduce(
      (acc, g) => ({
        low: acc.low + g.est_low,
        high: acc.high + g.est_high,
      }),
      { low: 0, high: 0 }
    );

  async function handleAddBudgetItem(e: React.FormEvent) {
    e.preventDefault();
    if (!itemName.trim()) return;
    await upsertBudgetItem({
      name: itemName.trim(),
      unit: itemUnit.trim() || 'unit',
      qty_per_month: itemQty,
      unit_price: itemPrice,
    });
    setItemName('');
    setAddingItem(false);
  }

  return (
    <AppShell title="BUDGET & LEDGER" subtitle="MONTHLY CAP + GROCERY LIST + GEAR">
      {/* Segmented Tabs: Monthly Budget / Grocery List / Gear Checklist */}
      <div
        role="tablist"
        aria-label="Ledger Section Switcher"
        className="editorial-border rounded-sm bg-light-subtle dark:bg-dark-subtle p-1 grid grid-cols-3 gap-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'budget'}
          onClick={() => setActiveTab('budget')}
          className={`px-1.5 sm:px-3 py-2 rounded-sm font-mono text-[11px] sm:text-label-sm uppercase leading-tight text-center transition-colors ${
            activeTab === 'budget'
              ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
              : 'text-light-muted dark:text-dark-muted'
          }`}
        >
          Monthly Budget
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'grocery'}
          onClick={() => setActiveTab('grocery')}
          className={`px-1.5 sm:px-3 py-2 rounded-sm font-mono text-[11px] sm:text-label-sm uppercase leading-tight text-center transition-colors ${
            activeTab === 'grocery'
              ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
              : 'text-light-muted dark:text-dark-muted'
          }`}
        >
          Grocery List ({groceryList.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'gear'}
          onClick={() => setActiveTab('gear')}
          className={`px-1.5 sm:px-3 py-2 rounded-sm font-mono text-[11px] sm:text-label-sm uppercase leading-tight text-center transition-colors ${
            activeTab === 'gear'
              ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
              : 'text-light-muted dark:text-dark-muted'
          }`}
        >
          Gear Checklist (
          {snapshot.gearItems.filter((g) => !g.already_have && g.priority !== 'Skip').length})
        </button>
      </div>

      {activeTab === 'grocery' ? (
        <section
          aria-label="Weekly Grocery List"
          className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex flex-col gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted inline-flex items-center gap-1">
                <ShoppingBasket className="w-3.5 h-3.5" /> RANKED BY {currency} / 10G PROTEIN
              </span>
              <h2 className="font-headline text-headline-md-mobile uppercase">
                WEEKLY GROCERY LIST
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <span className="editorial-border px-2.5 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm font-bold tabular-nums">
                {formatCurrency(groceryTotals.totalWeeklyBill, currency)} / WK
              </span>
              {groceryTotals.shoppedCount > 0 && (
                <button
                  type="button"
                  onClick={() => persistShopped([])}
                  className="editorial-border px-2 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-2.5">
              <span className="font-mono text-[10px] sm:text-label-sm uppercase text-light-muted block">
                TOTAL BILL
              </span>
              <span className="font-mono text-mono-md font-bold tabular-nums">
                {formatCurrency(groceryTotals.totalWeeklyBill, currency)}
              </span>
            </div>
            <div className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-2.5">
              <span className="font-mono text-[10px] sm:text-label-sm uppercase text-light-muted block">
                REMAINING
              </span>
              <span className="font-mono text-mono-md font-bold tabular-nums">
                {formatCurrency(groceryTotals.remainingBill, currency)}
              </span>
            </div>
            <div className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-2.5">
              <span className="font-mono text-[10px] sm:text-label-sm uppercase text-light-muted block">
                SHOPPED
              </span>
              <span className="font-mono text-mono-md font-bold tabular-nums">
                {groceryTotals.shoppedCount}/{groceryList.length}
              </span>
            </div>
          </div>

          {groceryList.length === 0 ? (
            <p className="font-mono text-label-sm text-light-muted dark:text-dark-muted py-2">
              Add active food items in Monthly Budget to auto-generate your weekly grocery list.
            </p>
          ) : (
            <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25 border-t border-light-border-ink/15 dark:border-dark-border-ink/25">
              {groceryList.map((item) => {
                const checked = shoppedSet.has(item.id);
                return (
                  <label
                    key={item.id}
                    className={`py-3 px-1 flex items-center justify-between gap-3 cursor-pointer transition-opacity ${
                      checked ? 'opacity-60' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleShoppedItem(item.id)}
                        className="w-4 h-4 mt-0.5 rounded-sm shrink-0"
                      />
                      <div className="min-w-0 flex flex-col gap-0.5">
                        <span
                          className={`font-label text-label-lg block ${
                            checked ? 'line-through text-light-muted dark:text-dark-muted' : ''
                          }`}
                        >
                          {item.name}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-light-muted dark:text-dark-muted tabular-nums">
                          <span className="font-bold text-light-ink dark:text-dark-ink">
                            {item.weeklyQty} {item.unit} / wk
                          </span>
                          {item.costPer10gProtein !== null && (
                            <span className="editorial-border px-1.5 py-0.5 rounded-sm bg-light-success/10 text-light-success dark:text-dark-success font-bold">
                              {formatCurrency(item.costPer10gProtein, currency)} / 10g protein
                            </span>
                          )}
                          {item.estimatedWeeklyProteinG > 0 && (
                            <span>~{item.estimatedWeeklyProteinG}g P/wk</span>
                          )}
                        </div>
                        {item.matchedMealBlocks.length > 0 && (
                          <span className="font-mono text-[11px] text-light-muted dark:text-dark-muted truncate">
                            Meals: {item.matchedMealBlocks.join(', ')}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="font-mono text-mono-md font-bold tabular-nums shrink-0">
                      {formatCurrency(item.weeklyCost, currency)}
                    </span>
                  </label>
                );
              })}
            </div>
          )}

          <footer className="pt-3 border-t border-light-border-ink/20 dark:border-dark-border-ink/30 flex flex-wrap items-center justify-between gap-2 font-mono text-label-sm tabular-nums">
            <span className="text-light-muted dark:text-dark-muted uppercase">
              EST. WEEKLY PROTEIN: ~{groceryTotals.totalWeeklyProteinG}G
            </span>
            <span className="font-bold">
              TOTAL WEEKLY BILL: {formatCurrency(groceryTotals.totalWeeklyBill, currency)}
            </span>
          </footer>
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Monthly Lean Bulk Budget Board */}
          <section
            aria-label="Monthly Budget Board"
            className={`${
              activeTab === 'budget' ? 'flex' : 'hidden lg:flex'
            } lg:col-span-7 editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex-col gap-4`}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
                  HARD CAP: {formatCurrency(budgetTotals.hardMax, currency)} / MO
                </span>
                <h2 className="font-headline text-headline-md-mobile uppercase">MONTHLY BUDGET</h2>
              </div>
              <span
                className={`px-2 py-0.5 rounded-sm font-mono text-label-sm uppercase ${
                  budgetTotals.bufferLeft >= 0
                    ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
                    : 'bg-light-danger text-light-on-danger dark:bg-dark-danger dark:text-dark-on-danger'
                }`}
              >
                {budgetTotals.bufferLeft >= 0 ? 'WITHIN BUDGET' : 'OVER BUDGET'}
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between font-mono text-mono-md tabular-nums">
                <span className="font-bold">
                  {formatCurrency(budgetTotals.totalMonthly, currency)} spent
                </span>
                <span className="text-light-muted dark:text-dark-muted">
                  {formatCurrency(budgetTotals.bufferLeft, currency)} buffer left
                </span>
              </div>
              <div className="w-full h-2.5 rounded-sm bg-light-subtle dark:bg-dark-subtle overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    budgetTotals.bufferLeft < 0
                      ? 'bg-light-danger dark:bg-dark-danger'
                      : 'bg-light-warn dark:bg-dark-warn'
                  }`}
                  style={{ width: `${Math.min(100, budgetTotals.utilizationPct)}%` }}
                />
              </div>
            </div>

            {/* Editable Cap & Single Gym Fee Input */}
            <div className="grid grid-cols-3 gap-2.5">
              <label className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-2.5 flex flex-col gap-1">
                <span className="font-mono text-label-sm uppercase text-light-muted">Target Cap</span>
                <input
                  type="number"
                  value={snapshot.budgetSettings.target_monthly_budget}
                  onChange={(e) =>
                    void updateBudgetSettings({
                      target_monthly_budget: Number(e.target.value) || 0,
                    })
                  }
                  className="bg-transparent font-mono text-mono-md font-bold tabular-nums focus:outline-none border-b border-light-border-ink/25 dark:border-dark-border-ink/35 pb-0.5"
                />
              </label>
              <label className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-2.5 flex flex-col gap-1">
                <span className="font-mono text-label-sm uppercase text-light-muted">Hard Max</span>
                <input
                  type="number"
                  value={snapshot.budgetSettings.hard_max_budget}
                  onChange={(e) =>
                    void updateBudgetSettings({
                      hard_max_budget: Number(e.target.value) || 0,
                    })
                  }
                  className="bg-transparent font-mono text-mono-md font-bold tabular-nums focus:outline-none border-b border-light-border-ink/25 dark:border-dark-border-ink/35 pb-0.5"
                />
              </label>
              <label className="rounded-sm bg-light-subtle/70 dark:bg-dark-subtle/70 p-2.5 flex flex-col gap-1">
                <span className="font-mono text-label-sm uppercase text-light-muted">Gym Fee/Mo</span>
                <input
                  type="number"
                  value={snapshot.budgetSettings.gym_monthly_fee}
                  onChange={(e) =>
                    void updateBudgetSettings({
                      gym_monthly_fee: Number(e.target.value) || 0,
                    })
                  }
                  className="bg-transparent font-mono text-mono-md font-bold tabular-nums focus:outline-none border-b border-light-border-ink/25 dark:border-dark-border-ink/35 pb-0.5"
                />
              </label>
            </div>

            {/* Food Extras Editable Table */}
            <div className="flex items-center justify-between pt-2 border-t border-light-border-ink/15 dark:border-dark-border-ink/25">
              <span className="font-mono text-label-sm uppercase text-light-muted">
                FOOD EXTRAS ({formatCurrency(budgetTotals.foodExtrasTotal, currency)})
              </span>
              <button
                type="button"
                onClick={() => setAddingItem((v) => !v)}
                className="editorial-border px-2.5 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add Item
              </button>
            </div>

            {addingItem && (
              <form
                onSubmit={handleAddBudgetItem}
                className="border-y border-light-border-ink/20 dark:border-dark-border-ink/30 py-3 grid grid-cols-2 sm:grid-cols-4 gap-2"
              >
                <input
                  type="text"
                  required
                  placeholder="Item name"
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  className="col-span-2 editorial-border px-2.5 py-1.5 rounded-sm bg-light-canvas dark:bg-dark-canvas font-body text-body-md"
                />
                <input
                  type="number"
                  step="0.1"
                  value={itemQty}
                  onChange={(e) => setItemQty(Number(e.target.value) || 1)}
                  placeholder="Qty/mo"
                  className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-canvas dark:bg-dark-canvas font-mono text-mono-md"
                />
                <input
                  type="number"
                  step="0.5"
                  value={itemPrice}
                  onChange={(e) => setItemPrice(Number(e.target.value) || 0)}
                  placeholder="Unit price"
                  className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-canvas dark:bg-dark-canvas font-mono text-mono-md"
                />
                <input
                  type="text"
                  value={itemUnit}
                  onChange={(e) => setItemUnit(e.target.value)}
                  placeholder="Unit (kg/L/pcs)"
                  className="editorial-border px-2.5 py-1.5 rounded-sm bg-light-canvas dark:bg-dark-canvas font-mono text-mono-md"
                />
                <button
                  type="submit"
                  className="col-span-1 sm:col-span-3 tactile-keycap py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase"
                >
                  Add to Monthly Ledger
                </button>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-label-sm tabular-nums">
                <thead>
                  <tr className="border-b border-light-border-ink/25 dark:border-dark-border-ink/35 text-light-muted dark:text-dark-muted">
                    <th className="py-2 pr-2">ITEM</th>
                    <th className="py-2 pr-2">QTY/MO</th>
                    <th className="py-2 pr-2">PRICE</th>
                    <th className="py-2 text-right">MONTHLY</th>
                    <th className="py-2 pl-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
                  {snapshot.budgetItems.map((item) => (
                    <tr key={item.id}>
                      <td className="py-3 pr-2 font-label text-label-lg">{item.name}</td>
                      <td className="py-3 pr-2 whitespace-nowrap">
                        <input
                          type="number"
                          step="0.1"
                          value={item.qty_per_month}
                          onChange={(e) =>
                            void upsertBudgetItem({
                              ...item,
                              qty_per_month: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          aria-label={`${item.name} quantity`}
                          className="border border-light-border-ink/25 dark:border-dark-border-ink/35 w-14 px-1.5 py-1 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60"
                        />{' '}
                        <span className="text-light-muted">{item.unit}</span>
                      </td>
                      <td className="py-3 pr-2">
                        <input
                          type="number"
                          step="0.5"
                          value={item.unit_price}
                          onChange={(e) =>
                            void upsertBudgetItem({
                              ...item,
                              unit_price: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          aria-label={`${item.name} unit price`}
                          className="border border-light-border-ink/25 dark:border-dark-border-ink/35 w-14 px-1.5 py-1 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60"
                        />
                      </td>
                      <td className="py-3 text-right font-bold whitespace-nowrap">
                        {formatCurrency(item.qty_per_month * item.unit_price, currency)}
                      </td>
                      <td className="py-3 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() => void deleteBudgetItem(item.id)}
                          aria-label={`Remove ${item.name}`}
                          className="text-light-danger dark:text-dark-danger p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <button
              type="button"
              onClick={() => {
                setCoachOpen(true);
                void sendCoachPrompt(
                  "I'm short ₹500 this month. Suggest protein-per-rupee swaps to keep >=125g protein."
                );
              }}
              className="tactile-keycap w-full py-2.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center justify-center gap-2"
            >
              <Sparkles className="w-4 h-4 text-light-primary dark:text-dark-primary" />
              Ask AI Coach to Optimize Budget
            </button>
          </section>

          {/* One-Time Gear & Supplements Checklist */}
          <section
            aria-label="Gear and Supplements"
            className={`${
              activeTab === 'gear' ? 'flex' : 'hidden lg:flex'
            } lg:col-span-5 editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex-col gap-4`}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-headline-md-mobile uppercase">
                GEAR &amp; SUPPLEMENTS
              </h2>
              <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
                ONE-TIME
              </span>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" role="tablist">
              {(['All', 'Must', 'Useful', 'Later', 'Skip'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  role="tab"
                  aria-selected={gearFilter === tier}
                  onClick={() => setGearFilter(tier)}
                  className={`border border-light-border-ink/30 dark:border-dark-border-ink/40 px-2.5 py-1 rounded-sm font-mono text-label-sm uppercase shrink-0 ${
                    gearFilter === tier
                      ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary border-transparent'
                      : 'bg-light-subtle dark:bg-dark-subtle'
                  }`}
                >
                  {tier}
                </button>
              ))}
            </div>

            <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
              {visibleGear.map((item) => (
                <label
                  key={item.id}
                  className={`py-3.5 px-1 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                    item.already_have ? 'opacity-65' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      type="checkbox"
                      checked={item.already_have}
                      onChange={() => void toggleGearOwned(item.id)}
                      className="w-4 h-4 rounded-sm shrink-0"
                    />
                    <div className="min-w-0">
                      <span
                        className={`font-label text-label-lg block ${
                          item.already_have ? 'line-through text-light-muted' : ''
                        }`}
                      >
                        {item.name}
                      </span>
                      <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted block">
                        {item.priority.toUpperCase()} • {item.rationale}
                      </span>
                    </div>
                  </div>
                  <span className="font-mono text-label-sm tabular-nums shrink-0">
                    {formatCurrency(item.est_low, currency)}–{formatCurrency(item.est_high, currency)}
                  </span>
                </label>
              ))}
            </div>

            <footer className="pt-3 border-t border-light-border-ink/20 dark:border-dark-border-ink/30 flex items-center justify-between font-mono text-label-sm tabular-nums">
              <span className="text-light-muted dark:text-dark-muted uppercase">
                REMAINING TO BUY (EXCL. SKIP)
              </span>
              <span className="font-bold">
                {formatCurrency(remainingGearTotals.low, currency)} –{' '}
                {formatCurrency(remainingGearTotals.high, currency)}
              </span>
            </footer>
          </section>
        </div>
      )}
    </AppShell>
  );
}
