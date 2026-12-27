(function (global) {
  let effectSeq = 1;

  const STAT_LABELS = {
    atk: '공격력',
    def: '방어력',
    dmgTaken: '받는 피해'
  };

  function getStatLabel(stat) {
    return STAT_LABELS[stat] || stat;
  }

  function isEffectBeneficial(eff) {
    if (eff.stat === 'dmgTaken') return eff.value < 0;
    return eff.value > 0;
  }

  function createUnitBuffState() {
    return {
      statMods: [],
      dots: [],
      stun: 0
    };
  }

  function addStatMod(unit, mod) {
    const entry = {
      id: `mod_${effectSeq++}`,
      name: mod.name || getStatLabel(mod.stat),
      stat: mod.stat,
      op: mod.op === 'mul' ? 'mul' : 'add',
      value: Number(mod.value),
      turns: Number(mod.turns || 2),
      beneficial: isEffectBeneficial(mod)
    };
    unit.effects.statMods.push(entry);
    return entry;
  }

  function addDot(unit, dot) {
    const entry = {
      id: `dot_${effectSeq++}`,
      name: dot.name || (dot.timing === 'post_action' ? '출혈' : '화상'),
      timing: dot.timing === 'post_action' ? 'post_action' : 'each_turn',
      damage: Math.max(1, Math.round(Number(dot.damage || 30))),
      turns: Number(dot.turns || 3)
    };
    unit.effects.dots.push(entry);
    return entry;
  }

  function addStun(unit, delayCt) {
    const amount = Math.max(10, Math.round(Number(delayCt || 65)));
    unit.effects.stun += amount;
    return amount;
  }

  function getStatMultiplier(unit, stat) {
    const mods = unit.effects.statMods.filter((m) => m.stat === stat);
    let addSum = 0;
    let mulProd = 1;
    for (const m of mods) {
      if (m.op === 'mul') {
        mulProd *= (1 + m.value);
      } else {
        addSum += m.value;
      }
    }
    const total = (1 + addSum) * mulProd;
    return Math.max(0.15, Number(total.toFixed(4)));
  }

  function getEffectiveStat(unit, stat) {
    const mult = getStatMultiplier(unit, stat);
    if (stat === 'dmgTaken') {
      return mult;
    }
    const base = stat === 'atk' ? unit.baseAtk : unit.baseDef;
    return Math.max(1, Math.round(base * mult));
  }

  function getStatTrend(unit, stat) {
    const mult = getStatMultiplier(unit, stat);
    if (Math.abs(mult - 1) < 0.001) return 'neutral';
    if (stat === 'dmgTaken') {
      return mult < 1 ? 'up' : 'down';
    }
    return mult > 1 ? 'up' : 'down';
  }

  function formatModLabel(mod) {
    const pct = Math.round(mod.value * 100);
    const sign = pct >= 0 ? '+' : '';
    const opText = mod.op === 'mul' ? '곱연산' : '합연산';
    return `${getStatLabel(mod.stat)} ${sign}${pct}% (${opText}, ${mod.turns}턴)`;
  }

  function tickStatModsAfterAction(unit) {
    unit.effects.statMods = unit.effects.statMods
      .map((m) => ({ ...m, turns: m.turns - 1 }))
      .filter((m) => m.turns > 0);
  }

  function consumeDotsByTiming(unit, timing) {
    const triggered = [];
    const remaining = [];
    for (const d of unit.effects.dots) {
      if (d.timing === timing) {
        triggered.push({ ...d });
        if (d.turns - 1 > 0) {
          remaining.push({ ...d, turns: d.turns - 1 });
        }
      } else {
        remaining.push(d);
      }
    }
    unit.effects.dots = remaining;
    return triggered;
  }

  global.BuffSystem = {
    STAT_LABELS,
    getStatLabel,
    isEffectBeneficial,
    createUnitBuffState,
    addStatMod,
    addDot,
    addStun,
    getStatMultiplier,
    getEffectiveStat,
    getStatTrend,
    formatModLabel,
    tickStatModsAfterAction,
    consumeDotsByTiming
  };
})(window);