// Survival HUD for one player: wave and credits, the bunker's armour, the shop
// and the Armageddon button. Purchases go to the sim as intents.

import { he } from '../i18n/he';
import { isAttacker, type GameState, type ShopItem } from '../sim/entities';
import type { SimEvent } from '../sim/events';
import { price } from '../sim/survival';

const ITEMS: ShopItem[] = ['turretUp', 'repair', 'bunker', 'escort', 'hunter', 'fpv', 'tank', 'heli', 'nuke'];

export class SurvivalPanel {
  readonly el: HTMLDivElement;
  private info: HTMLDivElement;
  private waveEl: HTMLSpanElement;
  private stateEl: HTMLSpanElement;
  private creditsEl: HTMLSpanElement;
  private bunkerFill: HTMLElement;
  private shopBtn: HTMLButtonElement;
  private nukeBtn: HTMLButtonElement;
  private shop: HTMLDivElement;
  private skipBtn: HTMLButtonElement;
  private itemEls = new Map<ShopItem, { b: HTMLButtonElement; cost: HTMLSpanElement; name: HTMLSpanElement }>();
  private buy: (item: ShopItem) => void;
  private lastCredits = -1;

  constructor(layer: HTMLElement, buy: (item: ShopItem) => void) {
    this.buy = buy;
    this.el = document.createElement('div');
    this.el.className = 'survival';
    this.el.hidden = true;

    this.info = div('sv-info');
    this.waveEl = span('sv-wave');
    this.stateEl = span('sv-state');
    this.creditsEl = span('sv-credits');
    const bunker = div('sv-bunker');
    const lab = span('');
    lab.textContent = he.survival.bunker;
    const bar = div('bar');
    this.bunkerFill = document.createElement('i');
    bar.append(this.bunkerFill);
    bunker.append(lab, bar);
    this.info.append(this.waveEl, this.stateEl, this.creditsEl, bunker);

    const actions = div('sv-actions');
    this.shopBtn = button('sv-shop-btn', he.survival.shop);
    this.shopBtn.dataset.action = 'shop';
    this.shopBtn.title = `${he.survival.shop} (B)`;
    this.shopBtn.addEventListener('click', () => this.toggleShop());
    this.nukeBtn = button('sv-nuke-btn', he.survival.useNuke);
    this.nukeBtn.dataset.action = 'useNuke';
    this.nukeBtn.title = `${he.survival.useNuke} (N)`;
    this.nukeBtn.hidden = true;
    this.nukeBtn.addEventListener('click', () => this.buy('useNuke'));
    actions.append(this.nukeBtn, this.shopBtn);

    this.shop = div('sv-shop');
    this.shop.hidden = true;
    const head = div('sv-shop-head');
    const title = document.createElement('h2');
    title.textContent = he.survival.shop;
    const close = button('ghost', he.survival.closeShop);
    close.addEventListener('click', () => this.toggleShop(false));
    head.append(title, close);
    const grid = div('sv-grid');
    for (const item of ITEMS) {
      const [name, desc] = he.survival.items[item];
      const b = button('sv-item', '');
      b.dataset.item = item;
      const nm = span('sv-name');
      nm.textContent = name;
      const cost = span('sv-cost');
      const d = span('sv-desc');
      d.textContent = desc;
      b.append(nm, cost, d);
      b.addEventListener('click', () => this.buy(item));
      grid.append(b);
      this.itemEls.set(item, { b, cost, name: nm });
    }
    this.skipBtn = button('primary', he.survival.skip);
    this.skipBtn.dataset.action = 'skip';
    this.skipBtn.addEventListener('click', () => {
      this.buy('skip');
      this.toggleShop(false);
    });
    this.shop.append(head, grid, this.skipBtn);
    this.el.append(this.info, actions, this.shop);
    layer.append(this.el);
  }

  get shopOpen() {
    return !this.shop.hidden;
  }

  toggleShop(open = this.shop.hidden) {
    this.shop.hidden = !open;
    if (open) this.shop.querySelector<HTMLButtonElement>('.sv-item:not(:disabled)')?.focus({ preventScroll: true });
  }

  show(on: boolean) {
    this.el.hidden = !on;
    if (!on) this.shop.hidden = true;
  }

  onEvent(e: SimEvent) {
    // Open the shop on its own at the start of each break.
    if (e.type === 'waveCleared') this.toggleShop(true);
    if (e.type === 'waveStart') this.toggleShop(false);
  }

  update(s: GameState) {
    const sv = s.survival;
    if (!sv || this.el.hidden) return;
    this.waveEl.textContent = he.survival.wave(Math.max(1, sv.wave + (sv.phase === 'break' ? 1 : 0)));
    const enemies = s.units.filter((u) => isAttacker(u.kind)).length + sv.queue.length;
    this.stateEl.textContent = sv.phase === 'break' ? he.survival.nextIn(sv.timer) : he.survival.enemiesLeft(enemies);
    this.creditsEl.textContent = `${he.survival.credits}: ${sv.credits}`;
    if (sv.credits !== this.lastCredits) {
      this.creditsEl.classList.remove('bump');
      // Restart the little "credits changed" animation.
      void this.creditsEl.offsetWidth;
      if (this.lastCredits >= 0) this.creditsEl.classList.add('bump');
      this.lastCredits = sv.credits;
    }
    const b = s.structs[s.sides[0].bunkerId - 1];
    const k = Math.max(0, b.hp / b.max);
    this.bunkerFill.style.transform = `scaleX(${k})`;
    this.bunkerFill.className = k < 0.3 ? 'low' : '';
    this.nukeBtn.hidden = sv.nukes < 1;
    this.skipBtn.hidden = sv.phase !== 'break';
    if (!this.shop.hidden)
      for (const [item, el] of this.itemEls) {
        const p = price(sv, item);
        el.cost.textContent = p === null ? he.survival.maxed : String(p);
        el.b.disabled = p === null || p > sv.credits;
        if (item === 'turretUp') el.name.textContent = `${he.survival.items.turretUp[0]} · ${he.survival.level(sv.turretLevel)}`;
      }
  }
}

function div(cls: string) {
  const d = document.createElement('div');
  if (cls) d.className = cls;
  return d;
}
function span(cls: string) {
  const d = document.createElement('span');
  if (cls) d.className = cls;
  return d;
}
function button(cls: string, text: string) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  if (text) b.textContent = text;
  return b;
}
