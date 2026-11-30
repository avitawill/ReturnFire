import { test } from 'vitest';
import { createGame, idleIntent, step, type Intent, type ShopItem } from '../src/sim';
import { price } from '../src/sim/survival';
test('pace', () => {
  for (const spend of [false, true]) {
    for (const seed of [1, 2, 3]) {
      const s = createGame({ seed, mode: 'survival', map: process.env.MAP ?? 'twoShores' });
      while (s.winner === -1 && s.time < 60 * 30) {
        const it: [Intent, Intent] = [idleIntent(), idleIntent()];
        const sv = s.survival!;
        if (spend && sv.phase === 'break') {
          const order: ShopItem[] = ['turretUp', 'repair', 'escort', 'bunker', 'hunter', 'nuke'];
          const want = order.find((k) => { const p = price(sv, k); return p !== null && p <= sv.credits; });
          if (want) it[0].buy = want;
        }
        if (spend && sv.nukes > 0 && s.units.filter((u) => u.side === 1).length > 10) it[0].buy = 'useNuke';
        step(s, it);
      }
      const sv = s.survival!;
      console.log(`${spend ? 'spender' : 'idle   '} seed ${seed}: reached wave ${sv.wave} at ${(s.time / 60).toFixed(1)} min, kills ${sv.kills}, score ${sv.score}, upgrades ${sv.turretLevel}`);
    }
  }
}, 600000);
